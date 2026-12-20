import { library, type LibraryStorage } from '../api';
import { ProgressBar } from '../components/Panel';
import { useLibraryData } from './libraryData';

/** "12.4 GB", "820 MB", "0 B". */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];
  const i = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  const value = bytes / 1024 ** i;
  return `${value >= 100 || i === 0 ? Math.round(value) : value.toFixed(1)} ${units[i]}`;
}

/** Settings → Library Storage (its own tab, fork): the library's files, and how full their drive is. */
export function StorageCard() {
  const storage = useLibraryData<LibraryStorage>(library.storage);
  if (!storage) return <p className="jp-meta">Counting the library…</p>;
  const volume = storage.volume;
  const percent = volume ? Math.round((volume.usedBytes / volume.totalBytes) * 100) : 0;
  return (
    <div className="jp-storage" aria-label="Library Storage">
      <p className="jp-storage__big">
        <strong>{formatBytes(storage.libraryBytes)}</strong> in {storage.modelCount.toLocaleString()} {storage.modelCount === 1 ? 'model' : 'models'}
      </p>
      {volume && (
        <>
          <ProgressBar value={volume.usedBytes} max={volume.totalBytes} label="Library drive used" />
          <p className="jp-storage__line" title={`Volume: ${volume.path}`}>
            The drive is {percent}% full: {formatBytes(volume.usedBytes)} of {formatBytes(volume.totalBytes)} used,{' '}
            {formatBytes(volume.totalBytes - volume.usedBytes)} free.
          </p>
        </>
      )}
    </div>
  );
}
