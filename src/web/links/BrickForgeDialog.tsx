import { useEffect, useRef, useState } from 'react';
import { Blocks, CheckCircle2, CircleAlert, FileUp, LoaderCircle } from 'lucide-react';
import { callAction } from '../api';
import { Button } from '../components/Button';
import { Modal } from '../components/Overlay';
import { Tabs } from '../components/Tabs';
import { runSearch } from '../filters/search';
import { exposeGlobal, onServerEvent, showMessage } from '../page';
import { formatBytes } from '../shell/Storage';
import { navigate } from '../shell/routes';
import { notAddedLine } from '../media/media';
import { MOC_ACCEPT, formatsFor, isMocFile, mocName, partsLibraryLine, type LegoFormat, type LegoSet, type LegoSource } from './brickforge';

declare global {
  interface Window {
    /** Open Add LEGO Set (BrickForge): a set number or page to look up, or the Custom Model tab. */
    openBrickForge?: (text?: string, tab?: 'set' | 'moc') => void;
  }
}

/** brickforge-import (src/server/brickforge.js). */
interface ImportResult {
  /** Stop was pressed: nothing was added. */
  stopped?: boolean;
  folder: string;
  set?: string;
  name: string | null;
  mainFile: string | null;
  inLibrary: number;
  saved: string[];
  zip: string | null;
  warning: string | null;
  notAdded?: { name: string; reason: string }[];
}

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));
const SOURCE_KEY = 'justtprint.brickforgeSource';
const FORMAT_KEY = 'justtprint.brickforgeFormat';

function stored(key: string): string {
  try {
    return localStorage.getItem(key) || '';
  } catch {
    return '';
  }
}

function store(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* private window */
  }
}

/** Read a file as base64 (no data: prefix). */
function readBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || '').replace(/^data:[^,]*,/, ''));
    reader.onerror = () => reject(reader.error || new Error('The file could not be read'));
    reader.readAsDataURL(file);
  });
}

/** The largest parts list file sent (src/server/brickforge.js MAX_MOC_BYTES). */
const MAX_MOC_BYTES = 20 * 1024 * 1024;

type Tab = 'set' | 'moc';

/**
 * Add LEGO Set: a LEGO set number (or its Rebrickable, Brickset or LEGO.com page) → the set's
 * printable files from BrickForge (brickforge.xyz), into a folder of its own in the Upload folder.
 * Custom Model (MOC): a model's parts list file (Studio, LDraw, BrickStore, BrickLink…) made
 * printable the same way. Two sources: BrickForge's converter (every piece, from the LDraw library)
 * and the BrickForge Parts Library (pieces modeled by hand for printing; some sets ready-made).
 * Editors and admins.
 */
