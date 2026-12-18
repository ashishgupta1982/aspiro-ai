import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';

/**
 * The chat's state for the whole app: whether it is open, whether it fills the
 * screen, what the page showing now says is on it, and a question to send as
 * it opens. Put it round the app's shell, so the conversation carries on from
 * page to page.
 *
 * `closeOn`: any value that changes when the person moves to another page (the
 * path). The chat closes then, so the new page is not hidden under it; the
 * conversation is kept.
 *
 * On a phone the chat opens as a speech bubble over the page; `full` is the
 * whole screen, from Expand, or from `openChat({ full: true })` for a way in
 * that is about the chat itself (Basil's Ask box on his home page).
 */
const ChatContext = createContext(null);
// register/unregister and the ways to open it, which never change, so a page
// that uses only them does not re-render when the chat opens.
const RegistryContext = createContext(null);

export function ChatProvider({ closeOn, children }) {
  const [open, setOpenState] = useState(false);
  const [full, setFull] = useState(false);
  // { id, context } from the page showing now (useChatScreen)
  const [screen, setScreen] = useState(null);
  // { question, context } to send as soon as the chat opens (askChat)
  const [pending, setPending] = useState(null);

  const setOpen = useCallback((next) => {
    setOpenState((was) => {
      const value = typeof next === 'function' ? next(was) : next;
      if (!value) setFull(false);
      return value;
    });
  }, []);
  const register = useCallback((id, context) => setScreen({ id, context }), []);
  // Only the page that registered can clear it: the next one may already have.
  const unregister = useCallback((id) => setScreen((s) => (s?.id === id ? null : s)), []);
  /** Opens the chat; `full` for the whole screen on a phone. */
  const openChat = useCallback(({ full: asFull = false } = {}) => {
    setFull(asFull);
    setOpenState(true);
  }, []);
  /** Opens the chat and sends `question`; `context` goes with it once. */
  const askChat = useCallback((question, context = null, { full: asFull = false } = {}) => {
    setPending({ question, context });
    setFull(asFull);
    setOpenState(true);
  }, []);
  const clearPending = useCallback(() => setPending(null), []);

  useEffect(() => { setOpen(false); }, [closeOn, setOpen]);

  const value = useMemo(
    () => ({ open, setOpen, full, setFull, screen, pending, clearPending, openChat }),
    [open, setOpen, full, screen, pending, clearPending, openChat],
  );
  const registry = useMemo(() => ({ register, unregister, askChat, openChat }), [register, unregister, askChat, openChat]);
  return (
    <RegistryContext.Provider value={registry}>
      <ChatContext.Provider value={value}>{children}</ChatContext.Provider>
    </RegistryContext.Provider>
  );
}

/** `{ open, setOpen, full, setFull, screen, pending, clearPending, openChat }`, or null outside a ChatProvider. */
export function useChat() {
  return useContext(ChatContext);
}

/** `askChat(question, context?, { full? })` and `openChat({ full? })`, which never change. */
export function useChatActions() {
  return useContext(RegistryContext);
}

/**
 * A page says what is on screen: plain data the app sends with each question
 * (and may use for the header). Compared by value, so a fresh object each
 * render is fine.
 */
export function useChatScreen(context, { off = false } = {}) {
  const registry = useContext(RegistryContext);
  const register = registry?.register;
  const unregister = registry?.unregister;
  const key = JSON.stringify(context || {});

  useEffect(() => {
    if (!register || off) return undefined;
    const id = {};
    register(id, JSON.parse(key));
    return () => unregister(id);
  }, [register, unregister, key, off]);
}
