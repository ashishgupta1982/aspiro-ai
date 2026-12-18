/**
 * The chat sits over an app's own modals (an item's details, a recipe) and is
 * not inside them, so a modal that closes on a tap outside itself must let
 * taps in the chat through. The panel, its button and anything else marked
 * `data-keep-open` count as inside.
 *
 * A tap on something already gone from the page counts as inside too. A pill
 * is removed as its question is sent, before a touch's click reaches the
 * modal's check, and the modal closed behind the chat (Let's Do It,
 * 2026-12-18).
 *
 *   <Dialog.Content onInteractOutside={(e) => { if (keepsOpen(e)) e.preventDefault(); }}>
 */
export const KEEP_OPEN = 'data-keep-open';

export function keepsOpen(event) {
  const target = event?.target;
  if (!target || target.isConnected === false) return true;
  return Boolean(target.closest?.(`[${KEEP_OPEN}]`));
}
