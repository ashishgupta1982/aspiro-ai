import test from 'node:test';
import assert from 'node:assert/strict';
import { createAsk, AiError, aiErrorMessage } from '../src/server/ask.js';
import { createModelResolver } from '../src/server/modelConfig.js';
import { CURRENT_MODELS, MODELS, currentModel } from '../src/index.js';

const getModels = async () => ({ chat: CURRENT_MODELS.fast });
const text = (t) => ({ type: 'text', text: t });
const reply = (content, stop_reason = 'end_turn', more = {}) => ({ stop_reason, content, usage: {}, ...more });

function fake(result) {
  const sent = [];
  const answer = () => { if (result instanceof Error) throw result; return result; };
  return {
    sent,
    messages: {
      create: async (params) => { sent.push(params); return answer(); },
      stream: (params) => {
        sent.push(params);
        const on = [];
        const stream = {
          on: (_, fn) => { on.push(fn); return stream; },
          finalMessage: async () => {
            const r = answer();
            r.content.filter((b) => b.type === 'text').forEach((b) => on.forEach((fn) => fn(b.text)));
            return r;
          },
        };
        return stream;
      },
    },
  };
}

test('ask names the model for its workload, with effort and room to think', async () => {
  const client = fake(reply([text('hi')]));
  await createAsk({ getModels, client }).ask({ workload: 'chat', messages: [] });
  assert.deepEqual(client.sent[0], {
    max_tokens: 16000, messages: [], model: CURRENT_MODELS.fast, output_config: { effort: 'medium' },
  });
});

test('a call can set its own limit and effort', async () => {
  const client = fake(reply([text('hi')]));
  await createAsk({ getModels, client }).ask({ workload: 'chat', effort: 'low', max_tokens: 50, messages: [] });
  assert.equal(client.sent[0].max_tokens, 50);
  assert.equal(client.sent[0].output_config.effort, 'low');
  assert.equal('effort' in client.sent[0], false);
});

test('each workload thinks as hard as its setting says, and a call can still override it', async () => {
  const getEfforts = async () => ({ chat: 'low', plan: 'high' });
  const models = async () => ({ chat: CURRENT_MODELS.fast, plan: CURRENT_MODELS.balanced, other: CURRENT_MODELS.fast });
  const client = fake(reply([text('hi')]));
  const { ask } = createAsk({ getModels: models, getEfforts, client });
  await ask({ workload: 'chat', messages: [] });
  await ask({ workload: 'plan', messages: [] });
  await ask({ workload: 'other', messages: [] });
  await ask({ workload: 'chat', effort: 'high', messages: [] });
  assert.deepEqual(client.sent.map((p) => p.output_config.effort), ['low', 'high', 'medium', 'high']);
});

test('the efforts of a resolver reach the call', async () => {
  const r = createModelResolver({
    defaults: { chat: 'fast' }, normalize: currentModel, effortDefaults: { chat: 'low' }, loadConfig: async () => null,
  });
  const client = fake(reply([text('hi')]));
  await createAsk({ getModels: r.getModels, getEfforts: r.getEfforts, client }).ask({ workload: 'chat', messages: [] });
  assert.equal(client.sent[0].output_config.effort, 'low');
});

test('an unknown workload is a clear error, not a call with no model', async () => {
  const client = fake(reply([]));
  await assert.rejects(createAsk({ getModels, client }).ask({ workload: 'nope', messages: [] }), /no model for the workload "nope"/);
  assert.equal(client.sent.length, 0);
});

test('declined, cut off and busy each say so', async () => {
  const run = (r) => createAsk({ getModels, client: fake(r) }).ask({ workload: 'chat', messages: [] });
  const code = (c) => (err) => err instanceof AiError && err.code === c;
  await assert.rejects(run(reply([], 'refusal', { stop_details: { category: 'cyber' } })), (err) => code('AI_DECLINED')(err) && err.debug.category === 'cyber');
  await assert.rejects(run(reply([text('half')], 'max_tokens')), code('AI_CUT_OFF'));
  await assert.rejects(run(Object.assign(new Error('x'), { status: 529 })), code('AI_BUSY'));
  await assert.rejects(run(Object.assign(new Error('x'), { status: 429 })), code('AI_BUSY'));
  await assert.rejects(run(Object.assign(new Error('x'), { status: 400 })), code('ANTHROPIC_400'));
});

test('only a reason that helps the person replaces the fallback', () => {
  assert.match(aiErrorMessage({ code: 'AI_BUSY' }, 'f'), /busy/);
  assert.equal(aiErrorMessage({ code: 'ANTHROPIC_400' }, 'f'), 'f');
  assert.equal(aiErrorMessage(undefined, 'f'), 'f');
});

