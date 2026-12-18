import { useEffect, useState } from 'react';
import { Download, ExternalLink, RefreshCw } from 'lucide-react';
import { callAction } from '../api';
import { Button } from '../components/Button';
import { Modal } from '../components/Overlay';
import { runSearch } from '../filters/search';
import { exposeGlobal } from '../page';
import { useCan } from '../session';
import { SITE_LABELS, missingNames, type DownloadCheck } from '../makerworld/makerworld';

declare global {
  interface Window {
    openDownloadCheck?: () => void;
  }
}

/** A downloaded model that misses files the site lists, or could not be checked (download-check.js). */
export interface CheckedModel {
  key: string;
  site: string;
  title: string;
  url: string;
  mainFile: string | null;
  folder: string | null;
  files: DownloadCheck['files'] | null;
  profiles: DownloadCheck['profiles'] | null;
  error: string | null;
}

export interface LibraryCheck {
  checked: number;
  complete: number;
  models: CheckedModel[];
}

/** The line above the list: how many downloaded models were checked and how many miss files. */
export function libraryCheckLine(result: LibraryCheck): string {
  if (!result.checked) return 'No models downloaded from MakerWorld, Printables or Thingiverse yet.';
  const what = result.checked === 1 ? 'downloaded model' : 'downloaded models';
  if (result.complete === result.checked) return `All ${result.checked} ${what} have every file their site lists.`;
  const incomplete = result.models.filter((m) => !m.error).length;
  const unchecked = result.models.length - incomplete;
  return [
    `Checked ${result.checked} ${what}: ${result.complete} complete`,
    incomplete ? `, ${incomplete} missing files` : '',
    unchecked ? `, ${unchecked} not checked` : '',
    '.'
  ].join('');
}

/** "Files: 33 of 35 · Print profiles: 21 of 22" for one model. */
export function countsLine(model: CheckedModel): string {
  const parts = [];
  if (model.files) parts.push(`${model.site === 'makerworld' ? 'Model files' : 'Files'}: ${model.files.have} of ${model.files.total}`);
  if (model.profiles) parts.push(`Print profiles: ${model.profiles.have} of ${model.profiles.total}`);
  return parts.join(' · ');
}

/**
 * Check Downloads (Settings → Library): every model downloaded from MakerWorld, Printables or
 * Thingiverse against the files its site lists. Lists the ones missing files, with Download Missing
 * (Printables and Thingiverse files, MakerWorld print profiles); MakerWorld's separate model files
 * are only downloadable in a browser, then added with Add Downloaded Files on the model.
 */
