import test from 'node:test';
import assert from 'node:assert/strict';
import { readConversation, saveConversation, patchMessage, askError, DEFAULT_LABELS } from '../src/chat/conversation.js';
import { keepsOpen } from '../src/chat/guard.js';

function memory() {
  const data = {};
  return { getItem: (k) => (k in data ? data[k] : null), setItem: (k, v) => { data[k] = v; }, data };
}

test('the conversation is kept on the device, its last 30, a photo only as a mark', () => {
  const storage = memory();
  const many = Array.from({ length: 40 }, (_, i) => ({ role: 'user', text: `q${i}`, photo: i === 39 ? 'data:image/jpeg;base64,AAAA' : undefined }));
  saveConversation('k', many, { storage });
  const back = readConversation('k', storage);
  assert.equal(back.length, 30);
  assert.equal(back[0].text, 'q10');
  assert.equal(back.at(-1).photo, true);
});

test('nothing kept, rubbish kept, or no key reads as an empty conversation', () => {
  const storage = memory();
  assert.deepEqual(readConversation('none', storage), []);
  storage.setItem('bad', '{not json');
  assert.deepEqual(readConversation('bad', storage), []);
  storage.setItem('obj', '{"a":1}');
  assert.deepEqual(readConversation('obj', storage), []);
  assert.deepEqual(readConversation(null, storage), []);
});

test('a blocked store does not break the chat', () => {
  const storage = { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('full'); } };
  assert.deepEqual(readConversation('k', storage), []);
  assert.doesNotThrow(() => saveConversation('k', [{ role: 'user', text: 'x' }], { storage }));
});

test('patchMessage changes one message, by object or function', () => {
  const ms = [{ text: 'a' }, { text: 'b', n: 1 }];
  assert.deepEqual(patchMessage(ms, 1, { n: 2 }), [{ text: 'a' }, { text: 'b', n: 2 }]);
  assert.deepEqual(patchMessage(ms, 1, (m) => ({ n: m.n + 5 })), [{ text: 'a' }, { text: 'b', n: 6 }]);
  assert.equal(ms[1].n, 1);
});

test('a question that did not get through says why', () => {
  assert.equal(askError(new TypeError('Load failed')), DEFAULT_LABELS.cantReach);
  assert.equal(askError(new TypeError('Load failed'), { left: true }), DEFAULT_LABELS.leftBeforeAnswer);
  assert.equal(askError(new Error('Too many questions')), 'Too many questions');
  assert.equal(askError({}), DEFAULT_LABELS.generic);
  assert.equal(askError(new TypeError('x'), { labels: { ...DEFAULT_LABELS, cantReach: 'No signal' } }), 'No signal');
});

test('a tap in the chat, or on something gone from the page, keeps a modal open', () => {
  const inside = { isConnected: true, closest: (sel) => (sel === '[data-keep-open]' ? {} : null) };
  const outside = { isConnected: true, closest: () => null };
  const gone = { isConnected: false, closest: () => null };
  assert.equal(keepsOpen({ target: inside }), true);
  assert.equal(keepsOpen({ target: outside }), false);
  assert.equal(keepsOpen({ target: gone }), true);
});
