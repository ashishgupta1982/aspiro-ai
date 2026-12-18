import test from 'node:test';
import assert from 'node:assert/strict';
import { loadModelSettings, saveModelSettings, saveEffortSettings } from '../src/index.js';

function stubFetch(status, body) {
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url, init });
    return { ok: status < 400, status, json: async () => body };
  };
  return calls;
}

const REPLY = {
  models: { chat: 'claude-sonnet-5-5' },
  options: [{ value: 'claude-sonnet-5-5', label: 'x' }],
  efforts: { chat: 'low' },
  effortOptions: [{ value: 'low', label: 'y' }],
};

test('loadModelSettings reads the default route and answers models and efforts with their options', async () => {
  const calls = stubFetch(200, REPLY);
  assert.deepEqual(await loadModelSettings(), REPLY);
  assert.equal(calls[0].url, '/api/admin/ai-models');
});

test('saveModelSettings sends only the map it is given, to the route given', async () => {
  const calls = stubFetch(200, REPLY);
  await saveModelSettings({ chat: 'claude-opus-5-5' }, '/api/admin/super/ai-models');
  assert.equal(calls[0].url, '/api/admin/super/ai-models');
  assert.equal(calls[0].init.method, 'PUT');
  assert.deepEqual(JSON.parse(calls[0].init.body), { chat: 'claude-opus-5-5' });
});

test('saveEffortSettings sends the efforts under `efforts`', async () => {
  const calls = stubFetch(200, REPLY);
  assert.deepEqual(await saveEffortSettings({ chat: 'low' }), REPLY);
  assert.equal(calls[0].init.method, 'PUT');
  assert.deepEqual(JSON.parse(calls[0].init.body), { efforts: { chat: 'low' } });
});

test('a refused request throws the server message', async () => {
  stubFetch(400, { error: 'Unknown setting: aiModels' });
  await assert.rejects(() => saveModelSettings({ aiModels: {} }), /Unknown setting: aiModels/);
});
