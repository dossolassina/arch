import * as pdfjsLib from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

pdfjsLib.GlobalWorkerOptions.workerSrc = workerUrl;

function getAssetBaseUrl(subpath: string): string {
  const clean = subpath.replace(/^\/+/, '').replace(/\/+$/, '');
  if (typeof window !== 'undefined' && window.location?.origin) {
    return `${window.location.origin}/pdfjs/${clean}/`;
  }
  return `/pdfjs/${clean}/`;
}

/**
 * Creates a PDF.js loading task configured with local WASM decoders (JBIG2,
 * CCITT Group 4 Fax, OpenJPEG/JPEG2000, QCMS ICC color profiles), CMaps,
 * and Standard Fonts so scanned MRC/Compact PDFs (Canon, Ricoh, Xerox, HP, etc.)
 * render 100% of their text, masks, signatures, and color layers accurately.
 */
export function createPdfLoadingTask(data: ArrayBuffer | Uint8Array): pdfjsLib.PDFDocumentLoadingTask {
  const bytes = data instanceof Uint8Array ? new Uint8Array(data) : new Uint8Array(data.slice(0));
  return pdfjsLib.getDocument({
    data: bytes,
    wasmUrl: getAssetBaseUrl('wasm'),
    cMapUrl: getAssetBaseUrl('cmaps'),
    cMapPacked: true,
    standardFontDataUrl: getAssetBaseUrl('standard_fonts'),
    iccUrl: getAssetBaseUrl('iccs'),
    useSystemFonts: true,
  });
}

export { pdfjsLib };
