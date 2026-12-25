import { useCallback, useEffect, useState } from 'react';
import { FileBox, RefreshCw, Search } from 'lucide-react';
import { bambuddyPrints, slicedInbox, type BambuddyPrints as PrintsStatus, type BambuddyUnmatched, type ModelChoice } from '../api';
import { Button } from '../components/Button';
import { EditOnly } from '../components/EditOnly';
import { timeAgo } from '../home/format';
import { onServerEvent, showMessage } from '../page';

/*
 * The Print Queue page's Bambuddy prints (fork: ebrodeur/JusttPrint; src/server/bambuddy.js): the
 * prints Bambuddy logged come into the print history every 10 minutes. Names no library model
 * matches wait here for someone to choose the model, or to ignore them.
 */

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** "6 added, 2 merged" for a run; '' when it changed nothing. */
function ranText(done: { added?: number; merged?: number }) {
  return [done.added ? `${done.added} added` : '', done.merged ? `${done.merged} merged with prints logged here` : ''].filter(Boolean).join(', ');
}

/** Choose the model for a print name: the closest ones, or any found by name; or ignore the name. */
function ChooseModel({ item, onDone }: { item: BambuddyUnmatched; onDone: () => void }) {
  const [text, setText] = useState('');
  const [found, setFound] = useState<ModelChoice[] | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (text.trim().length < 2) {
      setFound(null);
      return;
    }
    let live = true;
    const timer = setTimeout(() => {
      slicedInbox.findModels(text).then(
        (list) => live && setFound(list),
        () => live && setFound([])
      );
    }, 250);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [text]);

  async function choose(model: ModelChoice | null) {
    setBusy(true);
    try {
      await bambuddyPrints.choose(item.key, model ? model.filePath : null);
      onDone();
    } catch (error) {
      await showMessage('Bambuddy prints', errorText(error));
    } finally {
      setBusy(false);
    }
  }

  const choices = found ?? item.suggestions;
  return (
    <div className="jp-inbox__choose">
      <label className="jp-inbox__search">
        <Search size={14} aria-hidden="true" />
        <input
          type="search"
          className="jp-input"
          value={text}
          onChange={(event) => setText(event.target.value)}
          placeholder="Find the model by name"
          aria-label={`Find the model for ${item.name}`}
        />
      </label>
      {choices.length > 0 ? (
        <ul className="jp-inbox__choices" aria-label={`Models for ${item.name}`}>
          {choices.map((model) => (
            <li key={model.filePath}>
              <button type="button" className="jp-btn jp-btn--secondary jp-btn--sm" disabled={busy} onClick={() => void choose(model)} title={model.filePath}>
                Log under {model.name}
              </button>
            </li>
          ))}
        </ul>
      ) : (
        found && <p className="jp-meta">No model has that in its name.</p>
      )}
      <button type="button" className="jp-link" disabled={busy} onClick={() => void choose(null)}>
        Ignore this name
      </button>
    </div>
  );
}

export function BambuddyPrints() {
  const [status, setStatus] = useState<PrintsStatus | null>(null);
  const [checking, setChecking] = useState(false);
  const load = useCallback(() => {
    bambuddyPrints.status().then(setStatus, () => setStatus(null));
  }, []);
  useEffect(() => {
    load();
    const offPrints = onServerEvent('bambuddy-prints-changed', load);
    const offModels = onServerEvent('models-changed', load);
    return () => {
      offPrints();
      offModels();
    };
  }, [load]);
  if (!status || !status.configured || !status.on) return null;

  async function checkNow() {
    setChecking(true);
    try {
      const done = await bambuddyPrints.sync();
      load();
      if (!done.added && !done.merged) await showMessage('Bambuddy prints', 'No new prints in Bambuddy.');
    } catch (error) {
      load();
      await showMessage('Bambuddy prints', errorText(error));
    } finally {
      setChecking(false);
    }
  }

  async function unignore(key: string) {
    try {
      await bambuddyPrints.unignore(key);
      load();
    } catch (error) {
      await showMessage('Bambuddy prints', errorText(error));
    }
  }

  const { counts, last, unmatched, ignored } = status;
  const inHistory = counts.logged + counts.merged;
  const waiting = unmatched.reduce((sum, item) => sum + item.count, 0);
  return (
    <section className="jp-card jp-queue__section jp-inbox" aria-labelledby="jp-queue-bambuddy" id="jp-bambuddy-prints">
      <header className="jp-card__header">
        <h2 className="jp-panel-title" id="jp-queue-bambuddy">
          Prints from Bambuddy
          {unmatched.length ? <span className="jp-queue__count">{unmatched.length}</span> : null}
        </h2>
        <EditOnly>
          <span className="jp-inbox__header-actions">
            <Button size="sm" icon={RefreshCw} disabled={checking} onClick={() => void checkNow()} id="jp-bambuddy-prints-sync">
              Import Now
            </Button>
          </span>
        </EditOnly>
      </header>
      <p className="jp-meta" id="jp-bambuddy-prints-summary">
        Prints that end in Bambuddy come into the print history every 10 minutes
        {inHistory
          ? `: ${plural(inHistory, 'print')} so far${counts.merged ? `, ${counts.merged} of them merged with ones JusttPrint logged itself` : ''}`
          : ''}
        .{last?.at ? ` Last look ${timeAgo(last.at)}${ranText(last) ? ` (${ranText(last)})` : ''}.` : ' The first look is a minute after JusttPrint starts.'}
      </p>
      {last?.error && (
        <p className="jp-send__error" role="alert">
          The last look failed: {last.error}
        </p>
      )}
      {unmatched.length > 0 && (
        <>
          <p className="jp-meta">
            {plural(waiting, 'print')} under {plural(unmatched.length, 'name')} no model in your library has. Choose the model for each name, and its prints go
            into its history, the next ones too.
          </p>
          <ul className="jp-inbox__list" aria-label="Bambuddy prints waiting for a model">
            {unmatched.map((item) => (
              <li key={item.key} className="jp-inbox__item" data-bambuddy-name={item.key}>
                <div className="jp-inbox__file">
                  <FileBox size={16} aria-hidden="true" />
                  <strong>{item.name}</strong>
                  <span className="jp-meta">
                    {plural(item.count, 'print')}, the last on {new Date(item.lastAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}
                  </span>
                </div>
                <EditOnly>
                  <ChooseModel item={item} onDone={load} />
                </EditOnly>
              </li>
            ))}
          </ul>
        </>
      )}
      {ignored.length > 0 && (
        <details className="jp-inbox__ignored">
          <summary className="jp-meta">Ignored names ({ignored.length})</summary>
          <ul className="jp-inbox__filed">
            {ignored.map((item) => (
              <li key={item.key}>
                <span>{item.name}</span>
                <span className="jp-meta">{plural(item.count, 'print')}</span>
                <EditOnly>
                  <button type="button" className="jp-link" onClick={() => void unignore(item.key)}>
                    Bring back
                  </button>
                </EditOnly>
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
