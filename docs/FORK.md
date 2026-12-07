---
title: ebrodeur/JusttPrint fork
description: How this friendly fork of ngolston/JusttPrint is laid out, kept in sync, built for the server, and how changes go back upstream.
project: JusttPrint (fork)
last_updated: 2026-12-06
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
| `feat/<name>` | One feature per branch, cut from `main` so it can be offered upstream unchanged. |

Fork-only files on `deploy`, all new files, so they don't conflict with upstream merges:

- `.github/workflows/deploy-image.yml`: builds, smoke-tests and pushes the image.
- `.github/workflows/upstream-watch.yml`: a weekly check for new upstream commits.
- `docs/FORK.md`: this file.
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
git push origin deploy                  # builds and pushes :deploy
```

Then close the `upstream-sync` issue, and update the container on the server. Before an update that upgrades the database, back up `appdata/justtprint`.

## Contributing back upstream

**Upstream has GitHub Issues and Discussions turned off.** Pull requests are the only channel. The policy:

1. **Generally useful changes** go on `feat/<name>`, cut from `main` (not `deploy`), and stay small and self-contained.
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
| Modified ↔ Original link + `SOURCE.md` | Larger feature |

### Phase 2: fork, 2026-12-06

- Forked to `ebrodeur/JusttPrint` (default branch only). Remotes are set, and the upstream push URL is disabled.
- Issues and Actions are enabled, the Docs site workflow is disabled, and **`deploy` is the default branch**.
- `deploy` was created from `main` @ `075c325` (v10.22.0), with the files listed above.

### Next: Phase 3, deploy on the server

1. Find out how to reach the server over SSH.
2. Inspect the server read-only: shares, appdata, containers, ports (Thingport, Bambuddy, and 5000, which is upstream's default) and free disk space. Check the CPU architecture too; the image is amd64 only.
3. Propose a layout, mounting only `/mnt/user/3dmodels` (not all of `/mnt/user`):
   - `JUSTTPRINT_UPLOAD_FOLDER=/mnt/user/3dmodels/Originals`
   - `STL_HOME=/mnt/user/3dmodels/Originals,/mnt/user/3dmodels/Modified`
   - `JUSTTPRINT_ORGANIZE_DESTINATION` pointing outside `Originals`
   - `JUSTTPRINT_FILE_TYPES=step,igs,f3d,f3z,scad,fcstd,obj,ply,amf,gcode,chitubox,lys`
4. Consider building the protected-folders flag before the first start.
