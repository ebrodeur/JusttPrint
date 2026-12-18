import { useEffect, useState, type ReactNode } from 'react';
import { ChevronDown, ExternalLink, Play, RefreshCw } from 'lucide-react';
import { Button, IconButton } from '../components/Button';
import { Menu } from '../components/Menu';
import { useCan } from '../session';
import { Fold } from '../components/Fold';
import { loadSlicers, offerSlicerSettings, sendToSlicer, type Slicer } from '../slicer';
import { onServerEvent } from '../page';
import {
  SITE_DETAILS_CHANGED,
  SITE_LABELS,
  formatDay,
  formatDuration,
  formatGrams,
  getSiteDetails,
  linkParts,
  shownProfiles,
  siteModelUrl,
  type MakerWorldDetails,
  type MakerWorldProfile,
  type PrintSettings,
  type ProfileDownload,
  type SiteDetailsResult
} from './makerworld';

function Prop({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="jp-prop">
      <span className="jp-prop__label">{label}</span>
      <span className="jp-prop__value">{children}</span>
    </div>
  );
}

/** Text with its http(s) addresses as links (no HTML from the site is ever shown). */
function LinkedText({ text }: { text: string }) {
  return (
    <>
      {linkParts(text).map((part, i) =>
        part.href ? (
          <a key={i} href={part.href} target="_blank" rel="noopener noreferrer">
            {part.text}
          </a>
        ) : (
          <span key={i}>{part.text}</span>
        )
      )}
    </>
  );
}

/** A YouTube video that loads only when played (until then nothing is sent to YouTube). */
function Video({ id }: { id: string }) {
  const [playing, setPlaying] = useState(false);
  const watch = `https://www.youtube.com/watch?v=${id}`;
  return (
    <div className="jp-mw__video">
      {playing ? (
        <iframe
          src={`https://www.youtube-nocookie.com/embed/${id}?autoplay=1`}
          title="YouTube video"
          allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
          allowFullScreen
          referrerPolicy="strict-origin-when-cross-origin"
        />
      ) : (
        <button type="button" className="jp-mw__video-start" onClick={() => setPlaying(true)} aria-label="Play the YouTube video">
          <Play size={28} aria-hidden="true" />
          <span>Play video</span>
        </button>
      )}
      <a className="jp-meta" href={watch} target="_blank" rel="noopener noreferrer">
        Open on YouTube <ExternalLink size={12} aria-hidden="true" />
      </a>
    </div>
  );
}

/** "2,118 likes · 7,924 downloads · 10 makes", from what the site tells. */
function popularity(details: MakerWorldDetails): string {
  const stats = details.stats || {};
  const parts: [number | null | undefined, string][] = [
    [stats.likes, 'like'],
    [stats.downloads, 'download'],
    [stats.prints, details.site === 'makerworld' ? 'print' : 'make'],
    [stats.collections, 'collection'],
    [stats.comments, 'comment'],
    [stats.remixes, 'remix']
  ];
  return parts
    .filter(([n]) => typeof n === 'number' && n > 0)
    .map(([n, word]) => `${n!.toLocaleString()} ${word}${n === 1 ? '' : word.endsWith('x') ? 'es' : 's'}`)
    .join(' · ');
}

/** Printables: what the designer says about printing it. */
function PrintSettingsPart({ settings }: { settings: PrintSettings }) {
  const list = (values: number[], unit: string) => values.map((v) => `${v} ${unit}`).join(', ');
  return (
    <>
      <h4 className="jp-mw__heading">Print settings</h4>
      <div className="jp-props">
        {!!settings.seconds && <Prop label="Print time">about {formatDuration(settings.seconds)}</Prop>}
        {!!settings.grams && <Prop label="Filament">{formatGrams(settings.grams)}</Prop>}
        {!!settings.pieces && <Prop label="Pieces">{settings.pieces}</Prop>}
        {settings.printer && <Prop label="Printer">{settings.printer}</Prop>}
        {settings.materials.length > 0 && <Prop label="Material">{settings.materials.join(', ')}</Prop>}
        {settings.nozzles.length > 0 && <Prop label="Nozzle">{list(settings.nozzles, 'mm')}</Prop>}
        {settings.layerHeights.length > 0 && <Prop label="Layer height">{list(settings.layerHeights, 'mm')}</Prop>}
      </div>
    </>
  );
}

