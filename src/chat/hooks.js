import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * The chat's behaviour on a phone, each piece learned the hard way in
 * CookBook's and Let's Do It's chats. ChatPanel uses them all; they are
 * exported for an app that draws its own panel.
 */

/** From tablet width the chat is a window above its button; below, a phone's. */
export const WIDE_FROM = 768;

export function useWide(from = WIDE_FROM) {
  const [wide, setWide] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia?.(`(min-width: ${from}px)`);
    if (!mq) return undefined;
    const on = () => setWide(mq.matches);
    on();
    mq.addEventListener?.('change', on);
    return () => mq.removeEventListener?.('change', on);
  }, [from]);
  return wide;
}

const KEYS_KEY = 'aspiro-chat:keys';
const coarse = () => typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches;

/**
 * The keyboard. On an iPhone it comes up over the page without making it
 * shorter. With `still` (the chat filling the screen) the chat holds still and
 * only its box rides up; otherwise the panel sits just above the keyboard and
 * is no taller than the room left. It heads for last time's height the moment
 * the box is tapped, and the real measure corrects it.
 *
 * Returns `keys` ({ lift, room } or null), and `coming` / `going` for the
 * box's focus and blur. `touching` is a ref the touch lock below sets, so a
 * drag is never fought.
 */
export function useKeyboard({ open, still, input, touching }) {
  const [keys, setKeys] = useState(null);
  const measureRef = useRef(null);
  const stillRef = useRef(still);
  stillRef.current = still;
  const endHold = useRef(null);

  // An iPhone scrolls a tapped box to the middle of what is left unless the
  // box is see-through as the keyboard starts up; a copy of the placeholder
  // shows meanwhile.
  const holdStill = () => {
    const el = input.current;
    if (!el || !stillRef.current || !coarse()) return;
    endHold.current?.();
    const vv = window.visualViewport;
    let t = 0;
    const done = () => {
      clearTimeout(t);
      vv?.removeEventListener('resize', up);
      el.style.opacity = '';
      endHold.current = null;
    };
    const up = () => { clearTimeout(t); t = setTimeout(done, 60); };
    el.style.opacity = '0';
    vv?.addEventListener('resize', up);
    t = setTimeout(done, 700);
    endHold.current = done;
  };

  useEffect(() => {
    const vv = typeof window !== 'undefined' ? window.visualViewport : null;
    if (!open || !vv) { setKeys(null); measureRef.current = null; return undefined; }
    const measure = () => {
      if (stillRef.current && !touching?.current && (vv.offsetTop > 0 || window.scrollY > 0)) window.scrollTo(0, 0);
      const lift = Math.round(window.innerHeight - vv.height - (stillRef.current ? 0 : vv.offsetTop));
      if (lift >= 120) {
        try { localStorage.setItem(KEYS_KEY, String(lift)); } catch { /* not kept */ }
      }
      setKeys((prev) => {
        if (lift < 120) return null;
        const room = Math.round(vv.height);
        return prev && prev.lift === lift && prev.room === room ? prev : { lift, room };
      });
    };
    measureRef.current = measure;
    measure();
    vv.addEventListener('resize', measure);
    vv.addEventListener('scroll', measure);
    return () => {
      measureRef.current = null;
      vv.removeEventListener('resize', measure);
      vv.removeEventListener('scroll', measure);
    };
  }, [open, touching]);

  const coming = () => {
    holdStill();
    if (!coarse()) return;
    let last = 0;
    try { last = Number(localStorage.getItem(KEYS_KEY)) || 0; } catch { /* no guess */ }
    if (last >= 120) setKeys((prev) => prev || { lift: last, room: Math.round(window.innerHeight - last) });
    setTimeout(() => measureRef.current?.(), 650);
  };
  const going = () => {
    endHold.current?.();
    setKeys(null);
    setTimeout(() => measureRef.current?.(), 650);
  };
  return { keys, coming, going };
}

/**
 * Over an app's modal, the chat is outside that modal's scroll lock, which
 * cancels every swipe and wheel that starts outside it (react-remove-scroll
 * listens on the document). An element given this ref keeps its own.
 */
export function useOwnScroll() {
  return useCallback((el) => {
    if (!el || el.dataset.ownScroll) return;
    el.dataset.ownScroll = '1';
    const stop = (e) => e.stopPropagation();
    el.addEventListener('touchmove', stop, { passive: true });
    el.addEventListener('wheel', stop, { passive: true });
  }, []);
}