export function BrickForgeDialog() {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<Tab>('set');
  const [text, setText] = useState('');
  const [found, setFound] = useState<LegoSet | null>(null);
  const [lookError, setLookError] = useState('');
  const [looking, setLooking] = useState(false);
  const [mocFile, setMocFile] = useState<File | null>(null);
  const [mocTitle, setMocTitle] = useState('');
  const [mocProblem, setMocProblem] = useState('');
  const [source, setSource] = useState<LegoSource>(() => (stored(SOURCE_KEY) === 'parts' ? 'parts' : 'converter'));
  const [format, setFormat] = useState<LegoFormat>(() =>
    ['bambu', 'orca', 'none'].includes(stored(FORMAT_KEY)) ? (stored(FORMAT_KEY) as LegoFormat) : 'bambu'
  );
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const [folder, setFolder] = useState('');
  const lookId = useRef(0);
  const input = useRef<HTMLInputElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const running = useRef<{ set?: string; moc?: string; source: LegoSource } | null>(null);

  useEffect(
    () =>
      exposeGlobal('openBrickForge', (initial?: string, startTab?: Tab) => {
        setOpen(true);
        setResult(null);
        setTab(startTab === 'moc' ? 'moc' : 'set');
        if (initial) setText(initial);
        setTimeout(() => (startTab === 'moc' ? fileInput.current : input.current)?.focus(), 0);
        void callAction<{ uploadFolder: string }>('get-upload-folder')
          .then((inbox) => setFolder(inbox?.uploadFolder || ''))
          .catch(() => setFolder(''));
      }),
    []
  );

  // What BrickForge is doing with the set or model being made.
  useEffect(() => {
    if (!open) return undefined;
    return onServerEvent('brickforge-progress', (data: { set?: string; moc?: string; text: string; received: number | null; total: number | null }) => {
      const now = running.current;
      if (!now || (now.set ? data.set !== now.set : data.moc !== now.moc)) return;
      setStatus(data.received ? `${data.text}: ${formatBytes(data.received)}${data.total ? ` of ${formatBytes(data.total)}` : ''}` : data.text);
    });
  }, [open]);

  // Look the set up shortly after typing stops.
  useEffect(() => {
    if (!open) return undefined;
    const id = ++lookId.current;
    const ref = text.trim();
    setFound(null);
    setLookError('');
    if (!ref) return undefined;
    const timer = setTimeout(async () => {
      setLooking(true);
      try {
        const answer = await callAction<LegoSet | { error: string; notFound: boolean }>('brickforge-look-up', ref);
        if (id !== lookId.current) return;
        if ('error' in answer) setLookError(answer.error);
        else setFound(answer);
      } catch (error) {
        if (id === lookId.current) setLookError(errorText(error));
      } finally {
        if (id === lookId.current) setLooking(false);
      }
    }, 600);
    return () => clearTimeout(timer);
  }, [text, open]);

  const formats = formatsFor(source, tab);
  const chosenFormat = formats.some((f) => f.id === format) ? format : formats[0].id;
  const library = tab === 'set' ? found?.partsLibrary || null : null;
  const partsUnavailable = tab === 'set' && source === 'parts' && !!found && (!library || library.available === 0);
  const already = tab === 'set' && found ? found.existing[source] : [];
  const ready = tab === 'set' ? !!found && !partsUnavailable : !!mocFile && !mocProblem;

  function pickMoc(file: File | null) {
    setResult(null);
    setMocFile(file);
    setMocProblem(
      !file
        ? ''
        : !isMocFile(file.name)
          ? `BrickForge reads ${MOC_ACCEPT.split(',').join(', ')} files.`
          : file.size > MAX_MOC_BYTES
            ? 'The file is larger than 20 MB.'
            : ''
    );
    if (file) setMocTitle(mocName(file.name));
  }

  async function start() {
    if (!ready || busy) return;
    if (!folder) {
      setOpen(false);
      navigate('settings', 'organize');
      await showMessage('Add LEGO Set', 'Choose the Upload folder first (it is where every download goes), then try again.');
      return;
    }
    setBusy(true);
    setResult(null);
    setStatus('Starting');
    try {
      let done: ImportResult;
      if (tab === 'set' && found) {
        running.current = { set: found.set, source };
        done = await callAction<ImportResult>('brickforge-import', { set: found.set, source, format: chosenFormat });
      } else if (mocFile) {
        const name = mocName(mocTitle || mocFile.name);
        running.current = { moc: name, source };
        setStatus('Sending the parts list');
        const data = await readBase64(mocFile);
        done = await callAction<ImportResult>('brickforge-import', { moc: { fileName: mocFile.name, data, name }, source, format: chosenFormat });
      } else return;
      if (done.stopped) {
        setResult({ ok: false, text: 'Stopped. Nothing was added.' });
        return;
      }
      const parts = done.inLibrary > 1 ? ` (${done.inLibrary} files: the main model and its parts)` : '';
      const what = done.set ? `${done.set}${done.name ? ` ${done.name}` : ''}` : done.name || 'the model';
      setResult({
        ok: true,
        text:
          `Added ${what}${parts} into ${done.folder}.` +
          (done.zip ? ' The STL files by color are in the ZIP under Other Files.' : '') +
          (done.warning ? ` ${done.warning}.` : '') +
          (done.notAdded?.length ? ` ${notAddedLine(done.notAdded)}` : '')
      });
      if (done.set) {
        setFound((now) =>
          now && now.set === done.set
            ? { ...now, existing: { ...now.existing, [source]: [{ filePath: done.mainFile || '', fileName: done.name || done.set || '' }] } }
            : now
        );
      }
      await runSearch({ force: true, preserveScroll: true });
    } catch (error) {
      setResult({ ok: false, text: `Not added: ${errorText(error)}` });
    } finally {
      running.current = null;
      setBusy(false);
      setStatus('');
    }
  }

  function close() {
    if (busy) {
      if (running.current) void callAction('brickforge-stop', running.current);
      return;
    }
    setOpen(false);
    setText('');
    setFound(null);
    setResult(null);
    setMocFile(null);
    setMocTitle('');
    setMocProblem('');
  }

  const sourceChoices = (
    <fieldset className="jp-lego__choices" disabled={busy}>
      <legend className="jp-label">Where the pieces come from</legend>
      <label className="jp-mw-download__row jp-lego__choice">
        <input
          type="radio"
          name="jp-lego-source"
          id="jp-lego-source-converter"
          checked={source === 'converter'}
          onChange={() => {
            setSource('converter');
            store(SOURCE_KEY, 'converter');
          }}
        />
        <span>
          <strong>BrickForge converter</strong>: every piece, converted from the LDraw parts library and repaired for printing. Takes a few minutes in
          BrickForge's queue; some pieces may not convert.
        </span>
      </label>
      <label className="jp-mw-download__row jp-lego__choice">
        <input
          type="radio"
          name="jp-lego-source"
          id="jp-lego-source-parts"
          checked={source === 'parts'}
          onChange={() => {
            setSource('parts');
            store(SOURCE_KEY, 'parts');
          }}
        />
        <span>
          <strong>BrickForge Parts Library</strong>: only pieces modeled by hand for printing.{' '}
          <span id="jp-lego-coverage">{tab === 'set' ? partsLibraryLine(library) : 'Pieces not in the library are left out; the parts list says which.'}</span>
        </span>
      </label>
      {tab === 'set' && source === 'parts' && library && library.missing.length > 0 && (
        <details className="jp-lego__missing">
          <summary className="jp-meta">Pieces not in the Parts Library ({library.missing.length})</summary>
          <p className="jp-meta">{library.missing.join(', ')}</p>
        </details>
      )}

      <div className="form-group jp-lego__format">
        <label className="jp-label" htmlFor="jp-lego-format">
          Files
        </label>
        <select
          id="jp-lego-format"
          value={chosenFormat}
          disabled={formats.length < 2}
          onChange={(event) => {
            setFormat(event.target.value as LegoFormat);
            store(FORMAT_KEY, event.target.value);
          }}
        >
          {formats.map((f) => (
            <option key={f.id} value={f.id}>
              {f.label}
              {tab === 'set' && source === 'parts' && library?.ready.includes(f.id) ? ' (ready to download)' : ''}
            </option>
          ))}
        </select>
        <p className="jp-meta">{formats.find((f) => f.id === chosenFormat)?.hint}</p>
      </div>
    </fieldset>
  );

  return (
    <Modal
      open={open}
      onClose={close}
      title="Add LEGO Set"
      className="jp-upload jp-lego"
      id="jp-lego-dialog"
      footer={
        <>
          {result?.ok && !busy && (
            <Button
              onClick={() => {
                close();
                navigate('models');
              }}
            >
              Show Models
            </Button>
          )}
          <Button id="jp-lego-close" onClick={close}>
            {busy ? 'Stop' : 'Close'}
          </Button>
          <Button variant="primary" icon={Blocks} id="jp-lego-start" disabled={busy || !ready} onClick={() => void start()}>
            {busy ? 'Adding…' : tab === 'moc' ? 'Make Printable' : already.length ? 'Download Again' : 'Add Set'}
          </Button>
        </>
      }
    >
      <div className={busy ? 'jp-lego__tabs is-busy' : 'jp-lego__tabs'}>
        <Tabs<Tab>
          label="What to add"
          value={tab}
          onChange={(next) => {
            if (busy) return;
            setTab(next);
            setResult(null);
          }}
          items={[
            { id: 'set', label: 'LEGO Set' },
            { id: 'moc', label: 'Custom Model (MOC)' }
          ]}
        />
      </div>

      {tab === 'set' && (
        <>
          <label className="jp-label" htmlFor="jp-lego-set">
            LEGO set number, or the set's page on Rebrickable, Brickset or LEGO.com
          </label>
          <input
            id="jp-lego-set"
            ref={input}
            className="jp-input"
            value={text}
            disabled={busy}
            spellCheck={false}
            placeholder="10281 or 10281-1"
            onChange={(event) => {
              setText(event.target.value);
              setResult(null);
            }}
          />
          <p className="jp-meta">
            BrickForge (brickforge.xyz) makes a set's pieces into printable files on request. The files go into a folder of their own in the Upload folder, with
            the set's photo and parts list.
          </p>

          {looking && (
            <p className="jp-meta jp-lego__looking">
              <LoaderCircle size={14} className="jp-spin" aria-hidden="true" /> Looking up the set…
            </p>
          )}
          {lookError && !looking && (
            <p className="jp-mw-download__problem" role="alert" id="jp-lego-error">
              {lookError}
            </p>
          )}

          {found && (
            <div className="jp-lego__set" id="jp-lego-found">
              {found.image && <img className="jp-lego__image" src={found.image} alt="" referrerPolicy="no-referrer" />}
              <div className="jp-lego__about">
                <strong className="jp-lego__name">{found.name || `Set ${found.set}`}</strong>
                <span className="jp-meta">
                  Set {found.set}
                  {found.parts ? ` · ${found.parts.toLocaleString()} pieces` : ''}
                </span>
                {(found.existing.converter.length > 0 || found.existing.parts.length > 0) && (
                  <span className="jp-meta jp-lego__existing">
                    In your library from{' '}
                    {[found.existing.converter.length ? 'BrickForge' : '', found.existing.parts.length ? 'the Parts Library' : '']
                      .filter(Boolean)
                      .join(' and ')}
                  </span>
                )}
              </div>
            </div>
          )}
          {found && sourceChoices}
          {found && !busy && already.length > 0 && (
            <p className="jp-meta" id="jp-lego-again">
              Already in your library from this source: Download Again adds the files into the same folder, keeping the ones already there.
            </p>
          )}
        </>
      )}

      {tab === 'moc' && (
        <>
          <p className="jp-meta">
            A model you built or downloaded (a MOC) in BrickLink Studio, LDCad, LeoCAD or another builder: give BrickForge its parts list and it makes the
            pieces printable. It reads these files: {MOC_ACCEPT.split(',').join(', ')} (a Studio model, an LDraw model, or a BrickStore, BrickLink or CSV parts
            list).
          </p>
          <div className="jp-lego__file">
            <input
              ref={fileInput}
              type="file"
              id="jp-lego-moc-file"
              accept={MOC_ACCEPT}
              disabled={busy}
              hidden
              onChange={(event) => {
                pickMoc(event.target.files?.[0] || null);
                event.target.value = '';
              }}
            />
            <Button icon={FileUp} id="jp-lego-moc-choose" disabled={busy} onClick={() => fileInput.current?.click()}>
              {mocFile ? 'Choose Another File' : 'Choose Parts List…'}
            </Button>
            {mocFile && (
              <span className="jp-meta jp-lego__file-name" id="jp-lego-moc-name">
                {mocFile.name} · {formatBytes(mocFile.size)}
              </span>
            )}
          </div>
          {mocProblem && (
            <p className="jp-mw-download__problem" role="alert" id="jp-lego-moc-problem">
              {mocProblem}
            </p>
          )}
          {mocFile && !mocProblem && (
            <>
              <label className="jp-label" htmlFor="jp-lego-moc-title">
                Name
              </label>
              <input
                id="jp-lego-moc-title"
                className="jp-input"
                value={mocTitle}
                disabled={busy}
                maxLength={120}
                onChange={(event) => setMocTitle(event.target.value)}
              />
              <p className="jp-meta">The model's title and its folder's name. The parts list file is kept with it, under Other Files.</p>
              {sourceChoices}
            </>
          )}
        </>
      )}

      {(busy || result) && (
        <p className={`jp-upload__summary jp-lego__status${result && !result.ok ? ' is-error' : ''}`} role="status" id="jp-lego-status">
          {busy ? (
            <LoaderCircle size={14} className="jp-spin" aria-hidden="true" />
          ) : result?.ok ? (
            <CheckCircle2 size={14} aria-hidden="true" />
          ) : (
            <CircleAlert size={14} aria-hidden="true" />
          )}{' '}
          {busy ? `${status}…` : result?.text}
        </p>
      )}
      {busy && (
        <p className="jp-meta">Closing this browser tab does not stop the download: it goes on in the background (the sidebar shows it). Stop cancels it.</p>
      )}
    </Modal>
  );
}
