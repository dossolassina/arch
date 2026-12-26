import { useRef, useState, type DragEvent, type FormEvent } from 'react';
import { FileText, Trash2, Upload, X } from 'lucide-react';
import type { DocumentTypeItem } from '../types/ged.ts';
import { api } from '../lib/api.ts';
import { formatBytes } from '../lib/format.ts';

interface UploadModalProps {
  subCompanyId: string;
  destinationPath: string;
  documentTypes: DocumentTypeItem[];
  initialFiles?: File[];
  onClose: () => void;
  onUploaded: (count: number) => void;
}

const ACCEPTED_EXT = '.pdf,.jpg,.jpeg,.png,.webp,.txt,.doc,.docx';

const TAG_COLOR_PALETTE = [
  { label: 'Bleu', value: '#3B82F6' },
  { label: 'Vert', value: '#10B981' },
  { label: 'Orange', value: '#F59E0B' },
  { label: 'Violet', value: '#8B5CF6' },
  { label: 'Rose', value: '#F43F5E' },
  { label: 'Cyan', value: '#06B6D4' },
  { label: 'Gris', value: '#64748B' },
];

export function UploadModal({
  subCompanyId,
  destinationPath,
  documentTypes,
  initialFiles = [],
  onClose,
  onUploaded,
}: UploadModalProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [files, setFiles] = useState<File[]>(initialFiles);
  const [documentTypeId, setDocumentTypeId] = useState(documentTypes[0]?.id || '');
  const [title, setTitle] = useState('');
  const [notes, setNotes] = useState('');

  // Colored tags state
  const [newTagName, setNewTagName] = useState('');
  const [newTagColor, setNewTagColor] = useState(TAG_COLOR_PALETTE[0].value);
  const [tagsList, setTagsList] = useState<Array<{ name: string; color: string }>>([
    { name: 'archive', color: '#3B82F6' },
  ]);

  const [dragging, setDragging] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const appendFiles = (incoming: FileList | File[]) => {
    const arr = Array.from(incoming);
    setFiles((prev) => [...prev, ...arr]);
    setError(null);
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragging(false);
    if (e.dataTransfer.files?.length) {
      appendFiles(e.dataTransfer.files);
    }
  };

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

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (files.length === 0) {
      setError('Veuillez sélectionner au moins un fichier à téléverser.');
      return;
    }
    if (!documentTypeId) {
      setError('Veuillez choisir un type de document obligatoire.');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const res = await api.uploadDocuments({
        subCompanyId,
        documentTypeId,
        title: title.trim() || undefined,
        tags: tagsList,
        notes: notes.trim() || undefined,
        files,
      });
      onUploaded(res.documents.length);
    } catch (err: any) {
      setError(err?.message || 'Erreur lors du téléversement.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-zinc-950/65"
      role="dialog"
      aria-modal="true"
      aria-label="Téléverser des documents"
    >
      <div className="w-full max-w-xl max-h-[92vh] flex flex-col rounded-lg bg-white dark:bg-[#161920] border border-zinc-300 dark:border-zinc-700 shadow-lg overflow-hidden">
        <div className="px-6 py-4 border-b border-zinc-300 dark:border-zinc-700 flex items-center justify-between">
          <div>
            <h2 className="font-display text-base font-bold text-zinc-950 dark:text-zinc-50">
              Téléverser des documents
            </h2>
            <p className="text-xs text-zinc-600 dark:text-zinc-400 mt-0.5">Destination : {destinationPath}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fermer"
            className="p-1.5 rounded-md text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto p-6 space-y-5">
          {error && (
            <div className="p-3 rounded-md bg-red-50 dark:bg-red-950/40 border border-red-300 dark:border-red-900/60 text-xs font-medium text-red-700 dark:text-red-300">
              {error}
            </div>
          )}

          {/* Drop zone */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={handleDrop}
            onClick={() => inputRef.current?.click()}
            className={`p-5 rounded-lg border border-dashed text-center transition-colors cursor-pointer ${
              dragging
                ? 'border-brand bg-brand-soft'
                : 'border-zinc-400 dark:border-zinc-600 hover:border-zinc-600 dark:hover:border-zinc-400 bg-zinc-50 dark:bg-zinc-950/60'
            }`}
          >
            <input
              ref={inputRef}
              type="file"
              multiple
              accept={ACCEPTED_EXT}
              className="hidden"
              onChange={(e) => {
                if (e.target.files?.length) appendFiles(e.target.files);
                e.target.value = '';
              }}
            />
            <Upload className="w-6 h-6 mx-auto text-slate-400" />
            <p className="mt-2 text-sm font-medium text-slate-800 dark:text-slate-200">
              Glissez-déposez vos fichiers ici ou cliquez pour parcourir
            </p>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              PDF, JPG, PNG, WEBP, TXT, DOC, DOCX (max. 25 Mo / fichier)
            </p>
          </div>

          {files.length > 0 && (
            <div className="space-y-1 max-h-32 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg p-1">
              {files.map((f, idx) => (
                <div key={`${f.name}-${idx}`} className="px-3 py-1.5 flex items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-2 min-w-0">
                    <FileText className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    <span className="truncate text-slate-800 dark:text-slate-200 font-medium">{f.name}</span>
                    <span className="font-mono-tabular text-slate-400 shrink-0">{formatBytes(f.size)}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setFiles((prev) => prev.filter((_, i) => i !== idx))}
                    className="p-1 text-red-600 dark:text-red-400 hover:text-red-700 cursor-pointer"
                    aria-label={`Retirer ${f.name}`}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}

          {/* Type & Title */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label htmlFor="upload-type" className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                Type de document <span className="text-red-500">*</span>
              </label>
              <select
                id="upload-type"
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

            <div className="space-y-1.5">
              <label htmlFor="upload-title" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                Titre personnalisé (optionnel)
              </label>
              <input
                id="upload-title"
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Sinon nom d’origine du fichier"
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100"
              />
            </div>
          </div>

          {/* Colored Tags System */}
          <div className="space-y-2 p-3.5 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-950/40">
            <label className="block text-xs font-bold text-zinc-800 dark:text-zinc-200">
              Tags colorés
            </label>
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
                    aria-label={`Supprimer tag ${tag.name}`}
                  >
                    ×
                  </button>
                </span>
              ))}
              {tagsList.length === 0 && (
                <span className="text-xs text-zinc-500 dark:text-zinc-400">Aucun tag associé</span>
              )}
            </div>
            <div className="flex items-center gap-2">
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
                placeholder="Ajouter un tag (ex: bordereau, cocody, urgent)..."
                className="flex-1 px-3 py-1.5 rounded-md border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-xs text-zinc-900 dark:text-zinc-100"
              />
              <select
                value={newTagColor}
                onChange={(e) => setNewTagColor(e.target.value)}
                className="px-2 py-1.5 rounded-md border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-xs font-semibold text-zinc-800 dark:text-zinc-200"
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
                className="px-3 py-1.5 rounded-lg text-xs font-semibold text-white bg-slate-800 dark:bg-slate-700 hover:bg-slate-900 cursor-pointer"
              >
                Ajouter
              </button>
            </div>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="upload-notes" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              Description / Notes (indexé dans la recherche)
            </label>
            <textarea
              id="upload-notes"
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Contexte, résumé ou détails importants..."
              className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100"
            />
          </div>

          <div className="pt-2 flex items-center justify-end gap-2.5 border-t border-slate-200 dark:border-slate-800">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-lg text-sm font-medium border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              Annuler
            </button>
            <button
              type="submit"
              disabled={submitting || files.length === 0}
              className="px-4 py-2 rounded-lg text-sm font-semibold text-white bg-brand disabled:opacity-50 cursor-pointer whitespace-nowrap"
            >
              {submitting
                ? 'Téléversement...'
                : `Enregistrer ${files.length > 0 ? `(${files.length})` : ''}`}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