function ModelPart({ details, heading = true }: { details: MakerWorldDetails; heading?: boolean }) {
  const canAdd = useCan('editor');
  return (
    <>
      {heading && <h4 className="jp-mw__heading">The model</h4>}
      {!!details.edited?.length && <p className="jp-meta jp-mw__note">Some of these details are your own changes (Edit); Refresh keeps them.</p>}
      <div className="jp-props">
        <Prop label="Title">{details.title || '—'}</Prop>
        {details.titleEnglish && details.titleEnglish !== details.title && <Prop label="English title">{details.titleEnglish}</Prop>}
        <Prop label="Model number">{details.id}</Prop>
        <Prop label="Designer">
          {details.designer.url ? (
            <a href={details.designer.url} target="_blank" rel="noopener noreferrer">
              {details.designer.name || details.designer.handle}
            </a>
          ) : (
            details.designer.name || '—'
          )}
          {details.designer.handle && <span className="jp-meta"> @{details.designer.handle}</span>}
          {canAdd && details.designer.url && (
            <button
              type="button"
              className="jp-link-button jp-mw__designer-more"
              title="Add the designer's other models (Add Links)"
              onClick={() => window.openLinkImport?.(details.designer.url || '')}
            >
              Other models
            </button>
          )}
        </Prop>
        <Prop label="License">{details.license || '—'}</Prop>
        <Prop label="Categories">{details.categories.length ? details.categories.join(' › ') : '—'}</Prop>
        <Prop label="Created">{formatDay(details.created)}</Prop>
        <Prop label="Updated">{formatDay(details.updated)}</Prop>
        {popularity(details) && <Prop label="Popularity">{popularity(details)}</Prop>}
        {!!details.stats?.rating && (
          <Prop label="Rating">
            {`★ ${details.stats.rating.toFixed(1)} of 5`}
            {!!details.stats.ratings && (
              <span className="jp-meta">{` (${details.stats.ratings.toLocaleString()} ${details.stats.ratings === 1 ? 'rating' : 'ratings'})`}</span>
            )}
          </Prop>
        )}
        {!!details.remixedFrom?.length && (
          <Prop label="Remixed from">
            <ul className="jp-mw__remixes">
              {details.remixedFrom.map((source) => (
                <li key={source.url}>
                  <a href={source.url} target="_blank" rel="noopener noreferrer">
                    {source.title || source.url}
                  </a>
                  {source.designer && <span className="jp-meta"> by {source.designer}</span>}
                </li>
              ))}
            </ul>
          </Prop>
        )}
        {details.pdfUrl && (
          <Prop label="Model page">
            <a href={details.pdfUrl} target="_blank" rel="noopener noreferrer">
              PDF on {SITE_LABELS[details.site]} <ExternalLink size={12} aria-hidden="true" />
            </a>
          </Prop>
        )}
      </div>
      {details.tags.length > 0 && (
        <ul className="jp-mw__tags" aria-label={`${SITE_LABELS[details.site]} tags`}>
          {details.tags.map((tag) => (
            <li key={tag.name} className="jp-mw__tag" title={tag.english ? `${tag.name} (${tag.english})` : tag.name}>
              {tag.english || tag.name}
              {tag.english && <span className="jp-mw__tag-original">{tag.name}</span>}
            </li>
          ))}
        </ul>
      )}
      <h5 className="jp-mw__label">Description</h5>
      {details.description || details.descriptionEnglish ? (
        <>
          {details.descriptionEnglish && details.descriptionEnglish !== details.description && (
            <p className="jp-mw__text">
              <LinkedText text={details.descriptionEnglish} />
            </p>
          )}
          {details.description && (
            <p className="jp-mw__text">
              <LinkedText text={details.description} />
            </p>
          )}
        </>
      ) : (
        <p className="jp-meta">No description.</p>
      )}
    </>
  );
}

