import { useEffect, useState } from 'react';
import { Button } from '../components/Button';
import { Modal } from '../components/Overlay';
import { exposeGlobal } from '../page';
import { CLICK_ACTIONS, DEFAULT_CLICKS, setClickPref, useClickPref, type ClickAction, type ClickPref } from './clickPref';

declare global {
  interface Window {
    openMouseClicks?: () => void;
  }
}

const ROWS: { key: keyof ClickPref; label: string }[] = [
  { key: 'single', label: 'Single click' },
  { key: 'double', label: 'Double click' }
];

/** Settings → Appearance → Mouse Clicks: what a click and a double-click on a model card do. */
export function MouseClicksDialog() {
  const [open, setOpen] = useState(false);
  const pref = useClickPref();

  useEffect(() => exposeGlobal('openMouseClicks', () => setOpen(true)), []);

  const change = (key: keyof ClickPref, action: ClickAction) => void setClickPref({ ...pref, [key]: action });
  const isDefault = pref.single === DEFAULT_CLICKS.single && pref.double === DEFAULT_CLICKS.double;

  return (
    <Modal
      open={open}
      onClose={() => setOpen(false)}
      title="Mouse Clicks"
      className="jp-mouse-clicks"
      footer={
        <>
          <Button id="jp-mouse-clicks-reset" disabled={isDefault} onClick={() => void setClickPref({ ...DEFAULT_CLICKS })}>
            Reset
          </Button>
          <Button onClick={() => setOpen(false)}>Close</Button>
        </>
      }
    >
      <p className="jp-meta">What clicking a model's card in the library does. The card's View and Details buttons always open the 3D preview and its page.</p>
      {ROWS.map(({ key, label }) => (
        <div key={key} className="form-group jp-mouse-clicks__row">
          <label className="jp-label" htmlFor={`jp-mouse-clicks-${key}`}>
            {label}
          </label>
          <select
            id={`jp-mouse-clicks-${key}`}
            className="jp-mouse-clicks__select"
            value={pref[key]}
            onChange={(event) => change(key, event.target.value as ClickAction)}
          >
            {CLICK_ACTIONS.map((action) => (
              <option key={action.id} value={action.id}>
                {action.label}
              </option>
            ))}
          </select>
          <p className="jp-meta jp-mouse-clicks__hint">{CLICK_ACTIONS.find((action) => action.id === pref[key])?.hint}</p>
        </div>
      ))}
      <p className="jp-meta">
        Ctrl/Cmd-click and Shift-click still choose several models, and Enter on a selected card does the single-click action (Select when it is Disabled). When
        a single click opens a page or the preview and a double click does something else, the single click waits a moment to tell them apart.
      </p>
    </Modal>
  );
}