/**
 * While the chat fills a phone's screen with the keyboard up, an iPhone lets
 * the page behind be dragged, and from the very end of the conversation a drag
 * went to the page instead (CookBook, 2026-12-14). So a drag starts a pixel
 * inside either end, which keeps it the conversation's, and one in the chat on
 * anything that does not scroll moves nothing.
 */
export function useStillTouches({ active, list, panelClass, touching }) {
  useEffect(() => {
    if (!active) return undefined;
    const start = (e) => {
      touching.current = true;
      const el = list.current;
      if (!el || !el.contains(e.target)) return;
      const end = el.scrollHeight - el.clientHeight;
      if (end < 2) return;
      if (el.scrollTop <= 0) el.scrollTop = 1;
      else if (el.scrollTop >= end) el.scrollTop = end - 1;
    };
    const move = (e) => {
      if (e.touches.length > 1 || !e.cancelable) return;
      for (let el = e.target; el instanceof Element && el !== document.body; el = el.parentElement) {
        const { overflowX, overflowY } = getComputedStyle(el);
        if (/auto|scroll/.test(overflowY) && el.scrollHeight > el.clientHeight + 1) return;
        if (/auto|scroll/.test(overflowX) && el.scrollWidth > el.clientWidth + 1) return;
        if (!el.closest(`.${panelClass}`)) return;
      }
      e.preventDefault();
    };
    const stop = (e) => { if (!e.touches.length) touching.current = false; };
    document.addEventListener('touchstart', start, { passive: true });
    document.addEventListener('touchmove', move, { passive: false });
    document.addEventListener('touchend', stop, { passive: true });
    document.addEventListener('touchcancel', stop, { passive: true });
    return () => {
      touching.current = false;
      document.removeEventListener('touchstart', start);
      document.removeEventListener('touchmove', move);
      document.removeEventListener('touchend', stop);
      document.removeEventListener('touchcancel', stop);
    };
  }, [active, list, panelClass, touching]);
}

/**
 * The conversation is theirs to scroll. Its end stays in view as the panel
 * changes height (the keyboard), but only until they scroll away from it. A
 * drag down the conversation puts the keyboard away, as Messages does.
 * Returns the ref for the list.
 */
export function useConversationScroll({ list, input, deps }) {
  const byHand = useRef(false);
  const atEnd = useRef(true);
  const [listEl, setListEl] = useState(null);
  const listRef = useCallback((el) => { list.current = el; setListEl(el); }, [list]);

  // A new message, or opening: to the end
  useEffect(() => {
    const el = list.current;
    byHand.current = false;
    atEnd.current = true;
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
  }, deps); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const el = listEl;
    if (!el || typeof ResizeObserver === 'undefined') return undefined;
    let fromY = null;
    const mine = (e) => {
      byHand.current = true;
      fromY = e.touches?.[0]?.clientY ?? null;
    };
    const dragged = (e) => {
      if (fromY == null || document.activeElement !== input.current) return;
      if (e.touches[0].clientY - fromY > 40) {
        fromY = null;
        input.current?.blur();
      }
    };
    const moved = () => {
      if (byHand.current) atEnd.current = el.scrollHeight - el.clientHeight - el.scrollTop < 24;
    };
    const sized = new ResizeObserver(() => {
      if (!atEnd.current) return;
      byHand.current = false;
      el.scrollTop = el.scrollHeight;
    });
    sized.observe(el);
    el.addEventListener('touchstart', mine, { passive: true });
    el.addEventListener('touchmove', dragged, { passive: true });
    el.addEventListener('wheel', mine, { passive: true });
    el.addEventListener('pointerdown', mine);
    el.addEventListener('scroll', moved, { passive: true });
    return () => {
      sized.disconnect();
      el.removeEventListener('touchstart', mine);
      el.removeEventListener('touchmove', dragged);
      el.removeEventListener('wheel', mine);
      el.removeEventListener('pointerdown', mine);
      el.removeEventListener('scroll', moved);
    };
  }, [listEl, input]);

  return listRef;
}

/** The height of an element, kept current (the phone's floating box). */
export function useHeight() {
  const [height, setHeight] = useState(0);
  const obs = useRef(null);
  const ref = useCallback((el) => {
    obs.current?.disconnect();
    obs.current = null;
    if (!el || typeof ResizeObserver === 'undefined') return;
    obs.current = new ResizeObserver(() => setHeight(Math.round(el.offsetHeight)));
    obs.current.observe(el);
  }, []);
  return [height, ref];
}
