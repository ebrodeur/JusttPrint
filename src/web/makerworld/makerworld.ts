/**
 * MakerWorld in the browser: the details the JusttPrint backend reads from MakerWorld
 * (src/core/makerworld.js), the sign-in status, and formatting for the details panel.
 */
import { callAction, uploadFile, uploads } from '../api';
import { formatDuration, formatGrams } from '../format';

export { formatDuration, formatGrams };

export interface MakerWorldProfile {
  id: string;
  name: string | null;
  nameEnglish: string | null;
  description: string | null;
  printer: string | null;
  nozzle: number | null;
  otherPrinters: string[];
  seconds: number | null;
  grams: number | null;
  plates: { index: number; name: string | null; seconds: number | null; grams: number | null }[];
  needAms: boolean;
  filaments: { type: string | null; color: string | null; grams: number | null; meters: number | null }[];
  downloads: number | null;
  prints: number | null;
  rating: number | null;
  ratingCount: number;
}

export interface MakerWorldFile {
  /** Printables and Thingiverse: the file's number there (for downloads). */
  id?: string;
  name: string;
  folder: string | null;
  size: number | null;
  type: string | null;
  english?: string | null;
  /** Printables and Thingiverse: a model file, not G-code or a project file. */
  model?: boolean;
  /** Printables and Thingiverse: sliced for one printer (G-code, SLA). */
  printer?: boolean;
  /** Printables and Thingiverse: ticked to start (model files; all but printer files with JUSTTPRINT_DOWNLOAD_ALL_FILES). */
  ticked?: boolean;
  /** Printables G-code: what it was sliced for. */
  print?: GcodePrint;
}

/** Printables: what a G-code file was sliced for. */
export interface GcodePrint {
  printer: string | null;
  material: string | null;
  seconds: number | null;
  grams: number | null;
  layerHeight: number | null;
  nozzle: number | null;
}

/** A model this one is a remix of (Printables, Thingiverse with a token). */
export interface RemixSource {
  title: string | null;
  designer: string | null;
  url: string;
}

/** Printables: what the designer says about printing it. */
export interface PrintSettings {
  seconds: number | null;
  pieces: number | null;
  grams: number | null;
  nozzles: number[];
  layerHeights: number[];
  materials: string[];
  /** The printer the designer printed it on. */
  printer?: string | null;
}

/** A model's details from its site (src/core/makerworld.js, src/core/site-model-details.js). */
export interface MakerWorldDetails {
  site: 'makerworld' | 'printables' | 'thingiverse';
  url: string;
  id: string;
  title: string | null;
  titleEnglish: string | null;
  designer: { name: string | null; handle: string | null; url: string | null };
  license: string | null;
  categories: string[];
  tags: { name: string; english: string | null }[];
  created: string | null;
  updated: string | null;
  description: string | null;
  descriptionEnglish: string | null;
  videos: string[];
  profiles: MakerWorldProfile[];
  files: MakerWorldFile[];
  printSettings?: PrintSettings | null;
  /** Thingiverse without an API token: its files cannot be listed. */
  filesNeedToken?: boolean;
  stats?: {
    likes?: number | null;
    downloads?: number | null;
    prints?: number | null;
    views?: number | null;
    collections?: number | null;
    comments?: number | null;
    remixes?: number | null;
    /** Average rating out of 5, and how many rated (Printables). */
    rating?: number | null;
    ratings?: number | null;
  };
  remixedFrom?: RemixSource[];
  /** The site's PDF of the model page (Printables). */
  pdfUrl?: string | null;
  translation?: { mode: string; by: string | null; error: string | null };
  /** The fields changed in JusttPrint's Edit dialog (shown instead of the site's values). */
  edited?: string[];
}

export const SITE_LABELS: Record<string, string> = { makerworld: 'MakerWorld', printables: 'Printables', thingiverse: 'Thingiverse' };

/** A downloaded print profile: the library file that holds it. */
export interface ProfileDownload {
  profileId: string;
  filePath: string;
  fileName: string;
}

/** A file the site lists that is not in the model's folder (download-check.js). */
export interface MissingFile {
  id: string | null;
  name: string;
  folder: string | null;
  size: number | null;
}

/** Which of the site's files are in the model's folder (src/server/download-check.js). */
export interface DownloadCheck {
  folders: string[];
  /** G-code and SLA files not downloaded are left out of `total`, counted in `printerSkipped`. */
  files: { total: number; have: number; missing: MissingFile[]; printerSkipped: number };
  /** MakerWorld: the print profiles. */
  profiles?: { total: number; have: number; missing: { id: string; name: string }[] };
}

export interface SiteDetailsResult {
  details: MakerWorldDetails | null;
  fetchedAt: string | null;
  stale: boolean;
  error: string | null;
  downloads?: ProfileDownload[];
  /** Once something is downloaded: which of the site's files are in the model's folder. */
  check?: DownloadCheck | null;
}

