import { useEffect, useRef, useState } from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { ChevronLeft, ChevronRight, FileWarning } from 'lucide-react';

pdfjsLib.GlobalWorkerOptions.workerSrc = workerUrl;

interface PdfCanvasViewerProps {
  data: ArrayBuffer | null;
  zoom: number;
  rotation: number;
  title: string;
}

export function PdfCanvasViewer({ data, zoom, rotation, title }: PdfCanvasViewerProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [numPages, setNumPages] = useState(0);
  const [currentPage, setCurrentPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const pdfDocRef = useRef<pdfjsLib.PDFDocumentProxy | null>(null);

  // Load PDF document from ArrayBuffer
  useEffect(() => {
    if (!data) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    setNumPages(0);
    setCurrentPage(1);

    const copy = new Uint8Array(data.slice(0));
    const loadingTask = pdfjsLib.getDocument({
      data: copy,
      useSystemFonts: true,
    });

    loadingTask.promise
      .then((pdf) => {
        if (cancelled) {
          pdf.cleanup().catch(() => {});
          return;
        }
        pdfDocRef.current = pdf;
        setNumPages(pdf.numPages);
        setLoading(false);
      })
      .catch((err) => {
        if (!cancelled) {
          console.error('PDF render error:', err);
          setError('Impossible de décoder ce fichier PDF pour l’aperçu.');
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
      if (pdfDocRef.current) {
        pdfDocRef.current.cleanup().catch(() => {});
        pdfDocRef.current = null;
      }
      loadingTask.destroy().catch(() => {});
    };
  }, [data]);

  // Render all pages cleanly onto high-DPI canvases whenever doc, zoom, or rotation changes
  useEffect(() => {
    const pdf = pdfDocRef.current;
    const container = containerRef.current;
    if (!pdf || !container || numPages === 0) return;

    let cancelled = false;
    container.replaceChildren();

    const renderPages = async () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const baseScale = 1.25 * zoom;

      for (let pageNum = 1; pageNum <= numPages; pageNum++) {
        if (cancelled) return;
        const page = await pdf.getPage(pageNum);
        if (cancelled) return;

        const viewport = page.getViewport({ scale: baseScale, rotation });

        const wrapper = document.createElement('div');
        wrapper.dataset.pageNumber = String(pageNum);
        wrapper.className = 'flex flex-col items-center gap-2';

        const canvas = document.createElement('canvas');
        canvas.width = Math.floor(viewport.width * dpr);
        canvas.height = Math.floor(viewport.height * dpr);
        canvas.style.width = `${Math.floor(viewport.width)}px`;
        canvas.style.height = `${Math.floor(viewport.height)}px`;
        canvas.className =
          'bg-white shadow-md border border-zinc-300 dark:border-zinc-700 max-w-full h-auto block';

        const ctx = canvas.getContext('2d');
        if (!ctx) continue;

        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

        const caption = document.createElement('span');
        caption.className =
          'text-xs font-mono-tabular font-medium text-zinc-700 dark:text-zinc-300 select-none';
        caption.textContent = `Page ${pageNum} / ${numPages}`;

        wrapper.appendChild(canvas);
        if (numPages > 1) wrapper.appendChild(caption);
        container.appendChild(wrapper);

        await page.render({ canvasContext: ctx, viewport, canvas }).promise;
      }
    };

    renderPages().catch((err) => {
      if (!cancelled) {
        console.error('PDF page draw error:', err);
        setError('Erreur lors de l’affichage d’une page PDF.');
      }
    });

    return () => {
      cancelled = true;
    };
  }, [numPages, zoom, rotation]);

  const jumpToPage = (target: number) => {
    const clamped = Math.max(1, Math.min(numPages, target));
    setCurrentPage(clamped);
    const el = containerRef.current?.querySelector(`[data-page-number="${clamped}"]`);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  if (loading) {
    return (
      <div className="flex-1 flex items-center justify-center p-10 text-sm font-medium text-zinc-700 dark:text-zinc-300">
        Rendu du document PDF en cours...
      </div>
    );
  }

  if (error) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center p-8 text-center gap-3">
        <FileWarning className="w-10 h-10 text-red-600 dark:text-red-400" />
        <p className="text-sm font-medium text-zinc-800 dark:text-zinc-200 max-w-md">{error}</p>
      </div>
    );
  }

  return (
    <div className="flex-1 min-h-0 flex flex-col overflow-hidden" aria-label={`Visionneuse PDF : ${title}`}>
      {numPages > 1 && (
        <div className="px-4 py-2 bg-zinc-100 dark:bg-zinc-900 border-b border-zinc-300 dark:border-zinc-700 flex items-center justify-center gap-3 shrink-0">
          <button
            type="button"
            disabled={currentPage <= 1}
            onClick={() => jumpToPage(currentPage - 1)}
            className="p-1.5 rounded border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-zinc-800 dark:text-zinc-100 disabled:opacity-40 cursor-pointer"
            aria-label="Page précédente"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
          <span className="text-xs font-mono-tabular font-semibold text-zinc-800 dark:text-zinc-200">
            Page {currentPage} / {numPages}
          </span>
          <button
            type="button"
            disabled={currentPage >= numPages}
            onClick={() => jumpToPage(currentPage + 1)}
            className="p-1.5 rounded border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-zinc-800 dark:text-zinc-100 disabled:opacity-40 cursor-pointer"
            aria-label="Page suivante"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>
      )}

      <div className="flex-1 overflow-auto p-4 sm:p-6 bg-zinc-200/80 dark:bg-zinc-950">
        <div ref={containerRef} className="flex flex-col items-center gap-6" />
      </div>
    </div>
  );
}
