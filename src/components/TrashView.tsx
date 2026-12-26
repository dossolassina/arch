import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckSquare,
  Clock,
  Eye,
  FileText,
  Folder,
  MapPin,
  RotateCcw,
  Square,
  Tag,
  Trash,
  Trash2,
  User,
} from 'lucide-react';
import type { DocumentRecord, PaginationMeta, TrashItem, TrashItemKind, UserProfile } from '../types/ged.ts';
import { api } from '../lib/api.ts';
import { formatDateTimeFr, getTrashDaysRemaining, TRASH_RETENTION_DAYS } from '../lib/format.ts';
import { hasSubPermission } from '../lib/permissions.ts';
import { PaginationBar } from './PaginationBar.tsx';

interface TrashViewProps {
  user: UserProfile;
  refreshTick: number;
  onRefreshAll: () => void;
  onPreviewDocument: (doc: DocumentRecord) => void;
  onToast: (type: 'success' | 'error' | 'info', message: string) => void;
}

const KIND_FALLBACK_LABEL: Record<TrashItemKind, string> = {
  document: 'Document',
  site: 'Site',
  classification: 'Classeur',
  year: 'Année',
  month: 'Mois',
  company: 'Assurance',
  sub_company: 'Groupe / Centre',
  user: 'Utilisateur',
  document_type: 'Catégorie',
  catalog_entity: 'Référentiel',
  catalog_group: 'Groupe d’assurance',
};

function renderItemIcon(kind: TrashItemKind, color?: string) {
  switch (kind) {
    case 'site':
      return <MapPin className="w-4 h-4 shrink-0 text-brand" />;
    case 'classification':
    case 'year':
    case 'month':
    case 'company':
    case 'sub_company':
    case 'catalog_entity':
    case 'catalog_group':
      return <Folder className="w-4 h-4 shrink-0 text-amber-600 dark:text-amber-400" />;
    case 'user':
      return <User className="w-4 h-4 shrink-0 text-zinc-600 dark:text-zinc-300" />;
    case 'document_type':
      return <Tag className="w-4 h-4 shrink-0" style={color ? { color } : undefined} />;
    default:
      return <FileText className="w-4 h-4 shrink-0 text-zinc-500 dark:text-zinc-400" />;
  }
}

