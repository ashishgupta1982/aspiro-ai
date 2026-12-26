/**
 * The suite's model registry.
 *
 * This is the file that exists so a model id lives in ONE place. Before it,
 * 113 hardcoded ids were spread across 43 files, and when Anthropic retired
 * `claude-sonnet-4-20250514` every MoneyHub user who had selected it got a 404
 * until someone noticed and patched that app alone.
 *
 * Bumping the package version updates every app that installs it. That still
 * needs a redeploy per app — deliberately. A runtime fetch would propagate
 * instantly but adds a network dependency to every AI call, and the apps run on
 * Vercel while the only central service (Command Center) is loopback-only.
 */

/** Cost is USD per million tokens, checked against Anthropic's published
 * pricing. `cacheRead` is there when it is not the usual tenth of input. */
export const MODELS = {
  // The 5.5 and 5.6 generations and Fable 5.1 are registered, so an app can
  // offer them, but no tier points at them. A repoint reaches every
  // app that follows a tier on its next bump, and these are not drop-in for code
  // written against Haiku 4.5: they reject non-default `temperature`, `top_p`
  // and `top_k`, reject an assistant prefill, and think by default, so the first
  // content block can be `thinking` and thinking counts toward `max_tokens`.
  // Read text blocks by type, drop sampling params and set
  // `output_config.effort` (which Haiku 4.5 rejects) before selecting one.
  // Sonnet 5 already behaves this way.
  'claude-fable-5-1': {
    label: 'Fable 5.1',
    tier: 'deep',
    cost: { input: 10, output: 50 },
    contextWindow: 1000000,
  },
  'claude-opus-5-6': {
    label: 'Opus 5.6',
    tier: 'deep',
    cost: { input: 4, output: 20, cacheRead: 0.2 },
    contextWindow: 1000000,
  },
  'claude-sonnet-5-6': {
    label: 'Sonnet 5.6',
    tier: 'balanced',
    cost: { input: 2, output: 10, cacheRead: 0.1 },
    contextWindow: 1000000,
  },
  'claude-opus-5-5': {
    label: 'Opus 5.5',
    tier: 'deep',
    cost: { input: 4, output: 20, cacheRead: 0.2 },
    contextWindow: 1000000,
  },
  'claude-sonnet-5-5': {
    label: 'Sonnet 5.5',
    tier: 'balanced',
    cost: { input: 2, output: 10, cacheRead: 0.1 },
    contextWindow: 1000000,
  },
  // `over`: a call whose prompt passes 100k tokens is priced at these rates, whole.
  'claude-haiku-5-5': {
    label: 'Haiku 5.5',
    tier: 'fast',
    cost: { input: 0.1, output: 0.5, over: { tokens: 100000, input: 0.5, output: 2.5 } },
    contextWindow: 1000000,
  },
  'claude-opus-5': {
    label: 'Opus 5',
    tier: 'deep',
    cost: { input: 5, output: 25 },
    contextWindow: 1000000,
  },
  'claude-sonnet-5': {
    label: 'Sonnet 5',
    tier: 'balanced',
    cost: { input: 2, output: 10 },
    contextWindow: 1000000,
  },
  // The 4.x entries below are still served by Anthropic and stay VALID, so an
  // app or admin that deliberately pinned one keeps it. They are no longer the
  // tier defaults: Sonnet 5 is both cheaper ($2/$10 vs $3/$15) and more capable
  // than Sonnet 4.6, so there is no reason for a new call to land on 4.6.
  'claude-opus-4-8': {
    label: 'Opus 4.8',
    tier: 'deep',
    cost: { input: 5, output: 25 },
    contextWindow: 200000,
  },
  'claude-sonnet-4-6': {
    label: 'Sonnet 4.6',
    tier: 'balanced',
    cost: { input: 3, output: 15 },
    contextWindow: 200000,
  },
  'claude-haiku-4-5-20251001': {
    label: 'Haiku 4.5',
    tier: 'fast',
    cost: { input: 1, output: 5 },
    contextWindow: 200000,
  },
};

/**
 * Semantic tiers. Apps map their own task names onto these, so a model swap is
 * a change here rather than a sweep through eight repos.
 *
 * Note `fast` carries a date suffix and the others do not. That is not an
 * inconsistency to tidy: Haiku 4.5 genuinely ships as
 * `claude-haiku-4-5-20251001` and there is no bare `claude-haiku-4-5`, while
 * ids from 4.6 onward are bare and are rejected WITH a date suffix.
 */
export const TIERS = {
  fast: 'claude-haiku-4-5-20251001',
  balanced: 'claude-sonnet-5',
  deep: 'claude-opus-5',
};

