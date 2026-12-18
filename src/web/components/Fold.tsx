import { useState, type ReactNode } from 'react';
import { ChevronRight } from 'lucide-react';
import { cx } from './Button';

const KEY = 'jp-fold:';

/** Whether a fold was left open in this browser (null: never touched). */
export function foldRemembered(id: string): boolean | null {
  try {
    const value = localStorage.getItem(KEY + id);
    return value === null ? null : value === '1';
  } catch {
    return null;
  }
}

function remember(id: string, open: boolean) {
  try {
    localStorage.setItem(KEY + id, open ? '1' : '0');
  } catch {
    /* private window */
  }
}

/**
 * A section that folds to one line: its title and a count. `id` remembers in this browser
 * whether it was left open (the same id on every model: "the Video section"); `open` is the
 * start when it was never touched.
 */
export function Fold({
  id,
  title,
  count,
  open: startOpen = false,
  remembered = true,
  className,
  children
}: {
  id: string;
  title: ReactNode;
  count?: number | string | null;
  open?: boolean;
  /** False: always start as `open` says (folders of one model's files). */
  remembered?: boolean;
  className?: string;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(() => (remembered ? (foldRemembered(id) ?? startOpen) : startOpen));
  return (
    <div className={cx('jp-fold', open && 'is-open', className)} data-fold={id}>
      <button
        type="button"
        className="jp-fold__head"
        aria-expanded={open}
        onClick={() => {
          setOpen(!open);
          if (remembered) remember(id, !open);
        }}
      >
        <ChevronRight size={14} aria-hidden="true" className="jp-fold__chevron" />
        <span className="jp-fold__title">{title}</span>
        {count !== undefined && count !== null && <span className="jp-fold__count">{count}</span>}
      </button>
      {open && <div className="jp-fold__body">{children}</div>}
    </div>
  );
}
