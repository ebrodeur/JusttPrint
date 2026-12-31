import { useCallback, useEffect, useRef, useState } from 'react';
import { Download, FilePlus2, GitBranch, Pencil, RotateCcw, Trash2, Upload } from 'lucide-react';
import { revisionsApi, type ModelRevision, type RevisionDraft, type RevisionsInfo } from '../api';
import { Button } from '../components/Button';
import { ModalDialog } from '../components/ModalDialog';
import { timeAgo } from '../home/format';
import { formatFileSize } from '../library/paths';
import { onServerEvent, showMessage } from '../page';
import { newPictureFrom, when } from '../pages/ModelHistory';
import { useCan } from '../session';
import { navigate } from '../shell/routes';

/*
 * Revisions on the model page (fork: ebrodeur/JusttPrint; src/server/model-revisions.js): Revise,
 * the drafts Claude (through MCP) or you added, Publish as rev, and the revision log. Only people
 * publish: Claude adds drafts.
 */

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** The revision after `current`: .1 more, or the next whole number for a major change. */
export function nextRevision(current: string | null, major: boolean): string {
  const [whole, part] = String(current || '1.0')
    .split('.')
    .map((n) => Number(n) || 0);
  return major ? `${whole + 1}.0` : `${whole}.${part + 1}`;
}

/** Who made a draft or revision, and when: "Claude · 2 hours ago". */
const byline = (by: string | null, at: string) => [by, timeAgo(at)].filter(Boolean).join(' · ');

/** Download a draft's, a source file's or a revision's file. */
async function download(what: { draftId?: number; sourceIndex?: number; revisionId?: number }) {
  try {
    const { url } = await revisionsApi.downloadLink(what);
    const link = document.createElement('a');
    link.href = url;
    link.click();
  } catch (error) {
    await showMessage('Download', errorText(error));
  }
}

/** Upload a file to a one-time address, with progress. */
function putFile(url: string, file: File, onProgress: (fraction: number) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open('PUT', url);
    request.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress(event.loaded / event.total);
    };
    request.onload = () => {
      if (request.status < 300) return resolve();
      let message = `The upload failed (${request.status})`;
      try {
        message = JSON.parse(request.responseText).error || message;
      } catch {
        /* not JSON */
      }
      reject(new Error(message));
    };
    request.onerror = () => reject(new Error('The upload failed: the connection was lost'));
    request.send(file);
  });
}

/** Revise (More menu): start revisions, then open the model they are on (the copy in Modified). */
export async function startRevising(filePath: string) {
  try {
    const result = await revisionsApi.start(filePath);
    if (result.filePath !== filePath) navigate('model', result.filePath);
    if (result.created) {
      await showMessage(
        'Revise',
        result.copied
          ? 'This model is in Originals, which is never changed, so it was copied into Modified and linked to it. The copy is Rev 1.0: add drafts to it, or ask Claude to.'
          : 'Revisions started: the file as it is now is Rev 1.0. Add drafts here, or ask Claude to.'
      );
    }
  } catch (error) {
    await showMessage('Revise', errorText(error));
  }
}

/** The revisions of the model page's model, followed live. */
export function useRevisions(filePath: string) {
  const [info, setInfo] = useState<RevisionsInfo | null>(null);
  const load = useCallback(() => {
    revisionsApi.get(filePath).then(setInfo, () => setInfo(null));
  }, [filePath]);
  useEffect(() => {
    setInfo(null);
    load();
    let timer: ReturnType<typeof setTimeout> | null = null;
    const soon = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(load, 300);
    };
    const off = onServerEvent('revisions-changed', soon);
    return () => {
      if (timer) clearTimeout(timer);
      off();
    };
  }, [load]);
  return { info, reload: load };
}

/** Under the title: what a revised copy is based on, or an original's revised copy. */
export function RevisionLine({ info }: { info: RevisionsInfo | null }) {
  if (!info) return null;
  if (info.revised && info.original) {
    const name =
      info.original.title ||
      String(info.original.filePath || '')
        .split(/[\\/]/)
        .pop();
    return (
      <p className="jp-model-page__in-group" id="jp-revision-based-on">
        Revised copy of{' '}
        {info.original.inLibrary && info.original.filePath ? (
          <button type="button" className="jp-link-button" onClick={() => navigate('model', info.original!.filePath!)}>
            {name}
          </button>
        ) : (
          <span title="Not in the library any more">{name}</span>
        )}{' '}
        in Originals
      </p>
    );
  }
  if (!info.revised && info.copies.length) {
    const copy = info.copies[0];
    return (
      <p className="jp-model-page__in-group" id="jp-revision-copy">
        Revised copy:{' '}
        <button type="button" className="jp-link-button" onClick={() => navigate('model', copy.filePath)}>
          {copy.revision ? `Rev ${copy.revision}` : 'open'} →
        </button>
      </p>
    );
  }
  return null;
}

