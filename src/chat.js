/**
 * The small pieces every app's AI chat needs, the same in each: the
 * conversation as the server takes it, a photo as Claude takes it, and the
 * follow-up pills off the end of an answer. Pure, so a page can import them
 * too. The turn itself (`runChatTurn`) is in `/server`.
 *
 * First written in CookBook's chat with Basil and copied into Let's Do It's
 * assistant; here so a fix lands once.
 */

/** Turns kept from a conversation; the panel keeps more on the device. */
export const MAX_TURNS = 12;
const MAX_TEXT = 4000;
const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
// Pages shrink photos to about 1280px JPEG first, a few hundred KB. This is
// the ceiling for anything that skipped that step.
const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
const MAX_FOLLOW_UPS = 4;

/**
 * The conversation a page sent (`[{ role, text }]`), as the server will take
 * it: user and assistant turns with words in them, the last `maxTurns`, each
 * cut to `maxText`, starting and ending with a user turn. Null when there is
 * no question at the end.
 */
export function shapeTurns(messages, { maxTurns = MAX_TURNS, maxText = MAX_TEXT } = {}) {
  const turns = (Array.isArray(messages) ? messages : [])
    .filter((m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.text === 'string' && m.text.trim())
    .slice(-maxTurns)
    .map((m) => ({ role: m.role, text: m.text.slice(0, maxText).trim() }));
  while (turns.length && turns[0].role !== 'user') turns.shift();
  if (!turns.length || turns[turns.length - 1].role !== 'user') return null;
  return turns;
}

/**
 * A photo's data URL from the page as a Claude image block, or null when there
 * is none. Throws a message fit to show the person when it cannot be sent.
 */
export function imageBlock(dataUrl, { maxBytes = MAX_IMAGE_BYTES } = {}) {
  if (!dataUrl) return null;
  const m = /^data:(image\/[a-z+]+);base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl));
  if (!m) throw new Error('That photo could not be read. Try taking it again.');
  const [, mediaType, data] = m;
  if (!IMAGE_TYPES.includes(mediaType)) throw new Error('That kind of image is not supported. Try a normal photo.');
  if ((data.length * 3) / 4 > maxBytes) throw new Error('That photo is too big. Try taking it again.');
  return { type: 'image', source: { type: 'base64', media_type: mediaType, data } };
}

/**
 * An answer's follow-ups. The prompt asks for a last line starting `>>`, its
 * pills separated by `|`; that line comes off the text, and the pills are
 * cleaned, deduplicated and capped. `{ text, followUps }`.
 */
export function splitFollowUps(reply, { max = MAX_FOLLOW_UPS } = {}) {
  const lines = String(reply || '').split('\n');
  let followUps = [];
  const kept = lines.filter((line) => {
    const m = line.match(/^\s*>>\s*(.*)$/);
    if (!m) return true;
    followUps = m[1].split('|').map((s) => s.replace(/[*_`]/g, '').trim()).filter((s) => s && s.length <= 40);
    return false;
  });
  const seen = new Set();
  followUps = followUps.filter((s) => {
    const k = s.toLowerCase();
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  }).slice(0, max);
  return { text: kept.join('\n').trim(), followUps };
}