/**
 * The model page's part of the site's details: what the page does not show elsewhere (the title,
 * designer, license, categories, dates and popularity are the model's own details; its tags are the
 * model's tags, its description the page's Description, its videos and PDF the Videos and
 * Documents): the site's rating and what the model is a remix of.
 */
function PageModelPart({ details }: { details: MakerWorldDetails }) {
  if (!details.stats?.rating && !details.remixedFrom?.length) return null;
  return (
    <div className="jp-props">
      {!!details.stats?.rating && (
        <Prop label="Rating">
          {`★ ${details.stats.rating.toFixed(1)} of 5`}
          {!!details.stats.ratings && (
            <span className="jp-meta">{` (${details.stats.ratings.toLocaleString()} ${details.stats.ratings === 1 ? 'rating' : 'ratings'})`}</span>
          )}
        </Prop>
      )}
      {!!details.remixedFrom?.length && (
        <Prop label="Remixed from">
          <ul className="jp-mw__remixes">
            {details.remixedFrom.map((source) => (
              <li key={source.url}>
                <a href={source.url} target="_blank" rel="noopener noreferrer">
                  {source.title || source.url}
                </a>
                {source.designer && <span className="jp-meta"> by {source.designer}</span>}
              </li>
            ))}
          </ul>
        </Prop>
      )}
    </div>
  );
}

/** Open one file in a slicer: the first slicer, or one picked from the arrow's list. */
function SlicerButton({ filePath, label, slicers }: { filePath: string; label: string; slicers: Slicer[] }) {
  const send = (slicer?: Slicer) => (slicer ? sendToSlicer([filePath], slicer) : offerSlicerSettings());
  return (
    <span className="jp-mw__slicer">
      <Button
        size="sm"
        variant="primary"
        className="jp-mw__slicer-main"
        title={slicers[0] ? `Open ${label} in ${slicers[0].name}` : 'Set up a slicer first'}
        onClick={() => {
          void send(slicers[0]);
        }}
      >
        Open in Slicer
      </Button>
      {slicers.length > 1 && (
        <Menu
          label="Slicers"
          align="end"
          items={slicers.map((slicer, index) => ({
            id: `${slicer.id ?? index}`,
            label: slicer.name,
            onSelect: () => {
              void send(slicer);
            }
          }))}
          trigger={(props) => (
            <button type="button" className="jp-btn jp-btn--primary jp-btn--sm jp-mw__slicer-more" aria-label={`Choose a slicer for ${label}`} {...props}>
              <ChevronDown size={14} aria-hidden="true" />
            </button>
          )}
        />
      )}
    </span>
  );
}

const profileName = (profile: MakerWorldProfile) => profile.nameEnglish || profile.name || `Profile ${profile.id}`;

/**
 * The downloaded print profiles, each with Open in Slicer: a model with several profiles (parts
 * of a kit, or versions for other printers) chooses which one goes to the slicer here.
 */
function ProfileFiles({ details, downloads, currentPath }: { details: MakerWorldDetails; downloads: ProfileDownload[]; currentPath: string }) {
  const [slicers, setSlicers] = useState<Slicer[]>([]);
  useEffect(() => {
    loadSlicers().then(setSlicers, () => {});
  }, []);
  const rows = details.profiles
    .map((profile, index) => ({ profile, index, file: downloads.find((d) => d.profileId === profile.id) }))
    .filter((row) => row.file);
  if (!rows.length) return null;
  return (
    <Fold id="site-downloaded-profiles" title="Downloaded profiles" count={`${rows.length} of ${details.profiles.length}`} open={rows.length <= 3}>
      <ul className="jp-mw__files" id="jp-mw-profile-files">
        {rows.map(({ profile, index, file }) => (
          <li key={profile.id} className={file!.filePath === currentPath ? 'is-current' : undefined}>
            <span className="jp-mw__files-text">
              <button type="button" className="jp-mw__files-name" title={`Show ${file!.fileName}`} onClick={() => window.bundleHost?.openModel(file!.filePath)}>
                {index + 1}. {profileName(profile)}
              </button>
              <span className="jp-meta">{`${profile.plates.length} ${profile.plates.length === 1 ? 'plate' : 'plates'} · ${formatGrams(profile.grams)} · ${formatDuration(profile.seconds)}${profile.needAms ? ' · AMS' : ''}`}</span>
            </span>
            <SlicerButton filePath={file!.filePath} label={profileName(profile)} slicers={slicers} />
          </li>
        ))}
      </ul>
    </Fold>
  );
}

