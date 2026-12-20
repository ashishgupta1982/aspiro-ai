import { textOf } from './call.js';

/** Sent with each tool result of a turn whose text was kept for the reply. */
export const ALREADY_SHOWN = 'What you wrote with this call is already shown to them as the start of your reply: do not repeat or contradict it; add only what is missing, or nothing.';

/**
 * One turn of an app's AI chat: the question in, the answer out, with any tools
 * run in between. Calls go through the app's own `ask` (createAsk), so each one
 * uses the workload's model and effort from the admin page.
 *
 * What is generic here, and was learned in the apps' chats:
 *
 *   - Every tool_use gets a tool_result, and a tool that throws answers
 *     `{ error }` instead of ending the turn.
 *   - **A turn that only put things on screen ends there.** Tools named in
 *     `shownOnly` (cards, the person's own items, a button) have nothing to read
 *     back. When every call in a turn is one of them, none failed or asked to go
 *     on (`keepGoing`), no web search is still under way, and the turn wrote its
 *     answer beside them, that text is the reply. Asking again only ever added a
 *     closing line, at 1.5 to 2.5 seconds (Let's Do It, 2026-12-18). With
 *     `reply: false` (the caller shows the cards and no words) it ends there
 *     even with nothing written: the closing call would only write an intro
 *     nobody sees.
 *   - **What it wrote beside a call can be kept** (`keepTextWith`): it often
 *     answers there and then adds only a closing line. Kept text starts the
 *     reply; the last turn's text follows. It is kept whatever the call
 *     answered, failed or asking to go on included: the answer was written
 *     either way (Let's Do It, 2026-12-19: a card that could not show threw
 *     away a whole answer). Every result of that turn then tells the model
 *     (`ALREADY_SHOWN`), so it adds only what is missing.
 *
 * The app keeps its tools, their executors, the prompt and how the reply is
 * cleaned (citations, follow-ups): those are product, not plumbing.
 *
 * @param {object}   o
 * @param {Function} o.ask           the app's createAsk `ask`.
 * @param {string}   [o.workload='chat']
 * @param {string|Array} o.system
 * @param {Array}    o.messages      the conversation, as Claude takes it.
 * @param {Array}    [o.tools]       Anthropic tool definitions.
 * @param {Function} o.execute       async (name, input, { block, beside }) =>
 *   result. `beside` is what the turn wrote with the call. Return `undefined`
 *   for an unknown tool. A result with `keepGoing: true` always gets its next
 *   call (the key is not sent to Claude).
 * @param {string[]} [o.shownOnly]   tools that only put something on screen.
 * @param {string[]} [o.keepTextWith] tools whose turn's text is kept for the reply.
 * @param {boolean}  [o.reply=true]  false when the caller shows no words: a
 *   turn that only showed things ends there, written or not.
 * @param {number}   [o.maxIterations=5]
 * @param {Function} [o.onProgress]  (step) => void: 'searching', or a tool's name.
 * @param {string}   [o.label='chat'] for the log.
 * @param {object}   [o.usage]   `{ user, feature }`, passed on to each `ask` for
 *   its usage record (usage.js).
 * @returns {Promise<{ text: string, response: object, toolsUsed: string[],
 *   iterations: number, calls: number, exhausted: boolean, endedOnShowing: boolean,
 *   usage: { input: number, output: number } }>} `text` is the reply, raw
 *   (citations and the follow-ups line still in it).
 */
