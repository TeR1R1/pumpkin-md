let zipExportPromise: Promise<typeof import('./zipExport')> | null = null;

/**
 * Lazily loads `zipExport` (and `fflate`) on demand with module-level Promise caching.
 */
export function loadZipExport(): Promise<typeof import('./zipExport')> {
  if (!zipExportPromise) {
    zipExportPromise = import('./zipExport').catch((err) => {
      zipExportPromise = null;
      throw err;
    });
  }
  return zipExportPromise;
}

/**
 * Triggers a browser file download for a Blob without pulling in `fflate`.
 */
export function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
