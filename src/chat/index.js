/**
 * @aspiro/ai/chat: an app's AI chat on the page. React; the app's look comes
 * from CSS variables (chat.css), its words, avatar, cards and extra pills from
 * ChatPanel's props. The server side is @aspiro/ai/server's runChatTurn, and
 * the pieces both sides share are in @aspiro/ai (shapeTurns, imageBlock,
 * splitFollowUps).
 */
export { ChatProvider, useChat, useChatActions, useChatScreen } from './ChatProvider.js';
export { ChatPanel } from './ChatPanel.js';
export { CardRow } from './CardRow.js';
export { Thinking } from './Thinking.js';
export { keepsOpen, KEEP_OPEN } from './guard.js';
export { photoToDataUrl } from './photo.js';
export { readConversation, saveConversation, patchMessage, askError, DEFAULT_LABELS, KEEP } from './conversation.js';
export { useWide, useKeyboard, useOwnScroll, useStillTouches, useConversationScroll, useHeight, WIDE_FROM } from './hooks.js';
export { DEFAULT_ICONS } from './icons.js';
