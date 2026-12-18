/**
 * The admin page's side of model settings: the one way a page reads and saves
 * them. The page draws the picker however it likes; it never builds its own
 * request or list of models.
 *
 * All answer `{ models, options, efforts, effortOptions }` from the server:
 * `models` is each task's current model, `options` is `[{ value, label }]`, the
 * models this app offers; `efforts` is each task's effort and `effortOptions`
 * the efforts on offer, in the same shape.
 * A refused request throws an Error carrying the server's message.
 */
const DEFAULT_URL = '/api/admin/ai-models';

async function request(url, init) {
  const res = await fetch(url, init);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Model settings request failed (${res.status})`);
  return { models: data.models, options: data.options, efforts: data.efforts, effortOptions: data.effortOptions };
}

/** `{ models, options, efforts, effortOptions }` for the admin page. */
export function loadModelSettings(url = DEFAULT_URL) {
  return request(url);
}

/**
 * Saves `models` (`{ task: modelId }`, every task or only the changed ones) and
 * answers what is now stored.
 */
export function saveModelSettings(models, url = DEFAULT_URL) {
  return request(url, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(models),
  });
}

/**
 * Saves `efforts` (`{ task: 'low' | 'medium' | 'high' }`, every task or only
 * the changed ones) and answers what is now stored.
 */
export function saveEffortSettings(efforts, url = DEFAULT_URL) {
  return request(url, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ efforts }),
  });
}