type NotesDialog = { kind: 'publish'; draft: RevisionDraft } | { kind: 'edit'; draft: RevisionDraft } | { kind: 'add'; file: File } | null;

/** The Revisions card of a revised model: drafts, then the revision log. */
export function RevisionsPanel({ filePath, info, reload }: { filePath: string; info: RevisionsInfo; reload: () => void }) {
  const canEdit = useCan('editor');
  const dialogRef = useRef<HTMLDialogElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const [dialog, setDialog] = useState<NotesDialog>(null);
  const [notes, setNotes] = useState('');
  const [major, setMajor] = useState(false);
  const [picture, setPicture] = useState(true);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState('');

  const open = (next: NotesDialog, text: string) => {
    setDialog(next);
    setNotes(text);
    setMajor(false);
    setPicture(true);
    setError('');
    setProgress(null);
    dialogRef.current?.showModal();
  };

  async function submit() {
    if (!dialog) return;
    setBusy(true);
    setError('');
    try {
      if (dialog.kind === 'publish') {
        const result = await revisionsApi.publish(dialog.draft.id, { notes, major });
        dialogRef.current?.close();
        if (picture) await newPictureFrom(result.filePath);
        if (result.filePath !== filePath) navigate('model', result.filePath);
      } else if (dialog.kind === 'edit') {
        await revisionsApi.updateDraft(dialog.draft.id, notes);
        dialogRef.current?.close();
      } else {
        const link = await revisionsApi.uploadLink(filePath, dialog.file.name, notes);
        setProgress(0);
        await putFile(link.url, dialog.file, setProgress);
        dialogRef.current?.close();
      }
      reload();
    } catch (failure) {
      setError(errorText(failure));
    } finally {
      setBusy(false);
      setProgress(null);
    }
  }

  async function discard(draft: RevisionDraft) {
    const answer = await showMessage('Discard draft', `Discard ${draft.fileName}? Its files are deleted.`, ['Discard', 'Cancel']);
    if (answer !== 'Discard') return;
    try {
      await revisionsApi.discardDraft(draft.id);
      reload();
    } catch (failure) {
      await showMessage('Discard draft', errorText(failure));
    }
  }

  async function makeCurrent(revision: ModelRevision) {
    const next = nextRevision(info.current, false);
    const answer = await showMessage(
      'Make current',
      `Put Rev ${revision.revision} back as the model’s file? It becomes Rev ${next}; nothing is lost, every revision stays in the log.`,
      [`Make It Rev ${next}`, 'Cancel']
    );
    if (answer !== `Make It Rev ${next}`) return;
    try {
      const result = await revisionsApi.makeCurrent(revision.id, '');
      await newPictureFrom(result.filePath);
      reload();
    } catch (failure) {
      await showMessage('Make current', errorText(failure));
    }
  }

  const title = dialog?.kind === 'publish' ? `Publish as Rev ${nextRevision(info.current, major)}` : dialog?.kind === 'edit' ? 'Draft notes' : 'Add a draft';
  const notesLabel = dialog?.kind === 'publish' ? 'What changed in this revision' : 'What changed and why';

  return (
    <section className="jp-card jp-model-page__panel jp-revisions" id="jp-revisions" aria-labelledby="jp-revisions-title">
      <h2 className="jp-panel-title" id="jp-revisions-title">
        Revisions <span className="jp-badge jp-revisions__current">Rev {info.current}</span>
      </h2>

      <h3 className="jp-revisions__heading">Drafts</h3>
      {info.drafts.length ? (
        <ul className="jp-revisions__list" id="jp-revision-drafts">
          {info.drafts.map((draft) => (
            <li key={draft.id} className="jp-revisions__item" data-draft={draft.id}>
              <div className="jp-revisions__row">
                <strong className="jp-revisions__name" title={draft.fileName}>
                  {draft.fileName}
                </strong>
                <span className="jp-meta">
                  {byline(draft.createdBy, draft.createdAt)}
                  {draft.size ? ` · ${formatFileSize(draft.size)}` : ''}
                </span>
              </div>
              {draft.notes && <p className="jp-revisions__notes">{draft.notes}</p>}
              {draft.sources.length > 0 && (
                <p className="jp-meta">
                  Source:{' '}
                  {draft.sources.map((source, index) => (
                    <span key={source.index}>
                      {index > 0 && ', '}
                      <button type="button" className="jp-link-button" onClick={() => void download({ draftId: draft.id, sourceIndex: source.index })}>
                        {source.fileName}
                      </button>
                    </span>
                  ))}
                </p>
              )}
              <div className="jp-revisions__actions">
                {canEdit && (
                  <Button size="sm" variant="primary" icon={Upload} onClick={() => open({ kind: 'publish', draft }, draft.notes)}>
                    Publish as Rev {nextRevision(info.current, false)}
                  </Button>
                )}
                <Button size="sm" icon={Download} onClick={() => void download({ draftId: draft.id })}>
                  Download
                </Button>
                {canEdit && (
                  <Button size="sm" variant="ghost" icon={Pencil} onClick={() => open({ kind: 'edit', draft }, draft.notes)}>
                    Notes
                  </Button>
                )}
                {canEdit && (
                  <Button size="sm" variant="ghost" icon={Trash2} onClick={() => void discard(draft)}>
                    Discard
                  </Button>
                )}
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <p className="jp-meta">No drafts. Ask Claude to revise this model (it adds drafts here through JusttPrint’s MCP server), or add one yourself.</p>
      )}
      {canEdit && (
        <>
          <Button size="sm" icon={FilePlus2} id="jp-revision-add-draft" onClick={() => fileInput.current?.click()}>
            Add Draft
          </Button>
          <input
            ref={fileInput}
            type="file"
            hidden
            id="jp-revision-draft-file"
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = '';
              if (file) open({ kind: 'add', file }, '');
            }}
          />
        </>
      )}

      <h3 className="jp-revisions__heading">Log</h3>
      <ol className="jp-revisions__list" id="jp-revision-log">
        {info.revisions.map((revision) => (
          <li key={revision.id} className="jp-revisions__item" data-revision={revision.revision}>
            <div className="jp-revisions__row">
              <strong>Rev {revision.revision}</strong>
              {revision.current && <span className="jp-badge">Current</span>}
              <span className="jp-meta" title={when(revision.createdAt)}>
                {byline(revision.createdBy, revision.createdAt)}
              </span>
            </div>
            {revision.notes && <p className="jp-revisions__notes">{revision.notes}</p>}
            <div className="jp-revisions__actions">
              <Button size="sm" variant="ghost" icon={Download} onClick={() => void download({ revisionId: revision.id })}>
                Download
              </Button>
              {canEdit && !revision.current && (
                <Button size="sm" variant="ghost" icon={RotateCcw} onClick={() => void makeCurrent(revision)}>
                  Make Current
                </Button>
              )}
            </div>
          </li>
        ))}
      </ol>

      <ModalDialog
        id="jp-revision-dialog"
        title={title}
        dialogRef={dialogRef}
        onClose={() => setDialog(null)}
        footer={
          <>
            {error && (
              <span className="jp-fh-import__error" role="alert">
                {error}
              </span>
            )}
            {progress !== null && (
              <span className="jp-meta" role="status">
                Uploading {Math.round(progress * 100)}%
              </span>
            )}
            <Button variant="primary" id="jp-revision-dialog-ok" disabled={busy || (dialog?.kind === 'publish' && !notes.trim())} onClick={() => void submit()}>
              {dialog?.kind === 'publish' ? `Publish as Rev ${nextRevision(info.current, major)}` : dialog?.kind === 'edit' ? 'Save' : 'Upload'}
            </Button>
            <Button disabled={busy} onClick={() => dialogRef.current?.close()}>
              Cancel
            </Button>
          </>
        }
      >
        {dialog?.kind === 'publish' && (
          <p className="setting-description">
            {dialog.draft.fileName} becomes the model’s file. Rev {info.current} stays in the log and can be made current again.
          </p>
        )}
        {dialog?.kind === 'add' && <p className="setting-description">{dialog.file.name}: a draft never replaces the model until you publish it.</p>}
        <div className="form-group">
          <label htmlFor="jp-revision-notes">{notesLabel}</label>
          <textarea id="jp-revision-notes" rows={8} value={notes} maxLength={8000} onChange={(event) => setNotes(event.target.value)} />
        </div>
        {dialog?.kind === 'publish' && (
          <>
            <div className="form-group checkbox-container">
              <input type="checkbox" id="jp-revision-major" checked={major} onChange={(event) => setMajor(event.target.checked)} />
              <label htmlFor="jp-revision-major">Major change: Rev {nextRevision(info.current, true)}</label>
            </div>
            <div className="form-group checkbox-container">
              <input type="checkbox" id="jp-revision-picture" checked={picture} onChange={(event) => setPicture(event.target.checked)} />
              <label htmlFor="jp-revision-picture">Make a new picture from the new file</label>
            </div>
          </>
        )}
      </ModalDialog>
    </section>
  );
}

/** The More menu's Revise item: shown for files (not online models or files inside zips). */
export const reviseMenuItem = (filePath: string) => ({
  id: 'revise',
  label: 'Revise…',
  icon: GitBranch,
  onSelect: () => void startRevising(filePath)
});
