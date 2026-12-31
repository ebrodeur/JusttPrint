---
title: ebrodeur/JusttPrint fork
description: How this friendly fork of ngolston/JusttPrint is laid out, kept in sync, built for the server, and how changes go back upstream.
project: JusttPrint (fork)
last_updated: 2026-12-18
---

# ebrodeur/JusttPrint: fork guide

This is a **friendly fork** of [ngolston/JusttPrint](https://github.com/ngolston/JusttPrint).
That repo is MIT licensed and is itself a fork of TechJeeper/Printventory.
This fork exists so features Eric needs can ship on his home Unraid server without waiting for upstream.
Anything generally useful still goes back upstream as a pull request.

## Remotes and branches

| Remote | Repository |
|---|---|
| `origin` | `ebrodeur/JusttPrint` (this fork) |
| `upstream` | `ngolston/JusttPrint`. Its push URL is set to `DISABLED` locally, so a push there fails. |

| Branch | Purpose |
|---|---|
| `main` | An exact copy of `upstream/main`. Never commit to it directly. |
| `deploy` | What runs on the server: `main` plus the fork-only files and merged features. Every push builds the image. |
| `feat/<name>` | One feature per branch, cut from `deploy` (since 2026-12-18, see "Upstream: pause, then catch up"). The features cut from `main` before that can still be offered upstream as they are. |

Fork-only files on `deploy`, all new files, so they don't conflict with upstream merges:

- `.github/workflows/deploy-image.yml`: builds, smoke-tests and pushes the image.
- `.github/workflows/upstream-watch.yml`: a weekly check for new upstream commits.
- `docs/FORK.md`: this file.
- `unraid/compose.yaml`: the Compose Manager stack the server runs for now.
- `unraid/update-justtprint.sh`: pulls the newest `:deploy` image and restarts the stack when it changed. Run over SSH after each push, once the image build is done.
- `unraid/justtprint-fork.xml`: an Unraid template with the same settings, for when the fork is stable.
- A short fork note at the top of `CLAUDE.md`. It is the only edit to an upstream file.

Repo settings, which are not in files:

- **The default branch is `deploy`.** GitHub runs scheduled and manual workflows only from the default branch, and PRs inside the fork should target `deploy`.
- Issues are on, so `upstream-watch` can open issues.
- Actions are on.
- Upstream's **Docs site** workflow is disabled, so the fork doesn't publish GitHub Pages.

## Image

On every push to `deploy`, `deploy-image.yml`:

1. builds `docker/Dockerfile` for linux/amd64;
2. runs upstream's `scripts/docker-smoke.js` against it;
3. pushes:
   - `ghcr.io/ebrodeur/justtprint:deploy`, which always points to the newest `deploy`;
   - `ghcr.io/ebrodeur/justtprint:sha-<7-char commit>`, which never moves and is the one to roll back to.

The server pulls `:deploy`. The GHCR package is **public**, so the server needs no registry login. After the first push, open GitHub, then Your profile → Packages → `justtprint` → Package settings, and set visibility to Public.

The upstream Docker Hub image (`ace2123/justtprint`) is the maintainer's. Never push to it from here.

## Upstream: pause, then catch up (decided 2026-12-18)

Eric chose to develop the fork freely, including larger redesigns of upstream screens (the model page and details sidebar first), instead of keeping every change small for regular upstream merges.

- **Upstream updates are not merged as they come.** The weekly `upstream-watch` issue still says what upstream released; it needs no action.
- **Catching up is a choice per release:** when an upstream release is worth having (for example a fix after MakerWorld, Printables or Thingiverse change their sites), merge it as below and resolve the conflicts in the screens the fork changed. When only one fix is needed, cherry-pick that commit onto `deploy` instead.
- **Each catch-up gets harder the longer it waits**, so check the upstream issue's release notes now and then.
- **New features branch from `deploy`**, so they can build on each other. Upstream PRs are optional; the `feat/` branches cut from `main` before this decision (folder-name-format, storage-folders, download-all-files, scan-size-limit, main-file-choice, download-check, makerworld-zip-add) can still be offered as they are.

## Bringing in upstream updates


`upstream-watch.yml` runs every Monday at 13:00 UTC. You can also run it from the Actions tab. If upstream `main` is ahead, it opens one issue labelled `upstream-sync` and won't open another while that issue is open.

GitHub pauses scheduled workflows in a repo after 60 days with no activity. If the weekly issues stop, re-enable the workflow in the Actions tab.

```sh
git fetch upstream
git switch main
git merge --ff-only upstream/main     # main must never have its own commits
git push origin main                  # or: gh repo sync ebrodeur/JusttPrint -b main
git switch deploy
git merge main                        # merge, don't rebase: deploy is published and tagged by SHA
npm ci && npm test                    # resolve conflicts first if any
git push origin deploy                # builds and pushes :deploy
```

Then close the `upstream-sync` issue, and update the container on the server. Before an update that upgrades the database, back up `appdata/justtprint`.

## Contributing back upstream

**Upstream has GitHub Issues and Discussions turned off.** Pull requests are the only channel. The policy:

1. **Generally useful changes** meant for upstream go on `feat/<name>`, cut from `main` (not `deploy`), and stay small and self-contained. Since 2026-12-18 this is optional (see "Upstream: pause, then catch up").
   - Follow upstream's `CLAUDE.md`: README and CHANGELOG notes, and run `npm test`, `npm run test:e2e` and `npm run test:docker`.
   - Don't bump the version. The maintainer does that when shipping.
2. **Large features:** open a **small draft PR first**, whose description explains the idea and asks whether the maintainer wants it, before doing all the work.
3. **What to expect:**
   - The maintainer usually replies within 1 day to 4 weeks.
   - They often cherry-pick the work and reformat it with Prettier, crediting the author in the release notes, instead of pressing Merge.
   - Once a release ships your change, delete the `feat/` branch. `main` then carries it, and so does `deploy` after the next sync.
4. **If upstream declines or doesn't answer**, merge `feat/<name>` into `deploy` and keep it fork-only.
5. **Fork-only features** that are specific to the server or Eric's workflow go behind a `JUSTTPRINT_*` environment flag that is off by default. Keep them in new files where possible, so upstream merges stay quiet.

Never push to, or open issues, PRs or releases on, `ngolston/JusttPrint` without Eric's say-so.

## License and copyright

- Keep `LICENSE.txt` and every existing copyright notice as they are.
- Add `Copyright (c) 2026 Eric Brodeur` only to files Eric substantially changes. Don't add it to `LICENSE.txt` itself unless the fork diverges a lot.
- Never commit secrets: tokens, MakerWorld cookies, the Thingiverse API key, `.env` files or database files. Eric enters site sign-ins in the app.

---

## Status / next

The plan lives in `../start-prompt.md`, next to this clone. It has 5 phases, with a stop after each one.

### Phase 1: investigation, done 2026-12-06

Findings for upstream v10.22.0:

- **Stack:**
  - Node 22 with Express and `ws`;
  - React 19 built with Vite;
  - SQLite (better-sqlite3) at `/root/.config/justtprint/data/justtprint.db`.
- **Provenance:**
  - Designer, source URL and license are stored **only in the database** (`models.designer`, `.source`, `.license`). The full site JSON is in `site_details`.
  - Nothing is written next to the files.
  - The source site is worked out from the URL each time, and `source:printables` filtering works by substring.
- **Where imports land:** link imports always go to `JUSTTPRINT_UPLOAD_FOLDER` (default `<first STL Home>/Uploads`), in a `<Title>/` subfolder. **Organize Uploads** moves those folders to `ORGANIZE_DESTINATION/Category/Subcategory/Title` and renames the files.
- **Which files are downloaded:**
  - Printables: every model file, STEP included.
  - Thingiverse: the same, but it needs an API token.
  - MakerWorld: every 3MF profile with a sign-in, but **no raw STL/STEP** because of a CAPTCHA. Use Add Downloaded Files for those.
  - STEP only appears in the library when `JUSTTPRINT_FILE_TYPES` includes `step`.
- **Files changed on their own:** at every start, JusttPrint renames downloaded MakerWorld profile 3MFs (`renameProfileFiles`, `src/server/app.js`). There is no per-folder "protected" setting.
- **Backups:** an automatic daily SQLite backup (7 kept) to `<appdata>/data/backups`; JSON export/import; CSV/XLSX exports.

Gap table for Eric's needs:

| Need | Status |
|---|---|
| Designer, source and license on import | Works now (database only) |
| Source site as a real filter or facet | Small change |
| Provenance sidecar file in each model folder | Small change |
| Printables and Thingiverse: every file, STEP included | Needs settings (file types, Thingiverse token) |
| MakerWorld: every 3MF profile | Works now (sign-in) |
| MakerWorld: raw STL/STEP | Larger feature or blocked (CAPTCHA); manual for now |
| Check that a download is complete | Small change |
| Originals in their own folder | Needs settings (upload folder = Originals) + never Organize/Tidy it |
| Originals never edited (startup renames, Organize guard) | Small change: a fork flag like `JUSTTPRINT_PROTECTED_FOLDERS` |
| Modified as a separate library | Needs settings (second STL Home) |
| Modified ↔ Original link + `SOURCE.md` | Done for revised models (branch `revisions`, 2026-12-31): the copy links its original, and `<name>.revisions.md` records it |

### Phase 2: fork, 2026-12-06

- Forked to `ebrodeur/JusttPrint` (default branch only). Remotes are set, and the upstream push URL is disabled.
- Issues and Actions are enabled, the Docs site workflow is disabled, and **`deploy` is the default branch**.
- `deploy` was created from `main` @ `075c325` (v10.22.0), with the files listed above.
- 2026-12-07: the branch, the image tag and the workflow were renamed to the generic `deploy`, so the server's name is not public. The history was rewritten to match.

### Features built before deploying, 2026-12-06

Eric decided to have downloads land correctly named from the first import, and he will re-download his current models. All three features have tests, and each branch passes `npm test`. They are merged into `deploy`.

| Branch | Where it goes | What it adds |
|---|---|---|
| `feat/folder-name-format` | Upstream candidate (draft PR) | `JUSTTPRINT_FOLDER_FORMAT`, Radarr-style tokens `{Site}` `{site}` `{Designer}` `{Designer Name}` `{Site Id}` `{Title}` `{Original Title}` `{License}` `{Import Date}`, where `/` makes nested folders. `JUSTTPRINT_KEEP_SITE_FILE_NAMES`: MakerWorld profiles keep MakerWorld's own file name, and there are no startup renames. Also in Settings → Scanning → Organize, with a live preview. |
| `feat/storage-folders` | Upstream candidate (draft PR) | `JUSTTPRINT_VERSIONS_DIR` (the files Upload New Version replaced) and `JUSTTPRINT_TRASH_DIR` (delete-from-library), both kept out of appdata. A folder a scan would look in is refused. |
| `feat/download-all-files` | Upstream candidate (draft PR) | `JUSTTPRINT_DOWNLOAD_ALL_FILES`: Printables and Thingiverse downloads start with every file ticked (PDFs, CAD project files) except G-code and SLA, which are listed first under their own heading with a **Tick these** button. Added 2026-12-07. |
| `feat/scan-size-limit` | Upstream candidate (draft PR) | Backlog item 7. Downloads from model links list files the scan left out and why (larger than the Max File Size, with the limit and where to raise it, instead of "turn its file type on"); `JUSTTPRINT_MAX_FILE_SIZE_MB` sets the limit (500 in this fork's stack). Added 2026-12-17. |
| `feat/main-file-choice` | Upstream candidate (draft PR) | Backlog item 8. Without a 3MF, an import's main file is an STL, OBJ, PLY or AMF rather than a STEP or SCAD source that sorts first; **Download to Library…** with several MakerWorld profiles has **Shown as the model**. Added 2026-12-17. |
| `feat/download-check` | Upstream candidate (draft PR) | Backlog item 1. A downloaded model's site section counts the site's files that are in the library (downloaded, or same name and size in its folder; G-code and SLA only when downloaded). **Settings → Library → Check Downloads** checks every downloaded model, with **Download Missing** and **Ask the Sites Again**. Added 2026-12-17. |
| `feat/makerworld-zip-add` | Upstream candidate (draft PR) | Backlog item 2. **Add Downloaded Files…** for MakerWorld unpacks MakerWorld's zip into the model's folder, keeping its folders, and records the files it lists (`mwfile:` in `site_files`). Also fixes later downloads landing in `document/`. Added 2026-12-17. |
| `feat/sidebar-redesign` | Fork-only (cut from `deploy`) | One **Files** list on the details sidebar and the model page: folding groups (print profiles, each folder inside the model's folder, files not downloaded yet), Find, and the site's buttons renamed and moved there (**Download Print Profiles…**, **Get Files on MakerWorld**, **Upload to Library…**, **Download Files…**). The site section's details, profile list and video fold; long descriptions show their first lines with More. Added 2026-12-18. |
| `feat/gcode-notes` | Fork-only (cut from `deploy`) | The **Files** list says what each G-code file was sliced for, and lists the site's G-code/SLA files not downloaded under **Not downloaded yet**. Added 2026-12-18. |
| `fix/card-clicks` | Fork-only (cut from `deploy`); upstreamable | A click on a library card always selects it and shows the details: the details fetch skips the pictures (megabytes for MakerWorld models), a second click no longer unselects, the picture arrows are small buttons instead of edge strips, and the tick box fills only while choosing. Added 2026-12-18. |
| `feat/card-actions` | Fork-only (cut from `deploy`); parts upstreamable | Card buttons **View** (3D preview) and **Details** (was Open); **Settings → Appearance → Mouse Clicks** (`cardClicks` per-user setting: single/double click = Disabled, Select, View details, View model). Descriptions kept as Markdown (`core/html-markdown.js`) from 3MF and site HTML, with a one-time upgrade of flattened 3MF descriptions; 3MF helper images (`Metadata/pick_*`, `top_*`, `plate_no_light_*`) skipped and removed once (`core/three-mf-helper-images.js`). Added 2026-12-18. |
| `fix/boost-text` | Fork-only (cut from `deploy`); upstreamable | MakerWorld's `<boostme>` tip box dropped from descriptions by `core/html-markdown.js`, and taken out once of saved 3MF descriptions (`removeBoostText` in `core/three-mf.js`, flag `threeMfDescriptionsBoostRemoved`). Added 2026-12-18. |
| `feat/brickforge` | Fork-only (cut from `deploy`) | **Add LEGO Set**: LEGO sets from BrickForge (brickforge.xyz), converter or Parts Library, Bambu/Orca 3MF or STL, into a model folder in the Upload folder. `core/brickforge.js` (set numbers, file plan), `server/brickforge.js` (BrickForge's web API: preview, Parts Library check, conversions, ready downloads; unpacking), `ipc/brickforge.js`, `web/links/BrickForgeDialog.tsx`. Uses BrickForge's unpublished page API, so it can break if the site changes. Added 2026-12-19. |
| `feat/source-filter` | Fork-only (cut from `deploy`); upstreamable | **Source** button in the library's filter bar (before Designer): models by the site of their source link. `core/model-sources.js` (sites, SQL, counts), `source` in `get-filter-facets` and `model-filters.js`, `FilterState.source` (chip, saved searches). Added 2026-12-19. |
| `feat/brickforge-moc` | Fork-only (cut from `deploy`) | **Custom Model (MOC)** tab in Add LEGO Set (`importMoc` in `server/brickforge.js`: the parts list goes to BrickForge's `/api/v2/conversions/mocs` or `brickforge-parts-mocs` as a multipart upload, and is kept under other/), and LEGO sets in Add Links (`findSetLines` in `core/brickforge.js`, `sets` from `check-model-links`). Stop answers `{ stopped: true }` instead of an error. Added 2026-12-20. |
| `feat/nav-accordion` | Fork-only (cut from `deploy`) | The sidebar's Models, Printing and Settings unfold their pages under the row (an accordion, one at a time; `NavRow` in `shell/Sidebar.tsx`, `.jp-nav__sub*` in `styles/layout.css`); the icon rail keeps the fly-out menu. e2e helpers `navMenu`/`navMenuLabels` handle both. Added 2026-12-19. |
| `feat/compact-highlights` | Fork-only (cut from `deploy`) | The Models page's highlights (Printable right now, New this week; `Banners` in `library/BrowseHeader.tsx`) are a slim row of pill buttons instead of 132 px tiles. Added 2026-12-19. |
| `feat/bambuddy-import` | Fork-only (cut from `deploy`) | **Import from Bambuddy** on the Filament page: `core/bambuddy-import.js` (Bambuddy's `/api/v1/inventory/spools` JSON or its CSV export → brands, filaments, places, spools with `source_ref bambuddy:<id>` and `bambu_tray_uuid`; re-import updates grams used and archived), `server/bambuddy.js` (address and API key in the secret `bambuddy` setting; `X-API-Key`), `filament/BambuddyDialog.tsx`. Profile source `bambuddy`. Added 2026-12-20. |
| `fix/printables-browser-downloads` | Fork-only (cut from `deploy`) | Printables' `getDownloadLink` now answers `turnstile_verification_failed` (Cloudflare Turnstile, December 2026): `browserOnlyError` (`code: 'BROWSER_ONLY'`) in `site-files.js` explains it. Upload to Library works for Printables and Thingiverse (`uploadLink` in `site-details.js` prepare/finishManualFolder; `siteZipPath` and `siteFileId` in `makerworld-zip.js`); the Files list shows Get Files on <site> and Upload to Library for them, and no Download Files for Printables. Added 2026-12-20. |
| `fix/upload-matches-site-model` | Fork-only (cut from `deploy`) | `add-uploaded-files` gives files of an online MakerWorld/Printables/Thingiverse model to it (`server/site-upload-match.js`: kept site file lists, `core/file-key.js` names as a browser saves them, plus size; zips by their entries; Printables' `<id>-…pdf`); only for a folder the upload made. `existingModelFolder`/`modelFolderName` in `site-details.js`. The download check and `matchSiteFiles` compare by `fileKey`. Also **Add Bambu Studio (no helper)**: `bambustudio://` slicer entries (`linkSlicerApp` in `slicer-links.js`; `buildBambuStudioOpenUrl` in `shared/slicer-protocol.js`: `bambustudioopen://<url>` on macOS, `bambustudio://open?file=` elsewhere). Added 2026-12-20. |
| `feat/grab-extension` | Fork-only (cut from `deploy`) | **JusttPrint Grab**, a Chrome MV3 extension in `extension/` (see its README): a button on MakerWorld/Printables/Thingiverse model pages (`grab-page`), and downloads there sent to the model (`grab-file`: the server fetches the address from the sites' own file servers only; else the extension uploads it via upload sessions and `makerworld-add-files`). `server/grab.js`, `server/grab-extension.js` (`/api/grab/extension.zip` with `config.json`), `extensionWithKey` in `server-auth.js` (extension origin + API key + no cookie passes `rejectForeignOrigins`), Settings → Integrations → Browser extension (`GrabExtensionDialog.tsx`). Chrome only for now; Firefox would need signing on AMO. Added 2026-12-20. |
| `fix/site-media-same-file` | Fork-only (cut from `deploy`) | `saveFromSite` in `model-folders.js` keeps a picture or document already in the folder with the same name and contents instead of saving "Name (2)" (seen when the T5 clip's PDF, uploaded by hand, was saved again from Printables). Added 2026-12-20. |
| `fix/slicers-refresh` | Fork-only (cut from `deploy`) | `useSlicers()` and `sendOrSetUp()` in `web/slicer.ts`: the model page, folder page and MakerWorld profiles reload the slicer list on `jp:slicers-changed` (sent by Slicer Settings on save), and Open in Slicer asks the server again before offering setup. Added 2026-12-20. |
| `fix/phone-library-scroll` | Fork-only (cut from `deploy`) | Phones: the window never scrolls; `body` is the scroll box (`styles/responsive.css`, a `::before` spacer instead of the top padding so the pinned bar sits right). `shell/pageScroll.ts` (`pageScroller`, `onPageScroll`, `scrollPageBy/To`) used by `LibraryGrid`, `LibraryPage` and `search.ts`. iPhone Safari hid the fixed bottom bar on Models, the one page where the window scrolled. Added 2026-12-20. |
| `fix/phone-models-title` | Fork-only (cut from `deploy`) | Phones: the library header's actions wrap under the title when both don't fit (`styles/responsive.css`, the heading and actions no longer `nowrap`); they covered "Models" and the count. Added 2026-12-20. |
| `feat/send-to-bambuddy` | Fork-only (cut from `deploy`) | Send to Bambuddy on the model page (`web/bambuddy/SendToBambuddy.tsx`, action `send-to-bambuddy` in `ipc/spools.js`, `sendModels` in `server/bambuddy.js`): uploads the file into a top-level `JusttPrint` folder of Bambuddy's File Manager (made once; same name and size is not sent again) and links to `/files?highlight=<id>`. The connection gains `openUrl` (the browsers' address); clearer messages for a refused or unknown address. Needs the key's Manage Library permission. Tested against a stand-in API (Bambuddy 1.4.0's OpenAPI), not the real Bambuddy. Added 2026-12-20. |
| `feat/settings-sidebar` | Fork-only (cut from `deploy`) | The sidebar's Settings unfolds into the Settings page's groups for the user's role, then History and Help (`navFor` in `shell/nav.ts`; `NavItem.section`; `settingsGroups` and `settingsView` moved there from `pages/SettingsPage.tsx`; `Sidebar` marks the group the page shows). New Settings → Integrations → Bambuddy (`bambuddy/BambuddySettingsDialog.tsx`, admins); Filament's Import from Bambuddy lost its connection fields and links there. Added 2026-12-20. |
| `feat/settings-storage` | Fork-only (cut from `deploy`) | Library Storage moved from above the Settings tabs into its own group, `storage` (`shell/nav.ts`), after Library. `SettingsItem.view` shows a component in a settings tab like an embedded form (`pages/SettingsPage.tsx`); `shell/Storage.tsx` is now that panel, not a card. Added 2026-12-20. |
| `feat/storage-in-library` | Fork-only (cut from `deploy`) | Library Storage leaves its own group for the bottom of Settings → Library: `SettingsItem.view` panels now render under a tab's rows with their own heading (`SettingView` in `pages/SettingsPage.tsx`, `.jp-settings-view` in `styles/settings.css`); `#/settings/library-storage` opens the Library tab. Added 2026-12-20. |
| `fix/printer-camera-filament` | Fork-only (cut from `deploy`) | RTSPS cameras (X1, X2, H2, P2 by `printers.model`; `usesRtsp`, `openRtsp` in `server/bambu-camera.js`): ffmpeg reads `rtsps://bblp:<code>@host:322/streaming/live/1` and writes MJPEG to stdout (`splitJpegs`); stderr masked (`rtspError`). A plain-RTSP TLS proxy was tried and fails: the X2D redirects plain RTSP to RTSPS. `docker/Dockerfile` installs `ffmpeg` (fork-only line). Tested against Eric's X2D (first picture in about 2 s). Printer-reported trays without a spool are solid `TrayDot`s, and the tile strip (`LoadedStrip`, `loadedSpools(loads, live)`) shows them. `/apple-touch-icon(-precomposed).png` answer without sign-in; the sign-in page links the icon and manifest. Added 2026-12-20. |
| `feat/compact-density` | Fork-only (cut from `deploy`); upstreamable | **Layout density** in Settings → Appearance → Theme (per-user `uiDensity`, `startup/density.ts`; `data-density="compact"` on `<html>`, set before the first paint by `public/color-scheme.js`). `styles/density.css` (imported last) shrinks type, spacing, controls, cards and Home tiles, with phone rules; `CARD_DENSE`/`CARD_DENSE_NARROW` in `grid/layout.ts` give the grid smaller cards (`viewMetrics` takes `density`). Also six **color themes** in the same branch, chosen in the Color scheme list and saved in `uiColorScheme` (`COLOR_THEMES` in `startup/theme.ts`: label, the scheme each builds on, toolbar color; `data-color-theme` on `<html>`, also set before the first paint). `styles/color-themes.css` (after tokens.css) recolors the tokens; `contrast.test.ts` checks every theme like the two schemes (`vitest.web.config.mjs` reads it raw). Added 2026-12-21. |
| `feat/home-library-wide` | Fork-only (cut from `deploy`); upstreamable | Home's **Your models** widget starts at Wide (`2x1` first in its `sizes`, `home/homeLayout.ts`); saved layouts keep their sizes. `HeroPicture` (`pages/HomeDashboard.tsx`) shows the model's thumbnail (`useThumbnail`, `.jp-hero__thumb`) when the 3D render fails, before falling back to the box icon. Added 2026-12-21. |
| `fix/spool-picker-color` | Fork-only (cut from `deploy`); upstreamable | Spools get `color_label` (`core/spools.js` `present()`: the profile's `color_name`, else `filament-check.colorName()` of `color_hex`, capitalized). `spoolPickerLabel()` in `web/filament/format.ts` adds it to the spool pickers in Log a Print (`print/PrintHistory.tsx`) and Load into Printer (`printers/LoadedFilament.tsx`) unless the name already has it. The Filament page's header **Add spool** shows only when the Add a spool widget is hidden (`pages/FilamentPage.tsx`). Added 2026-12-24. |
| `feat/bambuddy-print-import` | Fork-only (cut from `deploy`) | Bambuddy's prints into the print history. `server/bambuddy.js` `syncPrints()` (every 10 min via `startPrints()` in `app.js`, first run 60 s after start; on unless the `bambuddy` setting has `importPrints: false`) reads `/api/v1/archives/prints` (all the first time, then from 2 days before `printsSince`) and `/api/v1/archives/{id}` for new prints' file names. `core/bambuddy-prints.js` keeps each in `bambuddy_prints` (by Bambuddy's print id; states new/logged/merged/unmatched/ignored) and logs it like the FilamentHub import (`print_events.source_ref = bambuddy:print:<id>`, grams in `filament_used_g`, no spool usage, queue untouched), or merges it into a JusttPrint event on the same printer ending within 15 min (any model), or a hand-logged one (no source, not "Logged by itself") of the same model from 15 min before to 12 h after (branch `feat/bambuddy-merge-hand-logs`). Names are matched with `sliced-inbox.matchModel`; choices per name in `bambuddy_print_names`. UI: `bambuddy/BambuddyPrints.tsx` on the Queue page, a checkbox in the Bambuddy settings. Actions `get-bambuddy-prints` (viewer), `sync-bambuddy-prints`, `choose-bambuddy-print`, `unignore-bambuddy-print` (editor). Added 2026-12-25. |
| `feat/bambuddy-spool-sync` | Fork-only (cut from `deploy`) | The 10-minute Bambuddy run (`startPrints()` in `server/bambuddy.js`) also calls `syncSpools()`: `importSpools({ update: true })`, kept in `lastSpoolSync`, broadcasting `filament-check-changed`. On when the `bambuddy` setting's `syncSpools` is true, or unset and spools were imported before (`lastImport`); a checkbox in the Bambuddy settings. Added 2026-12-28. |
| `feat/bambuddy-one-tab` | Fork-only (cut from `deploy`); upstreamable in part | **Open in Bambuddy** (`bambuddy/SendToBambuddy.tsx`) opens in a named tab (`target="jp-bambuddy"`, no `noopener`, `referrerPolicy="no-referrer"`) so each send reuses it. Bambuddy keeps its login in sessionStorage unless Remember Me is ticked (its `client` `setAuthToken`), so new tabs asked to log in again. Added 2026-12-27. |
| (same branch) | Fork-only (keep-site-names is fork-only) | With `keepSiteFileNames`, a profile whose MakerWorld name is already taken in the folder is named `<name> (<profile name>).3mf` (`profileVariantName()` in `server/site-details.js`, within 240 bytes), not `(2)`. `renameNumberedProfiles()` renames earlier ` (N)` profile files tracked in `site_files` (not `named_by_user`) at startup (`app.js`, after `renameProfileFiles`) and before a download; the model row and `site_files` move with the file. Added 2026-12-27. |
| `revisions` | Fork-only (cut from `deploy`) | Revisions of a model, built for revising with Claude. `server/model-revisions.js`: tables `revised_models` (the revised model, its original's id/path/title/source; re-found by path after a rescan gives a new id), `model_revisions` (major.minor, notes, the file kept in `<Versions>/revisions/<id>/`, sha256) and `revision_drafts` (uploading/draft/published/discarded, files in `<Versions>/drafts/<id>/`, source files as JSON). Revise copies a model in Originals into Modified (same relative folder, details, tags and categories; `JUSTTPRINT_MODIFIED_DIR` required) or starts in place; Publish moves the draft into revisions/, copies it over the model (another extension: same stem, `relink-moved.moveModel`), keeps a file changed outside revisions as a `model_versions` entry first (`keepCurrent`, `fileChanged` now exported by `model-versions.js`), and writes `<stem>.revisions.md`. `server/revision-links.js`: 15-minute download and one-time 2-hour upload addresses (`/api/revision-file/<token>/<name>`, PUT/POST `/api/revision-upload/<token>`), mounted before requireAuth; MCP answers them whole from the request's host. `server/mcp-revisions.js`: tools `start_revision`, `get_revision_context` (an original with a revised copy answers the copy), `add_draft`, `list_drafts`, `update_draft_notes`, `discard_draft` (confirm), `get_download_link`; no publish tool. Actions in `ipc/revisions.js` (`get-revisions`, `get-revised-models`, `revision-download-link` viewer; the rest editor). Web: `revisions/RevisionsPanel.tsx` (card, Publish dialog, Revise menu item, Revised copy line), `revisions/store.ts` (Rev chips on cards). The e2e marks the update check done, so a newer upstream release's "Update Available" message doesn't cover the page. Phase 1 of 3; next: Bambuddy test prints linked to drafts, then a `/refine` command. Added 2026-12-31. |
| `feat/library-roles` | **Fork-only** | `JUSTTPRINT_ORIGINALS_DIR` becomes the Upload folder, and Organize Uploads refuses to touch it. `JUSTTPRINT_MODIFIED_DIR` is added to STL Home and is Organize's destination. |

Eric's choices:

- The folder format is `[{Site}] {Designer} [{Site Id}] {Title}`, flat. Example: `[Printables] jdoe [3161] Benchy Tugboat`.
- Files keep the site's names.
- Every model path is stored in the database as an absolute path. Settle the final paths before the first import.

Still open, and not done:

- A full "protected folders" guard on Originals: block Rename, Tidy, Organize Library and Upload New Version there. Deferred by Eric.
- Applying the name format to Organize's `Category/Subcategory/Title` layout.

### Phase 3: deploy on the server, 2026-12-07

The server is Unraid 7.2 on x86_64. Port 5000 was free; Thingport (9123) and Bambuddy (8000, host network) don't clash.

- **How it runs:** a Compose Manager stack, `unraid/compose.yaml`, in `/boot/config/plugins/compose.manager/projects/justtprint/`. It starts with the array. The Unraid template (`unraid/justtprint-fork.xml`) is for later, once the fork is stable.
- **Updating:** after a push to `deploy` and its image build, copy `unraid/compose.yaml` to the stack folder if it changed, then run `unraid/update-justtprint.sh` on the server over SSH. It pulls `:deploy`, recreates the container only if the image or the stack's settings changed, and removes this fork's old images.
- **Admin password:** `JUSTTPRINT_PASSWORD` in the stack's `.env` (Compose Manager → Edit Stack → Environment Variables). It's never in the repo.
- **Folders:**
  - `printer_models` share (cache_ssd, then the array; not exported as a whole), mounted at the same path inside the container: `Originals`, `Modified`, `Versions`, `.Trash`.
  - App Data `/mnt/user/appdata/justtprint` → `/root/.config/justtprint`.
  - Daily database backups (7 kept) in `/mnt/user/Backups/system/local/justtprint`.
- **Network shares** (SMB Extras, `/boot/config/smb-extra.conf`, loaded without stopping the array):
  - `printer_models-Originals`: read-only for Eric's user.
  - `printer_models-Modified`: read/write for Eric's user; files are saved as `nobody:users` so the container can use them.
- **Checked:** every setting from the stack was applied at start, Originals and Modified were found and watched, the container is healthy, and the web UI answers on port 5000. The update script was tested: it moved the stack to a new image and kept the database, and a second run did nothing.

### Phase 4: imports, backup and restore, 2026-12-07 to 2026-12-17

- **Printables** (no sign-in), 3 models: every file Printables lists arrived, with the site's names and sizes, including STEP, F3D and PDFs. Pictures go to `image/`, documents to `document/`.
- **Download all files** (`feat/download-all-files`, deployed): Printables and Thingiverse downloads now start with every file ticked except G-code and SLA, which are listed first, unticked, with **Tick these**.
- **Thingiverse** (Eric's API token, entered in the app), 1 model: both files (SCAD, STL) and the pictures arrived, plus the "remix of" link.
- **MakerWorld** (Eric's sign-in, entered in the app), 1 model: all 22 print profiles as 3MF with MakerWorld's names, and all 15 pictures. The model's raw STL and STEP files were **not** downloaded: MakerWorld puts them behind a CAPTCHA. Workaround: download the zip on MakerWorld, then **Add Downloaded Files**. This is the biggest gap against "download all 3MF and CAD files" and goes in the backlog.
- **Folder names:** `[Site] {Designer} [Site Id] {Title}`. `{Designer}` is the profile handle from the designer's page address on each site (`printables.com/@Tprints_2316167`, `makerworld.com/en/@benlevi`, `thingiverse.com/hsiehty`), which Eric chose over the display name.
- **Provenance:** designer (name, handle, profile link), source link and licence are on every model; the full site page is kept in `site_details`.
- **Max file size:** the scan skipped the 62 MB Thingiverse STL (default limit 50 MB, Settings → Performance; no environment variable). Raised to 500 MB in the app on 2026-12-17, the folder rescanned, the STL made the main file and the import re-run to give it its details. Nothing in Originals was changed.
- **Backup and restore:** daily backups run (7 kept). A manual backup (Back Up Now), a setting changed after it, then Restore from that backup: the change was gone, every table's row count matched, the sign-ins and the server's login were kept, and the previous database was saved as `justtprint.db.before-restore` in App Data. A manual backup counts towards the 7 kept, so it drops the oldest daily one.
- **Network shares:** checked by Eric in Finder.

### Phase 5: backlog, 2026-12-17

[BACKLOG.md](BACKLOG.md) lists 11 items from the Phase 1 gaps and the Phase 4 tests, each marked upstream PR or fork-only, with rough effort. Suggested order: large-file message and env var, better main file, then the complete-download check, MakerWorld zip add, provenance file and protected Originals.

### Next

- Eric picks the first backlog items to build. Each goes on a `feat/*` branch from `main`, then into `deploy`.
- Draft upstream PRs for `feat/folder-name-format`, `feat/storage-folders`, `feat/download-all-files`, `feat/scan-size-limit`, `feat/main-file-choice`, `feat/download-check` and `feat/makerworld-zip-add`, with Eric's OK.
