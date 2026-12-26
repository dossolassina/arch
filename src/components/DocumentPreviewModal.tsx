import { useEffect, useState, type FormEvent } from 'react';
import {
  Copy,
  Download,
  Edit3,
  FileText,
  Plus,
  Printer,
  RotateCw,
  Save,
  Scissors,
  Share2,
  Trash2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import mammoth from 'mammoth';
import type { DocumentRecord, DocumentTypeItem, UserProfile } from '../types/ged.ts';
import { api, fetchAuthenticatedBlob } from '../lib/api.ts';
import { downloadDocument, printDocument } from '../lib/documentActions.ts';
import { formatBreadcrumbPath, formatBytes, formatDateTimeFr, formatLabel } from '../lib/format.ts';
import { hasSubPermission } from '../lib/permissions.ts';
import { PdfCanvasViewer } from './PdfCanvasViewer.tsx';

interface DocumentPreviewModalProps {
  doc: DocumentRecord;
  user: UserProfile;
  documentTypes: DocumentTypeItem[];
  onClose: () => void;
  onUpdated: (doc: DocumentRecord) => void;
  onShare: (doc: DocumentRecord) => void;
  onCopy: (doc: DocumentRecord) => void;
  onCut: (doc: DocumentRecord) => void;
  onTrash: (doc: DocumentRecord) => void;
  onToast: (type: 'success' | 'error' | 'info', message: string) => void;
}

const TAG_COLOR_PALETTE = [
  { label: 'Bleu', value: '#3B82F6' },
  { label: 'Vert', value: '#10B981' },
  { label: 'Orange', value: '#F59E0B' },
  { label: 'Violet', value: '#8B5CF6' },
  { label: 'Rose', value: '#F43F5E' },
  { label: 'Cyan', value: '#06B6D4' },
  { label: 'Gris', value: '#64748B' },
];

export function DocumentPreviewModal({
  doc,
  user,
  documentTypes,
  onClose,
  onUpdated,
  onShare,
  onCopy,
  onCut,
  onTrash,
  onToast,
}: DocumentPreviewModalProps) {
  const [pdfBuffer, setPdfBuffer] = useState<ArrayBuffer | null>(null);
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [textContent, setTextContent] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [zoom, setZoom] = useState(1);
  const [rotation, setRotation] = useState(0);

  // Inline metadata edit state
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState(doc.title);
  const [documentTypeId, setDocumentTypeId] = useState(doc.documentTypeId);
  const [notes, setNotes] = useState(doc.notes);
  const [newTagName, setNewTagName] = useState('');
  const [newTagColor, setNewTagColor] = useState(TAG_COLOR_PALETTE[0].value);
  const [tagsList, setTagsList] = useState<Array<{ name: string; color: string }>>(doc.tags || []);
  const [metadataList, setMetadataList] = useState<Array<{ key: string; value: string }>>(
    Object.entries(doc.metadata || {}).map(([key, value]) => ({ key, value }))
  );

  const [saving, setSaving] = useState(false);
  const [printing, setPrinting] = useState(false);

  const canDownload = hasSubPermission(user, 'download', 'downloadFiles');
  const canShare = hasSubPermission(user, 'share', 'shareCreate');
  const canPrint = user.isAdmin || user.permissions.print;
  const canCopy = hasSubPermission(user, 'moveCopy', 'copyDocuments');
  const canMove = hasSubPermission(user, 'moveCopy', 'moveDocuments');
  const canTrash = hasSubPermission(user, 'trashManage', 'trashPut');
  const canEdit = hasSubPermission(user, 'uploadScan', 'editMetadata');

  useEffect(() => {
    setTitle(doc.title);
    setDocumentTypeId(doc.documentTypeId);
    setNotes(doc.notes);
    setTagsList(doc.tags || []);
    setMetadataList(Object.entries(doc.metadata || {}).map(([key, value]) => ({ key, value })));
  }, [doc]);

  useEffect(() => {
    let active = true;
    let createdUrl: string | null = null;
    setLoading(true);
    setError(null);
    setPdfBuffer(null);
    setImageUrl(null);
    setTextContent(null);
    setZoom(1);
    setRotation(0);

    fetchAuthenticatedBlob(`/api/documents/${encodeURIComponent(doc.id)}/file`)
      .then(async ({ blob }) => {
        if (!active) return;
        if (doc.format === 'pdf') {
          const ab = await blob.arrayBuffer();
          if (active) setPdfBuffer(ab);
        } else if (doc.format === 'image') {
          createdUrl = URL.createObjectURL(blob);
          setImageUrl(createdUrl);
        } else if (doc.format === 'text') {
          if (doc.mimeType.includes('wordprocessingml') || doc.originalFilename.endsWith('.docx')) {
            const ab = await blob.arrayBuffer();
            const res = await mammoth.extractRawText({ arrayBuffer: ab });
            if (active) setTextContent(res.value || '[Document Word vide]');
          } else {
            const txt = await blob.text();
            if (active) setTextContent(txt);
          }
        } else {
          setTextContent(null);
        }
      })
      .catch((err: any) => {
        if (active) setError(err?.message || 'Impossible de charger la prévisualisation.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [doc.id, doc.format, doc.originalFilename, doc.mimeType]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const addTag = () => {
    const name = newTagName.trim().toLowerCase();
    if (!name) return;
    if (tagsList.some((t) => t.name === name)) {
      setNewTagName('');
      return;
    }
    setTagsList((prev) => [...prev, { name, color: newTagColor }]);
    setNewTagName('');
  };

  const removeTag = (index: number) => {
    setTagsList((prev) => prev.filter((_, i) => i !== index));
  };

  const addMetadataField = () => {
    setMetadataList((prev) => [...prev, { key: '', value: '' }]);
  };

  const updateMetadataField = (index: number, field: 'key' | 'value', val: string) => {
    setMetadataList((prev) => {
      const copy = [...prev];
      copy[index] = { ...copy[index], [field]: val };
      return copy;
    });
  };

  const removeMetadataField = (index: number) => {
    setMetadataList((prev) => prev.filter((_, i) => i !== index));
  };

  const handleSaveMeta = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const metadataObj: Record<string, string> = {};
      for (const m of metadataList) {
        const k = m.key.trim();
        const v = m.value.trim();
        if (k && v) {
          metadataObj[k] = v;
        }
      }

      const res = await api.updateDocument(doc.id, {
        title,
        documentTypeId,
        notes,
        tags: tagsList,
        metadata: metadataObj,
      });
      onUpdated(res.document);
      setEditing(false);
      onToast('success', 'Métadonnées et tags mis à jour.');
    } catch (err: any) {
      onToast('error', err?.message || 'Impossible d’enregistrer les modifications.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col bg-zinc-950/85"
      role="dialog"
      aria-modal="true"
      aria-label={`Prévisualisation de ${doc.title}`}
    >
      {/* Top toolbar */}
      <header className="h-14 px-4 sm:px-6 bg-white dark:bg-zinc-900 border-b border-zinc-300 dark:border-zinc-700 flex items-center justify-between gap-4 shrink-0">
        <div className="min-w-0 flex items-center gap-3">
          <FileText className="w-4 h-4 text-brand shrink-0" />
          <div className="min-w-0">
            <h2 className="text-sm font-bold text-zinc-950 dark:text-zinc-50 truncate">{doc.title}</h2>
            <p className="text-xs font-medium text-zinc-600 dark:text-zinc-300 truncate hidden sm:block">
              {doc.documentTypeLabel} · {formatBreadcrumbPath(doc)}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {(doc.format === 'image' || doc.format === 'pdf') && (
            <div className="hidden md:flex items-center gap-1 mr-2 pr-2 border-r border-zinc-300 dark:border-zinc-700">
              <button
                type="button"
                onClick={() => setZoom((z) => Math.max(0.5, +(z - 0.2).toFixed(2)))}
                className="p-1.5 rounded text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
                title="Dézoomer"
              >
                <ZoomOut className="w-4 h-4" />
              </button>
              <span className="text-xs font-mono-tabular font-semibold w-12 text-center text-zinc-800 dark:text-zinc-200">
                {Math.round(zoom * 100)}%
              </span>
              <button
                type="button"
                onClick={() => setZoom((z) => Math.min(2.6, +(z + 0.2).toFixed(2)))}
                className="p-1.5 rounded text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
                title="Zoomer"
              >
                <ZoomIn className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setRotation((r) => (r + 90) % 360)}
                className="p-1.5 rounded text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
                title="Pivoter 90°"
              >
                <RotateCw className="w-4 h-4" />
              </button>
            </div>
          )}

          {canDownload && (
            <button
              type="button"
              onClick={() => downloadDocument(doc)}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-md text-xs font-semibold text-zinc-700 dark:text-zinc-200 bg-zinc-100 dark:bg-zinc-800 hover:bg-zinc-200 dark:hover:bg-zinc-700 cursor-pointer"
            >
              <Download className="w-4 h-4" />
              <span className="hidden sm:inline">Télécharger</span>
            </button>
          )}

          {canPrint && (doc.format === 'pdf' || doc.format === 'image' || doc.format === 'text') && (
            <button
              type="button"
              disabled={printing}
              onClick={async () => {
                setPrinting(true);
                try {
                  await printDocument(doc);
                } catch (err: any) {
                  onToast('error', err?.message || 'Impression impossible.');
                } finally {
                  setPrinting(false);
                }
              }}
              className="p-1.5 rounded-md text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer disabled:opacity-50"
              title="Imprimer"
            >
              <Printer className="w-4 h-4" />
            </button>
          )}

          {canShare && !doc.deletedAt && (
            <button
              type="button"
              onClick={() => onShare(doc)}
              className="p-1.5 rounded-md text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
              title="Partager"
            >
              <Share2 className="w-4 h-4" />
            </button>
          )}

          {(canCopy || canMove) && !doc.deletedAt && (
            <>
              {canCopy && (
                <button
                  type="button"
                  onClick={() => onCopy(doc)}
                  className="p-1.5 rounded-md text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
                  title="Copier"
                >
                  <Copy className="w-4 h-4" />
                </button>
              )}
              {canMove && (
                <button
                  type="button"
                  onClick={() => onCut(doc)}
                  className="p-1.5 rounded-md text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
                  title="Couper (Déplacer)"
                >
                  <Scissors className="w-4 h-4" />
                </button>
              )}
            </>
          )}

          {canTrash && !doc.deletedAt && (
            <button
              type="button"
              onClick={() => onTrash(doc)}
              className="p-1.5 rounded-md text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/50 cursor-pointer"
              title="Mettre à la corbeille"
            >
              <Trash2 className="w-4 h-4" />
            </button>
          )}

          <button
            type="button"
            onClick={onClose}
            aria-label="Fermer la prévisualisation"
            className="ml-1 p-1.5 rounded-md text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
      </header>

      {/* Main viewport + right metadata panel */}
      <div className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-hidden">
        {/* Document stage */}
        <div className="flex-1 min-h-0 bg-zinc-200 dark:bg-zinc-950 flex flex-col overflow-hidden">
          {loading ? (
            <div className="flex-1 flex items-center justify-center text-sm font-medium text-zinc-700 dark:text-zinc-300">
              Chargement du document...
            </div>
          ) : error ? (
            <div className="flex-1 flex items-center justify-center p-6 text-center text-sm font-medium text-red-700 dark:text-red-400">
              {error}
            </div>
          ) : doc.format === 'pdf' && pdfBuffer ? (
            <PdfCanvasViewer data={pdfBuffer} zoom={zoom} rotation={rotation} title={doc.title} />
          ) : doc.format === 'image' && imageUrl ? (
            <div className="flex-1 overflow-auto p-6 flex items-center justify-center">
              <img
                src={imageUrl}
                alt={doc.title}
                referrerPolicy="no-referrer"
                style={{
                  transform: `scale(${zoom}) rotate(${rotation}deg)`,
                  transition: 'transform 160ms ease',
                }}
                className="max-w-full max-h-full object-contain shadow-md bg-white border border-zinc-300"
              />
            </div>
          ) : doc.format === 'text' && textContent !== null ? (
            <div className="flex-1 overflow-auto p-4 sm:p-8">
              <div className="max-w-3xl mx-auto p-6 sm:p-10 rounded-lg bg-white dark:bg-zinc-900 border border-zinc-300 dark:border-zinc-700 shadow-xs">
                <pre className="whitespace-pre-wrap font-sans text-sm leading-7 text-zinc-900 dark:text-zinc-100">
                  {textContent}
                </pre>
              </div>
            </div>
          ) : (
            <div className="flex-1 flex flex-col items-center justify-center p-8 text-center space-y-3">
              <FileText className="w-12 h-12 text-zinc-500" />
              <p className="text-sm font-medium text-zinc-800 dark:text-zinc-200 max-w-md">
                L’aperçu direct n’est pas disponible pour ce format binaire ({doc.originalFilename}).
              </p>
              {canDownload && (
                <button
                  type="button"
                  onClick={() => downloadDocument(doc)}
                  className="px-4 py-2 rounded-md text-sm font-semibold text-white bg-brand cursor-pointer"
                >
                  Télécharger le fichier
                </button>
              )}
            </div>
          )}
        </div>

        {/* Metadata sidebar */}
        <aside className="w-full lg:w-[380px] shrink-0 bg-white dark:bg-zinc-900 border-t lg:border-t-0 lg:border-l border-zinc-300 dark:border-zinc-700 overflow-y-auto p-5 space-y-5">
          <div className="flex items-center justify-between">
            <h3 className="font-display text-sm font-bold text-zinc-950 dark:text-zinc-50">
              Informations & Métadonnées
            </h3>
            {canEdit && !doc.deletedAt && !editing && (
              <button
                type="button"
                onClick={() => setEditing(true)}
                className="inline-flex items-center gap-1 text-xs font-semibold text-brand hover:underline cursor-pointer"
              >
                <Edit3 className="w-3.5 h-3.5" />
                <span>Modifier</span>
              </button>
            )}
          </div>

          {editing ? (
            <form onSubmit={handleSaveMeta} className="space-y-4">
              <div className="space-y-1">
                <label className="text-xs font-semibold text-zinc-700 dark:text-zinc-300">Titre</label>
                <input
                  type="text"
                  required
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  className="w-full px-3 py-2 rounded-md border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-sm text-zinc-950 dark:text-zinc-50"
                />
              </div>

              <div className="space-y-1">
                <label className="text-xs font-semibold text-zinc-700 dark:text-zinc-300">Type de document</label>
                <select
                  value={documentTypeId}
                  onChange={(e) => setDocumentTypeId(e.target.value)}
                  className="w-full px-3 py-2 rounded-md border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-sm text-zinc-950 dark:text-zinc-50"
                >
                  {documentTypes.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.label}
                    </option>
                  ))}
                </select>
              </div>

              {/* Tags Editor */}
              <div className="space-y-1.5 p-3 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-950/40">
                <label className="text-xs font-bold text-zinc-800 dark:text-zinc-200">Tags colorés</label>
                <div className="flex flex-wrap gap-1.5 mb-2">
                  {tagsList.map((tag, i) => (
                    <span
                      key={tag.name}
                      style={{ backgroundColor: `${tag.color}18`, color: tag.color, borderColor: `${tag.color}45` }}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-sm text-xs font-bold border"
                    >
                      <span>{tag.name}</span>
                      <button
                        type="button"
                        onClick={() => removeTag(i)}
                        className="hover:opacity-75 cursor-pointer ml-0.5"
                      >
                        ×
                      </button>
                    </span>
                  ))}
                </div>
                <div className="flex items-center gap-1.5">
                  <input
                    type="text"
                    value={newTagName}
                    onChange={(e) => setNewTagName(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        addTag();
                      }
                    }}
                    placeholder="Nouveau tag..."
                    className="flex-1 px-2.5 py-1.5 rounded border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-xs"
                  />
                  <select
                    value={newTagColor}
                    onChange={(e) => setNewTagColor(e.target.value)}
                    className="px-2 py-1.5 rounded border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-xs font-semibold"
                  >
                    {TAG_COLOR_PALETTE.map((c) => (
                      <option key={c.value} value={c.value}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={addTag}
                    className="px-2.5 py-1.5 rounded text-xs font-semibold text-white bg-zinc-800 dark:bg-zinc-700"
                  >
                    +
                  </button>
                </div>
              </div>

              {/* Custom Metadata Editor */}
              <div className="space-y-2 p-3 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-950/40">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-bold text-zinc-800 dark:text-zinc-200">Métadonnées personnalisées</label>
                  <button
                    type="button"
                    onClick={addMetadataField}
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-brand hover:underline"
                  >
                    <Plus className="w-3 h-3" />
                    <span>Ajouter</span>
                  </button>
                </div>
                <div className="space-y-1.5">
                  {metadataList.map((m, i) => (
                    <div key={i} className="flex items-center gap-1.5">
                      <input
                        type="text"
                        value={m.key}
                        onChange={(e) => updateMetadataField(i, 'key', e.target.value)}
                        placeholder="Clé"
                        className="w-1/3 px-2 py-1 rounded border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-xs"
                      />
                      <input
                        type="text"
                        value={m.value}
                        onChange={(e) => updateMetadataField(i, 'value', e.target.value)}
                        placeholder="Valeur"
                        className="flex-1 px-2 py-1 rounded border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-xs"
                      />
                      <button
                        type="button"
                        onClick={() => removeMetadataField(i)}
                        className="p-1 text-red-600 hover:text-red-700"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>

              <div className="space-y-1">
                <label className="text-xs font-semibold text-zinc-700 dark:text-zinc-300">Description / Notes</label>
                <textarea
                  rows={3}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  className="w-full px-3 py-2 rounded-md border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-sm text-zinc-950 dark:text-zinc-50"
                />
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="submit"
                  disabled={saving}
                  className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-md text-xs font-semibold text-white bg-brand cursor-pointer disabled:opacity-60"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>{saving ? 'Enregistrement...' : 'Enregistrer'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setEditing(false)}
                  className="px-3 py-2 rounded-md text-xs font-semibold border border-zinc-300 dark:border-zinc-700 text-zinc-700 dark:text-zinc-200 cursor-pointer"
                >
                  Annuler
                </button>
              </div>
            </form>
          ) : (
            <dl className="space-y-3.5 text-sm">
              <div>
                <dt className="text-xs font-semibold text-zinc-600 dark:text-zinc-400">Type de document</dt>
                <dd className="mt-0.5 font-bold" style={{ color: doc.documentTypeColor }}>
                  {doc.documentTypeLabel}
                </dd>
              </div>
              <div>
                <dt className="text-xs font-semibold text-zinc-600 dark:text-zinc-400">Emplacement hiérarchique</dt>
                <dd className="mt-0.5 font-medium text-zinc-900 dark:text-zinc-100">{formatBreadcrumbPath(doc)}</dd>
              </div>
              <div className="grid grid-cols-2 gap-3 pt-2 border-t border-zinc-200 dark:border-zinc-800">
                <div>
                  <dt className="text-xs font-semibold text-zinc-600 dark:text-zinc-400">Format</dt>
                  <dd className="mt-0.5 font-semibold text-zinc-900 dark:text-zinc-100">{formatLabel(doc.format)}</dd>
                </div>
                <div>
                  <dt className="text-xs font-semibold text-zinc-600 dark:text-zinc-400">Taille</dt>
                  <dd className="mt-0.5 font-mono-tabular font-medium text-zinc-900 dark:text-zinc-100">
                    {formatBytes(doc.sizeBytes)}
                  </dd>
                </div>
              </div>
              <div>
                <dt className="text-xs font-semibold text-zinc-600 dark:text-zinc-400">Fichier d’origine</dt>
                <dd className="mt-0.5 font-mono-tabular text-xs text-zinc-800 dark:text-zinc-200 break-all">
                  {doc.originalFilename}
                </dd>
              </div>

              {/* Tags Display */}
              {doc.tags && doc.tags.length > 0 && (
                <div className="pt-2 border-t border-zinc-200 dark:border-zinc-800">
                  <dt className="text-xs font-semibold text-zinc-600 dark:text-zinc-400 mb-1">Tags colorés</dt>
                  <dd className="flex flex-wrap gap-1.5">
                    {doc.tags.map((t) => (
                      <span
                        key={t.name}
                        style={{ backgroundColor: `${t.color}18`, color: t.color, borderColor: `${t.color}45` }}
                        className="px-2 py-0.5 rounded-sm text-xs font-bold border"
                      >
                        {t.name}
                      </span>
                    ))}
                  </dd>
                </div>
              )}

              {/* Custom Metadata Display */}
              {doc.metadata && Object.keys(doc.metadata).length > 0 && (
                <div className="pt-2 border-t border-zinc-200 dark:border-zinc-800">
                  <dt className="text-xs font-semibold text-zinc-600 dark:text-zinc-400 mb-1.5">Métadonnées personnalisées</dt>
                  <dd className="grid grid-cols-2 gap-2 text-xs">
                    {Object.entries(doc.metadata).map(([k, v]) => (
                      <div key={k} className="p-2 rounded bg-zinc-50 dark:bg-zinc-800/60 border border-zinc-200 dark:border-zinc-700/60">
                        <span className="font-semibold text-zinc-500 dark:text-zinc-400 block">{k}</span>
                        <span className="font-medium text-zinc-900 dark:text-zinc-100 truncate block">{v}</span>
                      </div>
                    ))}
                  </dd>
                </div>
              )}

              <div className="grid grid-cols-2 gap-3 pt-2 border-t border-zinc-200 dark:border-zinc-800">
                <div>
                  <dt className="text-xs font-semibold text-zinc-600 dark:text-zinc-400">Auteur</dt>
                  <dd className="mt-0.5 font-medium text-zinc-900 dark:text-zinc-100">{doc.authorName}</dd>
                </div>
                <div>
                  <dt className="text-xs font-semibold text-zinc-600 dark:text-zinc-400">Date d’ajout</dt>
                  <dd className="mt-0.5 font-mono-tabular text-xs font-medium text-zinc-900 dark:text-zinc-100">
                    {formatDateTimeFr(doc.createdAt)}
                  </dd>
                </div>
              </div>

              <div className="pt-2 border-t border-zinc-200 dark:border-zinc-800">
                <dt className="text-xs font-semibold text-zinc-600 dark:text-zinc-400">Description / Notes</dt>
                <dd className="mt-1 text-sm text-zinc-800 dark:text-zinc-200 leading-relaxed whitespace-pre-wrap">
                  {doc.notes || 'Aucune note associée.'}
                </dd>
              </div>
            </dl>
          )}
        </aside>
      </div>
    </div>
  );
}
