/**
 * Image models — the one place an image model id is written, the same rule
 * `../models.js` holds for Claude.
 *
 * Higgsfield's HTTP API (https://docs.higgsfield.ai), billed from a prepaid
 * API balance at console.higgsfield.ai. That balance is separate from a
 * Higgsfield web/CLI subscription: Plus credits cannot be spent from here.
 *
 * `path` is the model's submit endpoint on https://api.higgsfield.ai.
 * Checked against the docs 2026-09-29. The docs list only `prompt` for Soul
 * v2, so no aspect-ratio or resolution field is assumed; pass extras through
 * `params` once confirmed.
 */
export const IMAGE_MODELS = {
  'soul-v2': {
    label: 'Soul 2 (standard)',
    provider: 'higgsfield',
    path: '/higgsfield-ai/soul/v2/standard',
  },
  // GPT Image 2.5 (Higgsfield's "Marketing Studio Image", Flare). Fields from
  // docs.higgsfield.ai/docs/models/marketing-studio-image/flare.md: prompt,
  // aspect_ratio (auto 1:1 3:2 2:3 4:3 3:4 16:9 9:16 21:9), quality (low
  // medium high xhigh max, default high), resolution (1k 2k 4k, default 2k).
  // Billed per token, so quality and size move the price. CookBook's recipe
  // photos since v0.10.0: the realest food of the models the API has.
  'gpt-image-flare': {
    label: 'GPT Image 2.5 (Flare)',
    provider: 'higgsfield',
    path: '/marketing-studio/image/flare',
  },
};

export const DEFAULT_IMAGE_MODEL = 'soul-v2';

export function isValidImageModel(id) {
  return Object.prototype.hasOwnProperty.call(IMAGE_MODELS, id);
}