/** Every id the suite is allowed to send, cheapest first. */
export const VALID_MODELS = Object.keys(MODELS).sort(
  (a, b) => MODELS[a].cost.input - MODELS[b].cost.input,
);

/**
 * Ids that were once written to a user record or an admin config and are no
 * longer valid. Kept forever — the whole point is that stored values heal on
 * read, so no data migration is ever needed.
 */
export const LEGACY_ALIASES = {
  'claude-sonnet-4-6-20250627': 'claude-sonnet-4-6',
  'claude-sonnet-4-20250514': 'claude-sonnet-4-6',
  'claude-3-5-sonnet-20241022': 'claude-sonnet-4-6',
  'claude-3-5-haiku-20241022': 'claude-haiku-4-5-20251001',
  'claude-opus-4-6': 'claude-opus-4-8',
};

// Deliberately NOT aliased: `claude-sonnet-4-6` -> `claude-sonnet-5` and
// `claude-opus-4-8` -> `claude-opus-5`. Both 4.x ids are still served, so they
// are not "no longer valid" — this map exists for ids that would 404, and using
// it to force a generation bump would silently override an admin who chose 4.6
// on purpose. Apps move forward by pointing their defaults at a TIER NAME
// ('balanced'/'deep'/'fast') rather than a literal id; a tier repoint here then
// reaches every app on the next release. An app that hardcodes an id opts out
// of that, which is the whole reason chessMaster was still running 4.6.


export function isValidModel(id) {
  return Object.prototype.hasOwnProperty.call(MODELS, id);
}

/**
 * Resolve whatever was stored into an id that is safe to send.
 *
 * Accepts a live id, a legacy alias, or a tier name. Anything unrecognised
 * falls back rather than throwing: a stale value in the database should degrade
 * to a working model, not break the feature.
 *
 * @param {string} stored
 * @param {string} [fallback] a model id or tier name; defaults to `balanced`.
 */
export function normalizeModel(stored, fallback = TIERS.balanced) {
  const resolvedFallback = TIERS[fallback] || (isValidModel(fallback) ? fallback : TIERS.balanced);
  if (!stored || typeof stored !== 'string') return resolvedFallback;
  if (TIERS[stored]) return TIERS[stored];
  const mapped = LEGACY_ALIASES[stored] || stored;
  return isValidModel(mapped) ? mapped : resolvedFallback;
}

/**
 * The models the apps offer today, one per tier, for an app that calls through
 * `createAsk` (src/server/ask.js): it works the same on each of these. Separate
 * from TIERS, which older call code follows and these are not drop-in for.
 */
export const CURRENT_MODELS = {
  fast: 'claude-haiku-5-5',
  balanced: 'claude-sonnet-5-6',
  deep: 'claude-opus-5-6',
};

const TIER_BLURBS = {
  fast: 'Fast & lightweight',
  balanced: 'Balanced (recommended)',
  deep: 'Most capable',
};

/**
 * An admin picker's rows for these ids: `[{ value, label }]`, in the order
 * given. The admin handler sends these as `options`; a page never builds its own.
 */
/**
 * How hard a model thinks before it answers (the API's `output_config.effort`),
 * lightest first. Only CURRENT_MODELS take it. More effort is slower and costs
 * more, since the thinking is paid for as output.
 */
export const EFFORTS = ['low', 'medium', 'high'];
const EFFORT_LABELS = {
  low: 'Low — fastest, least thinking',
  medium: 'Medium — the usual',
  high: 'High — slowest, most thinking',
};

/** The admin page's effort list: `[{ value, label }]`. */
export function effortChoices() {
  return EFFORTS.map((value) => ({ value, label: EFFORT_LABELS[value] }));
}

export function modelChoices(ids) {
  return ids.map((id) => ({ value: id, label: `${MODELS[id].label} — ${TIER_BLURBS[MODELS[id].tier]}` }));
}

/**
 * As `normalizeModel`, but always one of CURRENT_MODELS: whatever was stored
 * reads as the current model of the same tier, so no stored choice needs changing.
 */
export function currentModel(stored, fallback) {
  return CURRENT_MODELS[MODELS[normalizeModel(stored, fallback)].tier];
}

/** USD per million tokens for a model id. Unknown ids price as `balanced`. */
export function modelCost(id) {
  return (MODELS[id] || MODELS[TIERS.balanced]).cost;
}

/**
 * Estimated USD for a completed call. An equivalent-cost figure at public API
 * rates, same basis as ccusage — useful as a spend gauge, not an invoice.
 */
export function estimateCost(id, inputTokens = 0, outputTokens = 0) {
  const cost = modelCost(id);
  return (inputTokens * cost.input + outputTokens * cost.output) / 1_000_000;
}
