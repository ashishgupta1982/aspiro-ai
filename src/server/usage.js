/**
 * What each Claude call used, per person and feature (2026-12-20, Ash: to see
 * how usage scales and where a paid tier may be needed). `createAsk` makes a
 * record after every call that came back, cut off or declined included, as
 * those cost tokens too, and hands it to the app's `onUsage`. The app keeps
 * a total per person, feature and day with `createUsageStore`.
 *
 * Numbers only: never what anyone asked or was told.
 */
import { modelCost } from '../models.js';

// Prompt caching's prices, as a share of the model's input price (a model whose
// reads cost something else has `cost.cacheRead`), and a web search's, in USD (Anthropic's public prices).
const CACHE_READ = 0.1;
const CACHE_WRITE = 1.25;
const WEB_SEARCH = 0.01;

/** Today in London, 'YYYY-MM-DD': a day as the apps' people live it. */
export const londonDay = (at = new Date()) => at.toLocaleDateString('en-CA', { timeZone: 'Europe/London' });

/**
 * Estimated USD for one call's usage: input, output, cache reads and writes,
 * and web searches, at public prices. A gauge, not an invoice.
 */
export function usageCost(model, { input = 0, output = 0, cacheRead = 0, cacheWrite = 0, webSearches = 0 } = {}) {
  const base = modelCost(model);
  // A model with a long-prompt rate prices the whole call at it once the prompt passes its line.
  const cost = base.over && input + cacheRead + cacheWrite > base.over.tokens ? base.over : base;
  const tokens = input * cost.input + output * cost.output
    + cacheRead * (cost.cacheRead ?? cost.input * CACHE_READ) + cacheWrite * cost.input * CACHE_WRITE;
  return tokens / 1_000_000 + webSearches * WEB_SEARCH;
}

/**
 * One call's record. `usage` is what the call site said: `{ user, feature }`.
 * A call with no person (a scheduled job, an admin tool) has `user: ''`.
 */
export function usageRecord({ app = '', usage = {}, workload = '', model, response, at = new Date() }) {
  const u = response?.usage || {};
  const counts = {
    input: u.input_tokens || 0,
    output: u.output_tokens || 0,
    cacheRead: u.cache_read_input_tokens || 0,
    cacheWrite: u.cache_creation_input_tokens || 0,
    webSearches: u.server_tool_use?.web_search_requests || 0,
  };
  return {
    app: String(app || ''),
    user: usage.user ? String(usage.user) : '',
    feature: String(usage.feature || workload || 'other'),
    workload: String(workload || ''),
    model: String(model || response?.model || ''),
    ...counts,
    costUsd: usageCost(model || response?.model, counts),
    at,
  };
}

/**
 * Keeps a running total per person, feature and London day in a MongoDB
 * collection (the driver's, or a Mongoose model's `.collection`): one
 * document a day, `_id` "user:feature:day", added to by every call. Returns
 * the function to pass as `createAsk`'s `onUsage`.
 *
 *   { _id, app, user, feature, day, calls, input, output, cacheRead,
 *     cacheWrite, webSearches, costUsd, models: { modelId: calls } }
 */
export function createUsageStore(collection) {
  if (!collection || typeof collection.updateOne !== 'function') {
    throw new Error('[aspiro-ai] createUsageStore needs a MongoDB collection');
  }
  return async function store(record) {
    const day = londonDay(record.at);
    // A model id with a dot would read as a nested path.
    const modelKey = String(record.model || 'unknown').replace(/\./g, '_');
    await collection.updateOne(
      { _id: `${record.user}:${record.feature}:${day}` },
      {
        $inc: {
          calls: 1,
          input: record.input,
          output: record.output,
          cacheRead: record.cacheRead,
          cacheWrite: record.cacheWrite,
          webSearches: record.webSearches,
          costUsd: record.costUsd,
          [`models.${modelKey}`]: 1,
        },
        $setOnInsert: { app: record.app, user: record.user, feature: record.feature, day },
      },
      { upsert: true },
    );
  };
}
