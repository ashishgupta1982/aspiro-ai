/**
 * The chat's default icons, drawn as Lucide's are (24 grid, round strokes), so
 * the package needs no icon library. An app passes its own through ChatPanel's
 * `icons`.
 */
function Svg({ children, size = 20, strokeWidth = 2.25, className, fill = 'none' }) {
  return (
    <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill={fill} stroke="currentColor" strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" className={className}>
      {children}
    </svg>
  );
}

export const SendIcon = (p) => <Svg {...p}><path d="M14.5 21.7a.5.5 0 0 0 .9-.1L22 2.5a.5.5 0 0 0-.6-.6L2.4 8.6a.5.5 0 0 0-.1.9l7.9 3.2a2 2 0 0 1 1.1 1.1z" /><path d="m21.9 2.1-10.9 10.9" /></Svg>;
export const CameraIcon = (p) => <Svg {...p}><path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3z" /><circle cx="12" cy="13" r="3" /></Svg>;
export const CloseIcon = (p) => <Svg strokeWidth={2.5} {...p}><path d="M18 6 6 18" /><path d="m6 6 12 12" /></Svg>;
export const ExpandIcon = (p) => <Svg strokeWidth={2.4} {...p}><path d="M15 3h6v6" /><path d="M9 21H3v-6" /><path d="M21 3l-7 7" /><path d="M3 21l7-7" /></Svg>;
export const NewChatIcon = (p) => <Svg {...p}><path d="M12 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" /><path d="M18.4 2.6a2.1 2.1 0 1 1 3 3L12 15l-4 1 1-4z" /></Svg>;
export const SpinnerIcon = ({ className = '', ...p }) => <Svg {...p} className={`ac-spin ${className}`}><path d="M21 12a9 9 0 1 1-6.2-8.6" /></Svg>;
export const ChevronLeftIcon = (p) => <Svg strokeWidth={2.5} {...p}><path d="m15 18-6-6 6-6" /></Svg>;
export const ChevronRightIcon = (p) => <Svg strokeWidth={2.5} {...p}><path d="m9 18 6-6-6-6" /></Svg>;
export const SparkleIcon = (p) => <Svg {...p}><path d="M9.9 15.5A2 2 0 0 0 8.5 14.1L2.4 12.5a.5.5 0 0 1 0-1l6.1-1.6a2 2 0 0 0 1.4-1.4L11.5 2.4a.5.5 0 0 1 1 0l1.6 6.1a2 2 0 0 0 1.4 1.4l6.1 1.6a.5.5 0 0 1 0 1l-6.1 1.6a2 2 0 0 0-1.4 1.4l-1.6 6.1a.5.5 0 0 1-1 0z" /></Svg>;

export const DEFAULT_ICONS = {
  send: SendIcon,
  camera: CameraIcon,
  close: CloseIcon,
  expand: ExpandIcon,
  newChat: NewChatIcon,
  spinner: SpinnerIcon,
  left: ChevronLeftIcon,
  right: ChevronRightIcon,
  sparkle: SparkleIcon,
};
