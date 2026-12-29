import mammoth from 'mammoth';
import * as pdfjsLib from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { DocumentRecord } from '../types/ged.ts';
import { fetchAuthenticatedBlob } from './api.ts';
import { formatBreadcrumbPath, formatDateTimeFr } from './format.ts';

pdfjsLib.GlobalWorkerOptions.workerSrc = workerUrl;

const PRINT_ROOT_ID = 'arch-print-root';

export async function downloadDocument(doc: DocumentRecord): Promise<void> {
  const { blob } = await fetchAuthenticatedBlob(`/api/documents/${encodeURIComponent(doc.id)}/file?download=1`);
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = doc.originalFilename || `${doc.title}`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export async function exportFullTreeZip(): Promise<string> {
  const { blob, filename } = await fetchAuthenticatedBlob('/api/export/zip');
  const downloadName = filename || `arborescence_${new Date().toISOString().slice(0, 10)}.zip`;
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = downloadName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  return downloadName;
}

function waitForImageReady(img: HTMLImageElement): Promise<void> {
  return new Promise((resolve) => {
    if (img.complete && img.naturalWidth > 0) {
      if (typeof img.decode === 'function') {
        img.decode().catch(() => {}).finally(resolve);
      } else {
        resolve();
      }
      return;
    }
    const done = () => resolve();
    img.addEventListener('load', done, { once: true });
    img.addEventListener('error', done, { once: true });
  });
}

/**
 * Prints a document reliably across standalone browsers and sandboxed iframes
 * by mounting a dedicated @media print container directly in document.body
 * and invoking window.print() on the main window.
 */
export async function printDocument(doc: DocumentRecord): Promise<void> {
  const { blob } = await fetchAuthenticatedBlob(`/api/documents/${encodeURIComponent(doc.id)}/file`);

  // Clean up any stale print container
  const existing = document.getElementById(PRINT_ROOT_ID);
  if (existing) existing.remove();

  const printRoot = document.createElement('div');
  printRoot.id = PRINT_ROOT_ID;
  document.body.appendChild(printRoot);

  const objectUrls: string[] = [];
  const originalTitle = document.title;

  let cleaned = false;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    document.title = originalTitle;
    printRoot.remove();
    for (const u of objectUrls) {
      URL.revokeObjectURL(u);
    }
  };

  try {
    if (doc.format === 'pdf') {
      const ab = await blob.arrayBuffer();
      const loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(ab), useSystemFonts: true });
      const pdf = await loadingTask.promise;

      const imgs: HTMLImageElement[] = [];
      for (let i = 1; i <= pdf.numPages; i++) {
        const page = await pdf.getPage(i);
        const unscaled = page.getViewport({ scale: 1 });
        const maxDim = Math.max(unscaled.width, unscaled.height, 1);
        const printScale = Math.min(2.5, 3600 / maxDim);
        const viewport = page.getViewport({ scale: printScale });
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(viewport.width);
        canvas.height = Math.round(viewport.height);
        await page.render({ canvas, viewport, background: 'rgb(255, 255, 255)' }).promise;

        const pageWrap = document.createElement('div');
        pageWrap.className = 'arch-print-page';
        const img = document.createElement('img');
        img.alt = `${doc.title} - Page ${i}`;
        img.src = canvas.toDataURL('image/png');
        pageWrap.appendChild(img);
        printRoot.appendChild(pageWrap);
        imgs.push(img);
      }

      await loadingTask.destroy().catch(() => {});

      if (imgs.length === 0) {
        cleanup();
        throw new Error('Aucune page PDF exploitable pour l’impression.');
      }
      await Promise.all(imgs.map(waitForImageReady));
    } else if (doc.format === 'image') {
      const imgUrl = URL.createObjectURL(blob);
      objectUrls.push(imgUrl);

      const pageWrap = document.createElement('div');
      pageWrap.className = 'arch-print-page';
      const img = document.createElement('img');
      img.alt = doc.title;
      img.src = imgUrl;
      pageWrap.appendChild(img);
      printRoot.appendChild(pageWrap);
      await waitForImageReady(img);
    } else {
      let text = '';
      const lower = doc.originalFilename.toLowerCase();
      if (lower.endsWith('.docx')) {
        const ab = await blob.arrayBuffer();
        const res = await mammoth.extractRawText({ arrayBuffer: ab });
        text = res.value || '';
      } else if (lower.endsWith('.txt')) {
        text = await blob.text();
      } else {
        text = `Fichier : ${doc.originalFilename}\nType : ${doc.documentTypeLabel}\nEmplacement : ${formatBreadcrumbPath(doc)}\n\n${doc.notes || 'Veuillez télécharger ce fichier pour l’imprimer dans sa mise en page native.'}`;
      }

      const container = document.createElement('div');
      container.className = 'arch-print-text';

      const h1 = document.createElement('h1');
      h1.textContent = doc.title;

      const meta = document.createElement('p');
      meta.className = 'meta';
      meta.textContent = `${doc.documentTypeLabel} · ${formatBreadcrumbPath(doc)} · ${formatDateTimeFr(doc.createdAt)}`;

      const pre = document.createElement('pre');
      pre.textContent = text;

      container.appendChild(h1);
      container.appendChild(meta);
      container.appendChild(pre);
      printRoot.appendChild(container);
    }

    document.title = doc.title || originalTitle;
    window.addEventListener('afterprint', cleanup, { once: true });

    // Wait two animation frames so the browser commits layout before opening the print dialog
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
    );

    window.print();

    // Fallback cleanup in case afterprint does not fire in certain embedded browsers
    setTimeout(cleanup, 60_000);
  } catch (err) {
    cleanup();
    throw err;
  }
}
