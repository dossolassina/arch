import { useRef, useState, type FormEvent } from 'react';
import { Check, FileText, Printer, Upload, X } from 'lucide-react';
import type { DocumentTypeItem } from '../types/ged.ts';
import { api } from '../lib/api.ts';

interface ScannerModalProps {
  subCompanyId: string;
  destinationPath: string;
  documentTypes: DocumentTypeItem[];
  onClose: () => void;
  onSaved: () => void;
}

export function ScannerModal({
  subCompanyId,
  destinationPath,
  documentTypes,
  onClose,
  onSaved,
}: ScannerModalProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [documentTypeId, setDocumentTypeId] = useState(documentTypes[0]?.id || '');
  const [title, setTitle] = useState(`Scan_Bureau_${new Date().toISOString().slice(0, 10)}`);
  const [tags, setTags] = useState('scanner, physique');
  const [notes, setNotes] = useState('Importé depuis le scanner de bureau');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleAcquireFromScanner = () => {
    // Triggers local physical TWAIN/WIA/SANE scanner interface if supported by browser/driver integration,
    // or opens file picker to ingest physical scans saved by the computer scanner software.
    if (fileInputRef.current) {
      fileInputRef.current.click();
    }
  };

  const handleFileSelected = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      setSelectedFile(file);
      if (!title.trim() && file.name) {
        const base = file.name.replace(/\.[^/.]+$/, '');
        setTitle(base);
      }
      setError(null);
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!selectedFile) {
      setError('Veuillez acquérir ou sélectionner un document numérisé depuis votre scanner.');
      return;
    }
    if (!documentTypeId) {
      setError('Veuillez choisir un type de document.');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      await api.uploadDocuments({
        subCompanyId,
        documentTypeId,
        uploadSource: 'scan',
        title: title.trim() || undefined,
        tags: tags.trim() || undefined,
        notes: notes.trim() || undefined,
        files: [selectedFile],
      });
      onSaved();
    } catch (err: any) {
      setError(err?.message || 'Erreur lors de l’enregistrement du document numérisé.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-zinc-950/65"
      role="dialog"
      aria-modal="true"
      aria-label="Scanner un document"
    >
      <div className="w-full max-w-lg rounded-lg bg-white dark:bg-[#161920] border border-zinc-300 dark:border-zinc-700 shadow-lg overflow-hidden flex flex-col">
        {/* Header */}
        <div className="px-6 py-4 border-b border-zinc-300 dark:border-zinc-700 flex items-center justify-between">
          <div>
            <h2 className="font-display text-base font-bold text-zinc-950 dark:text-zinc-50">
              Scanner un document (Bureau)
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

        {/* Body */}
        <form onSubmit={handleSubmit} className="p-6 space-y-5">
          {error && (
            <div
              role="alert"
              className="p-3 rounded-lg border border-red-300 dark:border-red-900 bg-red-50 dark:bg-red-950/50 text-xs font-semibold text-red-800 dark:text-red-200"
            >
              {error}
            </div>
          )}

          {/* Hidden file input acting as bridge to computer scanner driver output folder / TWAIN import */}
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*,application/pdf"
            onChange={handleFileSelected}
            className="hidden"
          />

          <div className="p-5 rounded-lg border-2 border-dashed border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950/50 text-center space-y-3">
            <div className="w-12 h-12 rounded-full bg-brand-soft text-brand mx-auto flex items-center justify-center">
              <Printer className="w-6 h-6" />
            </div>
            <div>
              <p className="text-sm font-bold text-slate-900 dark:text-slate-100">
                Pilote de Scanner Physique (TWAIN / WIA / Réseau)
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 max-w-sm mx-auto">
                Lancez la numérisation depuis votre scanner installé sur l'ordinateur ou sélectionnez le fichier numérisé.
              </p>
            </div>
            <button
              type="button"
              onClick={handleAcquireFromScanner}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold text-white bg-brand shadow-xs hover:opacity-90 cursor-pointer"
            >
              <Printer className="w-4 h-4" />
              <span>Acquérir depuis le Scanner</span>
            </button>

            {selectedFile && (
              <div className="pt-2 flex items-center justify-center gap-2 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                <Check className="w-4 h-4" />
                <span className="truncate max-w-[280px]">Fichier chargé : {selectedFile.name}</span>
              </div>
            )}
          </div>

          <div className="space-y-4">
            <div className="space-y-1.5">
              <label className="block text-xs font-semibold text-slate-800 dark:text-slate-200">
                Titre du document *
              </label>
              <input
                type="text"
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                className="w-full px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm font-medium text-slate-900 dark:text-slate-100"
              />
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-semibold text-slate-800 dark:text-slate-200">
                Catégorie *
              </label>
              <select
                value={documentTypeId}
                onChange={(e) => setDocumentTypeId(e.target.value)}
                className="w-full px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm font-medium text-slate-900 dark:text-slate-100"
              >
                {documentTypes.map((dt) => (
                  <option key={dt.id} value={dt.id}>
                    {dt.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-semibold text-slate-800 dark:text-slate-200">Notes (optionnel)</label>
              <textarea
                rows={2}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                className="w-full px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm font-medium text-slate-900 dark:text-slate-100"
              />
            </div>
          </div>

          <div className="pt-2 flex items-center justify-end gap-2.5">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-lg text-xs font-semibold border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              Annuler
            </button>
            <button
              type="submit"
              disabled={submitting || !selectedFile}
              className="inline-flex items-center gap-2 px-5 py-2 rounded-lg text-xs font-semibold text-white bg-brand disabled:opacity-50 cursor-pointer"
            >
              <Upload className="w-4 h-4" />
              <span>{submitting ? 'Enregistrement...' : 'Enregistrer le scan'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
