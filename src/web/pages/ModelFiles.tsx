import { useRef, useState, type ReactNode } from 'react';
import { Download, ExternalLink, Upload } from 'lucide-react';
import { Button } from '../components/Button';
import { Fold } from '../components/Fold';
import { runSearch } from '../filters/search';
import { useCan, useCurrentUser } from '../session';
import { formatFileSize } from '../library/paths';
import { navigate } from '../shell/routes';
import { openSetting } from '../links/SiteSetup';
import { SITE_LABELS, gcodeSummary, uploadToModel, type SiteDetailsResult } from '../makerworld/makerworld';
import { filterGroups, groupModelFiles, type FileGroup, type ListedFile, type MissingRow } from './fileGroups';

/** More files than this: the groups start folded (the one with this model open) and a filter box shows. */
const FOLD_OVER = 12;

/** The line about the site: "22 of 22 print profiles and 83 of 83 model files are here." */
export function siteStatusLine(result: SiteDetailsResult): string {
  const { details, check } = result;
  if (!details || !check) return '';
  if (details.site !== 'makerworld') {
    // The missing files are listed below, greyed: no names here.
    const { total, have, printerSkipped } = check.files;
    const sliced = printerSkipped ? ` (${printerSkipped} G-code or SLA ${printerSkipped === 1 ? 'file' : 'files'} not counted)` : '';
    const label = SITE_LABELS[details.site] || 'the site';
    if (!total) return `${label} lists no files${sliced}.`;
    return `${have} of ${total} ${total === 1 ? 'file' : 'files'} from ${label}${sliced} ${have === 1 ? 'is' : 'are'} in the library${have === total ? '.' : ': the rest are listed, greyed.'}`;
  }
  const parts = [];
  if (check.profiles) parts.push(`${check.profiles.have} of ${check.profiles.total} print profiles`);
  if (check.files.total) parts.push(`${check.files.have} of ${check.files.total} model files`);
  if (!parts.length) return '';
  const all = (!check.profiles || check.profiles.have === check.profiles.total) && check.files.have === check.files.total;
  return `${parts.join(' and ')} from MakerWorld ${parts.length > 1 || (check.profiles ? check.profiles.have : check.files.have) !== 1 ? 'are' : 'is'} in the library${all ? '.' : ': the rest are listed, greyed.'}`;
}

/** The site's part of the Files list: what is in the library, and Download / Upload to Library. */
function SiteActions({ result, currentPath, onChanged }: { result: SiteDetailsResult; currentPath: string; onChanged: () => void }) {
  const canDownload = useCan('editor');
  const isAdmin = useCurrentUser()?.role === 'admin';
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const details = result.details!;
  const downloads = result.downloads || [];
  const label = SITE_LABELS[details.site] || 'the site';
  const status = siteStatusLine(result);
  const check = result.check;
  const incomplete = !!check && (check.files.have < check.files.total || (!!check.profiles && check.profiles.have < check.profiles.total));

  async function upload(files: File[]) {
    if (!files.length) return;
    setBusy(true);
    setMessage('Uploading…');
    try {
      const answer = await uploadToModel(details.url, files, (p) => setMessage(`Uploading ${p.label}: ${Math.round((p.received / (p.total || 1)) * 100)}%`));
      setMessage(answer.summary);
      if (answer.ok) {
        await runSearch({ force: true, preserveScroll: true });
        onChanged();
      }
    } catch (error) {
      setMessage(`Uploading the files failed: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="jp-model-files__site">
      {status && <p className={`jp-meta jp-model-files__status${incomplete ? ' is-incomplete' : ''}`}>{status}</p>}
      {details.filesNeedToken && <p className="jp-meta">Thingiverse lists the files only with an API token (Settings → Integrations → Thingiverse).</p>}
      {canDownload && (
        <div className="jp-model-files__actions">
          {details.site === 'makerworld' ? (
            <Button
              size="sm"
              icon={Download}
              id="jp-mw-download"
              title="Download MakerWorld's print profiles (3MF projects) into this model"
              onClick={() => window.openMakerWorldDownload?.(details, { profileId: downloads.find((d) => d.filePath === currentPath)?.profileId, downloads })}
            >
              Download Print Profiles…
            </Button>
          ) : details.filesNeedToken ? (
            isAdmin && (
              <Button size="sm" onClick={() => openSetting('thingiverse')}>
                Open Thingiverse Settings
              </Button>
            )
          ) : (
            details.site === 'thingiverse' && (
              <Button
                size="sm"
                icon={Download}
                id="jp-site-download"
                title={`Download files from ${label} into this model`}
                disabled={!details.files.length}
                onClick={() => window.openSiteFilesDownload?.(details, downloads)}
              >
                Download Files…
              </Button>
            )
          )}
          <a
            className="jp-btn jp-btn--secondary jp-btn--sm jp-model-files__link"
            href={details.url}
            target="_blank"
            rel="noopener noreferrer"
            id={details.site === 'makerworld' ? 'jp-mw-get-files' : 'jp-site-get-files'}
          >
            Get Files on {label} <ExternalLink size={12} aria-hidden="true" />
          </a>
          <Button
            size="sm"
            icon={Upload}
            id={details.site === 'makerworld' ? 'jp-mw-upload' : 'jp-site-upload'}
            title={`Adds the files, or ${label}'s zip of them, to this model`}
            disabled={busy}
            onClick={() => input.current?.click()}
          >
            Upload to Library…
          </Button>
          <input
            ref={input}
            type="file"
            multiple
            hidden
            id={details.site === 'makerworld' ? 'jp-mw-upload-input' : 'jp-site-upload-input'}
            onChange={(event) => {
              const chosen = Array.from(event.target.files || []);
              event.target.value = '';
              void upload(chosen);
            }}
          />
        </div>
      )}
      {details.site === 'makerworld' && canDownload && (
        <p className="jp-meta jp-model-files__hint">
          MakerWorld lets only a browser download the model files: get them there (one zip is fine), then Upload to Library adds them here.
        </p>
      )}
      {details.site === 'printables' && canDownload && (
        <p className="jp-meta jp-model-files__hint">
          Printables lets only a browser download files: get them there (Download all model files gives one zip), then Upload to Library adds them here.
        </p>
      )}
      {message && (
        <p className="jp-meta" role="status" id="jp-model-files-message">
          {message}
        </p>
      )}
    </div>
  );
}

