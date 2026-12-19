import { useCallback, useEffect, useRef, useState } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { useChat } from './ChatProvider.js';
import { readConversation, saveConversation, patchMessage, askError, DEFAULT_LABELS } from './conversation.js';
import { photoToDataUrl } from './photo.js';
import { KEEP_OPEN } from './guard.js';
import { useWide, useKeyboard, useOwnScroll, useStillTouches, useConversationScroll, useHeight } from './hooks.js';
import { DEFAULT_ICONS } from './icons.js';
import { Thinking } from './Thinking.js';

const PANEL = 'ac-panel';
const CLOSING_MS = 240;

/**
 * An app's AI chat window, with the app's look, words and cards (see the
 * README's *The chat on the page*). Inside a ChatProvider.
 *
 * On a phone it opens as a speech bubble across the width, over the dimmed
 * page and above the button that opened it, with Expand to make it the whole
 * screen (the provider's `full`); as a bubble that button closes it, full
 * screen its own cross does. From tablet width it is a window above the
 * button at the bottom right. Non-modal: a tap outside does not close it.
 *
 * It is a non-modal Radix dialog (the app's own @radix-ui/react-dialog, a peer
 * dependency), as the apps' own chats were, so it is one of Radix's layers:
 * over an app's Radix modal (an item's details) it takes its own taps, the
 * modal's focus trap pauses under it, and Escape closes it first.
 *
 * The conversation is kept on the device (`storageKey`) until New. An answer
 * is the app's `send` (the server call), returning the assistant's message:
 * `{ text, followUps?, ...anything its cards need }`.
 *
 * @param {object} p
 * @param {string}   p.storageKey   where the conversation is kept (per person).
 * @param {Function} p.send         async ({ history, question, photo, context }) =>
 *   the assistant's message. Throw an Error with a message to show.
 * @param {node}     p.avatar       the assistant's picture, in the header.
 * @param {node}     [p.smallAvatar] a small picture beside each answer and the
 *   thinking line. None unless given: the header already says who is talking,
 *   and answers get the whole width.
 * @param {node}     p.title        the header's name.
 * @param {node}     [p.subtitle]   under it (what it is looking at).
 * @param {node}     [p.emptyTitle] a phone's full screen, nothing said yet.
 * @param {node}     [p.emptyText]
 * @param {string|Function} [p.placeholder] the box's, or ({ photo }) => string.
 * @param {string[]} [p.suggestions] pills for an empty chat.
 * @param {Function} [p.actions]    (api) => [{ key, label, icon, onClick }],
 *   pills before the rest under every answer (Search the web).
 * @param {Function} [p.renderText] (text, message) => node: the answer's text
 *   (Markdown). Plain text otherwise.
 * @param {Function} [p.renderExtras] (message, index, api) => node: the cards
 *   under an answer, and anything else after its text.
 * @param {Function} [p.renderThinking] ({ photo, status }) => node; a Thinking otherwise.
 * @param {string[]} [p.thinkingWords]
 * @param {boolean}  [p.photos=true] the camera button, and photos pasted in.
 * @param {boolean}  [p.low=false]   the button that opened it stands at the
 *   screen's foot (over an app's own full-screen page): the bubble sits lower.
 * @param {Function} [p.onAsk]      ({ photo }) => void, for the app's analytics.
 * @param {Function} [p.onNewChat]  () => void, after New.
 * @param {object}   [p.labels]     words for buttons and errors (DEFAULT_LABELS).
 * @param {object}   [p.icons]      DEFAULT_ICONS, any replaced.
 * @param {string}   [p.className]  on the panel, for the app's theme.
 * @param {Function} [p.panelRef]   the panel element, for the app.
 */
