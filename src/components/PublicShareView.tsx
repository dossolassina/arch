import { useEffect, useState } from 'react';
import { Download, FileText, Printer, RotateCw, ZoomIn, ZoomOut } from 'lucide-react';
import mammoth from 'mammoth';
import type { BrandSettings, DocumentRecord } from '../types/ged.ts';
import { api } from '../lib/api.ts';
import { applyWhiteLabelTheme } from '../lib/theme.ts';
import { formatBreadcrumbPath, formatBytes, formatDateTimeFr, formatFooterLegalText, formatLabel } from '../lib/format.ts';
import { BrandMark } from './BrandMark.tsx';
import { PdfCanvasViewer } from './PdfCanvasViewer.tsx';

interface PublicShareViewProps {
  token: string;
}

export function PublicShareView({ token }: PublicShareViewProps) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [doc, setDoc] = useState<DocumentRecord | null>(null);
  const [brand, setBrand] = useState<BrandSettings | null>(null);
  const [sharedBy, setSharedBy] = useState<string>('');
  const [expiresAt, setExpiresAt] = useState<string | null>(null);
  const [pdfBuffer, setPdfBuffer] = useState<ArrayBuffer | null>(null);
  const [textContent, setTextContent] = useState<string | null>(null);
  const [zoom, setZoom] = useState(1);
  const [rotation, setRotation] = useState(0);

  const fileUrl = `/api/share/public/${encodeURIComponent(token)}/file`;

  useEffect(() => {
    let active = true;
    setLoading(true);
    api
      .getPublicShare(token)
      .then(async (res) => {
        if (!active) return;
        setDoc(res.document);
        setBrand(res.brand);
        setSharedBy(res.sharedBy);
        setExpiresAt(res.expiresAt);
        applyWhiteLabelTheme(res.brand);

        if (res.document.format === 'pdf') {
          const resp = await fetch(fileUrl);
          if (resp.ok) {
            const ab = await resp.arrayBuffer();
            if (active) setPdfBuffer(ab);
          }
        } else if (res.document.format === 'text') {
          const resp = await fetch(fileUrl);
          if (resp.ok) {
            const lower = res.document.originalFilename.toLowerCase();
            if (lower.endsWith('.docx')) {
              const arrayBuffer = await resp.arrayBuffer();
              const extracted = await mammoth.extractRawText({ arrayBuffer });
              if (active) setTextContent(extracted.value || 'Contenu texte vide.');
            } else if (lower.endsWith('.txt')) {
              const txt = await resp.text();
              if (active) setTextContent(txt);
            } else {
              if (active) setTextContent(null);
            }
          }
        }
      })
      .catch((err: any) => {
        if (active) setError(err?.message || 'Lien de partage introuvable.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [token, fileUrl]);

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-zinc-100 dark:bg-zinc-950 text-sm font-medium text-zinc-700 dark:text-zinc-300">
        Chargement du document partagé...
      </div>
    );
  }

  if (error || !doc || !brand) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center p-6 bg-zinc-100 dark:bg-zinc-950 text-center">
        <div className="max-w-md w-full p-8 rounded-lg bg-white dark:bg-zinc-900 border border-zinc-300 dark:border-zinc-700 space-y-3">
          <h1 className="font-display text-lg font-bold text-zinc-950 dark:text-zinc-50">Lien indisponible</h1>
          <p className="text-sm text-zinc-700 dark:text-zinc-300">
            {error || 'Ce document partagé n’est plus accessible.'}
          </p>
          <a href="/" className="inline-block mt-2 px-4 py-2 rounded-md text-sm font-semibold text-white bg-brand">
            Retour à l’accueil
          </a>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen flex flex-col bg-zinc-100 dark:bg-zinc-950">
      <header className="h-15 px-4 sm:px-6 bg-white dark:bg-zinc-900 border-b border-zinc-300 dark:border-zinc-700 flex items-center justify-between gap-4 print:hidden">
        <BrandMark brand={brand} size="md" />
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-md text-xs font-semibold border border-zinc-300 dark:border-zinc-700 text-zinc-800 dark:text-zinc-100 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer whitespace-nowrap"
          >
            <Printer className="w-4 h-4" />
            <span className="hidden sm:inline">Imprimer</span>
          </button>
          <a
            href={`${fileUrl}?download=1`}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md text-xs font-semibold text-white bg-brand whitespace-nowrap"
          >
            <Download className="w-4 h-4" />
            <span>Télécharger</span>
          </a>
        </div>
      </header>

      <main className="flex-1 max-w-6xl w-full mx-auto p-4 sm:p-6 space-y-4">
        <div className="p-5 rounded-lg bg-white dark:bg-zinc-900 border border-zinc-300 dark:border-zinc-700 flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="space-y-1">
            <h1 className="font-display text-xl font-bold text-zinc-950 dark:text-zinc-50">{doc.title}</h1>
            <div className="flex flex-wrap items-center gap-2 text-[13px] font-medium text-zinc-700 dark:text-zinc-300">
              <span className="font-bold" style={{ color: doc.documentTypeColor }}>
                {doc.documentTypeLabel}
              </span>
              <span aria-hidden="true">·</span>
              <span>{formatLabel(doc.format)}</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono-tabular">{formatBytes(doc.sizeBytes)}</span>
              <span aria-hidden="true">·</span>
              <span>{formatBreadcrumbPath(doc)}</span>
            </div>
          </div>
          <div className="text-xs font-medium text-zinc-700 dark:text-zinc-300 md:text-right">
            <p>Partagé par {sharedBy}</p>
            <p className="font-mono-tabular mt-0.5">
              {expiresAt ? `Expire le ${formatDateTimeFr(expiresAt)}` : 'Lien permanent'}
            </p>
          </div>
        </div>

        <div className="rounded-lg bg-white dark:bg-zinc-900 border border-zinc-300 dark:border-zinc-700 overflow-hidden min-h-[560px] flex flex-col">
          {(doc.format === 'pdf' || doc.format === 'image') && (
            <div className="px-4 py-2 border-b border-zinc-300 dark:border-zinc-700 flex items-center justify-end gap-2 print:hidden">
              <button
                type="button"
                onClick={() => setZoom((z) => Math.max(0.5, +(z - 0.2).toFixed(2)))}
                className="p-1.5 rounded border border-zinc-300 dark:border-zinc-700 text-zinc-800 dark:text-zinc-100 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
                aria-label="Dézoomer"
              >
                <ZoomOut className="w-4 h-4" />
              </button>
              <span className="text-xs font-mono-tabular font-semibold w-12 text-center text-zinc-800 dark:text-zinc-200">
                {Math.round(zoom * 100)}%
              </span>
              <button
                type="button"
                onClick={() => setZoom((z) => Math.min(2.6, +(z + 0.2).toFixed(2)))}
                className="p-1.5 rounded border border-zinc-300 dark:border-zinc-700 text-zinc-800 dark:text-zinc-100 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
                aria-label="Zoomer"
              >
                <ZoomIn className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setRotation((r) => (r + 90) % 360)}
                className="p-1.5 rounded border border-zinc-300 dark:border-zinc-700 text-zinc-800 dark:text-zinc-100 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
                aria-label="Pivoter"
              >
                <RotateCw className="w-4 h-4" />
              </button>
            </div>
          )}

          {doc.format === 'pdf' && (
            <PdfCanvasViewer data={pdfBuffer} zoom={zoom} rotation={rotation} title={doc.title} />
          )}

          {doc.format === 'image' && (
            <div className="flex-1 overflow-auto p-6 flex items-center justify-center bg-zinc-200/70 dark:bg-zinc-950">
              <img
                src={fileUrl}
                alt={doc.title}
                referrerPolicy="no-referrer"
                style={{
                  transform: `scale(${zoom}) rotate(${rotation}deg)`,
                  transition: 'transform 160ms ease',
                }}
                className="max-w-full max-h-[68vh] object-contain shadow-sm bg-white border border-zinc-300"
              />
            </div>
          )}

          {doc.format === 'text' && (
            <div className="p-6 sm:p-8 flex-1 overflow-auto">
              {textContent !== null ? (
                <pre className="whitespace-pre-wrap font-sans text-sm leading-7 text-zinc-900 dark:text-zinc-100 max-w-3xl mx-auto">
                  {textContent}
                </pre>
              ) : (
                <div className="py-16 text-center space-y-3">
                  <FileText className="w-10 h-10 mx-auto text-zinc-500" />
                  <p className="text-sm font-medium text-zinc-700 dark:text-zinc-300">
                    L’aperçu intégré n’est pas disponible pour ce format Word binaire. Téléchargez le fichier pour le consulter.
                  </p>
                </div>
              )}
            </div>
          )}
        </div>
      </main>

      <footer className="py-4 px-6 text-center text-xs font-medium text-zinc-600 dark:text-zinc-400 border-t border-zinc-300 dark:border-zinc-700 print:hidden">
        {formatFooterLegalText(brand.footerLegalText)}
      </footer>
    </div>
  );
}
