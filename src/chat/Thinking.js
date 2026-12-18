import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { DEFAULT_ICONS } from './icons.js';

const EVERY = 2200;

// In any order, each once before any comes round again
function shuffled(words, last) {
  const a = [...words];
  for (let i = a.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  if (a[0] === last) a.push(a.shift());
  return a;
}

/**
 * The line while an answer is on its way, beside the assistant's small avatar
 * as its answers are: a twinkling star and the app's `words`, a different one
 * every couple of seconds, gliding to each one's width. `photoWord` first when
 * a photo was sent.
 */
export function Thinking({ words = ['Thinking…'], photo = false, photoWord = 'Looking at your photo…', avatar = null, label = 'Thinking', icons = DEFAULT_ICONS }) {
  const queue = useRef(null);
  if (!queue.current) queue.current = [...(photo ? [photoWord] : []), ...shuffled(words)];
  const [word, setWord] = useState(() => queue.current[0]);
  const said = useRef(null);
  const [width, setWidth] = useState(null);

  useEffect(() => {
    if (words.length < 2 && !photo) return undefined;
    const t = setInterval(() => {
      const last = queue.current.shift();
      if (!queue.current.length) queue.current = shuffled(words, last);
      setWord(queue.current[0]);
    }, EVERY);
    return () => clearInterval(t);
  }, [words, photo]);
  useLayoutEffect(() => { setWidth(said.current?.offsetWidth ?? null); }, [word]);
  const Star = icons.sparkle || DEFAULT_ICONS.sparkle;

  return (
    <div className="ac-rise ac-thinking" role="status">
      <span className="ac-sr">{label}</span>
      {avatar && <span className="ac-mini-avatar">{avatar}</span>}
      <div aria-hidden="true" className="ac-thinking-line">
        <Star size={18} fill="currentColor" className="ac-star" />
        <span className="ac-words" style={{ width: width ?? undefined }}>
          <span key={word} ref={said} className="ac-word">{word}</span>
        </span>
      </div>
    </div>
  );
}
