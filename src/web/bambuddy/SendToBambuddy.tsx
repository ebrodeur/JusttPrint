import { useEffect, useState } from 'react';
import { Send } from 'lucide-react';
import { filament, type BambuddySent } from '../api';
import { Button } from '../components/Button';
import { Modal } from '../components/Overlay';

/*
 * Send to Bambuddy (fork: ebrodeur/JusttPrint): a model's file goes into the JusttPrint folder of
 * Bambuddy's File Manager (src/server/bambuddy.js), where Bambuddy slices and prints it. Shown once
 * an admin has entered Bambuddy's address and an API key (Filament → Import from Bambuddy).
 */

const READY_CHANGED = 'jp:bambuddy-changed';

/** Bambuddy's connection was saved: the buttons ask again whether it is set up. */
export function bambuddyChanged() {
  window.dispatchEvent(new Event(READY_CHANGED));
}

/** Asked each time a model is shown, so a connection saved elsewhere shows the button. */
function loadReady(): Promise<boolean> {
  return filament.bambuddy().then(
    (status) => !!status.url && status.keySet,
    () => false
  );
}

/** Whether Bambuddy's address and an API key are saved. */
export function useBambuddyReady(enabled = true): boolean {
  const [isReady, setReady] = useState(false);
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    const load = () => {
      void loadReady().then((value) => {
        if (live) setReady(value);
      });
    };
    load();
    window.addEventListener(READY_CHANGED, load);
    return () => {
      live = false;
      window.removeEventListener(READY_CHANGED, load);
    };
  }, [enabled]);
  return enabled && isReady;
}

type SendState = { phase: 'sending' } | { phase: 'sent'; sent: BambuddySent } | { phase: 'failed'; message: string };

/** What was sent, in a sentence. */
export function sentSummary(sent: BambuddySent): string {
  const fresh = sent.files.filter((file) => !file.already);
  const names = (files: BambuddySent['files']) => files.map((file) => file.name).join(', ');
  if (!fresh.length) return `${names(sent.files)} ${sent.files.length === 1 ? 'is' : 'are'} already in Bambuddy’s JusttPrint folder.`;
  const already = sent.files.length - fresh.length;
  return `Sent ${names(fresh)} to Bambuddy’s JusttPrint folder${already ? ` (${already} already there)` : ''}.`;
}

export function SendToBambuddyButton({ filePaths, id }: { filePaths: string[]; id?: string }) {
  const [state, setState] = useState<SendState | null>(null);
  const send = async () => {
    setState({ phase: 'sending' });
    try {
      setState({ phase: 'sent', sent: await filament.sendToBambuddy(filePaths) });
    } catch (error) {
      setState({ phase: 'failed', message: error instanceof Error ? error.message : String(error) });
    }
  };
  const close = () => setState(null);
  return (
    <>
      <Button
        icon={Send}
        id={id}
        className="jp-send-bambuddy"
        disabled={state?.phase === 'sending'}
        onClick={() => void send()}
        title="Send this model to Bambuddy, to slice and print it there"
      >
        Send to Bambuddy
      </Button>
      {state && (
        <Modal
          open
          onClose={close}
          id="jp-bambuddy-send"
          title={state.phase === 'failed' ? 'Could not send to Bambuddy' : 'Send to Bambuddy'}
          footer={
            state.phase === 'sent' ? (
              <>
                <Button onClick={close}>Close</Button>
                <a
                  className="jp-btn jp-btn--primary jp-btn--md"
                  id="jp-bambuddy-open"
                  href={state.sent.url}
                  // One Bambuddy tab, used again by each send: a new tab each time also lost a login
                  // Bambuddy keeps per tab (without Remember Me). A named tab can only be found again
                  // without noopener; the referrer still stays out.
                  target="jp-bambuddy"
                  referrerPolicy="no-referrer"
                  onClick={close}
                >
                  <span>Open in Bambuddy</span>
                </a>
              </>
            ) : (
              <Button onClick={close} disabled={state.phase === 'sending'}>
                Close
              </Button>
            )
          }
        >
          {state.phase === 'sending' && <p role="status">Sending to Bambuddy…</p>}
          {state.phase === 'sent' && (
            <>
              <p id="jp-bambuddy-sent" role="status">
                {sentSummary(state.sent)}
              </p>
              <p className="jp-meta">In Bambuddy, choose the printer and presets, then slice and print it.</p>
            </>
          )}
          {state.phase === 'failed' && (
            <p className="jp-filament-form__error" id="jp-bambuddy-send-error" role="alert">
              {state.message}
            </p>
          )}
        </Modal>
      )}
    </>
  );
}
