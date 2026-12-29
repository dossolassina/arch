import { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, FileWarning } from 'lucide-react';
import { createPdfLoadingTask, type pdfjsLib } from '../lib/pdfjs.ts';

interface PdfCanvasViewerProps {
  data: ArrayBuffer | null;
  zoom: number;
  rotation: number;
  title: string;
}

const MAX_CANVAS_DIM = 4096;
const MAX_CANVAS_PIXELS = 24_000_000;

function computeSafeOutputScale(cssWidth: number, cssHeight: number): number {
  const desired = Math.max(window.devicePixelRatio || 1, 3);
  const maxByDim = Math.min(MAX_CANVAS_DIM / Math.max(cssWidth, 1), MAX_CANVAS_DIM / Math.max(cssHeight, 1));
  const maxByArea = Math.sqrt(MAX_CANVAS_PIXELS / Math.max(cssWidth * cssHeight, 1));
  return Math.max(1, Math.min(desired, maxByDim, maxByArea));
}

export function PdfCanvasViewer({ data, zoom, rotation, title }: PdfCanvasViewerProps) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [containerWidth, setContainerWidth] = useState(0);
  const [numPages, setNumPages] = useState(0);
  const [currentPage, setCurrentPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const pdfDocRef = useRef<pdfjsLib.PDFDocumentProxy | null>(null);

  // Measure available viewport width so 100% zoom always fits crisply without CSS downscaling blur
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;

    const updateWidth = () => {
      const next = Math.floor(el.clientWidth);
      if (next > 0) {
        setContainerWidth((prev) => (Math.abs(prev - next) >= 16 ? next : prev));
      }
    };

    updateWidth();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(updateWidth);
    ro.observe(el);
    return () => ro.disconnect();
  }, [loading]);

  // Load PDF document from ArrayBuffer
  useEffect(() => {
    if (!data) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    setNumPages(0);
    setCurrentPage(1);

    const loadingTask = createPdfLoadingTask(data);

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

  // Render all pages onto high-DPI supersampled canvases using PDF.js native transform matrix
  useEffect(() => {
    const pdf = pdfDocRef.current;
    const container = containerRef.current;
    if (!pdf || !container || numPages === 0) return;

    let cancelled = false;
    const activeTasks: Array<{ cancel: () => void }> = [];
    let observer: IntersectionObserver | null = null;
    container.replaceChildren();

    const availableWidth = containerWidth || scrollRef.current?.clientWidth || 920;
    const targetFitWidth = Math.min(Math.max(availableWidth - 48, 320), 920);

    const renderPages = async () => {
      const pageElements: HTMLElement[] = [];

      for (let pageNum = 1; pageNum <= numPages; pageNum++) {
        if (cancelled) return;
        const page = await pdf.getPage(pageNum);
        if (cancelled) return;

        const effectiveRotation = (((page.rotate || 0) + rotation) % 360 + 360) % 360;
        const unscaled = page.getViewport({ scale: 1, rotation: effectiveRotation });
        const fitScale = targetFitWidth / Math.max(unscaled.width, 1);
        const displayScale = Math.max(0.4, fitScale * zoom);
        const viewport = page.getViewport({ scale: displayScale, rotation: effectiveRotation });

        const cssWidth = Math.round(viewport.width);
        const cssHeight = Math.round(viewport.height);
        const outputScale = computeSafeOutputScale(cssWidth, cssHeight);

        const wrapper = document.createElement('div');
        wrapper.dataset.pageNumber = String(pageNum);
        wrapper.className = 'flex flex-col items-center gap-2 mx-auto shrink-0';

        const canvas = document.createElement('canvas');
        canvas.width = Math.round(cssWidth * outputScale);
        canvas.height = Math.round(cssHeight * outputScale);
        canvas.style.width = `${cssWidth}px`;
        canvas.style.height = `${cssHeight}px`;
        canvas.className = 'bg-white shadow-md border border-zinc-300 dark:border-zinc-700 block shrink-0';

        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.imageSmoothingEnabled = true;
          ctx.imageSmoothingQuality = 'high';
        }

        const caption = document.createElement('span');
        caption.className =
          'text-xs font-mono-tabular font-medium text-zinc-700 dark:text-zinc-300 select-none';
        caption.textContent = `Page ${pageNum} / ${numPages}`;

        wrapper.appendChild(canvas);
        if (numPages > 1) wrapper.appendChild(caption);
        container.appendChild(wrapper);
        pageElements.push(wrapper);

        const transform = outputScale !== 1 ? [outputScale, 0, 0, outputScale, 0, 0] : undefined;
        const renderTask = page.render({
          canvas,
          viewport,
          transform,
          background: 'rgb(255, 255, 255)',
        });
        activeTasks.push(renderTask);

        try {
          await renderTask.promise;
        } catch (err: any) {
          if (cancelled || err?.name === 'RenderingCancelledException') return;
          throw err;
        }
      }

      if (!cancelled && numPages > 1 && scrollRef.current && typeof IntersectionObserver !== 'undefined') {
        observer = new IntersectionObserver(
          (entries) => {
            let bestPage = 0;
            let bestRatio = 0;
            for (const entry of entries) {
              if (entry.isIntersecting && entry.intersectionRatio >= bestRatio) {
                bestRatio = entry.intersectionRatio;
                const num = Number((entry.target as HTMLElement).dataset.pageNumber || '0');
                if (num > 0) bestPage = num;
              }
            }
            if (bestPage > 0) setCurrentPage(bestPage);
          },
          { root: scrollRef.current, threshold: [0.2, 0.5, 0.8] }
        );
        pageElements.forEach((el) => observer?.observe(el));
      }
    };

    renderPages().catch((err) => {
      if (!cancelled && err?.name !== 'RenderingCancelledException') {
        console.error('PDF page draw error:', err);
        setError('Erreur lors de l’affichage d’une page PDF.');
      }
    });

    return () => {
      cancelled = true;
      observer?.disconnect();
      for (const task of activeTasks) {
        try {
          task.cancel();
        } catch {
          // ignore
        }
      }
    };
  }, [numPages, zoom, rotation, containerWidth]);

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

      <div ref={scrollRef} className="flex-1 overflow-auto p-4 sm:p-6 bg-zinc-200/80 dark:bg-zinc-950">
        <div ref={containerRef} className="min-w-fit flex flex-col items-center gap-6" />
      </div>
    </div>
  );
}
