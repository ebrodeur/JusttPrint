import { useEffect, useRef } from 'react';
import { Download } from 'lucide-react';
import { ModalDialog } from './components/ModalDialog';
import { exposeGlobal } from './page';

declare global {
  interface Window {
    openGrabExtension?: () => void;
  }
}

/*
 * Settings → Integrations → Browser extension (fork: ebrodeur/JusttPrint): JusttPrint Grab, for
 * Chrome, Edge and Brave. It adds MakerWorld, Printables and Thingiverse models from their pages
 * and sends the files you download there to the model (src/server/grab.js, extension/).
 */

export function GrabExtensionDialog() {
  const dialogRef = useRef<HTMLDialogElement>(null);
  useEffect(
    () =>
      exposeGlobal('openGrabExtension', () => {
        if (!dialogRef.current?.open) dialogRef.current?.showModal();
      }),
    []
  );

  return (
    <ModalDialog
      id="grab-extension-dialog"
      title="Browser extension: JusttPrint Grab"
      dialogRef={dialogRef}
      footer={
        <>
          <a className="jp-btn jp-btn--primary" id="grab-extension-download" href="/api/grab/extension.zip" download="JusttPrint-Grab.zip">
            <Download size={16} aria-hidden="true" /> Download JusttPrint Grab
          </a>
          <button type="button" onClick={() => dialogRef.current?.close()}>
            Close
          </button>
        </>
      }
    >
      <p className="setting-description">
        MakerWorld and Printables let only a browser download a model&apos;s files. JusttPrint Grab is a browser extension that works on their pages and on
        Thingiverse&apos;s: a JusttPrint button on each model page says whether the model is in your library and adds it, and every file you download there is
        sent to that model in JusttPrint, its zip unpacked, as <strong>Upload to Library</strong> would. You download as usual, solving any check the site asks
        for yourself; your browser&apos;s copy stays in your Downloads folder too.
      </p>
      <ol className="setting-description jp-grab-steps">
        <li>
          <strong>Download JusttPrint Grab</strong> (below) and unzip it somewhere it can stay: the browser loads it from that folder every time it starts.
        </li>
        <li>
          In Chrome, Edge or Brave, open <code>chrome://extensions</code>, turn on <strong>Developer mode</strong>, click <strong>Load unpacked</strong> and
          choose the <strong>JusttPrint Grab</strong> folder.
        </li>
        <li>
          Make an API key with the <strong>Editor</strong> role: <strong>Settings → Authentication → API keys</strong>.
        </li>
        <li>
          Click the Grab icon in the browser&apos;s toolbar (pin it from the puzzle-piece menu). This JusttPrint&apos;s address is filled in: paste the key,
          click <strong>Connect</strong>, and allow Grab to reach JusttPrint when the browser asks.
        </li>
      </ol>
      <p className="setting-description">
        The key stays in that browser only, and <strong>Disconnect</strong> in Grab forgets it. To update Grab, download it again, replace the folder, and click
        the reload arrow on its card in <code>chrome://extensions</code>.
      </p>
    </ModalDialog>
  );
}
