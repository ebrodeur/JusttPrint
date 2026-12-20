import { useEffect, useState } from 'react';
import { filament, type BambuddyImport, type BambuddyStatus } from '../api';
import { Button } from '../components/Button';
import { Modal } from '../components/Overlay';
import { useCan } from '../session';
import { bambuddyChanged } from '../bambuddy/SendToBambuddy';
import { errorText, Field, FormModal, useSave } from './SpoolDialogs';

/*
 * Import from Bambuddy (fork: ebrodeur/JusttPrint): the spools of Bambuddy's own inventory, over
 * its API with an API key (src/server/bambuddy.js), or from the CSV its Inventory page exports.
 * Admins enter the address and key; the key never comes back to the browser.
 */

/** What an import did, in a sentence. */
export function importSummary(done: BambuddyImport): string {
  const parts = [`${done.imported} ${done.imported === 1 ? 'spool' : 'spools'} imported`];
  if (done.updated) parts.push(`${done.updated} brought up to date`);
  if (done.alreadyHere) parts.push(`${done.alreadyHere} already here`);
  if (done.skipped) parts.push(`${done.skipped} could not be read`);
  const made = done.brands + done.profiles + done.locations > 0 ? ` New: ${done.brands} brands, ${done.profiles} filaments, ${done.locations} places.` : '';
  return `${parts.join(', ')}.${made}`;
}