/** Names for a list of missing files: the first few, then "and N more". */
export function missingNames(files: { name: string; folder?: string | null }[], shown = 5): string {
  const names = files.slice(0, shown).map((file) => `${file.folder || ''}${file.name}`);
  return files.length > shown ? `${names.join(', ')} and ${files.length - shown} more` : names.join(', ');
}

/** One line for a model's check: "All 35 files are in the library." or "33 of 35 files are in the library. Not downloaded: …". */
export function checkLine(check: DownloadCheck, what = 'files'): string {
  const { total, have, missing, printerSkipped } = check.files;
  const sliced = printerSkipped ? ` ${printerSkipped} G-code or SLA ${printerSkipped === 1 ? 'file is' : 'files are'} not counted.` : '';
  if (!total) return `The site lists no ${what}.${sliced}`;
  if (have === total) return `${total === 1 ? `The ${what.replace(/s$/, '')} is` : `All ${total} ${what} are`} in the library.${sliced}`;
  return `${have} of ${total} ${what} are in the library. Not downloaded: ${missingNames(missing)}.${sliced}`;
}

export interface AccountStatus {
  signedIn: boolean;
  account: string | null;
  name: string | null;
  /** What the account was named in Settings → MakerWorld (Personal, Home…). */
  nickname: string | null;
  expires: string | null;
  /** Bambu Lab turned the sign-in down: sign in again. */
  expired: boolean;
}

/** makerworld-accounts (src/server/makerworld-account.js): every account signed in, the one in use first. */
export interface SavedAccount extends Omit<AccountStatus, 'signedIn'> {
  active: boolean;
}

/** How an account reads in lists and notes: its nickname, else Bambu Lab's name, with the email. */
export function accountLabel(account: Pick<AccountStatus, 'account' | 'name' | 'nickname'>): string {
  const first = account.nickname || account.name;
  return first && account.account ? `${first} (${account.account})` : first || account.account || '';
}

/** Window event: the MakerWorld account in use changed (signed in, switched, renamed, signed out). */
export const MAKERWORLD_ACCOUNT_CHANGED = 'jp-makerworld-account-changed';

/**
 * The print profiles the details panel offers, numbered as on MakerWorld (index from 0): once some
 * are downloaded only those (Download to Library… still lists them all), else every one.
 */
export function shownProfiles(profiles: MakerWorldProfile[], downloads: ProfileDownload[]): { profile: MakerWorldProfile; index: number }[] {
  const numbered = profiles.map((profile, index) => ({ profile, index }));
  const downloaded = numbered.filter(({ profile }) => downloads.some((d) => d.profileId === profile.id));
  return downloaded.length ? downloaded : numbered;
}

/**
 * Download from MakerWorld, several profiles into a new folder: the chosen profiles one of which
 * is shown as the model (the others become its parts), and which one. `wanted` is the one picked,
 * or the one the link named; when it is not chosen, the first chosen (MakerWorld's default comes
 * first). No choices when one profile is chosen, or the model has downloads (their main stays).
 */
export function mainProfileChoice(
  profiles: MakerWorldProfile[],
  chosen: string[],
  downloads: ProfileDownload[],
  wanted: string
): { choices: MakerWorldProfile[]; mainId: string } {
  const choices = profiles.length > 1 && !downloads.length ? profiles.filter((p) => chosen.includes(p.id)) : [];
  return { choices: choices.length > 1 ? choices : [], mainId: choices.some((p) => p.id === wanted) ? wanted : choices[0]?.id || wanted };
}

/**
 * Upload files one after another, going on past a file the library refuses (a README or a picture
 * from a downloaded archive): the others still go into the model's folder and become one model with
 * the online one. Answers the names given to the uploaded files and why each refused one was skipped.
 */
export async function uploadEach<F>(
  files: F[],
  upload: (file: F) => Promise<{ fileName: string }>,
  nameOf: (file: F) => string
): Promise<{ added: string[]; skipped: { name: string; reason: string }[] }> {
  const added: string[] = [];
  const skipped: { name: string; reason: string }[] = [];
  for (const file of files) {
    try {
      added.push((await upload(file)).fileName);
    } catch (error) {
      skipped.push({ name: nameOf(file), reason: error instanceof Error ? error.message : String(error) });
    }
  }
  return { added, skipped };
}

/** Window event: a model's site details were edited in this browser (the Edit dialog). */
export const SITE_DETAILS_CHANGED = 'jp-site-details-changed';

export const getSiteDetails = (url: string, refresh = false) => callAction<SiteDetailsResult | null>('get-site-details', url, refresh);
export const accountStatus = () => callAction<AccountStatus>('makerworld-account-status');

