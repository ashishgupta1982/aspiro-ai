import { normalizeModel, isValidModel, CURRENT_MODELS, modelChoices, EFFORTS, effortChoices } from '../models.js';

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
 * @param {object}   [o.effortDefaults] task name -> effort (EFFORTS). A task
 *   not named here thinks at `medium`. FALLBACKS only, as `defaults` are: a
 *   saved effort wins. Efforts are stored beside the models, under `efforts`
 *   (`{ chat: 'low' }`), so no task may be called `efforts`.
 */
export function createModelResolver({
  defaults = {}, loadConfig, saveConfig, ttlMs = DEFAULT_TTL, normalize = normalizeModel,
  choices = Object.values(CURRENT_MODELS), effortDefaults = {},
} = {}) {
  if (typeof loadConfig !== 'function') {
    throw new Error('[aspiro-ai] createModelResolver needs a loadConfig function');
  }
  for (const id of choices) {
    if (!isValidModel(id)) throw new Error(`[aspiro-ai] choices: unknown model ${id}`);
  }

  const keys = Object.keys(defaults);
  const fallbackKey = keys[0];
  if (keys.includes('efforts')) throw new Error('[aspiro-ai] a task cannot be called "efforts": that key holds the efforts');
  for (const [key, effort] of Object.entries(effortDefaults)) {
    if (!keys.includes(key)) throw new Error(`[aspiro-ai] effortDefaults: ${key} is not a task`);
    if (!EFFORTS.includes(effort)) throw new Error(`[aspiro-ai] effortDefaults: ${effort} is not one of ${EFFORTS.join(', ')}`);
  }
  // A stored effort that is no longer offered reads as the default.
  const effortOf = (config, key) => {
    const saved = config.efforts && typeof config.efforts === 'object' ? config.efforts[key] : undefined;
    return EFFORTS.includes(saved) ? saved : effortDefaults[key] || 'medium';
  };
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

  /** Every task's effort: `{ task: 'low' | 'medium' | 'high' }`. */
  async function getEfforts() {
    const config = await stored();
    const out = {};
    for (const key of keys) out[key] = effortOf(config, key);
    return out;
  }

  /**
   * Saves some tasks' efforts. The whole `efforts` object is written, the
   * others as they are now, so an app's saveConfig (a `$set` per key) cannot
   * drop the ones not sent.
   */
  async function setEfforts(partial) {
    if (typeof saveConfig !== 'function') {
      throw new Error('[aspiro-ai] createModelResolver needs saveConfig to write');
    }
    invalidate();
    const efforts = { ...(await getEfforts()), ...partial };
    await saveConfig({ efforts });
    invalidate();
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

  return { getModel, getModels, setModels, getEfforts, setEfforts, invalidate, defaults, keys, choices };
}

/**
 * The admin GET/PUT route. One shape each way, read and sent by
 * `loadModelSettings` / `saveModelSettings` / `saveEffortSettings`
 * (src/adminModels.js):
 *
 * - GET answers `{ models, options, efforts, effortOptions }`.
 * - PUT takes `{ task: modelId }` (all tasks or some), and/or
 *   `efforts: { task: effort }`, and answers the same as GET. A key that is not
 *   a task, a model that is not one of the choices, or an effort not in
 *   EFFORTS, is refused with 400 and nothing is written, so a page sending the
 *   wrong shape fails loudly instead of saving something else.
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
  const effortOptions = effortChoices();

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

    const respond = async () => res.status(200).json({
      models: await resolver.getModels(), options, efforts: await resolver.getEfforts(), effortOptions,
    });

    if (req.method === 'GET') return respond();

    const body = req.body;
    if (!body || typeof body !== 'object' || Array.isArray(body) || !Object.keys(body).length) {
      return res.status(400).json({ error: 'Send { task: modelId } or { efforts: { task: effort } }' });
    }
    const { efforts, ...models } = body;
    for (const [key, value] of Object.entries(models)) {
      if (!resolver.keys.includes(key)) {
        return res.status(400).json({ error: `Unknown setting: ${key}` });
      }
      if (!resolver.choices.includes(value)) {
        return res.status(400).json({ error: `${value} is not offered for ${key}` });
      }
    }
    if (efforts !== undefined) {
      if (!efforts || typeof efforts !== 'object' || Array.isArray(efforts) || !Object.keys(efforts).length) {
        return res.status(400).json({ error: 'Send efforts as { task: effort }' });
      }
      for (const [key, value] of Object.entries(efforts)) {
        if (!resolver.keys.includes(key)) {
          return res.status(400).json({ error: `Unknown setting: ${key}` });
        }
        if (!EFFORTS.includes(value)) {
          return res.status(400).json({ error: `${value} is not an effort (${EFFORTS.join(', ')})` });
        }
      }
    }

    if (Object.keys(models).length) await resolver.setModels(models);
    if (efforts) await resolver.setEfforts(efforts);
    return respond();
  };
}
