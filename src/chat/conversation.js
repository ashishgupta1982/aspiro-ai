/**
 * The conversation on the device, and what to tell the person when a question
 * did not get through. No React and no DOM beyond localStorage, so it is tested
 * on its own.
 */

/** Messages kept on the device; a photo only as a mark that there was one. */
export const KEEP = 30;

/** The saved conversation for `key`, or [] (nothing saved, or storage blocked). */
export function readConversation(key, storage = globalThis.localStorage) {
  if (!key || !storage) return [];
  try {
    const saved = JSON.parse(storage.getItem(key) || '[]');
    return Array.isArray(saved) ? saved : [];
  } catch {
    return [];
  }
}

/** Keeps the last `keep` messages for `key`, each photo as `true`. */
export function saveConversation(key, messages, { keep = KEEP, storage = globalThis.localStorage } = {}) {
  if (!key || !storage) return;
  try {
    const slim = messages.slice(-keep).map((m) => (m.photo ? { ...m, photo: true } : m));
    storage.setItem(key, JSON.stringify(slim));
  } catch {
    // Storage full or blocked: the chat still works, it just isn't kept.
  }
}

/** A change to message `i`, merged in. */
export function patchMessage(messages, i, change) {
  return messages.map((m, mi) => (mi === i ? { ...m, ...(typeof change === 'function' ? change(m) : change) } : m));
}

export const DEFAULT_LABELS = {
  close: 'Close the chat',
  expand: 'Open the chat full screen',
  newChat: 'Start a new chat',
  newLabel: 'New',
  send: 'Send',
  addPhoto: 'Add a photo to ask about',
  removePhoto: 'Remove photo',
  question: 'Your question',
  photoShown: 'Photo',
  yourPhoto: 'Your photo',
  photoToSend: 'Photo to send',
  thinking: 'Thinking',
  leftBeforeAnswer: 'You left before the answer came. Tap send to ask again.',
  cantReach: 'Couldn’t reach the assistant. Check your connection and try again.',
  generic: 'Something went wrong. Try again.',
};

/**
 * What to show when a question did not get an answer. A request that never
 * got a reply is a TypeError in every browser; `left` is whether the app was
 * put away while it was on its way (the phone drops the request).
 */
export function askError(err, { left = false, labels = DEFAULT_LABELS } = {}) {
  if (err instanceof TypeError) return left ? labels.leftBeforeAnswer : labels.cantReach;
  return err?.message || labels.generic;
}
