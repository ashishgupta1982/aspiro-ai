import { useEffect, useRef, useState } from 'react';
import { DEFAULT_ICONS } from './icons.js';

/**
 * A row of cards under an answer that slides sideways, running to the
 * panel's edges. With a mouse a round arrow at either end moves it along,
 * shown only while there is more that way. The cards are the app's.
 */
export function CardRow({ title, children, icons = DEFAULT_ICONS }) {
  const row = useRef(null);
  const [more, setMore] = useState({ left: false, right: false });
  useEffect(() => {
    const el = row.current;
    if (!el) return undefined;
    const look = () => setMore({ left: el.scrollLeft > 4, right: el.scrollLeft + el.clientWidth < el.scrollWidth - 4 });
    look();
    el.addEventListener('scroll', look, { passive: true });
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(look) : null;
    ro?.observe(el);
    return () => { el.removeEventListener('scroll', look); ro?.disconnect(); };
  }, []);
  const slide = (dir) => row.current?.scrollBy({ left: dir * row.current.clientWidth * 0.8, behavior: 'smooth' });
  const Left = icons.left || DEFAULT_ICONS.left;
  const Right = icons.right || DEFAULT_ICONS.right;
  return (
    <div className="ac-cards">
      {title && <p className="ac-cards-title">{title}</p>}
      <div className="ac-cards-wrap">
        <div ref={row} className="ac-cards-row">{children}</div>
        <button type="button" tabIndex={-1} aria-label="Back along" onClick={() => slide(-1)} className={`ac-arrow ac-arrow-left ${more.left ? '' : 'ac-arrow-off'}`}>
          <Left size={20} />
        </button>
        <button type="button" tabIndex={-1} aria-label="More along" onClick={() => slide(1)} className={`ac-arrow ac-arrow-right ${more.right ? '' : 'ac-arrow-off'}`}>
          <Right size={20} />
        </button>
      </div>
    </div>
  );
}
