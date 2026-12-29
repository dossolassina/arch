import { useCallback, useEffect, useState } from 'react';
import { Download, History, RefreshCw, RotateCcw, Search } from 'lucide-react';
import type { AuditCategory, AuditLogRecord, PaginationMeta, ToastItem, UserProfile } from '../types/ged.ts';
import { api } from '../lib/api.ts';
import { hasSubPermission } from '../lib/permissions.ts';
import { PaginationBar } from './PaginationBar.tsx';

interface AdminAuditViewProps {
  user: UserProfile;
  onToast: (type: ToastItem['type'], message: string) => void;
}

const CATEGORY_META: Record<AuditCategory, { label: string; className: string }> = {
  auth: {
    label: 'Connexion',
    className: 'text-indigo-700 dark:text-indigo-400',
  },
  document: {
    label: 'Documents',
    className: 'text-emerald-700 dark:text-emerald-400',
  },
  structure: {
    label: 'Structure',
    className: 'text-amber-700 dark:text-amber-400',
  },
  share: {
    label: 'Partage',
    className: 'text-sky-700 dark:text-sky-400',
  },
  admin: {
    label: 'Administration',
    className: 'text-rose-700 dark:text-rose-400',
  },
};

function formatAuditDateTime(iso: string): string {
  try {
    return new Intl.DateTimeFormat('fr-FR', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

export function AdminAuditView({ user, onToast }: AdminAuditViewProps) {
  const [logs, setLogs] = useState<AuditLogRecord[]>([]);
  const [users, setUsers] = useState<Array<{ id: string; username: string; fullName: string }>>([]);
  const [pagination, setPagination] = useState<PaginationMeta>({
    page: 1,
    pageSize: 25,
    total: 0,
    totalPages: 1,
  });

  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<AuditCategory | ''>('');
  const [userId, setUserId] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [loading, setLoading] = useState(true);
  const [exportingCsv, setExportingCsv] = useState(false);

  const canExportCsv = hasSubPermission(user, 'download', 'exportCsv');

  const loadLogs = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.getAuditLogs({
        q: query.trim() || undefined,
        category: category || undefined,
        userId: userId || undefined,
        dateFrom: dateFrom || undefined,
        dateTo: dateTo || undefined,
        page,
        pageSize,
      });
      setLogs(res.logs);
      setUsers(res.users);
      setPagination(res.pagination);
    } catch (err: any) {
      onToast('error', err?.message || 'Impossible de charger le journal de traçabilité.');
    } finally {
      setLoading(false);
    }
  }, [query, category, userId, dateFrom, dateTo, page, pageSize, onToast]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      loadLogs();
    }, 150);
    return () => window.clearTimeout(timer);
  }, [loadLogs]);

  const handleResetFilters = () => {
    setQuery('');
    setCategory('');
    setUserId('');
    setDateFrom('');
    setDateTo('');
    setPage(1);
  };

  const hasActiveFilters = Boolean(query.trim() || category || userId || dateFrom || dateTo);

  const handleExportCsv = async () => {
    if (exportingCsv) return;
    setExportingCsv(true);
    try {
      const { blob, filename } = await api.exportAuditLogsCsv({
        q: query.trim() || undefined,
        category: category || undefined,
        userId: userId || undefined,
        dateFrom: dateFrom || undefined,
        dateTo: dateTo || undefined,
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename || 'arch-tracabilite.csv';
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      onToast('success', 'Export CSV de la traçabilité téléchargé.');
    } catch (err: any) {
      onToast('error', err?.message || 'Impossible d’exporter le journal en CSV.');
    } finally {
      setExportingCsv(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-2.5">
          <History className="w-5 h-5 text-brand shrink-0" />
          <h1 className="font-display text-2xl font-bold text-zinc-950 dark:text-zinc-50 tracking-tight">
            Administration · Traçabilité
          </h1>
        </div>
        <div className="flex items-center gap-2">
          {canExportCsv && (
            <button
              type="button"
              onClick={handleExportCsv}
              disabled={exportingCsv}
              className="inline-flex items-center gap-2 px-3.5 py-2 rounded-md border border-brand bg-brand-soft text-sm font-semibold text-brand hover:opacity-90 disabled:opacity-60 cursor-pointer"
            >
              <Download className="w-4 h-4" />
              <span>{exportingCsv ? 'Export...' : 'Exporter CSV'}</span>
            </button>
          )}
          <button
            type="button"
            onClick={loadLogs}
            disabled={loading}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-md border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#161920] text-sm font-semibold text-zinc-900 dark:text-zinc-100 hover:bg-zinc-100 dark:hover:bg-zinc-800 disabled:opacity-60 cursor-pointer"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            Actualiser
          </button>
        </div>
      </div>

      {/* Filters bar */}
      <div className="p-4 rounded-lg bg-white dark:bg-[#161920] border border-zinc-300 dark:border-zinc-800 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
        <div className="relative lg:col-span-2">
          <Search className="w-4 h-4 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setPage(1);
            }}
            placeholder="Filtrer par action, cible, utilisateur..."
            aria-label="Rechercher dans la traçabilité"
            className="w-full pl-9 pr-3 py-2 rounded-md border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-950 text-sm text-zinc-950 dark:text-zinc-50 placeholder:text-zinc-500 dark:placeholder:text-zinc-400 focus:outline-none focus:border-zinc-900 dark:focus:border-zinc-300"
          />
        </div>

        <select
          value={category}
          onChange={(e) => {
            setCategory(e.target.value as AuditCategory | '');
            setPage(1);
          }}
          aria-label="Filtrer par catégorie"
          className="px-3 py-2 rounded-md border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-950 text-sm text-zinc-950 dark:text-zinc-50 cursor-pointer"
        >
          <option value="">Toutes les catégories</option>
          <option value="auth">Connexion</option>
          <option value="document">Documents</option>
          <option value="structure">Structure</option>
          <option value="share">Partage</option>
          <option value="admin">Administration</option>
        </select>

        <select
          value={userId}
          onChange={(e) => {
            setUserId(e.target.value);
            setPage(1);
          }}
          aria-label="Filtrer par utilisateur"
          className="px-3 py-2 rounded-md border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-950 text-sm text-zinc-950 dark:text-zinc-50 cursor-pointer"
        >
          <option value="">Tous les utilisateurs</option>
          {users.map((u) => (
            <option key={u.id} value={u.id}>
              {u.fullName} (@{u.username})
            </option>
          ))}
        </select>

        <input
          type="date"
          value={dateFrom}
          onChange={(e) => {
            setDateFrom(e.target.value);
            setPage(1);
          }}
          aria-label="Date de début"
          title="Date de début"
          className="px-3 py-2 rounded-md border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-950 text-sm font-mono-tabular text-zinc-950 dark:text-zinc-50"
        />

        <div className="flex items-center gap-2">
          <input
            type="date"
            value={dateTo}
            onChange={(e) => {
              setDateTo(e.target.value);
              setPage(1);
            }}
            aria-label="Date de fin"
            title="Date de fin"
            className="flex-1 min-w-0 px-3 py-2 rounded-md border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-950 text-sm font-mono-tabular text-zinc-950 dark:text-zinc-50"
          />
          {hasActiveFilters && (
            <button
              type="button"
              onClick={handleResetFilters}
              title="Réinitialiser les filtres"
              aria-label="Réinitialiser les filtres"
              className="h-[38px] w-[38px] shrink-0 inline-flex items-center justify-center rounded-md border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-800 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
            >
              <RotateCcw className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>

      {/* Audit log table */}
      <div className="rounded-lg bg-white dark:bg-[#161920] border border-zinc-300 dark:border-zinc-800 overflow-hidden">
        {loading && logs.length === 0 ? (
          <div className="p-10 text-center text-sm font-medium text-zinc-600 dark:text-zinc-400">
            Chargement du journal d’activité...
          </div>
        ) : logs.length === 0 ? (
          <div className="p-10 text-center text-sm font-medium text-zinc-600 dark:text-zinc-400">
            Aucune action enregistrée pour ces critères.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left border-collapse">
              <thead>
                <tr className="border-b border-zinc-300 dark:border-zinc-700 bg-zinc-100/80 dark:bg-zinc-900/70 text-xs font-bold uppercase tracking-wider text-zinc-700 dark:text-zinc-300">
                  <th className="py-3 px-4 whitespace-nowrap">Date & heure</th>
                  <th className="py-3 px-4 whitespace-nowrap">Utilisateur</th>
                  <th className="py-3 px-4 whitespace-nowrap">Catégorie</th>
                  <th className="py-3 px-4 whitespace-nowrap">Action</th>
                  <th className="py-3 px-4">Cible / Détails</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-200 dark:divide-zinc-800">
                {logs.map((entry) => {
                  const cat = CATEGORY_META[entry.category] ?? {
                    label: entry.category,
                    className: 'text-zinc-700 dark:text-zinc-300',
                  };
                  return (
                    <tr
                      key={entry.id}
                      className="hover:bg-zinc-50 dark:hover:bg-zinc-900/50 transition-colors align-top"
                    >
                      <td className="py-3 px-4 whitespace-nowrap font-mono-tabular text-xs font-semibold text-zinc-800 dark:text-zinc-200">
                        {formatAuditDateTime(entry.createdAt)}
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <div className="font-semibold text-zinc-950 dark:text-zinc-50">{entry.userFullName}</div>
                        <div className="text-xs font-mono-tabular text-zinc-600 dark:text-zinc-400">
                          @{entry.username}
                        </div>
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <span className={`text-xs font-bold ${cat.className}`}>{cat.label}</span>
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap font-semibold text-zinc-900 dark:text-zinc-100">
                        {entry.actionLabel}
                      </td>
                      <td className="py-3 px-4 min-w-[240px]">
                        {entry.targetLabel && (
                          <div className="font-semibold text-zinc-950 dark:text-zinc-50 break-words">
                            {entry.targetLabel}
                          </div>
                        )}
                        {entry.details && (
                          <div className="text-xs font-medium text-zinc-700 dark:text-zinc-300 mt-0.5 break-words">
                            {entry.details}
                          </div>
                        )}
                        {!entry.targetLabel && !entry.details && (
                          <span className="text-xs text-zinc-500">—</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        <PaginationBar
          pagination={pagination}
          onPageChange={setPage}
          onPageSizeChange={(nextSize) => {
            setPageSize(nextSize);
            setPage(1);
          }}
          itemLabel="événements"
        />
      </div>
    </div>
  );
}