/**
 * The site's notes on its files: what each G-code file was sliced for (printer, material, layers,
 * time, grams), on the downloaded file's row and on the missing one's. G-code and SLA files not
 * downloaded are left out of the check's count but still listed, greyed, with that note.
 */
export function withSiteNotes(files: ListedFile[], site: SiteDetailsResult | null): { listed: ListedFile[]; missing: MissingRow[] } {
  const details = site?.details;
  const siteFiles = details && details.site !== 'makerworld' ? details.files : [];
  const byId = new Map(siteFiles.filter((f) => f.id).map((f) => [f.id!, f]));
  const noteOf = (id: string | null | undefined) => {
    const print = id ? byId.get(id)?.print : undefined;
    return print ? gcodeSummary(print) || null : null;
  };
  const idOfPath = new Map((site?.downloads || []).map((d) => [d.filePath, d.profileId.replace(/^file:/, '')]));
  const listed = files.map((file) => {
    const note = noteOf(idOfPath.get(file.filePath));
    return note ? { ...file, note } : file;
  });
  const missing: MissingRow[] = (site?.check?.files.missing || []).map((file) => ({ ...file, note: noteOf(file.id) }));
  if (site?.check) {
    const have = new Set(idOfPath.values());
    const listedIds = new Set(missing.map((file) => file.id));
    for (const file of siteFiles) {
      const printer = file.type === 'gcode' || file.type === 'sla';
      if (!printer || !file.id || have.has(file.id) || listedIds.has(file.id)) continue;
      const sliced = noteOf(file.id);
      missing.push({
        id: file.id,
        name: file.name,
        folder: null,
        size: file.size,
        note: sliced ? `Sliced for ${sliced}` : file.type === 'sla' ? 'SLA' : 'G-code'
      });
    }
  }
  return { listed, missing };
}

function Note({ text }: { text: string | null | undefined }) {
  return text ? <span className="jp-meta jp-model-files__note">{text}</span> : null;
}

function CompactRow({ file, current }: { file: ListedFile; current: boolean }) {
  const name = file.fileName || file.filePath.split(/[\\/]/).pop() || '';
  return (
    <li className="jp-model-files__row" data-filepath={file.filePath}>
      {current ? (
        <strong title={name}>{name}</strong>
      ) : (
        <button type="button" className="jp-link-button" title={name} onClick={() => navigate('model', file.filePath)}>
          {name}
        </button>
      )}
      {file.size ? <span className="jp-meta">{formatFileSize(file.size)}</span> : null}
      <Note text={file.note} />
    </li>
  );
}

