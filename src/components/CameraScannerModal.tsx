import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  Camera,
  Check,
  Crop,
  FlipHorizontal2,
  ImagePlus,
  RotateCw,
  Trash2,
  X,
} from 'lucide-react';
import { jsPDF } from 'jspdf';
import type { DocumentTypeItem } from '../types/ged.ts';
import { api } from '../lib/api.ts';

interface ScannedPage {
  id: string;
  rawDataUrl: string;
  rotation: number; // 0, 90, 180, 270
  cropTop: number; // percentage 0..35
  cropBottom: number;
  cropLeft: number;
  cropRight: number;
  filter: 'original' | 'document' | 'bw';
}

interface CameraScannerModalProps {
  subCompanyId: string;
  destinationPath: string;
  documentTypes: DocumentTypeItem[];
  onClose: () => void;
  onSaved: () => void;
}

async function renderProcessedPage(page: ScannedPage): Promise<{ dataUrl: string; width: number; height: number }> {
  const img = new Image();
  img.src = page.rawDataUrl;
  await new Promise<void>((resolve, reject) => {
    img.onload = () => resolve();
    img.onerror = () => reject(new Error('Erreur de traitement de l’image capturée.'));
  });

  const sx = Math.round((page.cropLeft / 100) * img.width);
  const sy = Math.round((page.cropTop / 100) * img.height);
  const sw = Math.max(40, Math.round(((100 - page.cropLeft - page.cropRight) / 100) * img.width));
  const sh = Math.max(40, Math.round(((100 - page.cropTop - page.cropBottom) / 100) * img.height));

  const rotated90 = page.rotation === 90 || page.rotation === 270;
  const outW = rotated90 ? sh : sw;
  const outH = rotated90 ? sw : sh;

  const canvas = document.createElement('canvas');
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas indisponible.');

  ctx.save();
  ctx.translate(outW / 2, outH / 2);
  ctx.rotate((page.rotation * Math.PI) / 180);
  if (page.filter === 'document') {
    ctx.filter = 'contrast(1.28) brightness(1.06)';
  } else if (page.filter === 'bw') {
    ctx.filter = 'grayscale(1) contrast(1.45) brightness(1.08)';
  }
  ctx.drawImage(img, sx, sy, sw, sh, -sw / 2, -sh / 2, sw, sh);
  ctx.restore();

  return { dataUrl: canvas.toDataURL('image/jpeg', 0.9), width: outW, height: outH };
}