export function BambuddyDialog({ onClose }: { onClose: () => void }) {
  const isAdmin = useCan('admin');
  const [status, setStatus] = useState<BambuddyStatus | null>(null);
  const [url, setUrl] = useState('');
  const [openUrl, setOpenUrl] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [update, setUpdate] = useState(true);
  const [file, setFile] = useState<File | null>(null);
  const [test, setTest] = useState<{ ok: boolean; message: string } | null>(null);
  const [testing, setTesting] = useState(false);
  const [done, setDone] = useState<BambuddyImport | null>(null);
  const { busy, error, run } = useSave();

  useEffect(() => {
    filament.bambuddy().then(
      (found) => {
        setStatus(found);
        setUrl(found.url);
        setOpenUrl(found.openUrl);
      },
      () => setStatus({ url: '', openUrl: '', keySet: false, lastImport: null })
    );
  }, []);

  /** Admins: keep a changed address or a new key before testing or importing. */
  const saveConnection = async () => {
    if (!isAdmin || !status) return status;
    const input: { url?: string; openUrl?: string; apiKey?: string } = {};
    if (url.trim() !== status.url) input.url = url;
    if (openUrl.trim() !== status.openUrl) input.openUrl = openUrl;
    if (apiKey.trim()) input.apiKey = apiKey;
    if (!Object.keys(input).length) return status;
    const saved = await filament.saveBambuddy(input);
    setStatus(saved);
    setUrl(saved.url);
    setOpenUrl(saved.openUrl);
    setApiKey('');
    bambuddyChanged();
    return saved;
  };

  const runTest = async () => {
    setTesting(true);
    setTest(null);
    try {
      await saveConnection();
      setTest(await filament.testBambuddy());
    } catch (failure) {
      setTest({ ok: false, message: errorText(failure) });
    } finally {
      setTesting(false);
    }
  };

  const save = () =>
    run(
      async () => {
        if (file) {
          const text = await file.text();
          setDone(await filament.importBambuddy({ csv: text, update }));
          return;
        }
        const now = await saveConnection();
        if (!now?.url || !now.keySet) {
          throw new Error(isAdmin ? 'Enter Bambuddy’s address and an API key, or choose the CSV Bambuddy exported' : 'Choose the CSV Bambuddy exported');
        }
        setDone(await filament.importBambuddy({ update }));
      },
      () => {}
    );

  if (done) {
    return (
      <Modal
        open
        onClose={onClose}
        title="Imported from Bambuddy"
        id="jp-bambuddy-dialog"
        className="jp-filament-form"
        footer={
          <Button variant="primary" onClick={onClose}>
            Done
          </Button>
        }
      >
        <p id="jp-bambuddy-result">{importSummary(done)}</p>
        {done.problems.length > 0 && (
          <ul className="jp-meta">
            {done.problems.map((problem) => (
              <li key={problem}>{problem}</li>
            ))}
          </ul>
        )}
      </Modal>
    );
  }

  const connected = !!status?.url && !!status.keySet;
  return (
    <FormModal id="jp-bambuddy" title="Import from Bambuddy" onClose={onClose} onSubmit={save} saveLabel="Import" busy={busy || !status} error={error}>
      <div className="jp-bambuddy">
        <p className="jp-meta">
          Brings in the spools of Bambuddy’s inventory: brands, filaments (brand, material and color), places and each spool’s Bambu RFID, so the AMS knows it.
          Importing again adds the new spools{update ? ' and updates the grams used of the ones already here' : ''}.
        </p>
        {isAdmin ? (
          <>
            <Field
              label="Bambuddy’s address"
              htmlFor="jp-bambuddy-url"
              hint="Where JusttPrint reaches it: the computer Bambuddy runs on and its port, for example http://192.168.1.10:8000"
            >
              <input
                id="jp-bambuddy-url"
                className="jp-input"
                type="url"
                value={url}
                placeholder="http://192.168.1.10:8000"
                onChange={(event) => setUrl(event.target.value)}
              />
            </Field>
            <Field
              label="API key"
              htmlFor="jp-bambuddy-key"
              hint="In Bambuddy, Settings → API Keys. Read Status imports the spools; add Manage Library to also send models to Bambuddy (Send to Bambuddy on a model)."
            >
              <input
                id="jp-bambuddy-key"
                className="jp-input"
                type="password"
                autoComplete="off"
                value={apiKey}
                placeholder={status?.keySet ? 'Saved (type a new one to replace it)' : 'Paste the key'}
                onChange={(event) => setApiKey(event.target.value)}
              />
            </Field>
            <Field
              label="Address in the browser (optional)"
              htmlFor="jp-bambuddy-open-url"
              hint="Where Send to Bambuddy opens it, when your browser reaches Bambuddy at another address (a Tailscale name, for example)"
            >
              <input
                id="jp-bambuddy-open-url"
                className="jp-input"
                type="url"
                value={openUrl}
                placeholder={url.trim() || 'Same as the address'}
                onChange={(event) => setOpenUrl(event.target.value)}
              />
            </Field>
            <div className="jp-bambuddy__test">
              <Button size="sm" id="jp-bambuddy-test" disabled={testing || (!url.trim() && !status?.url)} onClick={() => void runTest()}>
                {testing ? 'Testing…' : 'Test'}
              </Button>
              {test && (
                <span className={test.ok ? 'jp-meta' : 'jp-filament-form__error'} id="jp-bambuddy-test-result" role="status">
                  {test.message}
                </span>
              )}
            </div>
          </>
        ) : (
          <p className="jp-meta" id="jp-bambuddy-connection">
            {connected
              ? `Imports from Bambuddy at ${status?.url}.`
              : 'An admin enters Bambuddy’s address and an API key here. Until then, import the CSV it exports.'}
          </p>
        )}
        <label className="jp-filament-form__check">
          <input id="jp-bambuddy-update" type="checkbox" checked={update} onChange={(event) => setUpdate(event.target.checked)} />
          <span>Update spools imported before (grams used, archived)</span>
        </label>
        <Field
          label="Or a file"
          htmlFor="jp-bambuddy-file"
          hint="Bambuddy’s Inventory → Export CSV. With a file chosen, the import reads it instead of asking Bambuddy."
        >
          <input id="jp-bambuddy-file" type="file" accept=".csv,text/csv" onChange={(event) => setFile(event.target.files?.[0] ?? null)} />
        </Field>
        {status?.lastImport && (
          <p className="jp-meta">
            Last import {new Date(status.lastImport.at).toLocaleString()}: {status.lastImport.imported} new, {status.lastImport.updated} updated.
          </p>
        )}
      </div>
    </FormModal>
  );
}
