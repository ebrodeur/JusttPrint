import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent } from 'react';
import { ChevronRight, Menu as MenuIcon, X } from 'lucide-react';
import { library, type LibraryCounts } from '../api';
import { cx } from '../components/Button';
import { nextMenuIndex } from '../components/Menu';
import { useCurrentUser } from '../session';
import { useAdopt } from './adopt';
import { useLibraryData } from './libraryData';
import { navFor, settingsGroups, settingsView, type NavItem } from './nav';
import { navigate, type PageId } from './routes';

/** Whether a media query matches, following resizes. */
export function useMedia(query: string): boolean {
  return useSyncExternalStore(
    (listener) => {
      const list = window.matchMedia(query);
      list.addEventListener('change', listener);
      return () => list.removeEventListener('change', listener);
    },
    () => window.matchMedia(query).matches
  );
}

export function useQueueCount(): number {
  const counts = useLibraryData<LibraryCounts>(library.counts);
  return counts ? counts.queued + counts.printing : 0;
}

// ---- Collapsed or not: kept in this browser, from page to page -------------------------------

const COLLAPSED_KEY = 'jp-nav-collapsed';
const collapsedListeners = new Set<() => void>();
let collapsed = (() => {
  try {
    return localStorage.getItem(COLLAPSED_KEY) === '1';
  } catch {
    return false;
  }
})();

function setCollapsed(value: boolean) {
  collapsed = value;
  try {
    localStorage.setItem(COLLAPSED_KEY, value ? '1' : '0');
  } catch {
    // Private windows may refuse; the choice then lasts until a reload.
  }
  collapsedListeners.forEach((listener) => listener());
}

/** Whether ☰ has shrunk the sidebar to its icons. */
export function useNavCollapsed(): boolean {
  return useSyncExternalStore(
    (listener) => {
      collapsedListeners.add(listener);
      return () => collapsedListeners.delete(listener);
    },
    () => collapsed
  );
}

// ---- The rows ----------------------------------------------------------------------------------

/** The entry is the open page (a Settings group: its tab is the one shown). */
const isHere = (entry: NavItem, page: PageId, tab: string) => entry.page === page && (!entry.section || entry.section === tab);

/** The item's page or one in its menu is open. */
const isCurrent = (item: NavItem, page: PageId) => item.page === page || !!item.children?.some((child) => child.page === page);

/** The entries of a row's menu: "All Models" (the parent's own page, when it is not one of them), then its pages. */
function menuEntries(item: NavItem): NavItem[] {
  const children = item.children ?? [];
  return [
    ...(item.page && !children.some((c) => c.page === item.page) ? [{ ...item, id: `${item.id}-all`, label: `All ${item.label}`, children: undefined }] : []),
    ...children
  ];
}

/** The row whose menu holds the open page (null on Home and Filament). */
const sectionOf = (items: NavItem[], page: PageId) => items.find((item) => item.children?.length && isCurrent(item, page))?.id ?? null;