test('askForData closes every object, drops list limits and keeps a property named like one', async () => {
  const client = fake(reply([{ type: 'thinking', thinking: '' }, text('{"a":[]}')]));
  const { data } = await createAsk({ getModels, client }).askForData({
    workload: 'chat',
    messages: [],
    shape: {
      type: 'object',
      properties: {
        a: { type: 'array', minItems: 2, maxItems: 5, items: { type: 'object', properties: { maxItems: { type: 'string' } }, required: ['maxItems'] } },
      },
      required: ['a'],
    },
  });
  assert.deepEqual(data, { a: [] });
  assert.equal('shape' in client.sent[0], false);
  assert.deepEqual(client.sent[0].output_config, {
    effort: 'medium',
    format: {
      type: 'json_schema',
      schema: {
        type: 'object',
        properties: {
          a: { type: 'array', items: { type: 'object', properties: { maxItems: { type: 'string' } }, required: ['maxItems'], additionalProperties: false } },
        },
        required: ['a'],
        additionalProperties: false,
      },
    },
  });
});

test('what it says before a web search is not part of the data', async () => {
  const client = fake(reply([text('Let me look.'), { type: 'server_tool_use' }, { type: 'web_search_tool_result' }, text('{"url":'), text('"x"}')]));
  const { data } = await createAsk({ getModels, client }).askForData({ workload: 'chat', messages: [], shape: { type: 'object', properties: {} } });
  assert.deepEqual(data, { url: 'x' });
});

test('an answer the model says missed its shape is never used, even when it reads as data', async () => {
  const client = fake(reply([text('{"a":1}')], 'schema_enforcement_failed'));
  await assert.rejects(
    createAsk({ getModels, client }).askForData({ workload: 'chat', messages: [], shape: { type: 'object', properties: {} } }),
    (err) => err.code === 'AI_BAD_DATA',
  );
});

test('a stored 5.5 choice reads as the 5.6 of the same level', () => {
  assert.equal(currentModel('claude-sonnet-5-5'), 'claude-sonnet-5-6');
  assert.equal(currentModel('claude-opus-5-5'), 'claude-opus-5-6');
});

test('data that is not data is an error', async () => {
  const client = fake(reply([text('sorry')]));
  await assert.rejects(
    createAsk({ getModels, client }).askForData({ workload: 'chat', messages: [], shape: { type: 'object', properties: {} } }),
    (err) => err.code === 'AI_BAD_DATA',
  );
});

test('onText gets the pieces, and the whole answer still comes back checked', async () => {
  const got = [];
  const ok = createAsk({ getModels, client: fake(reply([text('{"a"'), text(':1}')])) });
  const { data } = await ok.askForData({ workload: 'chat', messages: [], shape: { type: 'object', properties: {} }, onText: (t) => got.push(t) });
  assert.deepEqual(got, ['{"a"', ':1}']);
  assert.deepEqual(data, { a: 1 });
  const cut = createAsk({ getModels, client: fake(reply([text('{"a"')], 'max_tokens')) });
  await assert.rejects(cut.ask({ workload: 'chat', messages: [], onText: () => {} }), (err) => err.code === 'AI_CUT_OFF');
});

test('currentModel reads any stored id, tier or rubbish as a model on offer', () => {
  assert.equal(currentModel('claude-haiku-4-5-20251001'), CURRENT_MODELS.fast);
  assert.equal(currentModel('claude-sonnet-4-20250514'), CURRENT_MODELS.balanced);
  assert.equal(currentModel('claude-opus-5'), CURRENT_MODELS.deep);
  assert.equal(currentModel('fast'), CURRENT_MODELS.fast);
  assert.equal(currentModel('nonsense', 'deep'), CURRENT_MODELS.deep);
  assert.equal(currentModel(undefined), CURRENT_MODELS.balanced);
  for (const id of Object.values(CURRENT_MODELS)) assert.equal(currentModel(id), id);
});

test('every current model is in the registry at its own tier', () => {
  for (const [tier, id] of Object.entries(CURRENT_MODELS)) assert.equal(MODELS[id].tier, tier);
});

test('a resolver given currentModel moves old choices up', async () => {
  const r = createModelResolver({
    defaults: { chat: 'balanced', quick: 'fast' },
    loadConfig: async () => ({ chat: 'claude-haiku-4-5-20251001' }),
    normalize: currentModel,
  });
  assert.deepEqual(await r.getModels(), { chat: CURRENT_MODELS.fast, quick: CURRENT_MODELS.fast });
  assert.equal(await r.getModel('quick'), CURRENT_MODELS.fast);
});