const MODEL_LINKS: [string, RegExp][] = [
  ['makerworld', /^(?:https?:\/\/)?(?:www\.)?makerworld\.com\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?models\/\d+/i],
  ['printables', /^(?:https?:\/\/)?(?:www\.)?printables\.com\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?model\/\d+/i],
  ['thingiverse', /^(?:https?:\/\/)?(?:www\.)?thingiverse\.com\/thing:\d+/i]
];

/**
 * The MakerWorld, Printables or Thingiverse model link of a model: its online-model path, else
 * its source. Null for anything else.
 */
export function siteModelUrl(model: { filePath?: string | null; source?: unknown } | null): { site: string; url: string } | null {
  if (!model) return null;
  const candidates = [model.filePath?.startsWith('url::') ? model.filePath.slice(5) : '', typeof model.source === 'string' ? model.source : ''];
  for (const raw of candidates) {
    const text = raw.trim();
    for (const [site, pattern] of MODEL_LINKS) {
      if (pattern.test(text)) return { site, url: /^https?:/i.test(text) ? text : `https://${text}` };
    }
  }
  return null;
}

/** The MakerWorld model link of a model, or null. */
export function makerWorldUrl(model: { filePath?: string | null; source?: unknown } | null): string | null {
  const found = siteModelUrl(model);
  return found && found.site === 'makerworld' ? found.url : null;
}

/** "2026-07-03T12:32:53Z" → "Jul 3, 2026". */
export function formatDay(value: string | null | undefined): string {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}

/** Text split into plain parts and http(s) links, so links can be shown as links without HTML. */
export function linkParts(text: string): { text: string; href?: string }[] {
  const parts: { text: string; href?: string }[] = [];
  let last = 0;
  for (const match of text.matchAll(/https?:\/\/[^\s<>"')\]]+/g)) {
    const index = match.index ?? 0;
    if (index > last) parts.push({ text: text.slice(last, index) });
    const href = match[0].replace(/[.,;:!?]+$/, '');
    parts.push({ text: href, href });
    last = index + href.length;
  }
  if (last < text.length) parts.push({ text: text.slice(last) });
  return parts;
}

/** "Prusa MK4S · PLA · 0.2 mm layers · 0.4 mm nozzle · about 2 h · 11 g": what a G-code file was sliced for. */
export function gcodeSummary(print: GcodePrint): string {
  return [
    print.printer,
    print.material,
    print.layerHeight ? `${print.layerHeight} mm layers` : null,
    print.nozzle ? `${print.nozzle} mm nozzle` : null,
    print.seconds ? `about ${formatDuration(print.seconds)}` : null,
    print.grams ? formatGrams(print.grams) : null
  ]
    .filter(Boolean)
    .join(' · ');
}

/** What Upload to Library answers: a line to show, and the model's main file to open. */
export interface UploadToModelResult {
  ok: boolean;
  summary: string;
  mainFile: string | null;
}

/** "Unpacked 83 files from the zip into …" / "Added 2 files into …" */
export function uploadedLine(added: string[], unpacked: number, folder: string): string {
  const zips = added.filter((name) => /\.zip$/i.test(name)).length;
  const what = zips
    ? `Unpacked ${unpacked} ${unpacked === 1 ? 'file' : 'files'} from ${zips === 1 ? 'the zip' : `${zips} zips`}${added.length > zips ? ` and added ${added.length - zips} more` : ''}`
    : `Added ${added.length === 1 ? added[0] : `${added.length} files`}`;
  return `${what} into ${folder}.`;
}

/**
 * Upload to Library: files (or MakerWorld's zip of them) downloaded on MakerWorld in this
 * browser go into the model's folder and become this model (a zip is unpacked there, keeping
 * its folders: src/server/makerworld-zip.js).
 */
export async function uploadToModel(
  url: string,
  files: File[],
  onProgress?: (progress: { label: string; received: number; total: number }) => void
): Promise<UploadToModelResult> {
  const info = await uploads.info();
  // The server puts them in the model's folder in the Upload folder (the folder named here is not used).
  const { folder: target } = await callAction<{ folder: string }>('makerworld-prepare-folder', { url, folder: '' });
  const { added, skipped } = await uploadEach(
    files,
    (file) =>
      uploadFile(file, target, {
        chunkBytes: info.chunkBytes,
        onProgress: (fraction) => onProgress?.({ label: file.name, received: fraction * file.size, total: file.size })
      }),
    (file) => file.name
  );
  const notAdded = skipped.length ? ` Not added: ${skipped.map((file) => file.reason).join('; ')}.` : '';
  if (!added.length) return { ok: false, summary: `Uploading the files failed.${notAdded}`, mainFile: null };
  const result = await callAction<{ folder: string; inLibrary: number; mainFile: string | null; unpacked?: number }>('makerworld-add-files', {
    url,
    folder: target,
    files: added
  });
  return { ok: true, summary: `${uploadedLine(added, result.unpacked || 0, result.folder)}${notAdded}`, mainFile: result.mainFile };
}