function GroupRows({
  group,
  currentPath,
  compact,
  row
}: {
  group: FileGroup;
  currentPath: string;
  compact: boolean;
  row: (file: ListedFile, current: boolean) => ReactNode;
}) {
  return (
    <ul className={compact ? 'jp-model-files__list' : 'jp-model-page__file-rows'}>
      {group.files.map((file) =>
        compact ? <CompactRow key={file.filePath} file={file} current={file.filePath === currentPath} /> : row(file, file.filePath === currentPath)
      )}
      {group.missing.map((file) => (
        <li key={`missing:${file.folder || ''}${file.name}`} className="jp-model-files__row is-missing" title="Listed by the site, not in the library">
          <span>{file.name}</span>
          <span className="jp-meta">not downloaded{file.size ? ` · ${formatFileSize(file.size)}` : ''}</span>
          <Note text={file.note} />
        </li>
      ))}
    </ul>
  );
}

/**
 * The model's Files: the files beside it and its parts, in groups (its print profiles, and each
 * folder inside its folder) that fold when there are many; the site's files not downloaded yet,
 * greyed; and the site's downloads (Download Print Profiles, Upload to Library, Download Files).
 * The details sidebar (`compact`) lists names; the page, rows with 3D, Open and Download.
 */
export function ModelFiles({
  files,
  currentPath,
  folder,
  site,
  compact,
  row,
  extra,
  onChanged
}: {
  files: ListedFile[];
  currentPath: string;
  /** The model's folder. */
  folder: string;
  site: SiteDetailsResult | null;
  compact: boolean;
  row: (file: ListedFile, current: boolean) => ReactNode;
  /** Shown under the heading (the page's folder links). */
  extra?: ReactNode;
  onChanged: () => void;
}) {
  const [filter, setFilter] = useState('');
  const details = site?.details || null;
  const profileIds = new Set((details?.profiles || []).map((p) => p.id));
  const profilePaths = new Set((site?.downloads || []).filter((d) => profileIds.has(d.profileId)).map((d) => d.filePath));
  const { listed, missing } = withSiteNotes(files, site);
  const all = groupModelFiles(listed, site?.check?.folders?.[0] || folder, {
    profilePaths,
    missing,
    missingProfiles: site?.check?.profiles?.missing || []
  });
  const groups = filterGroups(all, filter);
  const total = files.length;
  const many = total + missing.length + (site?.check?.profiles?.missing.length || 0) > FOLD_OVER;
  const single = all.length === 1 && !many;
  return (
    <section
      className="jp-card jp-model-page__panel jp-model-files"
      aria-labelledby={compact ? undefined : 'jp-model-page-files'}
      aria-label={compact ? `Files (${total})` : undefined}
    >
      <h2 className="jp-panel-title" id={compact ? undefined : 'jp-model-page-files'}>
        Files <span className="jp-meta">{Math.max(total, 1)}</span>
      </h2>
      {extra}
      {details && site && <SiteActions result={site} currentPath={currentPath} onChanged={onChanged} />}
      {many && (
        <input
          type="search"
          className="jp-input jp-model-files__filter"
          placeholder={`Find among ${total} files`}
          aria-label="Find a file"
          value={filter}
          onChange={(event) => setFilter(event.target.value)}
        />
      )}
      <div id={compact ? undefined : 'jp-model-page-file-grid'}>
        {single || !groups.length ? (
          groups[0] ? (
            <GroupRows group={groups[0]} currentPath={currentPath} compact={compact} row={row} />
          ) : (
            <p className="jp-meta">{filter ? 'No file has that in its name.' : 'No files.'}</p>
          )
        ) : (
          groups.map((group) => {
            const hasCurrent = group.files.some((file) => file.filePath === currentPath);
            // "3 of 38" when some of the site's files in this group are missing, "23 not downloaded" when all are.
            const count = !group.missing.length
              ? group.files.length
              : group.files.length
                ? `${group.files.length} of ${group.files.length + group.missing.length}`
                : `${group.missing.length} not downloaded`;
            return (
              <Fold
                key={`${group.id}:${filter ? 'filtered' : ''}`}
                id={`files:${group.id}`}
                title={group.title}
                count={count}
                remembered={false}
                open={!!filter || !many || hasCurrent || group.files.length + group.missing.length <= 3}
                className="jp-model-files__group"
              >
                <GroupRows group={group} currentPath={currentPath} compact={compact} row={row} />
              </Fold>
            );
          })
        )}
      </div>
    </section>
  );
}