export async function runChatTurn({
  ask,
  workload = 'chat',
  system,
  messages,
  tools = [],
  execute,
  shownOnly = [],
  keepTextWith = [],
  reply = true,
  maxIterations = 5,
  onProgress,
  label = 'chat',
  usage: usageFor,
} = {}) {
  if (typeof ask !== 'function') throw new Error('[aspiro-ai] runChatTurn needs the app\'s ask');
  if (typeof execute !== 'function') throw new Error('[aspiro-ai] runChatTurn needs an execute function');

  const shown = new Set(shownOnly);
  const keepText = new Set(keepTextWith);
  const working = [...messages];
  const toolsUsed = [];
  const said = [];
  const usage = { input: 0, output: 0 };
  const progress = (step) => { try { onProgress?.(step); } catch { /* a status line never breaks a turn */ } };

  let callCount = 0;
  const send = async () => {
    callCount += 1;
    const n = callCount;
    const response = await ask({ workload, system, tools, messages: working, ...(usageFor ? { usage: usageFor } : {}) });
    usage.input += response.usage?.input_tokens || 0;
    usage.output += response.usage?.output_tokens || 0;
    console.log(`[${label}] call ${n}: stop=${response.stop_reason} | types=${response.content.map((b) => b.type).join(',')} | in=${response.usage?.input_tokens} out=${response.usage?.output_tokens}`);
    return response;
  };

  let response = await send();
  let iterations = 0;
  let exhausted = false;
  let endedOnShowing = false;

  while (response.stop_reason === 'tool_use') {
    if (iterations >= maxIterations) { exhausted = true; break; }
    const calls = response.content.filter((b) => b.type === 'tool_use');
    // Only server tools (web search), which resolve without us.
    if (!calls.length) break;
    iterations++;
    const serverCalls = response.content.filter((b) => b.type === 'server_tool_use').length;
    const serverResults = response.content.filter((b) => b.type === 'web_search_tool_result').length;
    if (serverCalls) progress('searching');

    const beside = textOf(response).trim();
    let onlyShown = true;
    // What it wrote beside a call kept for the reply starts it, whatever the call answers.
    const keptBeside = Boolean(beside) && calls.some((b) => keepText.has(b.name));
    if (keptBeside) said.push(beside);
    const results = [];
    for (const block of calls) {
      toolsUsed.push(block.name);
      progress(block.name);
      let result;
      try {
        result = await execute(block.name, block.input || {}, { block, beside });
        if (result === undefined) result = { error: `Unknown tool: ${block.name}` };
      } catch (err) {
        console.error(`[${label}] tool ${block.name} failed:`, err.message);
        result = { error: err.message };
      }
      const failed = Boolean(result && typeof result === 'object' && result.error);
      const goOn = Boolean(result && typeof result === 'object' && result.keepGoing);
      if (!shown.has(block.name) || failed || goOn) onlyShown = false;
      let sent = result;
      if (goOn) {
        const { keepGoing, ...rest } = result;
        sent = rest;
      }
      if (keptBeside) sent = sent && typeof sent === 'object' ? { ...sent, alreadyShown: ALREADY_SHOWN } : { result: sent, alreadyShown: ALREADY_SHOWN };
      results.push({ type: 'tool_result', tool_use_id: block.id, content: JSON.stringify(sent) });
    }

    if (onlyShown && (beside || !reply) && serverCalls <= serverResults) {
      // This turn's text is the reply; it may already be kept above.
      if (said[said.length - 1] === beside) said.pop();
      endedOnShowing = true;
      console.log(`[${label}] ended after showing: no closing call`);
      break;
    }

    working.push({ role: 'assistant', content: response.content });
    working.push({ role: 'user', content: results });
    response = await send();
  }

  const searched = [...working.flatMap((m) => (Array.isArray(m.content) ? m.content : [])), ...response.content]
    .some((b) => b.type === 'server_tool_use' || b.type === 'web_search_tool_use');
  if (searched && !toolsUsed.includes('web_search')) toolsUsed.push('web_search');

  const text = [...said, textOf(response)].filter((t) => t && t.trim()).join('\n\n');
  console.log(`[${label}] turn: calls=${callCount} | in=${usage.input} out=${usage.output} | ${endedOnShowing ? 'ended on showing' : exhausted ? 'exhausted' : `stop=${response.stop_reason}`}`);
  return { text, response, toolsUsed, iterations, calls: callCount, exhausted, endedOnShowing, usage };
}
