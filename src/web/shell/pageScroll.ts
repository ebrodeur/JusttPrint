/**
 * Where the library scrolls (fork). On wider screens the window scrolls with the library
 * (grid/LibraryGrid.tsx). On a phone the body is the scroll box and the window never scrolls
 * (styles/responsive.css), as on every other page: while the window scrolled, iPhone Safari's
 * collapsing toolbar hid the fixed bottom bar.
 */

/** The element whose scrollTop is the library's place. */
export function pageScroller(): HTMLElement {
  const body = typeof document !== 'undefined' ? document.body : null;
  if (body && typeof getComputedStyle === 'function' && /(auto|scroll)/.test(getComputedStyle(body).overflowY)) return body;
  return (document.scrollingElement || document.documentElement) as HTMLElement;
}

export const pageScrollTop = () => pageScroller().scrollTop;

export function scrollPageBy(top: number) {
  pageScroller().scrollBy(0, top);
}

export function scrollPageTo(top: number) {
  pageScroller().scrollTo({ top });
}

/** Calls `listener` whenever the library scrolls, the window or the body. Returns the remover. */
export function onPageScroll(listener: () => void): () => void {
  window.addEventListener('scroll', listener, { passive: true });
  document.body.addEventListener('scroll', listener, { passive: true });
  return () => {
    window.removeEventListener('scroll', listener);
    document.body.removeEventListener('scroll', listener);
  };
}
