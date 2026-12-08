import { formatBytes } from '../shell/Storage';

/** list-site-files (src/server/site-files.js): a Printables or Thingiverse file. */
export interface SiteFile {
  id: string;
  name: string;
  size: number | null;
  kind: string;
  /** A model file; G-code and project files are not. */
  model: boolean;
  /** Sliced for one printer (G-code, SLA): never ticked to start. */
  printer?: boolean;
  /** Ticked to start: model files, or every file but printer ones with JUSTTPRINT_DOWNLOAD_ALL_FILES. */
  ticked?: boolean;
}

/** Sliced for one printer (older lists have no `printer`). */
export const isPrinterFile = (file: SiteFile) => file.printer ?? (file.kind === 'gcode' || file.kind === 'sla');

/** The files ticked to start (older lists have no `ticked`: their model files). */
export const startTicked = (files: SiteFile[]) => files.filter((f) => f.ticked ?? f.model).map((f) => f.id);

/** The files of a Printables or Thingiverse model to tick for download (Add Links). */
export function FileChecklist({
  files,
  chosen,
  onChange,
  disabled = false
}: {
  files: SiteFile[];
  chosen: string[];
  onChange: (ids: string[]) => void;
  disabled?: boolean;
}) {
  const toggle = (id: string, on: boolean) => onChange(on ? [...new Set([...chosen, id])] : chosen.filter((c) => c !== id));
  // Files sliced for one printer come first, under their own heading, so it is plain they are not ticked.
  const printerFiles = files.filter(isPrinterFile);
  const otherFiles = files.filter((f) => !isPrinterFile(f));
  const row = (file: SiteFile) => (
    <li key={file.id}>
      <label className="jp-mw-download__row">
        <input type="checkbox" checked={chosen.includes(file.id)} disabled={disabled} onChange={(event) => toggle(file.id, event.target.checked)} />
        <span className="jp-mw-profiles__name" title={file.name}>
          {file.name}
          {file.kind === 'gcode' && <span className="jp-mw-profiles__tag">G-code</span>}
          {file.kind === 'sla' && <span className="jp-mw-profiles__tag">SLA</span>}
        </span>
        <span className="jp-upload__size">{file.size ? formatBytes(file.size) : ''}</span>
      </label>
    </li>
  );
  return (
    <div className="jp-mw-profiles">
      <div className="jp-mw-profiles__top">
        <span className="jp-mw-profiles__count">
          Files: {chosen.length} of {files.length} chosen
        </span>
        <button type="button" className="jp-mw-profiles__all" disabled={disabled} onClick={() => onChange(files.filter((f) => f.model).map((f) => f.id))}>
          Models
        </button>
        <button type="button" className="jp-mw-profiles__all" disabled={disabled} onClick={() => onChange(files.map((f) => f.id))}>
          All
        </button>
        <button type="button" className="jp-mw-profiles__all" disabled={disabled} onClick={() => onChange([])}>
          None
        </button>
      </div>
      <ul className="jp-mw-profiles__list">
        {printerFiles.length > 0 && (
          <li className="jp-mw-profiles__group">
            <span>Sliced for one printer (G-code, SLA): not ticked</span>
            <button
              type="button"
              className="jp-mw-profiles__all"
              disabled={disabled}
              onClick={() => onChange([...new Set([...chosen, ...printerFiles.map((f) => f.id)])])}
            >
              Tick these
            </button>
          </li>
        )}
        {printerFiles.map(row)}
        {printerFiles.length > 0 && otherFiles.length > 0 && (
          <li className="jp-mw-profiles__group">
            <span>Model and other files</span>
          </li>
        )}
        {otherFiles.map(row)}
      </ul>
    </div>
  );
}