export function CameraScannerModal({
  subCompanyId,
  destinationPath,
  documentTypes,
  onClose,
  onSaved,
}: CameraScannerModalProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const fallbackInputRef = useRef<HTMLInputElement | null>(null);

  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [cameraReady, setCameraReady] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);

  const [pages, setPages] = useState<ScannedPage[]>([]);
  const [activeIndex, setActiveIndex] = useState<number>(-1); // -1 = live camera view

  const [outputFormat, setOutputFormat] = useState<'pdf' | 'image'>('pdf');
  const [title, setTitle] = useState(`Scan_${new Date().toISOString().slice(0, 10)}`);
  const [documentTypeId, setDocumentTypeId] = useState(documentTypes[0]?.id || '');
  const [tags, setTags] = useState('numérisation');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const stopCamera = () => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setCameraReady(false);
  };

  useEffect(() => {
    if (activeIndex !== -1) {
      stopCamera();
      return;
    }
    let cancelled = false;
    setCameraError(null);

    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraError(
        'Votre navigateur ne donne pas accès à la caméra dans ce contexte. Utilisez le bouton « Importer une photo » ci-dessous.'
      );
      return;
    }

    navigator.mediaDevices
      .getUserMedia({
        video: { facingMode: { ideal: facingMode }, width: { ideal: 1600 }, height: { ideal: 1200 } },
        audio: false,
      })
      .then((stream) => {
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          videoRef.current.play().catch(() => {});
        }
        setCameraReady(true);
      })
      .catch(() => {
        if (!cancelled) {
          setCameraError(
            'Caméra inaccessible ou autorisation refusée. Vous pouvez capturer/importer une photo depuis votre appareil.'
          );
        }
      });

    return () => {
      cancelled = true;
      stopCamera();
    };
  }, [facingMode, activeIndex]);

  const handleCapturePhoto = () => {
    const video = videoRef.current;
    if (!video || !video.videoWidth) return;
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(video, 0, 0);
    const dataUrl = canvas.toDataURL('image/jpeg', 0.92);

    const newPage: ScannedPage = {
      id: `pg_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      rawDataUrl: dataUrl,
      rotation: 0,
      cropTop: 0,
      cropBottom: 0,
      cropLeft: 0,
      cropRight: 0,
      filter: 'document',
    };
    setPages((prev) => {
      const next = [...prev, newPage];
      setActiveIndex(next.length - 1);
      return next;
    });
  };

  const handleImportImageFile = (file: File) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result !== 'string') return;
      const newPage: ScannedPage = {
        id: `pg_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        rawDataUrl: reader.result,
        rotation: 0,
        cropTop: 0,
        cropBottom: 0,
        cropLeft: 0,
        cropRight: 0,
        filter: 'document',
      };
      setPages((prev) => {
        const next = [...prev, newPage];
        setActiveIndex(next.length - 1);
        return next;
      });
    };
    reader.readAsDataURL(file);
  };

  const activePage = activeIndex >= 0 ? pages[activeIndex] : null;

  const updateActivePage = (patch: Partial<ScannedPage>) => {
    if (activeIndex < 0) return;
    setPages((prev) => prev.map((p, idx) => (idx === activeIndex ? { ...p, ...patch } : p)));
  };

  const removePage = (idx: number) => {
    setPages((prev) => {
      const next = prev.filter((_, i) => i !== idx);
      if (next.length === 0) setActiveIndex(-1);
      else setActiveIndex(Math.min(idx, next.length - 1));
      return next;
    });
  };

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    if (pages.length === 0) {
      setSubmitError('Capturez ou importez au moins une page avant d’enregistrer.');
      return;
    }
    if (!documentTypeId) {
      setSubmitError('Le type de document est obligatoire.');
      return;
    }

    setSaving(true);
    setSubmitError(null);

    try {
      const processed = [];
      for (const p of pages) {
        processed.push(await renderProcessedPage(p));
      }

      const safeBase = (title.trim() || 'Scan_Document').replace(/[^a-zA-Z0-9À-ÿ _-]/g, '_');
      let finalFile: File;

      if (outputFormat === 'pdf' || processed.length > 1) {
        const first = processed[0];
        const pdf = new jsPDF({
          orientation: first.width > first.height ? 'landscape' : 'portrait',
          unit: 'px',
          format: [first.width, first.height],
        });
        processed.forEach((item, index) => {
          if (index > 0) {
            pdf.addPage([item.width, item.height], item.width > item.height ? 'landscape' : 'portrait');
          }
          pdf.addImage(item.dataUrl, 'JPEG', 0, 0, item.width, item.height);
        });
        const pdfBlob = pdf.output('blob');
        finalFile = new File([pdfBlob], `${safeBase}.pdf`, { type: 'application/pdf' });
      } else {
        const res = await fetch(processed[0].dataUrl);
        const imgBlob = await res.blob();
        finalFile = new File([imgBlob], `${safeBase}.jpg`, { type: 'image/jpeg' });
      }

      await api.uploadDocuments({
        subCompanyId,
        documentTypeId,
        uploadSource: 'scan',
        title: title.trim() || safeBase,
        tags,
        notes,
        files: [finalFile],
      });
      stopCamera();
      onSaved();
    } catch (err: any) {
      setSubmitError(err?.message || 'Erreur lors de la conversion ou de l’enregistrement.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4 bg-zinc-950/75"
      role="dialog"
      aria-modal="true"
      aria-label="Numériser un document"
    >
      <div className="w-full max-w-5xl max-h-[95vh] flex flex-col rounded-lg bg-white dark:bg-[#161920] border border-zinc-300 dark:border-zinc-700 shadow-lg overflow-hidden">
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-zinc-300 dark:border-zinc-700 flex items-center justify-between gap-3 shrink-0">
          <div>
            <h2 className="font-display text-base font-bold text-zinc-950 dark:text-zinc-50">
              Studio de numérisation caméra
            </h2>
            <p className="text-xs text-zinc-600 dark:text-zinc-400">
              Destination : {destinationPath} · <span className="font-mono-tabular">{pages.length}</span> page
              {pages.length > 1 ? 's' : ''}
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              stopCamera();
              onClose();
            }}
            className="p-1.5 rounded-md text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
            aria-label="Fermer le scanner"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-y-auto lg:overflow-hidden">
          {/* Left: Live camera or Page Crop/Filter Preview */}
          <div className="flex-1 min-h-[340px] flex flex-col bg-slate-950 text-white">
            {/* Mode bar */}
            <div className="px-4 py-2.5 bg-slate-900 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setActiveIndex(-1)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium cursor-pointer ${
                    activeIndex === -1 ? 'bg-brand text-white' : 'bg-slate-800 text-slate-300 hover:text-white'
                  }`}
                >
                  <Camera className="w-3.5 h-3.5" />
                  <span>Caméra</span>
                </button>
                <button
                  type="button"
                  onClick={() => fallbackInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium bg-slate-800 text-slate-200 hover:bg-slate-700 cursor-pointer"
                >
                  <ImagePlus className="w-3.5 h-3.5" />
                  <span>Importer photo</span>
                </button>
                <input
                  ref={fallbackInputRef}
                  type="file"
                  accept="image/*"
                  capture="environment"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) handleImportImageFile(f);
                    e.target.value = '';
                  }}
                />
              </div>

              {activeIndex === -1 && (
                <button
                  type="button"
                  onClick={() => setFacingMode((m) => (m === 'environment' ? 'user' : 'environment'))}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs bg-slate-800 text-slate-200 hover:bg-slate-700 cursor-pointer"
                >
                  <FlipHorizontal2 className="w-3.5 h-3.5" />
                  <span>Changer caméra</span>
                </button>
              )}

              {activePage && (
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => updateActivePage({ rotation: (activePage.rotation + 90) % 360 })}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md text-xs bg-slate-800 text-slate-200 hover:bg-slate-700 cursor-pointer"
                  >
                    <RotateCw className="w-3.5 h-3.5" />
                    <span>Pivoter</span>
                  </button>
                  {(['original', 'document', 'bw'] as const).map((flt) => (
                    <button
                      key={flt}
                      type="button"
                      onClick={() => updateActivePage({ filter: flt })}
                      className={`px-2.5 py-1.5 rounded-md text-xs font-medium cursor-pointer ${
                        activePage.filter === flt ? 'bg-brand text-white' : 'bg-slate-800 text-slate-300'
                      }`}
                    >
                      {flt === 'original' ? 'Original' : flt === 'document' ? 'Document' : 'N&B'}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Viewport */}
            <div className="flex-1 relative flex items-center justify-center overflow-hidden p-4 min-h-[280px]">
              {activeIndex === -1 ? (
                cameraError ? (
                  <div className="max-w-sm text-center space-y-3 p-6">
                    <Camera className="w-10 h-10 mx-auto text-slate-500" />
                    <p className="text-sm text-slate-300">{cameraError}</p>
                    <button
                      type="button"
                      onClick={() => fallbackInputRef.current?.click()}
                      className="px-4 py-2 rounded-lg text-xs font-semibold text-white bg-brand cursor-pointer"
                    >
                      Capturer / Sélectionner une image
                    </button>
                  </div>
                ) : (
                  <>
                    <video
                      ref={videoRef}
                      autoPlay
                      playsInline
                      muted
                      className="max-h-[420px] w-full object-contain rounded-lg"
                    />
                    {cameraReady && (
                      <button
                        type="button"
                        onClick={handleCapturePhoto}
                        className="absolute bottom-5 left-1/2 -translate-x-1/2 inline-flex items-center gap-2 px-5 py-2.5 rounded-md text-sm font-semibold text-white bg-brand border border-white/25 cursor-pointer"
                      >
                        <Camera className="w-4 h-4" />
                        <span>Capturer la page</span>
                      </button>
                    )}
                  </>
                )
              ) : activePage ? (
                <div className="relative inline-flex items-center justify-center max-h-[380px]">
                  <div className="relative overflow-hidden">
                    <img
                      src={activePage.rawDataUrl}
                      alt={`Page ${activeIndex + 1}`}
                      style={{
                        transform: `rotate(${activePage.rotation}deg)`,
                        filter:
                          activePage.filter === 'document'
                            ? 'contrast(1.28) brightness(1.06)'
                            : activePage.filter === 'bw'
                              ? 'grayscale(1) contrast(1.45) brightness(1.08)'
                              : 'none',
                      }}
                      className="max-h-[340px] max-w-full object-contain select-none"
                    />
                    {/* Live visual crop overlay */}
                    <div
                      className="pointer-events-none absolute inset-0 border-2 border-blue-400"
                      style={{
                        top: `${activePage.cropTop}%`,
                        bottom: `${activePage.cropBottom}%`,
                        left: `${activePage.cropLeft}%`,
                        right: `${activePage.cropRight}%`,
                        boxShadow: '0 0 0 9999px rgba(2, 6, 23, 0.55)',
                      }}
                    />
                  </div>
                </div>
              ) : null}
            </div>

            {/* Crop controls when reviewing a captured page */}
            {activePage && (
              <div className="px-4 py-3 bg-slate-900 border-t border-slate-800 space-y-2">
                <div className="flex items-center justify-between text-xs text-slate-300">
                  <span className="inline-flex items-center gap-1.5 font-medium">
                    <Crop className="w-3.5 h-3.5" />
                    Recadrage de la page {activeIndex + 1}
                  </span>
                  <button
                    type="button"
                    onClick={() => updateActivePage({ cropTop: 0, cropBottom: 0, cropLeft: 0, cropRight: 0 })}
                    className="text-slate-400 hover:text-white cursor-pointer"
                  >
                    Réinitialiser
                  </button>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-[11px] text-slate-400">
                  <label className="space-y-1">
                    <span>Haut ({activePage.cropTop}%)</span>
                    <input
                      type="range"
                      min={0}
                      max={35}
                      value={activePage.cropTop}
                      onChange={(e) => updateActivePage({ cropTop: Number(e.target.value) })}
                      className="w-full accent-blue-500"
                    />
                  </label>
                  <label className="space-y-1">
                    <span>Bas ({activePage.cropBottom}%)</span>
                    <input
                      type="range"
                      min={0}
                      max={35}
                      value={activePage.cropBottom}
                      onChange={(e) => updateActivePage({ cropBottom: Number(e.target.value) })}
                      className="w-full accent-blue-500"
                    />
                  </label>
                  <label className="space-y-1">
                    <span>Gauche ({activePage.cropLeft}%)</span>
                    <input
                      type="range"
                      min={0}
                      max={35}
                      value={activePage.cropLeft}
                      onChange={(e) => updateActivePage({ cropLeft: Number(e.target.value) })}
                      className="w-full accent-blue-500"
                    />
                  </label>
                  <label className="space-y-1">
                    <span>Droite ({activePage.cropRight}%)</span>
                    <input
                      type="range"
                      min={0}
                      max={35}
                      value={activePage.cropRight}
                      onChange={(e) => updateActivePage({ cropRight: Number(e.target.value) })}
                      className="w-full accent-blue-500"
                    />
                  </label>
                </div>
              </div>
            )}

            {/* Captured pages strip */}
            {pages.length > 0 && (
              <div className="px-4 py-2.5 bg-slate-950 border-t border-slate-800 flex items-center gap-2 overflow-x-auto">
                {pages.map((p, idx) => (
                  <div
                    key={p.id}
                    className={`relative shrink-0 rounded-md overflow-hidden border-2 cursor-pointer ${
                      idx === activeIndex ? 'border-blue-500' : 'border-slate-700'
                    }`}
                  >
                    <img
                      src={p.rawDataUrl}
                      alt={`Page ${idx + 1}`}
                      onClick={() => setActiveIndex(idx)}
                      className="h-14 w-12 object-cover"
                    />
                    <button
                      type="button"
                      onClick={() => removePage(idx)}
                      aria-label={`Supprimer page ${idx + 1}`}
                      className="absolute top-0.5 right-0.5 p-0.5 rounded bg-slate-950/80 text-red-400 hover:text-red-300 cursor-pointer"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                    <span className="absolute bottom-0 left-0 right-0 text-[10px] font-mono-tabular text-center bg-slate-950/75 text-white">
                      {idx + 1}
                    </span>
                  </div>
                ))}
                <button
                  type="button"
                  onClick={() => setActiveIndex(-1)}
                  className="h-14 px-3 rounded-md border border-dashed border-slate-700 text-xs text-slate-300 hover:border-slate-500 hover:text-white shrink-0 cursor-pointer"
                >
                  + Page
                </button>
              </div>
            )}
          </div>

          {/* Right: Export Format & Metadata Form */}
          <form
            onSubmit={handleSave}
            className="w-full lg:w-[340px] shrink-0 p-5 bg-white dark:bg-slate-900 border-t lg:border-t-0 lg:border-l border-slate-200 dark:border-slate-800 overflow-y-auto space-y-4"
          >
            <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
              Conversion & Enregistrement
            </h3>

            {submitError && (
              <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 text-xs text-red-700 dark:text-red-300">
                {submitError}
              </div>
            )}

            <div className="space-y-1.5">
              <label className="text-xs font-medium text-slate-600 dark:text-slate-400">Format d’enregistrement</label>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setOutputFormat('pdf')}
                  className={`py-2 px-3 rounded-lg text-xs font-semibold border cursor-pointer ${
                    outputFormat === 'pdf' || pages.length > 1
                      ? 'border-brand bg-brand-soft text-brand'
                      : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  Document PDF
                </button>
                <button
                  type="button"
                  disabled={pages.length > 1}
                  onClick={() => setOutputFormat('image')}
                  className={`py-2 px-3 rounded-lg text-xs font-semibold border cursor-pointer disabled:opacity-40 ${
                    outputFormat === 'image' && pages.length <= 1
                      ? 'border-brand bg-brand-soft text-brand'
                      : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  Image JPEG
                </button>
              </div>
              {pages.length > 1 && (
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Plusieurs pages capturées : assemblage automatique en PDF multi-pages.
                </p>
              )}
            </div>

            <div className="space-y-1">
              <label className="text-xs font-medium text-slate-600 dark:text-slate-400">
                Titre du document <span className="text-red-500">*</span>
              </label>
              <input
                type="text"
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100"
              />
            </div>

            <div className="space-y-1">
              <label className="text-xs font-medium text-slate-600 dark:text-slate-400">
                Type de document <span className="text-red-500">*</span>
              </label>
              <select
                required
                value={documentTypeId}
                onChange={(e) => setDocumentTypeId(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100"
              >
                {documentTypes.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1">
              <label className="text-xs font-medium text-slate-600 dark:text-slate-400">Tags (optionnel)</label>
              <input
                type="text"
                value={tags}
                onChange={(e) => setTags(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100"
              />
            </div>

            <div className="space-y-1">
              <label className="text-xs font-medium text-slate-600 dark:text-slate-400">Notes</label>
              <textarea
                rows={3}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Observations sur la pièce numérisée..."
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100"
              />
            </div>

            <button
              type="submit"
              disabled={saving || pages.length === 0}
              className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-lg text-sm font-semibold text-white bg-brand disabled:opacity-50 cursor-pointer"
            >
              <Check className="w-4 h-4" />
              <span>{saving ? 'Conversion et envoi...' : 'Enregistrer la numérisation'}</span>
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
