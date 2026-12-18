import test from 'node:test';
import assert from 'node:assert/strict';
import { createModelResolver, createAdminModelsHandler } from '../src/server/modelConfig.js';
import { TIERS, CURRENT_MODELS } from '../src/index.js';

const DEFAULTS = { chat: 'claude-sonnet-4-6', parsing: 'claude-haiku-4-5-20251001' };
// An app on older call code offers the 4.x models.
const CHOICES = ['claude-haiku-4-5-20251001', 'claude-sonnet-4-6', 'claude-opus-4-8'];

function fakeRes() {
  return {
    statusCode: null,
    body: null,
    headers: {},
    headersSent: false,
    writableEnded: false,
    setHeader(k, v) { this.headers[k] = v; },
    status(code) { this.statusCode = code; return this; },
    json(payload) { this.body = payload; this.headersSent = true; return this; },
  };
}

test('falls back to defaults when nothing is stored', async () => {
  const r = createModelResolver({ defaults: DEFAULTS, choices: CHOICES, loadConfig: async () => null });
  assert.equal(await r.getModel('chat'), DEFAULTS.chat);
  assert.deepEqual(await r.getModels(), DEFAULTS);
});

test('stored config wins over defaults', async () => {
  const r = createModelResolver({
    defaults: DEFAULTS, choices: CHOICES,
    loadConfig: async () => ({ chat: 'claude-opus-4-8' }),
  });
  assert.equal(await r.getModel('chat'), 'claude-opus-4-8');
  assert.equal(await r.getModel('parsing'), DEFAULTS.parsing);
});

test('a retired stored id heals on read', async () => {
  // No data migration needed — this is the whole point.
  const r = createModelResolver({
    defaults: DEFAULTS, choices: CHOICES,
    loadConfig: async () => ({ chat: 'claude-sonnet-4-20250514' }),
  });
  assert.equal(await r.getModel('chat'), 'claude-sonnet-4-6');
});

test('an unknown task falls back rather than returning undefined', async () => {
  const r = createModelResolver({ defaults: DEFAULTS, choices: CHOICES, loadConfig: async () => ({}) });
  assert.equal(await r.getModel('nope'), DEFAULTS.chat);
});

test('caches for the TTL and invalidates on demand', async () => {
  let loads = 0;
  let value = 'claude-sonnet-4-6';
  const r = createModelResolver({
    defaults: DEFAULTS, choices: CHOICES,
    loadConfig: async () => { loads++; return { chat: value }; },
  });

  await r.getModel('chat');
  await r.getModel('chat');
  assert.equal(loads, 1, 'second read should hit the cache');

  value = 'claude-opus-4-8';
  assert.equal(await r.getModel('chat'), 'claude-sonnet-4-6', 'still cached');

  r.invalidate();
  assert.equal(await r.getModel('chat'), 'claude-opus-4-8');
  assert.equal(loads, 2);
});

test('a load failure serves defaults instead of throwing', async () => {
  const r = createModelResolver({
    defaults: DEFAULTS, choices: CHOICES,
    loadConfig: async () => { throw new Error('mongo down'); },
  });
  assert.equal(await r.getModel('chat'), DEFAULTS.chat);
});

test('setModels writes and drops the cache', async () => {
  const store = {};
  const r = createModelResolver({
    defaults: DEFAULTS, choices: CHOICES,
    loadConfig: async () => ({ ...store }),
    saveConfig: async (partial) => Object.assign(store, partial),
  });

  await r.getModels();
  await r.setModels({ chat: 'claude-opus-4-8' });
  assert.equal(await r.getModel('chat'), 'claude-opus-4-8');
});

test('setModels without saveConfig is a clear error', async () => {
  const r = createModelResolver({ defaults: DEFAULTS, choices: CHOICES, loadConfig: async () => ({}) });
  await assert.rejects(() => r.setModels({ chat: 'claude-opus-4-8' }), /saveConfig/);
});

test('a default that is not one of the choices is refused at start', () => {
  assert.throws(
    () => createModelResolver({ defaults: DEFAULTS, loadConfig: async () => ({}) }),
    /not one of the choices/,
  );
});

test('choices default to the current models', () => {
  const r = createModelResolver({ defaults: { chat: CURRENT_MODELS.balanced }, loadConfig: async () => ({}) });
  assert.deepEqual(r.choices, Object.values(CURRENT_MODELS));
});

// --- admin handler -------------------------------------------------------

function adminSetup() {
  const store = {};
  const resolver = createModelResolver({
    defaults: DEFAULTS,
    choices: CHOICES,
    loadConfig: async () => ({ ...store }),
    saveConfig: async (partial) => Object.assign(store, partial),
  });
  const handler = createAdminModelsHandler({
    resolver,
    requireAdmin: async () => ({ id: 'admin' }),
  });
  return { store, resolver, handler };
}

test('GET answers models, efforts and their options, and nothing else', async () => {
  const { handler } = adminSetup();
  const res = fakeRes();
  await handler({ method: 'GET' }, res);

  assert.equal(res.statusCode, 200);
  assert.deepEqual(Object.keys(res.body).sort(), ['effortOptions', 'efforts', 'models', 'options']);
  assert.deepEqual(res.body.models, DEFAULTS);
  assert.deepEqual(res.body.efforts, { chat: 'medium', parsing: 'medium' });
  assert.deepEqual(res.body.effortOptions.map((o) => o.value), ['low', 'medium', 'high']);
  assert.deepEqual(res.body.options.map((o) => o.value), CHOICES);
  assert.equal(res.body.options[1].label, 'Sonnet 4.6 — Balanced (recommended)');
});