function NavRow({
  item,
  page,
  flyOpen,
  badge,
  queue,
  accordion,
  open,
  tab,
  onFly,
  onToggle
}: {
  item: NavItem;
  page: PageId;
  /** The open page's tab, for a Settings group (fork). */
  tab: string;
  flyOpen: boolean;
  badge: number;
  queue: number;
  /** The sidebar shows names: a menu opens under its row instead of beside the sidebar. */
  accordion: boolean;
  /** Its menu is open under it (accordion only). */
  open: boolean;
  onFly: (id: string | null, anchor?: HTMLElement) => void;
  onToggle: (id: string) => void;
}) {
  const row = useRef<HTMLLIElement>(null);
  const Icon = item.icon;
  const children = item.children ?? [];
  const menu = children.length > 0;
  const current = isCurrent(item, page);
  const unfolded = accordion && menu && open;
  // Open under it, the page in its menu is the one marked; folded, the row is.
  const marked = current && !unfolded;
  // On a page of its menu, a folded row says which one (Models / Tags).
  const child = unfolded ? undefined : children.find((c) => isHere(c, page, tab) && (c.page !== item.page || !!c.section));
  const subId = `jp-nav-sub-${item.id}`;
  return (
    <li
      ref={row}
      className={cx('jp-nav__item', marked && 'is-active', current && unfolded && 'is-within', unfolded && 'is-open', !accordion && flyOpen && 'is-flying')}
    >
      <button
        type="button"
        className={cx('jp-nav__row', marked && 'is-active')}
        aria-current={item.page === page && !unfolded ? 'page' : current ? 'true' : undefined}
        aria-haspopup={menu && !accordion ? 'menu' : undefined}
        aria-expanded={menu ? (accordion ? open : flyOpen) : undefined}
        aria-controls={menu && accordion ? subId : undefined}
        title={item.label}
        onClick={() => {
          // An entry with a menu only opens its menu (a second click closes it); the others open their page.
          if (menu && accordion) onToggle(item.id);
          else if (menu) onFly(item.id, row.current ?? undefined);
          else {
            onFly(null);
            if (item.page) navigate(item.page);
          }
        }}
      >
        <Icon size={20} aria-hidden="true" />
        <span className="jp-nav__label">
          <span>{item.label}</span>
          {child && <span className="jp-nav__hint">{child.label}</span>}
        </span>
        {badge > 0 && (
          <span className="jp-nav__badge" aria-label={`${badge} in the queue`}>
            {badge}
          </span>
        )}
        {menu && <ChevronRight size={18} aria-hidden="true" className="jp-nav__has-menu" />}
      </button>
      {menu && accordion && (
        // Always there, so it can slide open; out of reach while folded.
        <div className="jp-nav__sub" id={subId} inert={!open || undefined}>
          <ul className="jp-nav__sublist" aria-label={`${item.label} pages`}>
            {menuEntries(item).map((entry) => {
              const EntryIcon = entry.icon;
              const here = isHere(entry, page, tab);
              return (
                <li key={entry.id}>
                  <button
                    type="button"
                    className={cx('jp-nav__subrow', here && 'is-active')}
                    aria-current={here ? 'page' : undefined}
                    title={entry.description ?? entry.label}
                    onClick={() => {
                      if (entry.page) navigate(entry.page, entry.section);
                    }}
                  >
                    <EntryIcon size={16} aria-hidden="true" />
                    <span className="jp-nav__sublabel">{entry.label}</span>
                    {entry.id === 'queue' && queue > 0 && (
                      <span className="jp-nav__badge" aria-label={`${queue} in the queue`}>
                        {queue}
                      </span>
                    )}
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </li>
  );
}

// ---- The fly-out menu --------------------------------------------------------------------------

function NavFlyout({
  item,
  anchor,
  page,
  tab,
  queue,
  onClose
}: {
  item: NavItem;
  anchor: HTMLElement;
  page: PageId;
  tab: string;
  queue: number;
  onClose: (focus: boolean) => void;
}) {
  const menu = useRef<HTMLDivElement>(null);
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const [place, setPlace] = useState<{ top: number; left: number } | null>(null);
  const entries = menuEntries(item);
  const [active, setActive] = useState(0);

  // Beside the sidebar, level with the row (in the phone drawer: under the row), kept inside the window.
  useLayoutEffect(() => {
    const rect = anchor.getBoundingClientRect();
    const side = anchor.closest('.jp-sidebar')?.getBoundingClientRect().right ?? rect.right;
    const width = menu.current?.offsetWidth ?? 300;
    const height = menu.current?.offsetHeight ?? 0;
    const phone = window.matchMedia('(max-width: 700px)').matches;
    const left = Math.max(8, Math.min(phone ? rect.left : side + 12, window.innerWidth - width - 8));
    const top = Math.max(8, Math.min(phone ? rect.bottom + 4 : rect.top - 6, window.innerHeight - height - 8));
    setPlace({ top, left });
  }, [anchor]);

  // The first entry takes the focus once the menu is placed (a hidden one cannot).
  const focused = useRef(false);
  useEffect(() => {
    if (!place || focused.current) return;
    focused.current = true;
    refs.current[0]?.focus({ preventScroll: true });
  }, [place]);

  // A click outside, Escape (wherever the focus is) or a resize closes it.
  useEffect(() => {
    const onPointer = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!menu.current?.contains(target) && !anchor.contains(target)) onClose(false);
    };
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      onClose(true);
    };
    const onResize = () => onClose(false);
    document.addEventListener('pointerdown', onPointer);
    document.addEventListener('keydown', onKey, true);
    window.addEventListener('resize', onResize);
    return () => {
      document.removeEventListener('pointerdown', onPointer);
      document.removeEventListener('keydown', onKey, true);
      window.removeEventListener('resize', onResize);
    };
  }, [anchor, onClose]);

  function onKeyDown(event: KeyboardEvent) {
    if (event.key === 'Tab') {
      onClose(false);
      return;
    }
    const next = nextMenuIndex(
      event.key,
      active,
      entries.map(() => ({}))
    );
    if (next < 0) return;
    event.preventDefault();
    setActive(next);
    refs.current[next]?.focus();
  }

  return (
    <div
      ref={menu}
      role="menu"
      aria-label={`${item.label} pages`}
      id="jp-nav-flyout"
      className="jp-nav-flyout"
      style={place ? { top: place.top, left: place.left } : { visibility: 'hidden' }}
      onKeyDown={onKeyDown}
    >
      <div className="jp-nav-flyout__title" aria-hidden="true">
        {item.label}
      </div>
      {entries.map((entry, index) => (
        <button
          key={entry.id}
          type="button"
          role="menuitem"
          tabIndex={index === active ? 0 : -1}
          ref={(el) => {
            refs.current[index] = el;
          }}
          className={cx('jp-nav-flyout__item', isHere(entry, page, tab) && 'is-active')}
          aria-current={isHere(entry, page, tab) ? 'page' : undefined}
          onClick={() => {
            onClose(false);
            if (entry.page) navigate(entry.page, entry.section);
          }}
        >
          <span className="jp-nav-flyout__text">
            <span className="jp-nav-flyout__label">{entry.label}</span>
            {entry.description && <span className="jp-nav-flyout__description">{entry.description}</span>}
          </span>
          {entry.id === 'queue' && queue > 0 && (
            <span className="jp-nav__badge" aria-label={`${queue} in the queue`}>
              {queue}
            </span>
          )}
        </button>
      ))}
    </div>
  );
}

// ---- The sidebar -------------------------------------------------------------------------------

/**
 * The sidebar: Home, Models, Filament, Printing and Settings on a dark rail. Home and Filament open
 * their page; Models, Printing and Settings unfold the pages under them like an accordion (All
 * Models, Printers, All Settings among them), one at a time, and the one holding the open page
 * unfolds by itself. ☰ shrinks it to icons (remembered in this browser), where a click opens the
 * pages in a fly-out menu instead. Tablets always show the icons; on phones it is a drawer with
 * the names. What runs in the background shows at the bottom.
 */
export function Sidebar({ page, section = '', onClose }: { page: PageId; section?: string; onClose: () => void }) {
  const queue = useQueueCount();
  const user = useCurrentUser();
  const shrunk = useNavCollapsed();
  const phone = useMedia('(max-width: 700px)');
  const tablet = useMedia('(max-width: 1023px)');
  const rail = !phone && (shrunk || tablet);
  const [fly, setFly] = useState<{ id: string; anchor: HTMLElement } | null>(null);
  // Background job progress (src/web/scan/Progress.tsx).
  const [jobs, setJobs] = useState<HTMLDivElement | null>(null);
  useAdopt('#sidebar-progress-slot', jobs);
  const items = navFor(user?.role);
  // On the Settings page, the group its tab shows (#/settings/<group or form>) is the one marked.
  const tab = page === 'settings' ? settingsView(settingsGroups(user?.role), section).group : '';
  const accordion = !rail;
  // The unfolded row: the one holding the open page, set again whenever the page changes.
  const [unfolded, setUnfolded] = useState(() => ({ page, id: sectionOf(items, page) }));
  if (unfolded.page !== page) setUnfolded({ page, id: sectionOf(items, page) ?? unfolded.id });
  const onToggle = (id: string) => setUnfolded((now) => ({ ...now, id: now.id === id ? null : id }));

  useEffect(() => {
    document.body.classList.toggle('jp-nav-collapsed', shrunk);
  }, [shrunk]);

  const flyNow = useRef(fly);
  flyNow.current = fly;
  // Escape gives the focus back to the row.
  const closeFly = useCallback((focus: boolean) => {
    const open = flyNow.current;
    setFly(null);
    if (focus && open) open.anchor.querySelector<HTMLElement>('.jp-nav__row')?.focus();
  }, []);

  /** Opens a row's menu, or closes it when it is the one open (null: close any). */
  function onFly(id: string | null, anchor?: HTMLElement) {
    setFly((open) => (!id || !anchor || open?.id === id ? null : { id, anchor }));
  }

  const flying = fly && items.find((item) => item.id === fly.id);
  return (
    <>
      <nav className={cx('jp-sidebar', rail && 'is-rail')} id="jp-sidebar" aria-label="Main">
        <button type="button" className="jp-sidebar__close jp-icon-btn jp-icon-btn--md" aria-label="Close menu" title="Close menu" onClick={onClose}>
          <X size={18} aria-hidden="true" />
        </button>
        <div className="jp-sidebar__head">
          <button
            type="button"
            id="jp-nav-toggle"
            className="jp-sidebar__toggle"
            aria-label={shrunk ? 'Expand menu' : 'Collapse menu'}
            title={shrunk ? 'Expand menu' : 'Collapse menu'}
            aria-expanded={!shrunk}
            onClick={() => {
              setFly(null);
              setCollapsed(!shrunk);
            }}
          >
            <MenuIcon size={20} aria-hidden="true" />
          </button>
          <button type="button" className="jp-brand" onClick={() => navigate('home')} title="Home">
            <span className="jp-brand__logo">
              <img src="assets/logo.png" alt="" />
            </span>
            <span className="jp-brand__text">
              <span className="jp-brand__name">JusttPrint</span>
              <span className="jp-brand__tagline">Your 3D Printing Library</span>
            </span>
          </button>
        </div>
        <ul className="jp-nav">
          {items.map((item) => (
            <NavRow
              key={item.id}
              item={item}
              page={page}
              flyOpen={fly?.id === item.id}
              badge={item.id === 'printing' && !(accordion && unfolded.id === item.id) ? queue : 0}
              queue={queue}
              accordion={accordion}
              open={unfolded.id === item.id}
              tab={tab}
              onFly={onFly}
              onToggle={onToggle}
            />
          ))}
        </ul>
        <div className="jp-jobs" ref={setJobs} />
      </nav>
      {flying && fly && !accordion && <NavFlyout key={fly.id} item={flying} anchor={fly.anchor} page={page} tab={tab} queue={queue} onClose={closeFly} />}
    </>
  );
}
