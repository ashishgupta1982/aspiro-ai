import { normalizeModel, isValidModel, CURRENT_MODELS, modelChoices } from '../models.js';

const DEFAULT_TTL = 5 * 60 * 1000;

/**
 * Per-workload model config with a short in-process cache.
 *
 * Where the config is STORED is the app's business — that is `loadConfig`. Two
 * of the suite's apps already keep it in a Mongo `AppConfig` document; the rest
 * wrote a JSON file at runtime, which cannot work on Vercel (`/var/task` is
 * read-only, so the save threw EROFS, and even a successful write would vanish
 * at the next cold start). Migrating those apps to a Mongo loader is the point
 * of this factory.
 *
 * Every value is passed through `normalizeModel` on the way out, so a stored id
 * that Anthropic has since retired heals on read instead of 404-ing the user.
 *
 * @param {object}   o
 * @param {object}   o.defaults   task name -> model id or tier. FALLBACKS only:
 *   once an admin saves anything, the stored value wins for that key.
 * @param {Function} o.loadConfig async () => ({ task: modelId }) | null.
 * @param {Function} [o.saveConfig] async (partial) => void. Needed only by the
 *   admin handler.
 * @param {number}   [o.ttlMs=300000]
 * @param {Function} [o.normalize=normalizeModel] (stored, fallback) => a sendable id.
 *   An app that calls through `createAsk` passes `currentModel`.
 * @param {string[]} [o.choices=CURRENT_MODELS] the model ids the admin page
 *   offers, and the only ones a save accepts. An app whose call code sends
 *   `temperature` or a prefill lists models that accept them (the 4.x ids).
 *   Every default must be one of them, or the picker would show a blank.
 */
export function createModelResolver({
  defaults = {}, loadConfig, saveConfig, ttlMs = DEFAULT_TTL, normalize = normalizeModel,
  choices = Object.values(CURRENT_MODELS),
} = {}) {
  if (typeof loadConfig !== 'function') {
    throw new Error('[aspiro-ai] createModelResolver needs a loadConfig function');
  }
  for (const id of choices) {
    if (!isValidModel(id)) throw new Error(`[aspiro-ai] choices: unknown model ${id}`);
  }

  const keys = Object.keys(defaults);
  const fallbackKey = keys[0];
  for (const key of keys) {
    const id = normalize(defaults[key], defaults[key]);
    if (!choices.includes(id)) {
      throw new Error(`[aspiro-ai] default for ${key} (${id}) is not one of the choices`);
    }
  }
  let cache = null;
  let cachedAt = 0;

  async function stored() {
    const now = Date.now();
    if (cache && now - cachedAt < ttlMs) return cache;
    try {
      cache = (await loadConfig()) || {};
      cachedAt = now;
    } catch (err) {
      console.error('[aspiro-ai] model config load failed:', err.message);
      // Serve stale rather than nothing — a DB blip should not change models.
      if (!cache) cache = {};
    }
    return cache;
  }

  /** Effective id for one task. */
  async function getModel(key) {
    const config = await stored();
    const raw = config[key] || defaults[key] || defaults[fallbackKey];
    return normalize(raw, defaults[key] || defaults[fallbackKey]);
  }

  /** Every task's effective id. */
  async function getModels() {
    const config = await stored();
    const out = {};
    for (const key of keys) {
      out[key] = normalize(config[key] || defaults[key], defaults[key]);
    }
    return out;
  }

  async function setModels(partial) {
    if (typeof saveConfig !== 'function') {
      throw new Error('[aspiro-ai] createModelResolver needs saveConfig to write');
    }
    await saveConfig(partial);
    invalidate();
  }

  function invalidate() {
    cache = null;
    cachedAt = 0;
  }

  return { getModel, getModels, setModels, invalidate, defaults, keys, choices };
}

/**
 * The admin GET/PUT route. One shape each way, read and sent by
 * `loadModelSettings` / `saveModelSettings` (src/adminModels.js):
 *
 * - GET answers `{ models, options }`.
 * - PUT takes `{ task: modelId }` (all tasks or some) and answers the same as
 *   GET. A key that is not a task, or a model that is not one of the choices,
 *   is refused with 400 and nothing is written, so a page sending the wrong
 *   shape fails loudly instead of saving something else.
 *
 * @param {object}   o
 * @param {object}   o.resolver      from createModelResolver.
 * @param {Function} o.requireAdmin  async (req, res) => user | null. Return null
 *   AFTER sending your own response to deny — same contract as
 *   `resolveOwner` in @aspiro/media.
 */
export function createAdminModelsHandler({ resolver, requireAdmin } = {}) {
  if (!resolver) throw new Error('[aspiro-ai] createAdminModelsHandler needs a resolver');
  if (typeof requireAdmin !== 'function') {
    throw new Error('[aspiro-ai] createAdminModelsHandler needs a requireAdmin function');
  }
  const options = modelChoices(resolver.choices);

  return async function adminModelsHandler(req, res) {
    if (!['GET', 'PUT'].includes(req.method)) {
      res.setHeader('Allow', ['GET', 'PUT']);
      return res.status(405).json({ error: 'Method not allowed' });
    }

    const admin = await requireAdmin(req, res);
    if (!admin) {
      // requireAdmin sends its own response; only backstop if it did not.
      if (!res.headersSent && !res.writableEnded) {
        return res.status(403).json({ error: 'Forbidden' });
      }
      return undefined;
    }

    const respond = async () => res.status(200).json({ models: await resolver.getModels(), options });

    if (req.method === 'GET') return respond();

    const body = req.body;
    if (!body || typeof body !== 'object' || Array.isArray(body) || !Object.keys(body).length) {
      return res.status(400).json({ error: 'Send { task: modelId }' });
    }
    for (const [key, value] of Object.entries(body)) {
      if (!resolver.keys.includes(key)) {
        return res.status(400).json({ error: `Unknown setting: ${key}` });
      }
      if (!resolver.choices.includes(value)) {
        return res.status(400).json({ error: `${value} is not offered for ${key}` });
      }
    }

    await resolver.setModels(body);
    return respond();
  };
}