export function DownloadCheckDialog() {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<LibraryCheck | null>(null);
  const [asked, setAsked] = useState(false);
  const [message, setMessage] = useState('');
  const [working, setWorking] = useState<string | null>(null);
  const canDownload = useCan('editor');

  async function run(refresh: boolean) {
    setBusy(true);
    setMessage('');
    try {
      setResult(await callAction<LibraryCheck>('check-site-downloads', { refresh }));
      if (refresh) setAsked(true);
    } catch (error) {
      setMessage(`Could not check: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      setBusy(false);
    }
  }

  useEffect(
    () =>
      exposeGlobal('openDownloadCheck', () => {
        setResult(null);
        setAsked(false);
        setMessage('');
        setOpen(true);
        void run(false);
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );

  async function downloadMissing(model: CheckedModel) {
    setWorking(model.key);
    setMessage('');
    try {
      if (model.site === 'makerworld') {
        const request = { url: model.url, profileIds: (model.profiles?.missing || []).map((p) => p.id) };
        let answer = await callAction<{ signIn?: boolean; error?: string; saved?: string[]; warning?: string | null }>('makerworld-download', request);
        if (answer.signIn) {
          if (!(await window.signInMakerWorld?.(answer.error))) {
            setMessage('Not downloaded: MakerWorld needs a sign-in.');
            return;
          }
          answer = await callAction('makerworld-download', request);
        }
        setMessage(`${model.title}: downloaded ${(answer.saved || []).length} print profiles.${answer.warning ? ` ${answer.warning}.` : ''}`);
      } else {
        const fileIds = (model.files?.missing || []).map((f) => f.id).filter((id): id is string => !!id);
        const answer = await callAction<{ saved: string[]; warning?: string | null }>('site-download-files', { url: model.url, fileIds });
        setMessage(
          `${model.title}: downloaded ${answer.saved.length} ${answer.saved.length === 1 ? 'file' : 'files'}.${answer.warning ? ` ${answer.warning}.` : ''}`
        );
      }
      await runSearch({ force: true, preserveScroll: true });
      await run(false);
    } catch (error) {
      setMessage(`${model.title}: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      setWorking(null);
    }
  }

  const close = () => {
    if (!busy && !working) setOpen(false);
  };

  return (
    <Modal
      open={open}
      onClose={close}
      title="Check Downloads"
      className="jp-download-check"
      footer={
        <>
          <Button icon={RefreshCw} id="jp-download-check-refresh" disabled={busy || !!working} onClick={() => run(true)}>
            {busy && asked ? 'Asking the sites…' : 'Ask the Sites Again'}
          </Button>
          <Button onClick={close} disabled={busy || !!working}>
            Close
          </Button>
        </>
      }
    >
      <p className="jp-meta">
        Each model downloaded from MakerWorld, Printables or Thingiverse is checked against the files its site lists, by what was downloaded and by files of the
        same name and size in its folder. G-code and SLA files, sliced for one printer, count only when downloaded. This uses the lists kept from the last
        download; <strong>Ask the Sites Again</strong> gets them again to find files added since (a few seconds a model).
      </p>
      <p className="jp-download-check__summary" role="status" id="jp-download-check-summary">
        {busy ? 'Checking…' : result ? libraryCheckLine(result) : ''}
      </p>
      {message && (
        <p className="jp-meta" role="alert" id="jp-download-check-message">
          {message}
        </p>
      )}
      {result && result.models.length > 0 && (
        <ul className="jp-download-check__list" id="jp-download-check-list">
          {result.models.map((model) => {
            const missingProfiles = model.profiles?.missing.length || 0;
            const missingFiles = model.files?.missing.length || 0;
            const downloadable = model.site === 'makerworld' ? missingProfiles > 0 : missingFiles > 0;
            return (
              <li key={model.key} className="jp-download-check__model">
                <div className="jp-download-check__top">
                  <button
                    type="button"
                    className="jp-download-check__title"
                    disabled={!model.mainFile}
                    title={model.folder || undefined}
                    onClick={() => {
                      if (!model.mainFile) return;
                      setOpen(false);
                      window.bundleHost?.openModel(model.mainFile);
                    }}
                  >
                    {model.title}
                  </button>
                  <span className="jp-meta">{SITE_LABELS[model.site] || model.site}</span>
                </div>
                {countsLine(model) && <p className="jp-meta">{countsLine(model)}</p>}
                {model.error && <p className="jp-meta jp-mw__note is-incomplete">{model.error}</p>}
                {missingProfiles > 0 && <p className="jp-meta">Print profiles not downloaded: {missingNames(model.profiles!.missing)}</p>}
                {missingFiles > 0 && (
                  <p className="jp-meta">
                    Not downloaded: {missingNames(model.files!.missing)}
                    {model.site === 'makerworld' &&
                      ' (MakerWorld lets only a browser download these: download them there, then use Add Downloaded Files on the model)'}
                  </p>
                )}
                <div className="jp-download-check__actions">
                  {canDownload && downloadable && (
                    <Button size="sm" icon={Download} disabled={busy || !!working} onClick={() => void downloadMissing(model)}>
                      {working === model.key ? 'Downloading…' : model.site === 'makerworld' ? 'Download Missing Profiles' : 'Download Missing'}
                    </Button>
                  )}
                  <a className="jp-mw__open" href={model.url} target="_blank" rel="noopener noreferrer">
                    Open on {SITE_LABELS[model.site] || 'the site'} <ExternalLink size={12} aria-hidden="true" />
                  </a>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </Modal>
  );
}