export function ChatPanel({
  storageKey, send, avatar, smallAvatar, title, subtitle, emptyTitle = 'What can I help with?', emptyText,
  placeholder = 'Ask anything…', suggestions = [], actions, renderText, renderExtras, renderThinking,
  thinkingWords, photos = true, low = false, onAsk, onNewChat, labels: givenLabels, icons: givenIcons,
  className = '', panelRef,
}) {
  const chat = useChat();
  const labels = { ...DEFAULT_LABELS, ...givenLabels };
  const icons = { ...DEFAULT_ICONS, ...givenIcons };
  const wide = useWide();
  const open = Boolean(chat?.open);
  const full = Boolean(chat?.full);
  const bubble = !wide && !full;
  // A window (tablet up) or a bubble: laid out the same way
  const panel = wide || !full;
  const phoneFull = !panel;

  const [messages, setMessages] = useState([]);
  const [text, setText] = useState('');
  const [photo, setPhoto] = useState(null);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState(null);
  const [customThinking, setCustomThinking] = useState(null);
  const [error, setError] = useState('');
  const input = useRef(null);
  const photoInput = useRef(null);
  const list = useRef(null);
  const touching = useRef(false);
  // An answer that lands after New belongs to a chat that is gone
  const round = useRef(0);
  // The app was put away while an answer was on its way
  const left = useRef(false);
  const askRef = useRef(null);

  // Kept mounted while it closes, for its closing animation
  const [shown, setShown] = useState(open);
  const [closing, setClosing] = useState(false);
  useEffect(() => {
    if (open) { setShown(true); setClosing(false); return undefined; }
    if (!shown) return undefined;
    setClosing(true);
    const t = setTimeout(() => { setShown(false); setClosing(false); }, CLOSING_MS);
    return () => clearTimeout(t);
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  // Expand grows it out of where the bubble was
  const [grown, setGrown] = useState(false);
  useEffect(() => { if (!open) setGrown(false); }, [open]);

  useEffect(() => { setMessages(readConversation(storageKey)); }, [storageKey]);
  const update = useCallback((next) => {
    setMessages(next);
    saveConversation(storageKey, next);
  }, [storageKey]);

  useEffect(() => {
    const onHide = () => { if (document.visibilityState === 'hidden') left.current = true; };
    document.addEventListener('visibilitychange', onHide);
    return () => document.removeEventListener('visibilitychange', onHide);
  }, []);

  const { keys, coming, going } = useKeyboard({ open, still: phoneFull, input, touching });
  useStillTouches({ active: open && !wide, list, panelClass: PANEL, touching });
  const listRef = useConversationScroll({ list, input, deps: [messages, busy, open] });
  const ownScroll = useOwnScroll();
  const [boxH, boxRef] = useHeight();

  // The box grows with what is typed, up to five lines or so
  useEffect(() => {
    const el = input.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 116)}px`;
  }, [text, open]);

  const close = useCallback(() => chat?.setOpen(false), [chat]);
  const compact = !messages.length && !busy;

  // Empty, it is a box to type in, so the keyboard comes up; with a
  // conversation, the page keeps the focus
  useEffect(() => {
    if (open && compact) setTimeout(() => input.current?.focus({ preventScroll: true }), 60);
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const attach = async (file) => {
    setError('');
    try {
      setPhoto(await photoToDataUrl(file));
    } catch (err) {
      setError(err.message);
    }
  };
  const pick = (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (file) attach(file);
  };

  /** Sends a question (the box's text when none is given). `context` goes with it once. */
  const ask = async (question, context = null) => {
    const q = (question ?? text).trim();
    if ((!q && !photo) || busy) return;
    const mine = { role: 'user', text: q, photo: photo || undefined };
    const before = messages;
    const history = [...before, mine];
    setMessages(history);
    setText('');
    setPhoto(null);
    setBusy(true);
    setError('');
    left.current = false;
    const mineRound = round.current;
    try {
      onAsk?.({ photo: Boolean(mine.photo) });
      const answer = await send({ history, question: q, photo: mine.photo, context });
      if (round.current !== mineRound) return;
      update([...history, { role: 'assistant', ...answer }]);
    } catch (err) {
      if (round.current !== mineRound) return;
      setError(askError(err, { left: left.current, labels }));
      // The question back, so it can be sent again
      setMessages(before);
      setText(mine.text);
      setPhoto(mine.photo || null);
    } finally {
      if (round.current === mineRound) setBusy(false);
    }
  };
  askRef.current = ask;

  /**
   * An app's own step in the conversation (Search the web): `userText` as the
   * person's turn, `work(setStatus)` for the answer, and `thinking(status)` in
   * place of the usual line meanwhile. On an error the turn is taken back.
   */
  const run = async ({ userText, user = {}, work, thinking }) => {
    if (busy) return;
    const mine = { role: 'user', text: userText, ...user };
    const before = messages;
    const history = [...before, mine];
    setMessages(history);
    setBusy(true);
    setError('');
    setStatus('');
    setCustomThinking(() => thinking || null);
    left.current = false;
    const mineRound = round.current;
    try {
      const answer = await work((s) => { if (round.current === mineRound) setStatus(s); });
      if (round.current !== mineRound) return;
      update([...history, { role: 'assistant', ...answer }]);
    } catch (err) {
      if (round.current !== mineRound) return;
      setError(askError(err, { left: left.current, labels }));
      setMessages(before);
    } finally {
      if (round.current === mineRound) {
        setBusy(false);
        setStatus(null);
        setCustomThinking(null);
      }
    }
  };

  const newChat = () => {
    round.current += 1;
    update([]);
    setBusy(false);
    setText('');
    setPhoto(null);
    setError('');
    setStatus(null);
    setCustomThinking(null);
    onNewChat?.();
  };

  // A question sent from elsewhere (askChat)
  const pending = chat?.pending;
  const clearPending = chat?.clearPending;
  useEffect(() => {
    if (!open || !pending || busy) return;
    clearPending();
    askRef.current?.(pending.question, pending.context);
  }, [open, pending, busy, clearPending]);

  /** What the app's cards and pills get. */
  const api = {
    messages,
    busy,
    wide,
    bubble,
    ask: (q, context) => askRef.current?.(q, context),
    run,
    close,
    patchMessage: (i, change) => setMessages((prev) => {
      const next = patchMessage(prev, i, change);
      saveConversation(storageKey, next);
      return next;
    }),
  };

  if (!chat || !shown) return null;

  const last = messages[messages.length - 1];
  const pills = busy ? [] : compact ? suggestions : (last?.role === 'assistant' && last.followUps) || [];
  const extraPills = !busy && !compact && last?.role === 'assistant' && actions ? actions(api) || [] : [];
  const box = typeof placeholder === 'function' ? placeholder({ photo: Boolean(photo) }) : placeholder;
  const Small = smallAvatar ?? null;
  const Send = icons.send;
  const Camera = icons.camera;
  const Close = icons.close;
  const Expand = icons.expand;
  const NewChat = icons.newChat;
  const Spinner = icons.spinner;

  const state = closing ? 'closed' : 'open';
  const panelClasses = [
    PANEL,
    bubble ? 'ac-bubble' : '',
    bubble && low ? 'ac-low' : '',
    !wide && full ? 'ac-full' : '',
    !wide && full && grown ? 'ac-grown' : '',
    className,
  ].filter(Boolean).join(' ');

  // Open until its closing animation is over (`shown`); `state` drives it.
  return (
    <Dialog.Root open onOpenChange={(next) => { if (!next) close(); }} modal={false}>
      <Dialog.Portal>
      {/* The page shows through behind the bubble, a little dimmed, so it
          reads as over the page; the app's bar and button stay above */}
      {bubble && <div aria-hidden="true" className="ac-dim" data-state={state} />}
      <Dialog.Content
        ref={(el) => { ownScroll(el); if (typeof panelRef === 'function') panelRef(el); }}
        aria-describedby={undefined}
        {...{ [KEEP_OPEN]: '' }}
        data-state={state}
        // A tap outside never closes it; its button does
        onInteractOutside={(e) => e.preventDefault()}
        // The box takes the focus itself when it is empty (above)
        onOpenAutoFocus={(e) => e.preventDefault()}
        style={keys && panel ? { bottom: keys.lift + 8, maxHeight: `calc(${keys.room}px - 1.5rem - env(safe-area-inset-top, 0px))` } : undefined}
        className={panelClasses}
      >
        <Dialog.Title className="ac-sr">{typeof title === 'string' ? title : 'Chat'}</Dialog.Title>
        {/* As a window or bubble, its tail, down at the button; gone while the
            keyboard is up, when the button is behind it */}
        {panel && <span aria-hidden="true" className={`ac-tail ${keys ? 'ac-tail-off' : ''}`} />}

        <div className="ac-frame">
          <div className="ac-head">
            {avatar && <span className="ac-avatar">{avatar}</span>}
            <div className="ac-head-words">
              <p className="ac-title">{title}</p>
              {subtitle && <p className="ac-subtitle">{subtitle}</p>}
            </div>
            {messages.length > 0 && (
              <button type="button" onClick={newChat} disabled={busy} aria-label={labels.newChat} className="ac-new">
                <NewChat size={16} /> {labels.newLabel}
              </button>
            )}
            {bubble ? (
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => { setGrown(true); chat.setFull(true); }}
                aria-label={labels.expand}
                className="ac-round"
              >
                <Expand size={16} />
              </button>
            ) : (
              // As a bubble the button under it has the cross; full screen, and
              // as a window, this one. Keeps the box focused: losing it puts
              // the keyboard away before the tap lands.
              <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={close} aria-label={labels.close} className="ac-round">
                <Close size={19} />
              </button>
            )}
          </div>

          <div
            ref={listRef}
            style={phoneFull ? { paddingBottom: boxH + (keys?.lift || 0) + 12 } : undefined}
            className={`ac-list ${compact && panel ? 'ac-hidden' : ''}`}
          >
            {compact && (
              <div className="ac-rise ac-empty">
                <p className="ac-empty-title">{emptyTitle}</p>
                {emptyText && <p className="ac-empty-text">{emptyText}</p>}
              </div>
            )}
            {messages.map((m, i) => (m.role === 'user' ? (
              <div key={i} className="ac-rise ac-user-row">
                <div className="ac-user">
                  {typeof m.photo === 'string' && <img src={m.photo} alt={labels.yourPhoto} className="ac-user-photo" />}
                  {m.photo === true && <p className="ac-photo-mark"><Camera size={14} /> {labels.photoShown}</p>}
                  {m.text && <p className="ac-user-text">{m.text}</p>}
                </div>
              </div>
            ) : (
              <div key={i} className="ac-rise ac-answer">
                <div className="ac-answer-row">
                  {Small && <span className="ac-mini-avatar">{Small}</span>}
                  <div className="ac-answer-body">
                    {m.text && <div className="ac-text">{renderText ? renderText(m.text, m) : <p>{m.text}</p>}</div>}
                    {renderExtras?.(m, i, api, 'beside')}
                  </div>
                </div>
                {renderExtras?.(m, i, api, 'below')}
              </div>
            )))}
            {busy && (customThinking
              ? customThinking(status)
              : renderThinking
                ? renderThinking({ photo: Boolean(last?.photo), status })
                : <Thinking words={thinkingWords} photo={Boolean(last?.photo)} avatar={Small} label={labels.thinking} icons={icons} />)}
          </div>

          <div
            ref={phoneFull ? boxRef : undefined}
            style={phoneFull ? { bottom: keys?.lift || 0 } : undefined}
            className={phoneFull ? `ac-box ac-box-float ${keys ? 'ac-box-keys' : ''}` : 'ac-box'}
          >
            {(pills.length > 0 || extraPills.length > 0) && (
              // Its own swipes, sideways only, kept from a modal's scroll lock
              <div ref={ownScroll} className="ac-pills">
                {extraPills.map(({ key, label, icon: Icon, onClick }, n) => (
                  <button key={key || label} type="button" onClick={onClick} style={{ animationDelay: `${120 + n * 70}ms` }} className="ac-rise ac-pill ac-pill-action">
                    {Icon && <Icon size={16} />}
                    {label}
                  </button>
                ))}
                {pills.map((s, n) => (
                  <button key={s} type="button" onClick={() => ask(s)} style={{ animationDelay: `${120 + (extraPills.length + n) * 70}ms` }} className="ac-rise ac-pill">
                    {s}
                  </button>
                ))}
              </div>
            )}
            {error && <p className="ac-error">{error}</p>}
            <form className="ac-form" onSubmit={(e) => { e.preventDefault(); ask(); }}>
              {photo && (
                <div className="ac-rise ac-photo">
                  <img src={photo} alt={labels.photoToSend} />
                  <button type="button" onClick={() => setPhoto(null)} aria-label={labels.removePhoto} className="ac-photo-x">
                    <Close size={14} strokeWidth={3} />
                  </button>
                </div>
              )}
              <div className="ac-form-row">
                {photos && (
                  <>
                    {/* One photo button, no `capture`: an iPhone offers Take
                        Photo or the library from it */}
                    <input ref={photoInput} type="file" accept="image/*" hidden onChange={pick} />
                    <button type="button" onClick={() => photoInput.current?.click()} aria-label={labels.addPhoto} className="ac-camera">
                      <Camera size={20} />
                    </button>
                  </>
                )}
                <label htmlFor="ac-question" className="ac-sr">{labels.question}</label>
                <div className="ac-field">
                  {phoneFull && !text && <span aria-hidden="true" className="ac-fake-placeholder">{box}</span>}
                  <textarea
                    id="ac-question"
                    ref={input}
                    value={text}
                    onChange={(e) => setText(e.target.value)}
                    onFocus={coming}
                    onBlur={going}
                    // A photo pasted into the box is attached, as the camera's is
                    onPaste={(e) => {
                      if (!photos) return;
                      const file = [...(e.clipboardData?.items || [])].find((it) => it.kind === 'file' && it.type.startsWith('image/'))?.getAsFile();
                      if (!file) return;
                      e.preventDefault();
                      attach(file);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.shiftKey) {
                        e.preventDefault();
                        ask();
                      }
                    }}
                    rows={1}
                    maxLength={2000}
                    placeholder={box}
                    className={`ac-input ${phoneFull ? 'ac-input-fake' : ''}`}
                  />
                </div>
                <button
                  type="submit"
                  // Keeps the box's focus, so the keyboard stays up to reply
                  onPointerDown={(e) => e.preventDefault()}
                  disabled={busy || (!text.trim() && !photo)}
                  aria-label={labels.send}
                  className="ac-send"
                >
                  {busy ? <Spinner size={18} /> : <Send size={18} />}
                </button>
              </div>
            </form>
          </div>
        </div>
      </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
