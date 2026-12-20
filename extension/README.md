---
title: JusttPrint Grab
description: The browser extension that adds MakerWorld, Printables and Thingiverse models to JusttPrint from their pages and sends the files you download there to the model.
project: JusttPrint (fork)
last_updated: 2026-12-20
---

# JusttPrint Grab

A Chrome extension (Edge and Brave too) for your JusttPrint. MakerWorld and Printables let only a
browser download a model's files, so the files come through your browser:

- **A JusttPrint button on model pages** of MakerWorld, Printables and Thingiverse. Its panel says
  whether the model is in your library (a ✓ on the button: with files; a + : without them yet),
  adds it, and opens it in JusttPrint.
- **Your downloads go to the model.** Download a file on a model page as usual, solving any check
  the site asks for yourself. When the download finishes, Grab gives JusttPrint its address and
  JusttPrint fetches the file into the model's folder, as **Upload to Library** does (a zip is
  unpacked). If the site will not give JusttPrint the file, Grab fetches it in the browser and
  uploads it. Your own download stays in your Downloads folder.

Grab talks only to your JusttPrint and to the site you are on. It keeps JusttPrint's address and
an API key in the browser's extension storage, nothing else.

## Install

1. In JusttPrint, **Settings → Integrations → Browser extension → Download JusttPrint Grab**, and
   unzip it somewhere it can stay. (From this folder of the repository: load `extension/` itself.)
2. Open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked**, and choose the
   **JusttPrint Grab** folder.
3. In JusttPrint, make an API key with the **Editor** role: **Settings → Authentication → API keys**.
4. Click the Grab icon in the toolbar (pin it from the puzzle-piece menu). JusttPrint's address is
   filled in when you downloaded Grab from it. Paste the key, click **Connect**, and allow Grab to
   reach that address when the browser asks.

To update, download it again, replace the folder, and click the reload arrow on Grab's card in
`chrome://extensions`.

## How it works

| File | What it does |
|---|---|
| `manifest.json` | Manifest V3: the sites' pages and file servers, `downloads` and `storage`; JusttPrint's address is asked for when you connect. |
| `sites.js` | Which pages are model pages and which downloads are a site's files (also used by `tests/grab.test.js`). |
| `background.js` | The service worker: JusttPrint's API (`/api/actions/…` with the API key), the button's answers, and the downloads. |
| `content.js` | The button and its panel, in a closed shadow root so the site's styles do not reach it. |
| `popup.*` | Settings: address, key, Connect, the switch for downloads, and the last files sent. |

On the server: `src/server/grab.js` (`grab-page`, `grab-file`: JusttPrint fetches only from the
sites' own file servers), `src/server/grab-extension.js` (the zip, with `config.json` naming the
server), and `extensionWithKey` in `src/server/server-auth.js` (an extension's request with an API
key and no cookie passes the cross-site check).
