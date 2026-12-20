import test from 'node:test';
import assert from 'node:assert/strict';
import { shapeTurns, imageBlock, splitFollowUps, MAX_TURNS } from '../src/index.js';
import { runChatTurn, ALREADY_SHOWN } from '../src/server/chatTurn.js';

const text = (t) => ({ type: 'text', text: t });
const call = (name, input = {}, id = name) => ({ type: 'tool_use', id, name, input });
const reply = (content, stop_reason = 'end_turn') => ({ stop_reason, content, usage: { input_tokens: 100, output_tokens: 10 } });

/** An `ask` that answers from a script, one response per call, keeping what it was sent. */
function scripted(...responses) {
  const sent = [];
  const ask = async (params) => {
    sent.push(JSON.parse(JSON.stringify(params)));
    const next = responses.shift();
    if (!next) throw new Error('asked more times than scripted');
    return next;
  };
  return { ask, sent };
}

test('shapeTurns keeps the last turns with words, starting and ending with a question', () => {
  const many = Array.from({ length: 30 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', text: `t${i}` }));
  const turns = shapeTurns([...many, { role: 'user', text: 'last?' }]);
  assert.equal(turns.length <= MAX_TURNS, true);
  assert.equal(turns[0].role, 'user');
  assert.equal(turns.at(-1).text, 'last?');
  assert.equal(shapeTurns([{ role: 'user', text: 'hi' }, { role: 'assistant', text: 'hello' }]), null);
  assert.equal(shapeTurns([{ role: 'user', text: '   ' }]), null);
  assert.deepEqual(shapeTurns([{ role: 'system', text: 'x' }, { role: 'user', text: 'q' }]), [{ role: 'user', text: 'q' }]);
});

test('imageBlock takes a photo data URL and refuses anything else', () => {
  assert.equal(imageBlock(''), null);
  assert.deepEqual(imageBlock('data:image/jpeg;base64,AAAA'), { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: 'AAAA' } });
  assert.throws(() => imageBlock('not a photo'), /could not be read/);
  assert.throws(() => imageBlock('data:image/tiff;base64,AAAA'), /not supported/);
  assert.throws(() => imageBlock('data:image/png;base64,AAAAAAAA', { maxBytes: 3 }), /too big/);
});

test('splitFollowUps takes the >> line off and cleans its pills', () => {
  const { text: said, followUps } = splitFollowUps('Here you go.\n>> **Cheaper** | Good for kids? | cheaper | Somewhere else | More | Even more');
  assert.equal(said, 'Here you go.');
  assert.deepEqual(followUps, ['Cheaper', 'Good for kids?', 'Somewhere else', 'More']);
  assert.deepEqual(splitFollowUps('No pills.'), { text: 'No pills.', followUps: [] });
});

test('a plain answer is one call', async () => {
  const { ask, sent } = scripted(reply([text('Hello.')]));
  const out = await runChatTurn({ ask, system: 's', messages: [{ role: 'user', content: 'hi' }], execute: async () => ({}) });
  assert.equal(out.text, 'Hello.');
  assert.equal(out.calls, 1);
  assert.equal(sent[0].workload, 'chat');
});

test('a tool is run and its result read back', async () => {
  const { ask, sent } = scripted(
    reply([text('Let me look.'), call('search', { q: 'x' })], 'tool_use'),
    reply([text('Found two.')]),
  );
  const seen = [];
  const out = await runChatTurn({
    ask, system: 's', messages: [], execute: async (name, input) => { seen.push([name, input]); return { found: 2 }; },
  });
  assert.deepEqual(seen, [['search', { q: 'x' }]]);
  assert.equal(out.text, 'Found two.');
  assert.equal(out.calls, 2);
  assert.deepEqual(JSON.parse(sent[1].messages.at(-1).content[0].content), { found: 2 });
});

test('a turn that only showed things, with its answer written, ends there', async () => {
  const { ask } = scripted(reply([text('Here are three ideas.'), call('cards', { ideas: [1, 2, 3] })], 'tool_use'));
  const out = await runChatTurn({ ask, system: 's', messages: [], shownOnly: ['cards'], execute: async () => ({ shown: 3 }) });
  assert.equal(out.text, 'Here are three ideas.');
  assert.equal(out.calls, 1);
  assert.equal(out.endedOnShowing, true);
});

test('a shown-only turn still goes on when a call failed, asked to, wrote nothing, or ran with another tool', async () => {
  const cases = [
    { execute: async () => ({ error: 'none of those ids' }), content: [text('Here.'), call('cards')] },
    { execute: async () => ({ shown: 0, keepGoing: true }), content: [text('Here.'), call('cards')] },
    { execute: async () => ({ shown: 1 }), content: [call('cards')] },
    { execute: async () => ({ shown: 1 }), content: [text('Here.'), call('cards', {}, 'a'), call('search', {}, 'b')] },
  ];
  for (const c of cases) {
    const { ask, sent } = scripted(reply(c.content, 'tool_use'), reply([text('Done.')]));
    const out = await runChatTurn({ ask, system: 's', messages: [], shownOnly: ['cards'], execute: c.execute });
    assert.equal(out.calls, 2);
    assert.equal(out.endedOnShowing, false);
    // keepGoing is for the loop, never sent to Claude
    assert.equal(sent[1].messages.at(-1).content.some((r) => r.content.includes('keepGoing')), false);
  }
});

test('a web search still under way gets its next call', async () => {
  const { ask } = scripted(
    reply([text('Looking.'), { type: 'server_tool_use', id: 's1', name: 'web_search' }, call('cards')], 'tool_use'),
    reply([text('Here.')]),
  );
  const out = await runChatTurn({ ask, system: 's', messages: [], shownOnly: ['cards'], execute: async () => ({ shown: 1 }) });
  assert.equal(out.calls, 2);
  assert.ok(out.toolsUsed.includes('web_search'));
});

test('text kept beside a call starts the reply, once', async () => {
  const { ask } = scripted(
    reply([text('Saturday you have the zoo.'), call('items')], 'tool_use'),
    reply([text('Enjoy it.')]),
  );
  const out = await runChatTurn({
    ask, system: 's', messages: [], keepTextWith: ['items'], execute: async () => ({ shown: ['Zoo'], keepGoing: true }),
  });
  assert.equal(out.text, 'Saturday you have the zoo.\n\nEnjoy it.');

  const again = scripted(reply([text('Saturday you have the zoo.'), call('items')], 'tool_use'));
  const ended = await runChatTurn({
    ask: again.ask, system: 's', messages: [], keepTextWith: ['items'], shownOnly: ['items'], execute: async () => ({ shown: ['Zoo'] }),
  });
  assert.equal(ended.text, 'Saturday you have the zoo.');
});

test('text beside a call that failed is kept, and the model is told it is shown', async () => {
  const { ask, sent } = scripted(
    reply([text('Yes, from about 8 it suits children.'), call('items')], 'tool_use'),
    reply([text('It is already on your list.')]),
  );
  const out = await runChatTurn({
    ask, system: 's', messages: [], keepTextWith: ['items'], shownOnly: ['items'],
    execute: async () => ({ error: 'None of those ids is on their list.' }),
  });
  assert.equal(out.text, 'Yes, from about 8 it suits children.\n\nIt is already on your list.');
  const back = JSON.parse(sent[1].messages.at(-1).content[0].content);
  assert.equal(back.error, 'None of those ids is on their list.');
  assert.equal(back.alreadyShown, ALREADY_SHOWN);
});

test('text beside a look-up only is not kept', async () => {
  const { ask } = scripted(
    reply([text('Let me check.'), call('search')], 'tool_use'),
    reply([text('Here it is.')]),
  );
  const out = await runChatTurn({ ask, system: 's', messages: [], keepTextWith: ['items'], execute: async () => ({ found: 1 }) });
  assert.equal(out.text, 'Here it is.');
});

test('a tool that throws answers with its error, and the turn goes on', async () => {
  const { ask, sent } = scripted(reply([call('search')], 'tool_use'), reply([text('Sorry.')]));
  const out = await runChatTurn({ ask, system: 's', messages: [], execute: async () => { throw new Error('db down'); } });
  assert.equal(out.text, 'Sorry.');
  assert.deepEqual(JSON.parse(sent[1].messages.at(-1).content[0].content), { error: 'db down' });
});

test('the loop stops at maxIterations', async () => {
  const loop = () => reply([call('search')], 'tool_use');
  const { ask } = scripted(loop(), loop(), loop());
  const out = await runChatTurn({ ask, system: 's', messages: [], maxIterations: 2, execute: async () => ({}) });
  assert.equal(out.exhausted, true);
  assert.equal(out.calls, 3);
});

test('reply: false ends a shown-only turn even with nothing written', async () => {
  const { ask } = scripted(reply([call('cards', { ideas: [1, 2] })], 'tool_use'));
  const out = await runChatTurn({ ask, system: 's', messages: [], shownOnly: ['cards'], reply: false, execute: async () => ({ shown: 2 }) });
  assert.equal(out.calls, 1);
  assert.equal(out.endedOnShowing, true);
  assert.equal(out.text, '');
});

test('reply: false still goes on when the cards asked to', async () => {
  const { ask } = scripted(reply([call('cards')], 'tool_use'), reply([text('Done.')]));
  const out = await runChatTurn({ ask, system: 's', messages: [], shownOnly: ['cards'], reply: false, execute: async () => ({ shown: 0, keepGoing: true }) });
  assert.equal(out.calls, 2);
});