function ProfilePart({
  details,
  profileId,
  onChange,
  downloads,
  currentPath,
  page = false
}: {
  details: MakerWorldDetails;
  profileId: string;
  onChange: (id: string) => void;
  downloads: ProfileDownload[];
  currentPath: string;
  /** The model page: the job's size, plates and filament only. */
  page?: boolean;
}) {
  const shown = shownProfiles(details.profiles, downloads);
  const profile = (shown.find((row) => row.profile.id === profileId) || shown[0])?.profile;
  if (!profile) return null;
  return (
    <>
      {!page && <h4 className="jp-mw__heading">Print profile</h4>}
      {shown.length > 1 && (
        <select className="jp-input jp-mw__select" value={profile.id} aria-label="Print profile" onChange={(event) => onChange(event.target.value)}>
          {shown.map((row) => (
            <option key={row.profile.id} value={row.profile.id}>{`${row.index + 1}. ${profileName(row.profile)}`}</option>
          ))}
        </select>
      )}
      <div className="jp-props">
        {!page && (
          <Prop label="Name">
            {profile.name || '—'}
            {profile.nameEnglish && profile.nameEnglish !== profile.name && <span className="jp-mw__english">{profile.nameEnglish}</span>}
          </Prop>
        )}
        {!page && profile.printer && (
          <Prop label="Printer">
            {profile.printer}
            {profile.nozzle ? `, ${profile.nozzle} mm nozzle` : ''}
          </Prop>
        )}
        <Prop label="Size of the job">{`${profile.plates.length} ${profile.plates.length === 1 ? 'plate' : 'plates'} · ${formatGrams(profile.grams)} · about ${formatDuration(profile.seconds)}`}</Prop>
        {!page && <Prop label="AMS">{profile.needAms ? 'Needed' : 'Not needed'}</Prop>}
        {!page && profile.rating !== null && (
          <Prop label="Rating">{`${profile.rating} of 5 (${profile.ratingCount} ${profile.ratingCount === 1 ? 'rating' : 'ratings'})`}</Prop>
        )}
      </div>

      {profile.plates.length > 0 && (
        <details className="jp-mw__more">
          <summary>Plates ({profile.plates.length})</summary>
          <table className="jp-mw__table">
            <thead>
              <tr>
                <th scope="col">#</th>
                <th scope="col">Name</th>
                <th scope="col" className="is-number">
                  Time
                </th>
                <th scope="col" className="is-number">
                  Grams
                </th>
              </tr>
            </thead>
            <tbody>
              {profile.plates.map((plate) => (
                <tr key={plate.index}>
                  <td>{plate.index}</td>
                  <td>{plate.name || '—'}</td>
                  <td className="is-number">{formatDuration(plate.seconds)}</td>
                  <td className="is-number">{formatGrams(plate.grams)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      )}

      {profile.filaments.length > 0 && (
        <>
          <h5 className="jp-mw__label">Filament</h5>
          <table className="jp-mw__table">
            <thead>
              <tr>
                <th scope="col">Material</th>
                <th scope="col">Color</th>
                <th scope="col" className="is-number">
                  Grams
                </th>
              </tr>
            </thead>
            <tbody>
              {profile.filaments.map((filament, i) => (
                <tr key={i}>
                  <td>{filament.type || '—'}</td>
                  <td>
                    {filament.color && <span className="jp-mw__swatch" style={{ background: filament.color }} aria-hidden="true" />}
                    <span className="jp-mw__hex">{filament.color || '—'}</span>
                  </td>
                  <td className="is-number">{formatGrams(filament.grams)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
      {!page && <ProfileFiles details={details} downloads={downloads} currentPath={currentPath} />}
    </>
  );
}

/**
 * The site section of the details panel, for models whose link or source is a MakerWorld,
 * Printables or Thingiverse model: the model, its print profiles (MakerWorld) or print settings
 * (Printables), files and downloads, and its video.
 */
/**
 * A model's details on MakerWorld, Printables or Thingiverse. `page`: the model page's shorter
 * version (rating, remixes, the print profile's job, plates and filament, print settings), without
 * the site's name; the details panel shows the rest, folded (the files and downloads are in the Files list, pages/ModelFiles.tsx).
 */
export function MakerWorldSection({ model, page = false }: { model: { filePath?: string | null; source?: unknown } | null; page?: boolean }) {
  const found = siteModelUrl(model);
  const url = found?.url || null;
  const label = found ? SITE_LABELS[found.site] : '';
  const [result, setResult] = useState<SiteDetailsResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [profileId, setProfileId] = useState('');

  async function load(refresh = false) {
    if (!url) return;
    setLoading(true);
    setError('');
    try {
      const next = await getSiteDetails(url, refresh);
      setResult(next);
      const shownFile = next?.downloads?.find((d) => d.filePath === model?.filePath)?.profileId;
      const fromLink = shownFile || /#profileId-(\d+)/.exec(url)?.[1];
      setProfileId(
        (current) =>
          (refresh && current) || (fromLink && next?.details?.profiles.some((p) => p.id === fromLink) ? fromLink : next?.details?.profiles[0]?.id || '')
      );
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    setResult(null);
    setProfileId('');
    void load();
    // Edited here or in another browser (the Edit dialog): show the details again.
    const reload = () => void load();
    window.addEventListener(SITE_DETAILS_CHANGED, reload);
    const off = onServerEvent('site-details-changed', reload);
    return () => {
      window.removeEventListener(SITE_DETAILS_CHANGED, reload);
      off();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url]);

  if (!url) return null;
  const details = result?.details || null;
  return (
    <section className="jp-details__section jp-mw" id="jp-mw-section" aria-busy={loading}>
      {page ? (
        <h2 className="jp-panel-title" id="jp-print-profile-title">
          Print Profile
        </h2>
      ) : (
        <div className="jp-mw__top">
          <h3 className="jp-details__heading">{label}</h3>
          <a className="jp-mw__open" href={details?.url || url} target="_blank" rel="noopener noreferrer">
            Open <ExternalLink size={12} aria-hidden="true" />
          </a>
          <IconButton
            icon={RefreshCw}
            size="sm"
            label={`Get the details from ${label} again`}
            disabled={loading}
            onClick={() => load(true)}
            className={loading ? 'jp-mw__spinning' : undefined}
          />
        </div>
      )}
      {loading && !details && <p className="jp-meta">Getting the details from {label}…</p>}
      {error && (
        <p className="jp-meta jp-mw__note" role="alert">
          Could not get the details: {error}
        </p>
      )}
      {result && !details && result.error && <p className="jp-meta jp-mw__note">{result.error}</p>}
      {result?.stale && (
        <p className="jp-meta jp-mw__note">
          {label} could not be reached ({result.error}); these details are from {formatDay(result.fetchedAt)}.
        </p>
      )}
      {details && page && (
        <>
          <PageModelPart details={details} />
          {details.site === 'makerworld' && (
            <ProfilePart
              details={details}
              profileId={profileId}
              onChange={setProfileId}
              downloads={result?.downloads || []}
              currentPath={model?.filePath || ''}
              page
            />
          )}
          {details.printSettings && <PrintSettingsPart settings={details.printSettings} />}
        </>
      )}
      {details && !page && (
        <>
          <Fold id="site-model" title={`The model on ${label}`}>
            <ModelPart details={details} heading={false} />
          </Fold>
          {details.site === 'makerworld' && (
            <ProfilePart
              details={details}
              profileId={profileId}
              onChange={setProfileId}
              downloads={result?.downloads || []}
              currentPath={model?.filePath || ''}
            />
          )}
          {details.printSettings && <PrintSettingsPart settings={details.printSettings} />}
          {details.videos.length > 0 && (
            <Fold id="site-video" title="Video" count={details.videos.length}>
              {details.videos.map((id) => (
                <Video key={id} id={id} />
              ))}
            </Fold>
          )}
          <p className="jp-meta jp-mw__note">The files and the downloads are under Files.</p>
        </>
      )}
    </section>
  );
}
