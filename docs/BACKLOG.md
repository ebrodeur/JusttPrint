---
title: JusttPrint fork backlog
description: Features for Eric's JusttPrint fork, from the Phase 1 gaps and the Phase 4 import tests, each marked upstream PR or fork-only, with rough effort.
project: JusttPrint (fork)
last_updated: 2026-12-17
---

# Backlog

Features for this fork, based on the Phase 1 gaps and the Phase 4 test results ([FORK.md](FORK.md)). Eric's three needs:

1. Provenance: where a model came from and who designed it.
2. All 3MF and CAD files.
3. Originals that are never edited, and a separate Modified folder.

**Where each item goes:**

- **Upstream PR:** useful to any JusttPrint user, and it fits upstream's style. It is built on a `feat/*` branch from `main` and offered as a small draft PR, only with Eric's OK. See "Contributing back upstream" in FORK.md.
- **Fork-only:** it depends on this fork's Originals/Modified layout or Eric's setup. It is kept in new files or behind a `JUSTTPRINT_*` flag, so upstream merges stay clean.

**Effort:** S is up to half a day, M is 1 to 2 days, L is 3 days or more, all including tests and docs.

## Summary

| # | Item | Need | Where | Effort |
|---|---|---|---|---|
| 1 | [Complete-download check](#1-complete-download-check) | 2 | Upstream PR | Done (`feat/download-check`) |
| 2 | [MakerWorld model files: easier manual add](#2-makerworld-model-files-easier-manual-add) | 2 | Upstream PR | Done (`feat/makerworld-zip-add`) |
| 3 | [Protected Originals](#3-protected-originals) | 3 | Upstream PR (generic) | M |
| 4 | [Provenance stored with the files](#4-provenance-stored-with-the-files) | 1 | Upstream PR (setting, off by default) | S–M |
| 5 | [Originals / Modified link](#5-originals--modified-link) | 1, 3 | Fork-only first | L |
| 6 | [Source site as a field](#6-source-site-as-a-field) | 1 | Upstream PR | S (filter), M (Organize) |
| 7 | [Large files: clear message and an env var](#7-large-files-clear-message-and-an-env-var) | 2 | Upstream PR | Done (`feat/scan-size-limit`) |
| 8 | [Better main file after an import](#8-better-main-file-after-an-import) | 2 | Upstream PR | Done (`feat/main-file-choice`) |
| 9 | [Manual backups don't push out daily ones](#9-manual-backups-dont-push-out-daily-ones) | none | Upstream PR | S |
| 10 | [Name format for Organize's layout](#10-name-format-for-organizes-layout) | 3 | Upstream PR, with `feat/folder-name-format` | M |
| 11 | [Fork housekeeping](#11-fork-housekeeping) | none | Fork-only | S |

Suggested order: 7 and 8 first (small, and found in testing), then 1, 2, 4 and 3, then 6, 5 and 10.

## 1. Complete-download check

**Problem.** An import reports files that failed during the run (`missing`). Nothing checks afterwards that the folder holds everything the site lists, and nothing notices when a designer adds files later. Phase 4 checked this by hand: Printables and Thingiverse were complete, and MakerWorld had all 22 profiles but none of its 86 model files.

**What to build.**
- On a model's site details, show "Files: 35 of 35" (and "Profiles: 22 of 22, model files: 0 of 86" for MakerWorld), with the missing names listed.
- Compare `site_files` and the files on disk with the site's file list in `site_details`. Match by site file id, or by name and size for files added by hand.
- Add a **Check downloads** action over the library, or a filter "incomplete downloads", that fetches each site's list again (rate-limited) to catch files added since the import, and offers to download the missing ones.

**Where:** upstream PR, since every import user benefits. The data is already in `site_details`, `site_files` and `src/server/site-files.js`.

**Effort:** M.

## 2. MakerWorld model files: easier manual add

**Problem.** MakerWorld puts its raw STL, STEP and 3MF downloads behind a CAPTCHA. JusttPrint deliberately doesn't try to get around it (`src/server/site-details.js`), and neither should this fork. The workaround today:
1. Download the zip on MakerWorld.
2. In JusttPrint, use **Add Downloaded Files**.
3. Upload the files.

The zip's folder layout is lost, and the files aren't linked to the site's file list.

**What to build.**
- **Accept MakerWorld's zip as-is:** in **Add Downloaded Files** on a MakerWorld model, extract the zip into the model's folder and keep its subfolders (e.g. `BLV - AMS Riser v4 for X2D/`).
- **Link the files:** match each one to MakerWorld's file list by folder, name and size, and record it in `site_files`, so item 1 counts it as downloaded.
- **Point to the download:** add a link to the model's download page from the import result, with the text "86 model files are only downloadable in a browser".

**Where:** upstream PR. It improves an existing upstream feature without touching the CAPTCHA.

**Effort:** M.

## 3. Protected Originals

**Problem.** Rename, Tidy, Organize Library, Organize Uploads and Upload New Version can all move, rename or rewrite files in Originals. Today only a habit stops it. `JUSTTPRINT_KEEP_SITE_FILE_NAMES` already stops the startup renames, and Organize puts models in Modified. (Deferred by Eric in Phase 2.)

**What to build.**
- A setting `JUSTTPRINT_PROTECTED_FOLDERS` (a list of folders) that only lets new downloads and uploads add files there.
- Anything that would move, rename, replace or delete a file there is refused, with a clear message, on the server, not only in the UI.
- Models in a protected folder show a lock, and their edit actions point to item 5's "Start modification".

**Where:** upstream PR as a generic "protected folders" setting, off by default. Nothing in it depends on this fork's layout.

**Effort:** M, mostly finding every write path (`src/server/upload-inbox.js`, `model-rename.js`, `model-versions.js`, `delete-models.js`, Organize/Tidy) and testing each one.

## 4. Provenance stored with the files

**Problem.** The designer, source link and licence are only in the database. A folder copied elsewhere, or a lost database, loses them.

**What to build.**
- When an import finishes (`finishFolder`), write `SOURCE.md` in the model's folder. It's a small file with YAML front matter (`site`, `site_id`, `title`, `designer`, `designer_handle`, `designer_url`, `source_url`, `license`, `remixed_from`, `imported_at`, `files`), readable as text and by scripts.
- The scan ignores it as a model file but shows it as a document.
- A **Rebuild provenance** action rewrites it from the database for earlier imports, and a scan can read it back to fill empty fields after a database loss.

**Where:** upstream PR behind a setting, off by default, because many users don't want extra files in their folders. If upstream declines, keep it fork-only behind the same flag.

**Effort:** S to write the file, M including reading it back.

## 5. Originals / Modified link

**Problem.** Nothing connects an edited model in Modified to the original it came from. ("Remix of" exists only as display data from the sites.)

**What to build.**
- A **Start modification** action on a model in Originals:
  - copies its folder into `Modified/`, with the same name, or a ` (2)` suffix if that name is taken;
  - writes `SOURCE.md` there (item 4's format, plus `original_path` and `modified_at`);
  - records the link in the database.
- Both models' pages show the link: "Modified copies: 2" on the original and "Original: …" on the copy. The library can filter "has modifications" or "modified copies".
- If the original is re-downloaded or gets new files, the copies are flagged "original changed".

**Where:** fork-only first, because it depends on the Originals/Modified folders from `feat/storage-folders`. Offer it upstream if that branch is accepted.

**Effort:** L.

## 6. Source site as a field

**Problem.** Which site a model came from is worked out from its source link each time. `source:printables` works as a text search, but you can't pick the site from a filter list, and Organize can't sort by it. The `{Site}` folder-name token already exists (`feat/folder-name-format`).

**What to build.**
- A **Site** facet in the library filters (MakerWorld, Printables, Thingiverse, Other, None), worked out from `source` in `src/core/model-filters.js`. No new column is needed.
- Optionally, a Site level for Organize's layout, together with item 10.

**Where:** upstream PR.

**Effort:** S for the filter, M with Organize.

## 7. Large files: clear message and an env var

**Problem.** Phase 4's 62 MB Thingiverse STL was downloaded but left out of the library, because the scan skips files over "Max file size" (50 MB by default). The import result then said to turn its file type on, which was wrong. The limit can't be set from the stack's settings, so a fresh install would have the same surprise.

**What to build.**
- In the import result, say "too large for the library (limit 50 MB, Settings → Performance)" when that's the reason. The scan already reports `skippedDueToSize`.
- Add `JUSTTPRINT_MAX_FILE_SIZE_MB` to `ENV_SETTINGS`, and set it to 500 in this fork's `unraid/compose.yaml` and template.

**Where:** upstream PR (the message and env var). The compose and template value is fork-only.

**Effort:** S.

## 8. Better main file after an import

**Problem.** When an import brings several files, one becomes the model and the rest its parts.
- **Thingiverse:** `foldable_hanger_1.scad` was chosen over the STL only because it sorts first. It was fixed by hand in Phase 4.
- **MakerWorld:** the site's default profile became the main file, which for the BLV riser is "V3.2 … OLD VERSION".

**What to build.**
- Prefer a printable model (3MF, then STL, OBJ) over source and CAD files (SCAD, STEP, F3D).
- For MakerWorld, check whether the download dialog lets you choose the main profile (`mainProfileId` exists on the server). If not, offer it, defaulting to the newest or most-downloaded profile.

**Where:** upstream PR.

**Effort:** S.

## 9. Manual backups don't push out daily ones

**Problem.** **Back Up Now** writes a backup with the same name pattern as the automatic ones, so it counts towards the 7 kept and deletes the oldest daily backup. This happened in Phase 4.

**What to build.** Name manual backups `justtprint-manual-…` and keep them out of the daily rotation, with their own limit or kept until deleted by hand.

**Where:** upstream PR.

**Effort:** S.

**Related, to watch:** backups grew from about 8 MB to about 72 MB after the MakerWorld import, probably from thumbnails and plate data stored in the database. If it keeps growing fast, look at keeping thumbnails out of the backup or compressing it.

## 10. Name format for Organize's layout

**Problem.** Downloads use the folder name format (`[{Site}] {Designer} [{Site Id}] {Title}`), but Organize still builds `Category/Subcategory/Title/`. Models moved to Modified lose the site, designer and id in their path. (Deferred in Phase 2.)

**What to build.** A setting for Organize's layout using the same tokens, e.g. `{Category}/[{Site}] {Designer} [{Site Id}] {Title}`.

**Where:** upstream PR, together with or after `feat/folder-name-format`.

**Effort:** M.

## 11. Fork housekeeping

Not features, but they are tracked here so they're not lost:

- **Send the finished features upstream as draft PRs:**
  - `feat/folder-name-format`
  - `feat/storage-folders`
  - `feat/download-all-files`

  Each needs Eric's OK first.
- **Switch the server to the template:** once the fork is stable, move from the Compose Manager stack to the Unraid template (`unraid/justtprint-fork.xml`).
- **Remove the local history backup:** `refs/original/refs/heads/deploy` is left over from the branch-rename rewrite. Delete it when Eric agrees.
