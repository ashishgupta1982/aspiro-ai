import { getClient } from './client.js';
import { textOf } from './call.js';

/**
 * Every call an app makes to Claude, in two functions that work the same on
 * every model in CURRENT_MODELS (src/models.js):
 *
 *   ask         a written answer, or a turn of a tool loop
 *   askForData  an answer in a fixed shape, for the app to use
 *
 * Both name a workload, never a model, so no call site knows which it got.
 * The shape is the API's structured outputs. A forced tool call is not used:
 * some of these models refuse one.
 */

// The thinking counts towards this as well as the answer, so it is generous.
// Only what is used is paid for.
const MAX_TOKENS = 16000;

const MESSAGES = {
  AI_DECLINED: 'The AI couldn’t help with that one. Try different words.',
  AI_CUT_OFF: 'That answer was too long to finish. Try asking for less at once.',
  AI_BUSY: 'The AI is busy just now. Try again in a minute.',
};

/** A call that gave nothing to use. `code` says why; `debug` is for the log. */
export class AiError extends Error {
  constructor(code, message, debug) {
    super(message);
    this.name = 'AiError';
    this.code = code;
    this.debug = debug;
  }
}

/** What to tell the person about a failed call, or `fallback` when the reason wouldn't help them. */
export const aiErrorMessage = (err, fallback) => MESSAGES[err?.code] || fallback;

// The API wants every object closed, and takes no limits on a list's length
// (say those in the description).
function closed(schema) {
  if (Array.isArray(schema)) return schema.map(closed);
  if (!schema || typeof schema !== 'object') return schema;
  const { minItems, maxItems, ...rest } = schema;
  const out = Object.fromEntries(Object.entries(rest).map(([k, v]) => [k, k === 'properties'
    ? Object.fromEntries(Object.entries(v).map(([name, s]) => [name, closed(s)]))
    : closed(v)]));
  return out.type === 'object' ? { ...out, additionalProperties: false } : out;
}

/**
 * @param {object}   o
 * @param {Function} o.getModels  async () => ({ workload: modelId }), a resolver's
 *   `getModels`. Only CURRENT_MODELS ids: older ones reject the effort setting.
 * @param {Function} [o.getEfforts] async () => ({ workload: effort }), a resolver's
 *   `getEfforts`: each workload thinks as hard as its admin setting says.
 * @param {string}   [o.effort='medium']  the effort for a workload `getEfforts`
 *   does not name, or when there is no `getEfforts`.
 * @param {object}   [o.client]           override the singleton (tests).
 * @returns {{ ask: Function, askForData: Function }}
 */
export function createAsk({ getModels, getEfforts, effort: usualEffort = 'medium', client } = {}) {
  if (typeof getModels !== 'function') throw new Error('[aspiro-ai] createAsk needs a getModels function');

  /**
   * One call. Takes what `messages.create` takes, with `workload` in place of
   * `model`, and `effort` only to override the workload's own. Throws an AiError when the model declines, or runs out of room
   * part-way, so half an answer is never used as a whole one.
   *
   * `onText`, if given, is called with each piece of the answer as it is
   * written. The whole response is still returned at the end.
   */
  async function ask({ workload, effort: asked, output_config: output, onText, ...request }) {
    const model = (await getModels())[workload];
    if (!model) throw new Error(`[aspiro-ai] no model for the workload "${workload}"`);
    // A call's own effort, else the workload's setting, else the usual.
    const effort = asked || (getEfforts && (await getEfforts())[workload]) || usualEffort;
    const { messages } = client || getClient();
    const params = { max_tokens: MAX_TOKENS, ...request, model, output_config: { effort, ...output } };

    let response;
    try {
      response = onText
        ? await messages.stream(params).on('text', (piece) => onText(piece)).finalMessage()
        : await messages.create(params);
    } catch (err) {
      const busy = err?.status === 429 || err?.status === 529;
      throw new AiError(busy ? 'AI_BUSY' : `ANTHROPIC_${err?.status || 'ERROR'}`, err?.message || 'Anthropic API request failed', {
        model,
        status: err?.status,
        type: err?.error?.error?.type || err?.name,
        request_id: err?.request_id,
      });
    }

    const debug = { model, stop_reason: response.stop_reason, usage: response.usage };
    if (response.stop_reason === 'refusal') {
      throw new AiError('AI_DECLINED', 'The model declined this request', { ...debug, category: response.stop_details?.category });
    }
    if (response.stop_reason === 'max_tokens') throw new AiError('AI_CUT_OFF', 'The answer was cut off at max_tokens', debug);
    return response;
  }

  /**
   * An answer that always fits `shape`, a JSON schema (an object at the top).
   * Takes what `ask` takes. `response` is there for the token count and for
   * what a web search found. With `onText`, the pieces are the JSON as it is
   * written, required properties first, in the shape's order.
   *
   * @returns {Promise<{ data: object, response: object }>}
   */
  async function askForData({ shape, ...request }) {
    const response = await ask({ ...request, output_config: { format: { type: 'json_schema', schema: closed(shape) } } });
    // Anything it says before a web search is not part of the answer.
    const other = response.content.findLastIndex((b) => b.type !== 'text');
    try {
      return { data: JSON.parse(textOf({ content: response.content.slice(other + 1) })), response };
    } catch (err) {
      throw new AiError('AI_BAD_DATA', `The answer did not fit its shape: ${err.message}`, { model: response.model, stop_reason: response.stop_reason });
    }
  }

  return { ask, askForData };
}
