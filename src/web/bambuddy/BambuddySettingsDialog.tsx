import { useEffect, useRef, useState } from 'react';
import { filament, type BambuddyStatus } from '../api';
import { Button } from '../components/Button';
import { ModalDialog } from '../components/ModalDialog';
import { exposeGlobal } from '../page';
import { bambuddyChanged } from './SendToBambuddy';

declare global {
  interface Window {
    openBambuddySettings?: () => void;
  }
}

/*
 * Settings → Integrations → Bambuddy (fork: ebrodeur/JusttPrint; admins): Bambuddy's address and
 * an API key (src/server/bambuddy.js). They serve Filament's Import from Bambuddy, the model
 * page's Send to Bambuddy and the print import (on unless turned off here). The key never comes back to the browser.
 */

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

export function BambuddySettingsDialog() {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [state, setState] = useState<BambuddyStatus | null>(null);
  const [url, setUrl] = useState('');
  const [openUrl, setOpenUrl] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [importPrints, setImportPrints] = useState(true);
  const [syncSpools, setSyncSpools] = useState(false);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const show = (next: BambuddyStatus) => {
    setState(next);
    setUrl(next.url);
    setOpenUrl(next.openUrl);
    setImportPrints(next.importPrints);
    setSyncSpools(next.syncSpools);
    setApiKey('');
  };
  useEffect(
    () =>
      exposeGlobal('openBambuddySettings', () => {
        setStatus('');
        setError('');
        // The fields wait for what is saved: typing before it came would be overwritten.
        setState(null);
        filament.bambuddy().then(show, (failure) => setError(errorText(failure)));
        if (!dialogRef.current?.open) dialogRef.current?.showModal();
      }),
    []
  );

  const run = async (work: () => Promise<string>) => {
    setBusy(true);
    setError('');
    setStatus('');
    try {
      setStatus(await work());
    } catch (failure) {
      setError(errorText(failure));
    } finally {
      setBusy(false);
    }
  };
  /** Keep what changed: the address, the browsers' address, a new key ('' removes it). */
  const keep = async (input: { apiKey?: string } = {}) => {
    const saved = await filament.saveBambuddy({ url, openUrl, importPrints, syncSpools, ...(apiKey.trim() ? { apiKey: apiKey.trim() } : {}), ...input });
    show(saved);
    bambuddyChanged();
    return saved;
  };
  const save = () =>
    run(async () => {
      await keep();
      return 'Saved.';
    });
  const test = () =>
    run(async () => {
      await keep();
      const result = await filament.testBambuddy();
      if (!result.ok) throw new Error(result.message);
      return result.message;
    });
  const removeKey = () =>
    run(async () => {
      await keep({ apiKey: '' });
      return 'API key removed.';
    });

  return (
    <ModalDialog
      id="bambuddy-settings-dialog"
      title="Bambuddy"
      dialogRef={dialogRef}
      footer={
        <>
          {error && (
            <span className="jp-fh-import__error" role="alert" id="jp-bambuddy-test-result">
              {error}
            </span>
          )}
          {status && (
            <span className="jp-meta" role="status" id="jp-bambuddy-test-result">
              {status}
            </span>
          )}
          <Button variant="primary" onClick={() => void save()} disabled={busy || !state} id="jp-bambuddy-save">
            Save
          </Button>
          <Button onClick={() => void test()} disabled={busy || !url.trim() || (!state?.keySet && !apiKey.trim())} id="jp-bambuddy-test">
            Test
          </Button>
          <Button onClick={() => dialogRef.current?.close()}>Close</Button>
        </>
      }
    >
      <div className="form-group">
        <label htmlFor="jp-bambuddy-url">Bambuddy’s address</label>
        <input
          id="jp-bambuddy-url"
          type="url"
          placeholder="http://192.168.1.10:8000"
          value={url}
          disabled={!state}
          onChange={(event) => setUrl(event.target.value)}
        />
        <p className="setting-description">Where JusttPrint reaches it: the computer Bambuddy runs on and its port. Use the IP address, not the printer’s.</p>
      </div>
      <div className="form-group">
        <label htmlFor="jp-bambuddy-open-url">Address in the browser (optional)</label>
        <input
          id="jp-bambuddy-open-url"
          type="url"
          placeholder={url.trim() || 'Same as the address'}
          value={openUrl}
          disabled={!state}
          onChange={(event) => setOpenUrl(event.target.value)}
        />
        <p className="setting-description">
          Where Send to Bambuddy opens it, when your browser reaches Bambuddy at another address (a Tailscale name, for example).
        </p>
      </div>
      <div className="form-group">
        <label htmlFor="jp-bambuddy-key">API key</label>
        <input
          id="jp-bambuddy-key"
          type="password"
          autoComplete="off"
          placeholder={state?.keySet ? 'Saved (paste a new one to replace it)' : 'Paste the key'}
          value={apiKey}
          disabled={!state}
          onChange={(event) => setApiKey(event.target.value)}
        />
        <p className="setting-description">
          In Bambuddy, Settings → API Keys. Read Status imports the spools and the prints; add Manage Library to also send models. JusttPrint keeps the key on
          the backend and never shows it again.
        </p>
        {state?.keySet && (
          <button type="button" className="jp-link-button" onClick={() => void removeKey()} disabled={busy}>
            Remove the API key
          </button>
        )}
      </div>
      <div className="form-group checkbox-container">
        <input
          id="jp-bambuddy-import-prints"
          type="checkbox"
          checked={importPrints}
          disabled={!state}
          onChange={(event) => setImportPrints(event.target.checked)}
        />
        <label htmlFor="jp-bambuddy-import-prints">Import Bambuddy’s prints into the print history</label>
      </div>
      <p className="setting-description">
        Every 10 minutes, each print that ended in Bambuddy is logged on the library model of the same name, with its print time and grams (spools are not
        changed). Prints JusttPrint logged itself are merged, not counted twice. Names no model has wait on the Print Queue page.
        {state?.lastPrintSync?.at ? ` Last look: ${new Date(state.lastPrintSync.at).toLocaleString()}.` : ''}
      </p>
      <div className="form-group checkbox-container">
        <input id="jp-bambuddy-sync-spools" type="checkbox" checked={syncSpools} disabled={!state} onChange={(event) => setSyncSpools(event.target.checked)} />
        <label htmlFor="jp-bambuddy-sync-spools">Keep the spools up to date from Bambuddy</label>
      </div>
      <p className="setting-description">
        Every 10 minutes, as Filament’s Import from Bambuddy with Update spools imported before: new spools in Bambuddy come in, and the ones imported from it
        take Bambuddy’s grams used and whether they are archived. Bambuddy’s grams win, so weigh those spools in Bambuddy.
        {state?.lastSpoolSync?.at ? ` Last update: ${new Date(state.lastSpoolSync.at).toLocaleString()}.` : ''}
        {state?.lastSpoolSync?.error ? ` The last one failed: ${state.lastSpoolSync.error}` : ''}
      </p>
    </ModalDialog>
  );
}
