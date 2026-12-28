import { useEffect, useState } from 'react';
import { filament, type BambuddyImport, type BambuddyStatus } from '../api';
import { Button } from '../components/Button';
import { Modal } from '../components/Overlay';
import { useCan } from '../session';
import { navigate } from '../shell/routes';
import { errorText, Field, FormModal, useSave } from './SpoolDialogs';

/*
 * Import from Bambuddy (fork: ebrodeur/JusttPrint): the spools of Bambuddy's own inventory, over
 * its API with an API key (src/server/bambuddy.js), or from the CSV its Inventory page exports.
 * Admins connect Bambuddy in Settings → Integrations → Bambuddy (bambuddy/BambuddySettingsDialog.tsx).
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
  const [update, setUpdate] = useState(true);
  const [file, setFile] = useState<File | null>(null);
  const [done, setDone] = useState<BambuddyImport | null>(null);
  const { busy, error, run } = useSave();

  useEffect(() => {
    filament
      .bambuddy()
      .then(setStatus, () =>
        setStatus({ url: '', openUrl: '', keySet: false, lastImport: null, importPrints: false, lastPrintSync: null, syncSpools: false, lastSpoolSync: null })
      );
  }, []);

  const connected = !!status?.url && !!status.keySet;
  const save = () =>
    run(
      async () => {
        if (file) {
          const text = await file.text();
          setDone(await filament.importBambuddy({ csv: text, update }));
          return;
        }
        if (!connected)
          throw new Error(isAdmin ? 'Connect Bambuddy in Settings first, or choose the CSV Bambuddy exported' : 'Choose the CSV Bambuddy exported');
        setDone(await filament.importBambuddy({ update }));
      },
      () => {}
    );
  /** Settings → Integrations → Bambuddy, where an admin connects it. */
  const openSettings = () => {
    onClose();
    navigate('settings', 'bambuddy');
  };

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

  return (
    <FormModal id="jp-bambuddy" title="Import from Bambuddy" onClose={onClose} onSubmit={save} saveLabel="Import" busy={busy || !status} error={error}>
      <div className="jp-bambuddy">
        <p className="jp-meta">
          Brings in the spools of Bambuddy’s inventory: brands, filaments (brand, material and color), places and each spool’s Bambu RFID, so the AMS knows it.
          Importing again adds the new spools{update ? ' and updates the grams used of the ones already here' : ''}.
        </p>
        <p className="jp-meta" id="jp-bambuddy-connection">
          {connected
            ? `Imports from Bambuddy at ${status?.url}.`
            : isAdmin
              ? 'Bambuddy is not connected yet: enter its address and an API key in Settings, or import the CSV it exports.'
              : 'An admin connects Bambuddy in Settings. Until then, import the CSV it exports.'}
          {isAdmin && (
            <>
              {' '}
              <button type="button" className="jp-link-button" id="jp-bambuddy-settings-link" onClick={openSettings}>
                {connected ? 'Connection settings' : 'Connect Bambuddy'}
              </button>
            </>
          )}
        </p>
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
