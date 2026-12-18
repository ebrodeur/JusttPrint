/**
 * The model's Files list in groups (pages/ModelFiles.tsx): the files beside the model, its print
 * profiles (MakerWorld), and one group for each folder inside the model's folder (a MakerWorld
 * zip keeps MakerWorld's folders: "for X2D", "CAD"…). Files the site lists that are not in the
 * library go into their folder's group, marked not downloaded.
 */
import type { MissingFile } from '../makerworld/makerworld';

export interface ListedFile {
  filePath: string;
  fileName: string | null;
  size: number | null;
  image: string | null;
  /** A line under its name: what a G-code file was sliced for (gcodeNote). */
  note?: string | null;
}

/** A file the site lists that is not in the library, with an optional line under its name. */
export type MissingRow = MissingFile & { note?: string | null };

export interface FileGroup {
  /** "files", "profiles", or "folder:<folder>" */
  id: string;
  title: string;
  files: ListedFile[];
  missing: MissingRow[];
}

const split = (p: string) => p.split(/[\\/]/).filter(Boolean);

/** `filePath`'s folder inside `folder` ("for X2D"), '' when it is right in it, null when outside it. */
export function folderInside(filePath: string, folder: string): string | null {
  const parts = split(filePath);
  const base = split(folder);
  if (parts.length <= base.length || base.some((part, i) => parts[i] !== part)) return null;
  return parts.slice(base.length, -1).join('/');
}

/**
 * Group a model's files. `folder` is the model's folder; `profilePaths` the downloaded print
 * profiles; `missing` the site's files and `missingProfiles` its print profiles that are not in
 * the library (download-check.js).
 */
export function groupModelFiles(
  files: ListedFile[],
  folder: string,
  {
    profilePaths = new Set<string>(),
    missing = [],
    missingProfiles = []
  }: { profilePaths?: Set<string>; missing?: MissingRow[]; missingProfiles?: { id: string; name: string }[] } = {}
): FileGroup[] {
  const top: FileGroup = { id: 'files', title: 'Files', files: [], missing: [] };
  // The site's files not downloaded that belong in no folder: a group of their own, not mixed in with the model's.
  const notHere: FileGroup = { id: 'missing', title: 'Not downloaded yet', files: [], missing: [] };
  const profiles: FileGroup = { id: 'profiles', title: 'Print profiles', files: [], missing: [] };
  const folders = new Map<string, FileGroup>();
  const folderGroup = (name: string) => {
    let group = folders.get(name);
    if (!group) {
      group = { id: `folder:${name}`, title: name, files: [], missing: [] };
      folders.set(name, group);
    }
    return group;
  };
  for (const file of files) {
    const inside = folderInside(file.filePath, folder);
    if (profilePaths.has(file.filePath)) profiles.files.push(file);
    else if (inside) folderGroup(inside).files.push(file);
    else top.files.push(file);
  }
  for (const profile of missingProfiles) profiles.missing.push({ id: profile.id, name: profile.name, folder: null, size: null });
  for (const file of missing) {
    const name = String(file.folder || '').replace(/\/+$/, '');
    (name ? folderGroup(name) : notHere).missing.push(file);
  }
  const groups = [...folders.values()].sort((a, b) => a.title.localeCompare(b.title, undefined, { numeric: true }));
  if (groups.length || profiles.files.length || profiles.missing.length) top.title = 'Other files';
  return [top, profiles, ...groups, notHere].filter((group) => group.files.length || group.missing.length);
}

/** The groups with only the files whose name has `text` in it (case ignored). */
export function filterGroups(groups: FileGroup[], text: string): FileGroup[] {
  const wanted = text.trim().toLowerCase();
  if (!wanted) return groups;
  const has = (name: string | null) =>
    String(name || '')
      .toLowerCase()
      .includes(wanted);
  return groups
    .map((group) => ({
      ...group,
      files: group.files.filter((file) => has(file.fileName || file.filePath.split(/[\\/]/).pop() || '')),
      missing: group.missing.filter((file) => has(file.name))
    }))
    .filter((group) => group.files.length || group.missing.length);
}