test('PUT saves the choices sent and answers what is stored', async () => {
  const { handler, store } = adminSetup();
  const res = fakeRes();
  await handler({ method: 'PUT', body: { chat: 'claude-opus-4-8' } }, res);

  assert.equal(res.statusCode, 200);
  assert.equal(store.chat, 'claude-opus-4-8');
  assert.equal(res.body.models.chat, 'claude-opus-4-8');
});

test('PUT sending back the GET reply is refused, not saved', async () => {
  // The bug this shape exists to stop: a page that sent the whole reply back
  // saved the stale copy inside it and said "Saved."
  const { handler, store } = adminSetup();
  const get = fakeRes();
  await handler({ method: 'GET' }, get);
  const res = fakeRes();
  await handler({ method: 'PUT', body: { ...get.body, chat: 'claude-opus-4-8' } }, res);
  assert.equal(res.statusCode, 400);
  assert.match(res.body.error, /Unknown setting/);
  assert.deepEqual(store, {});
});

test('PUT refuses the old { aiModels } wrapper', async () => {
  const { handler, store } = adminSetup();
  const res = fakeRes();
  await handler({ method: 'PUT', body: { aiModels: { parsing: 'claude-opus-4-8' } } }, res);
  assert.equal(res.statusCode, 400);
  assert.deepEqual(store, {});
});

test('PUT refuses a model the app does not offer, even a real one', async () => {
  const { handler, store } = adminSetup();
  for (const chat of ['claude-cheap-and-fake', CURRENT_MODELS.balanced]) {
    const res = fakeRes();
    await handler({ method: 'PUT', body: { chat } }, res);
    assert.equal(res.statusCode, 400, chat);
  }
  assert.deepEqual(store, {}, 'nothing should have been written');
});

test('PUT with nothing in it is refused', async () => {
  const { handler } = adminSetup();
  for (const body of [undefined, {}, []]) {
    const res = fakeRes();
    await handler({ method: 'PUT', body }, res);
    assert.equal(res.statusCode, 400);
  }
});

test('a denied admin gets no data and no write', async () => {
  const resolver = createModelResolver({ defaults: DEFAULTS, choices: CHOICES, loadConfig: async () => ({}) });
  const handler = createAdminModelsHandler({
    resolver,
    requireAdmin: async (req, res) => {
      res.status(401).json({ error: 'Unauthorized' });
      return null;
    },
  });
  const res = fakeRes();
  await handler({ method: 'PUT', body: { chat: 'claude-opus-4-8' } }, res);
  assert.equal(res.statusCode, 401, 'the resolver must not overwrite a 401 with 403');
});

test('unsupported methods get 405 and an Allow header', async () => {
  const { handler } = adminSetup();
  const res = fakeRes();
  await handler({ method: 'DELETE' }, res);
  assert.equal(res.statusCode, 405);
  assert.deepEqual(res.headers.Allow, ['GET', 'PUT']);
});

test('efforts fall back to effortDefaults, then medium; a saved one wins', async () => {
  const store = {};
  const r = createModelResolver({
    defaults: DEFAULTS, choices: CHOICES, effortDefaults: { chat: 'low' },
    loadConfig: async () => ({ ...store }),
    saveConfig: async (partial) => Object.assign(store, partial),
  });
  assert.deepEqual(await r.getEfforts(), { chat: 'low', parsing: 'medium' });
  await r.setEfforts({ parsing: 'high' });
  assert.deepEqual(store.efforts, { chat: 'low', parsing: 'high' });
  assert.deepEqual(await r.getEfforts(), { chat: 'low', parsing: 'high' });
});

test('a stored effort no longer offered reads as the default', async () => {
  const r = createModelResolver({
    defaults: DEFAULTS, choices: CHOICES,
    loadConfig: async () => ({ efforts: { chat: 'max', parsing: 'low' } }),
  });
  assert.deepEqual(await r.getEfforts(), { chat: 'medium', parsing: 'low' });
});

test('effortDefaults must name tasks and real efforts, and no task is called efforts', () => {
  const loadConfig = async () => null;
  assert.throws(() => createModelResolver({ defaults: DEFAULTS, choices: CHOICES, loadConfig, effortDefaults: { nope: 'low' } }), /not a task/);
  assert.throws(() => createModelResolver({ defaults: DEFAULTS, choices: CHOICES, loadConfig, effortDefaults: { chat: 'max' } }), /not one of/);
  assert.throws(() => createModelResolver({ defaults: { efforts: CHOICES[0] }, choices: CHOICES, loadConfig }), /cannot be called "efforts"/);
});

test('PUT saves efforts beside the models, keeping the others', async () => {
  const { handler, store } = adminSetup();
  const res = fakeRes();
  await handler({ method: 'PUT', body: { chat: 'claude-opus-4-8', efforts: { chat: 'low' } } }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(store.chat, 'claude-opus-4-8');
  assert.deepEqual(store.efforts, { chat: 'low', parsing: 'medium' });
  assert.deepEqual(res.body.efforts, { chat: 'low', parsing: 'medium' });
});

test('PUT refuses an effort that is not offered or a task that does not exist, writing nothing', async () => {
  for (const efforts of [{ chat: 'max' }, { nope: 'low' }, {}, ['low']]) {
    const { handler, store } = adminSetup();
    const res = fakeRes();
    await handler({ method: 'PUT', body: { efforts } }, res);
    assert.equal(res.statusCode, 400);
    assert.deepEqual(store, {});
  }
});
