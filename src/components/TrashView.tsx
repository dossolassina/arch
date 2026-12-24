import { useEffect, useState } from 'react';
import { AlertTriangle, CheckSquare, Clock, Eye, RotateCcw, Square, Trash2 } from 'lucide-react';
import type { DocumentRecord, PaginationMeta, UserProfile } from '../types/ged.ts';
import { api } from '../lib/api.ts';
import { formatBreadcrumbPath, formatDateTimeFr, getTrashDaysRemaining, TRASH_RETENTION_DAYS } from '../lib/format.ts';
import { PaginationBar } from './PaginationBar.tsx';

interface TrashViewProps {
  user: UserProfile;
  refreshTick: number;
  onRefreshAll: () => void;
  onPreviewDocument: (doc: DocumentRecord) => void;
  onToast: (type: 'success' | 'error' | 'info', message: string) => void;
}

export function TrashView({ user, refreshTick, onRefreshAll, onPreviewDocument, onToast }: TrashViewProps) {
  const [docs, setDocs] = useState<DocumentRecord[]>([]);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [pagination, setPagination] = useState<PaginationMeta>({
    page: 1,
    pageSize: 25,
    total: 0,
    totalPages: 1,
  });
  const [loading, setLoading] = useState(true);
  const [retentionDays, setRetentionDays] = useState(TRASH_RETENTION_DAYS);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [confirmPurgeIds, setConfirmPurgeIds] = useState<string[] | null>(null);
  const [busy, setBusy] = useState(false);

  const canManageTrash = user.isAdmin || user.permissions.trashManage;

  useEffect(() => {
    let active = true;
    setLoading(true);
    setSelectedIds([]);
    api
      .getTrash(page, pageSize)
      .then((res) => {
        if (active) {
          setDocs(res.documents);
          setPagination(res.pagination);
          if (typeof res.retentionDays === 'number') {
            setRetentionDays(res.retentionDays);
          }
        }
      })
      .catch((err: any) => {
        if (active) onToast('error', err?.message || 'Erreur lors du chargement de la corbeille.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [refreshTick, page, pageSize]);

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const allSelected = docs.length > 0 && docs.every((d) => selectedIds.includes(d.id));

  const handleRestore = async (ids: string[]) => {
    if (ids.length === 0) return;
    setBusy(true);
    try {
      const res = await api.restoreTrash(ids);
      onToast('success', `${res.count} document${res.count > 1 ? 's restaurés' : ' restauré'} à son emplacement d’origine.`);
      onRefreshAll();
    } catch (err: any) {
      onToast('error', err?.message || 'Restauration impossible.');
    } finally {
      setBusy(false);
    }
  };

  const handlePurgeConfirm = async () => {
    if (!confirmPurgeIds || confirmPurgeIds.length === 0) return;
    setBusy(true);
    try {
      const res = await api.purgeTrash(confirmPurgeIds);
      onToast('info', `${res.count} document${res.count > 1 ? 's supprimés' : ' supprimé'} définitivement.`);
      setConfirmPurgeIds(null);
      onRefreshAll();
    } catch (err: any) {
      onToast('error', err?.message || 'Suppression définitive impossible.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <h1 className="font-display text-2xl font-bold text-zinc-950 dark:text-zinc-50 tracking-tight">Corbeille</h1>

        {canManageTrash && docs.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            {selectedIds.length > 0 && (
              <>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => handleRestore(selectedIds)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md text-xs font-semibold text-white bg-brand cursor-pointer whitespace-nowrap"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Restaurer ({selectedIds.length})</span>
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setConfirmPurgeIds(selectedIds)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md text-xs font-semibold text-white bg-red-600 hover:bg-red-700 cursor-pointer whitespace-nowrap"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Supprimer ({selectedIds.length})</span>
                </button>
              </>
            )}
            <button
              type="button"
              disabled={busy}
              onClick={() => setConfirmPurgeIds(docs.map((d) => d.id))}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md text-xs font-semibold border border-red-300 dark:border-red-900/70 bg-white dark:bg-[#161920] text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer whitespace-nowrap"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Vider la page</span>
            </button>
          </div>
        )}
      </div>

      <div className="p-3.5 rounded-md bg-white dark:bg-[#161920] border border-zinc-300 dark:border-zinc-700 flex items-center gap-2.5 text-[13px] font-medium text-zinc-800 dark:text-zinc-200">
        <Clock className="w-4 h-4 shrink-0 text-brand" />
        <span>
          Les documents placés dans la corbeille sont conservés pendant{' '}
          <strong className="font-bold text-zinc-950 dark:text-zinc-50">{retentionDays} jours</strong>, puis supprimés
          définitivement de façon automatique.
        </span>
      </div>

      {!canManageTrash && (
        <div className="p-3.5 rounded-md bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-800 text-[13px] font-medium text-amber-900 dark:text-amber-200">
          Vous consultez la corbeille en lecture seule. La restauration et la suppression définitive nécessitent le droit « Gestion de la corbeille ».
        </div>
      )}

      <div className="rounded-lg bg-white dark:bg-[#161920] border border-zinc-300 dark:border-zinc-700 overflow-hidden">
        {loading ? (
          <div className="p-10 text-center text-sm font-medium text-zinc-700 dark:text-zinc-300">
            Chargement de la corbeille...
          </div>
        ) : docs.length === 0 ? (
          <div className="p-14 text-center space-y-2">
            <Trash2 className="w-9 h-9 mx-auto text-red-600 dark:text-red-400" />
            <h2 className="font-display text-base font-bold text-zinc-950 dark:text-zinc-50">
              La corbeille est vide
            </h2>
          </div>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-zinc-100 dark:bg-zinc-800/80 border-b border-zinc-300 dark:border-zinc-700 text-xs font-bold text-zinc-800 dark:text-zinc-200">
                    {canManageTrash && (
                      <th className="py-3 pl-4 pr-2 w-10">
                        <button
                          type="button"
                          onClick={() => setSelectedIds(allSelected ? [] : docs.map((d) => d.id))}
                          className="text-zinc-600 dark:text-zinc-300 hover:text-zinc-950 cursor-pointer"
                          aria-label="Tout sélectionner"
                        >
                          {allSelected ? <CheckSquare className="w-4 h-4 text-brand" /> : <Square className="w-4 h-4" />}
                        </button>
                      </th>
                    )}
                    <th className="py-3 px-4">Document</th>
                    <th className="py-3 px-4">Type</th>
                    <th className="py-3 px-4">Emplacement d’origine</th>
                    <th className="py-3 px-4 text-right">Supprimé le</th>
                    <th className="py-3 px-4 text-right">Délai restant</th>
                    <th className="py-3 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-200 dark:divide-zinc-800 text-sm">
                  {docs.map((doc) => {
                    const checked = selectedIds.includes(doc.id);
                    const daysLeft = doc.deletedAt ? getTrashDaysRemaining(doc.deletedAt, retentionDays) : retentionDays;
                    return (
                      <tr key={doc.id} className="hover:bg-zinc-50 dark:hover:bg-zinc-800/40">
                        {canManageTrash && (
                          <td className="py-3.5 pl-4 pr-2">
                            <button
                              type="button"
                              onClick={() => toggleSelect(doc.id)}
                              className="text-zinc-600 dark:text-zinc-300 hover:text-zinc-950 cursor-pointer"
                            >
                              {checked ? <CheckSquare className="w-4 h-4 text-brand" /> : <Square className="w-4 h-4" />}
                            </button>
                          </td>
                        )}
                        <td className="py-3.5 px-4 max-w-[300px]">
                          <p className="font-semibold text-zinc-950 dark:text-zinc-50 truncate">{doc.title}</p>
                        </td>
                        <td className="py-3.5 px-4 whitespace-nowrap text-[13px] font-bold" style={{ color: doc.documentTypeColor }}>
                          {doc.documentTypeLabel}
                        </td>
                        <td className="py-3.5 px-4 text-[13px] font-medium text-zinc-800 dark:text-zinc-200 max-w-[260px] truncate">
                          {formatBreadcrumbPath(doc)}
                        </td>
                        <td className="py-3.5 px-4 text-right font-mono-tabular text-xs font-medium text-zinc-700 dark:text-zinc-300 whitespace-nowrap">
                          {doc.deletedAt ? formatDateTimeFr(doc.deletedAt) : '—'}
                        </td>
                        <td className="py-3.5 px-4 text-right font-mono-tabular text-xs font-semibold whitespace-nowrap">
                          <span
                            className={
                              daysLeft <= 5
                                ? 'text-red-700 dark:text-red-400'
                                : 'text-zinc-800 dark:text-zinc-200'
                            }
                          >
                            {daysLeft <= 0 ? 'Moins de 24 h' : `${daysLeft} jour${daysLeft > 1 ? 's' : ''}`}
                          </span>
                        </td>
                        <td className="py-3.5 px-4 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => onPreviewDocument(doc)}
                              title="Prévisualiser"
                              className="p-1.5 rounded text-zinc-700 dark:text-zinc-200 hover:bg-zinc-200/70 dark:hover:bg-zinc-800 cursor-pointer"
                            >
                              <Eye className="w-4 h-4" />
                            </button>
                            {canManageTrash && (
                              <>
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => handleRestore([doc.id])}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded text-xs font-semibold text-brand bg-brand-soft hover:opacity-90 cursor-pointer"
                                >
                                  <RotateCcw className="w-3.5 h-3.5" />
                                  <span>Restaurer</span>
                                </button>
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => setConfirmPurgeIds([doc.id])}
                                  title="Supprimer définitivement"
                                  className="p-1.5 rounded text-red-600 dark:text-red-400 hover:text-red-700 hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer"
                                >
                                  <Trash2 className="w-4 h-4" />
                                </button>
                              </>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <PaginationBar
              pagination={pagination}
              onPageChange={setPage}
              onPageSizeChange={(nextSize) => {
                setPageSize(nextSize);
                setPage(1);
              }}
            />
          </>
        )}
      </div>

      {/* Confirmation dialog for permanent deletion */}
      {confirmPurgeIds && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-zinc-950/65"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md rounded-lg bg-white dark:bg-[#161920] border border-zinc-300 dark:border-zinc-700 p-6 space-y-4 shadow-xl">
            <div className="flex items-start gap-3">
              <AlertTriangle className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
              <div className="space-y-1">
                <h3 className="font-display text-base font-bold text-zinc-950 dark:text-zinc-50">
                  Suppression définitive
                </h3>
                <p className="text-sm font-medium text-zinc-700 dark:text-zinc-300">
                  Vous êtes sur le point de supprimer définitivement{' '}
                  <strong className="font-bold text-zinc-950 dark:text-zinc-50">
                    {confirmPurgeIds.length} document{confirmPurgeIds.length > 1 ? 's' : ''}
                  </strong>
                  . Les fichiers seront effacés du stockage et ne pourront plus être restaurés.
                </p>
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setConfirmPurgeIds(null)}
                className="px-4 py-2 rounded-md text-sm font-semibold border border-zinc-400 dark:border-zinc-600 text-zinc-900 dark:text-zinc-100 cursor-pointer"
              >
                Annuler
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={handlePurgeConfirm}
                className="px-4 py-2 rounded-md text-sm font-semibold text-white bg-red-600 hover:bg-red-700 disabled:opacity-50 cursor-pointer"
              >
                Supprimer définitivement
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
