import test from 'node:test';
import assert from 'node:assert/strict';
import { createAsk } from '../src/server/ask.js';
import { runChatTurn } from '../src/server/chatTurn.js';
import { usageRecord, usageCost, createUsageStore, londonDay } from '../src/server/usage.js';
import { CURRENT_MODELS, MODELS } from '../src/index.js';

const model = CURRENT_MODELS.fast;
const getModels = async () => ({ chat: model, details: model });
const used = { input_tokens: 1000, output_tokens: 200, cache_read_input_tokens: 500, cache_creation_input_tokens: 100, server_tool_use: { web_search_requests: 2 } };
const reply = (stop_reason = 'end_turn') => ({ stop_reason, content: [{ type: 'text', text: 'hi' }], usage: used, model });
const client = (stop) => ({ messages: { create: async (params) => { client.sent = params; return reply(stop); } } });

test('a record carries who, what, the tokens, the searches and the cost', () => {
  const r = usageRecord({ app: 'doit', usage: { user: 'u1', feature: 'assistant' }, workload: 'chat', model, response: reply() });
  assert.equal(r.app, 'doit');
  assert.equal(r.user, 'u1');
  assert.equal(r.feature, 'assistant');
  assert.equal(r.workload, 'chat');
  assert.equal(r.model, model);
  assert.deepEqual([r.input, r.output, r.cacheRead, r.cacheWrite, r.webSearches], [1000, 200, 500, 100, 2]);
  assert.ok(Math.abs(r.costUsd - usageCost(model, { input: 1000, output: 200, cacheRead: 500, cacheWrite: 100, webSearches: 2 })) < 1e-12);
});

test('no person and no feature: user is empty and the workload names it', () => {
  const r = usageRecord({ workload: 'details', model, response: reply() });
  assert.equal(r.user, '');
  assert.equal(r.feature, 'details');
});

test('the cost counts cache reads at a tenth, writes at 1.25 and searches at a cent', () => {
  const c = MODELS[model].cost;
  const expected = (1000 * c.input + 200 * c.output + 500 * c.input * 0.1 + 100 * c.input * 1.25) / 1e6 + 0.02;
  assert.ok(Math.abs(usageCost(model, { input: 1000, output: 200, cacheRead: 500, cacheWrite: 100, webSearches: 2 }) - expected) < 1e-12);
});

test('ask hands each call to onUsage, and never sends usage to Claude', async () => {
  const records = [];
  const c = client();
  const { ask } = createAsk({ getModels, client: c, app: 'doit', onUsage: async (r) => { records.push(r); } });
  await ask({ workload: 'chat', messages: [], usage: { user: 'u1', feature: 'assistant' } });
  assert.equal(records.length, 1);
  assert.equal(records[0].user, 'u1');
  assert.equal(records[0].app, 'doit');
  assert.equal('usage' in client.sent, false);
});

test('a cut-off call is still recorded before it throws', async () => {
  const records = [];
  const { ask } = createAsk({ getModels, client: client('max_tokens'), onUsage: async (r) => { records.push(r); } });
  await assert.rejects(ask({ workload: 'chat', messages: [] }));
  assert.equal(records.length, 1);
});

test('a failing onUsage never breaks the answer', async () => {
  const { ask } = createAsk({ getModels, client: client(), onUsage: async () => { throw new Error('db down'); } });
  const errors = console.error;
  console.error = () => {};
  try {
    const response = await ask({ workload: 'chat', messages: [] });
    assert.equal(response.stop_reason, 'end_turn');
  } finally {
    console.error = errors;
  }
});

test('a chat turn passes usage on to every call', async () => {
  const seen = [];
  const ask = async (params) => { seen.push(params.usage); return reply(); };
  await runChatTurn({ ask, system: 's', messages: [{ role: 'user', content: 'hi' }], execute: async () => ({}), usage: { user: 'u1', feature: 'assistant' } });
  assert.deepEqual(seen, [{ user: 'u1', feature: 'assistant' }]);
});

test('the store adds each call to one total per person, feature and London day', async () => {
  const docs = new Map();
  const collection = {
    updateOne: async (filter, update) => {
      const doc = docs.get(filter._id) || { _id: filter._id, ...update.$setOnInsert };
      for (const [k, v] of Object.entries(update.$inc)) {
        if (k.startsWith('models.')) { doc.models = doc.models || {}; doc.models[k.slice(7)] = (doc.models[k.slice(7)] || 0) + v; } else doc[k] = (doc[k] || 0) + v;
      }
      docs.set(filter._id, doc);
    },
  };
  const store = createUsageStore(collection);
  const at = new Date('2026-12-20T23:30:00Z');
  const r = { ...usageRecord({ app: 'doit', usage: { user: 'u1', feature: 'assistant' }, workload: 'chat', model: 'claude-x.1', response: reply() }), at };
  await store(r);
  await store(r);
  const doc = docs.get(`u1:assistant:${londonDay(at)}`);
  assert.equal(doc.calls, 2);
  assert.equal(doc.input, 2000);
  assert.equal(doc.webSearches, 4);
  assert.equal(doc.day, '2026-12-20');
  assert.deepEqual(doc.models, { 'claude-x_1': 2 });
});

test('the store needs a collection', () => {
  assert.throws(() => createUsageStore(null));
});

test('a cache read is priced at the model\'s own rate where it has one', () => {
  assert.ok(Math.abs(usageCost('claude-sonnet-5-6', { cacheRead: 1e6 }) - 0.1) < 1e-9);
  assert.ok(Math.abs(usageCost('claude-sonnet-4-6', { cacheRead: 1e6 }) - 0.3) < 1e-9);
});

test('a Haiku call over 100k prompt tokens is priced whole at the long rate', () => {
  const haiku = 'claude-haiku-5-5';
  assert.ok(Math.abs(usageCost(haiku, { input: 100000, output: 1000 }) - (100000 * 0.1 + 1000 * 0.5) / 1e6) < 1e-12);
  assert.ok(Math.abs(usageCost(haiku, { input: 90000, cacheRead: 20000, output: 1000 }) - (90000 * 0.5 + 20000 * 0.5 * 0.1 + 1000 * 2.5) / 1e6) < 1e-12);
});