export function TrashView({ user, refreshTick, onRefreshAll, onPreviewDocument, onToast }: TrashViewProps) {
  const [items, setItems] = useState<TrashItem[]>([]);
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
  const [selectedKeys, setSelectedKeys] = useState<string[]>([]);
  const [confirmPurgeItems, setConfirmPurgeItems] = useState<TrashItem[] | null>(null);
  const [busy, setBusy] = useState(false);

  const canRestoreTrash = hasSubPermission(user, 'trashManage', 'trashRestore');
  const canPurgeTrash = hasSubPermission(user, 'trashManage', 'trashPurge');
  const canManageTrash = canRestoreTrash || canPurgeTrash;
  const canPreview = hasSubPermission(user, 'read', 'readPreview');

  useEffect(() => {
    let active = true;
    setLoading(true);
    setSelectedKeys([]);
    api
      .getTrash(page, pageSize)
      .then((res) => {
        if (active) {
          setItems(res.items || []);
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

  const toggleSelect = (key: string) => {
    setSelectedKeys((prev) => (prev.includes(key) ? prev.filter((x) => x !== key) : [...prev, key]));
  };

  const selectedItems = items.filter((item) => selectedKeys.includes(item.key));
  const allSelected = items.length > 0 && items.every((item) => selectedKeys.includes(item.key));

  const handleRestore = async (targetItems: TrashItem[]) => {
    if (targetItems.length === 0) return;
    setBusy(true);
    try {
      const res = await api.restoreTrash(targetItems.map(({ kind, id }) => ({ kind, id })));
      onToast(
        'success',
        `${res.count} élément${res.count > 1 ? 's restaurés' : ' restauré'} à son emplacement d’origine.`
      );
      onRefreshAll();
    } catch (err: any) {
      onToast('error', err?.message || 'Restauration impossible.');
    } finally {
      setBusy(false);
    }
  };

  const handlePurgeConfirm = async () => {
    if (!confirmPurgeItems || confirmPurgeItems.length === 0) return;
    setBusy(true);
    try {
      const res = await api.purgeTrash(confirmPurgeItems.map(({ kind, id }) => ({ kind, id })));
      onToast(
        'info',
        `${res.count} élément${res.count > 1 ? 's supprimés' : ' supprimé'} définitivement.`
      );
      setConfirmPurgeItems(null);
      onRefreshAll();
    } catch (err: any) {
      onToast('error', err?.message || 'Suppression définitive impossible.');
    } finally {
      setBusy(false);
    }
  };

  const hasFolderInPurgeConfirm = Boolean(
    confirmPurgeItems?.some((item) =>
      ['site', 'classification', 'year', 'month', 'company', 'sub_company'].includes(item.kind)
    )
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <h1 className="font-display text-2xl font-bold text-zinc-950 dark:text-zinc-50 tracking-tight">Corbeille</h1>

        {canManageTrash && items.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            {selectedItems.length > 0 && (
              <>
                {canRestoreTrash && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => handleRestore(selectedItems)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md text-xs font-semibold text-white bg-brand cursor-pointer whitespace-nowrap"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Restaurer ({selectedItems.length})</span>
                  </button>
                )}
                {canPurgeTrash && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => setConfirmPurgeItems(selectedItems)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md text-xs font-semibold text-white bg-red-600 hover:bg-red-700 cursor-pointer whitespace-nowrap"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Supprimer ({selectedItems.length})</span>
                  </button>
                )}
              </>
            )}
            {canPurgeTrash && (
              <button
                type="button"
                disabled={busy}
                onClick={() => setConfirmPurgeItems(items)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md text-xs font-semibold border border-red-300 dark:border-red-900/70 bg-white dark:bg-[#161920] text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer whitespace-nowrap"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Vider la page</span>
              </button>
            )}
          </div>
        )}
      </div>

      <div className="p-3.5 rounded-md bg-white dark:bg-[#161920] border border-zinc-300 dark:border-zinc-700 flex items-center gap-2.5 text-[13px] font-medium text-zinc-800 dark:text-zinc-200">
        <Clock className="w-4 h-4 shrink-0 text-brand" />
        <span>
          Les éléments placés dans la corbeille sont conservés pendant{' '}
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
        ) : items.length === 0 ? (
          <div className="p-14 text-center space-y-2">
            <Trash className="w-9 h-9 mx-auto text-emerald-600 dark:text-emerald-400" />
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
                          onClick={() => setSelectedKeys(allSelected ? [] : items.map((item) => item.key))}
                          className="text-zinc-600 dark:text-zinc-300 hover:text-zinc-950 cursor-pointer"
                          aria-label="Tout sélectionner"
                        >
                          {allSelected ? <CheckSquare className="w-4 h-4 text-brand" /> : <Square className="w-4 h-4" />}
                        </button>
                      </th>
                    )}
                    <th className="py-3 px-4">Élément</th>
                    <th className="py-3 px-4">Type</th>
                    <th className="py-3 px-4">Emplacement d’origine</th>
                    <th className="py-3 px-4 text-right">Supprimé le</th>
                    <th className="py-3 px-4 text-right">Délai restant</th>
                    <th className="py-3 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-200 dark:divide-zinc-800 text-sm">
                  {items.map((item) => {
                    const checked = selectedKeys.includes(item.key);
                    const daysLeft = item.deletedAt ? getTrashDaysRemaining(item.deletedAt, retentionDays) : retentionDays;
                    const typeLabel = item.subtitle || KIND_FALLBACK_LABEL[item.kind];
                    return (
                      <tr key={item.key} className="hover:bg-zinc-50 dark:hover:bg-zinc-800/40">
                        {canManageTrash && (
                          <td className="py-3.5 pl-4 pr-2">
                            <button
                              type="button"
                              onClick={() => toggleSelect(item.key)}
                              className="text-zinc-600 dark:text-zinc-300 hover:text-zinc-950 cursor-pointer"
                            >
                              {checked ? <CheckSquare className="w-4 h-4 text-brand" /> : <Square className="w-4 h-4" />}
                            </button>
                          </td>
                        )}
                        <td className="py-3.5 px-4 max-w-[300px]">
                          <div className="flex items-center gap-2 min-w-0">
                            {renderItemIcon(item.kind, item.color)}
                            <div className="min-w-0">
                              <p className="font-semibold text-zinc-950 dark:text-zinc-50 truncate">{item.title}</p>
                              {item.summary && (
                                <p className="text-[11px] font-medium text-zinc-500 dark:text-zinc-400 truncate">
                                  {item.summary}
                                </p>
                              )}
                            </div>
                          </div>
                        </td>
                        <td
                          className={`py-3.5 px-4 whitespace-nowrap text-[13px] font-bold ${
                            item.color ? '' : 'text-zinc-800 dark:text-zinc-200'
                          }`}
                          style={item.color ? { color: item.color } : undefined}
                        >
                          {typeLabel}
                        </td>
                        <td className="py-3.5 px-4 text-[13px] font-medium text-zinc-800 dark:text-zinc-200 max-w-[260px] truncate">
                          {item.originPath || '—'}
                        </td>
                        <td className="py-3.5 px-4 text-right font-mono-tabular text-xs font-medium text-zinc-700 dark:text-zinc-300 whitespace-nowrap">
                          {item.deletedAt ? formatDateTimeFr(item.deletedAt) : '—'}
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
                            {canPreview && item.kind === 'document' && item.document && (
                              <button
                                type="button"
                                onClick={() => onPreviewDocument(item.document!)}
                                title="Prévisualiser"
                                className="p-1.5 rounded text-zinc-700 dark:text-zinc-200 hover:bg-zinc-200/70 dark:hover:bg-zinc-800 cursor-pointer"
                              >
                                <Eye className="w-4 h-4" />
                              </button>
                            )}
                            {canRestoreTrash && (
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => handleRestore([item])}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded text-xs font-semibold text-brand bg-brand-soft hover:opacity-90 cursor-pointer"
                              >
                                <RotateCcw className="w-3.5 h-3.5" />
                                <span>Restaurer</span>
                              </button>
                            )}
                            {canPurgeTrash && (
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => setConfirmPurgeItems([item])}
                                title="Supprimer définitivement"
                                className="p-1.5 rounded text-red-600 dark:text-red-400 hover:text-red-700 hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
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
      {confirmPurgeItems && (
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
                    {confirmPurgeItems.length === 1
                      ? `« ${confirmPurgeItems[0].title} »`
                      : `${confirmPurgeItems.length} éléments`}
                  </strong>
                  .{' '}
                  {hasFolderInPurgeConfirm
                    ? 'Tous les sous-éléments et fichiers associés seront effacés définitivement et ne pourront plus être restaurés.'
                    : 'Cette opération est irréversible et ne pourra plus être annulée.'}
                </p>
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setConfirmPurgeItems(null)}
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
