import { useEffect, useState } from 'react';
import {
  ArrowUpRight,
  BarChart3,
  Database,
  FileImage,
  FileText,
  Folder,
  FolderOpen,
  HardDrive,
  Layers,
  MapPin,
  Trash,
  Trash2,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { BrandSettings, DashboardStats, DocumentRecord, PaginationMeta, YearNode } from '../types/ged.ts';
import { api } from '../lib/api.ts';
import { formatBreadcrumbPath, formatBytes, formatDateFr } from '../lib/format.ts';
import { PaginationBar } from './PaginationBar.tsx';

interface DashboardViewProps {
  stats: DashboardStats | null;
  loading: boolean;
  tree: YearNode[];
  refreshTick: number;
  brand: BrandSettings;
  onOpenSite?: (siteId: string) => void;
  onOpenSubCompany: (subCompanyId: string) => void;
  onPreviewDocument: (doc: DocumentRecord) => void;
  onOpenTrash: () => void;
  onOpenExplorerRoot: () => void;
}

export function DashboardView({
  stats,
  loading,
  tree,
  refreshTick,
  brand,
  onOpenSite,
  onOpenSubCompany,
  onPreviewDocument,
  onOpenTrash,
  onOpenExplorerRoot,
}: DashboardViewProps) {
  const [recentDocs, setRecentDocs] = useState<DocumentRecord[]>([]);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [pagination, setPagination] = useState<PaginationMeta>({
    page: 1,
    pageSize: 10,
    total: 0,
    totalPages: 1,
  });
  const [loadingDocs, setLoadingDocs] = useState(false);
  const [siteMetric, setSiteMetric] = useState<'count' | 'sizeBytes'>('count');
  const [isDark, setIsDark] = useState<boolean>(() =>
    typeof document !== 'undefined' && document.documentElement.classList.contains('dark')
  );

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const syncTheme = () => setIsDark(document.documentElement.classList.contains('dark'));
    syncTheme();
    const observer = new MutationObserver(syncTheme);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    let active = true;
    setLoadingDocs(true);
    api
      .getDocuments({ page, pageSize, sortBy: 'createdAt', sortDir: 'desc' })
      .then((res) => {
        if (!active) return;
        setRecentDocs(res.documents);
        setPagination(res.pagination);
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoadingDocs(false);
      });
    return () => {
      active = false;
    };
  }, [page, pageSize, refreshTick]);

  if (loading && !stats) {
    return (
      <div className="space-y-6 animate-pulse">
        <div className="h-28 rounded-lg bg-zinc-200 dark:bg-zinc-800" />
        <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-28 rounded-lg bg-zinc-200 dark:bg-zinc-800" />
          ))}
        </div>
        <div className="h-72 rounded-lg bg-zinc-200 dark:bg-zinc-800" />
      </div>
    );
  }

  if (!stats) return null;

  const quickSubCompanies: Array<{
    id: string;
    path: string;
    name: string;
    count: number;
  }> = [];
  for (const y of tree) {
    const clsPrefix = y.classificationName ? `${y.classificationName} / ` : '';
    const isCentre = y.classificationType === 'centre';
    for (const m of y.months) {
      for (const c of m.companies) {
        for (const sc of c.subCompanies) {
          quickSubCompanies.push({
            id: sc.id,
            name: sc.name,
            path: isCentre
              ? `${clsPrefix}${y.label} / ${m.label}`
              : `${clsPrefix}${y.label} / ${m.label} / ${c.name}`,
            count: sc.documentCount,
          });
        }
      }
    }
  }

  const maxTypeCount = Math.max(1, ...stats.byType.map((t) => t.count));
  const storageLimitBytes = 5 * 1024 * 1024 * 1024;
  const storageUsagePct = Math.min(100, Math.round((stats.totalSizeBytes / storageLimitBytes) * 100));
  const siteStats = stats.bySite || [];
  const primaryBrandColor = brand?.primaryColor || '#16428B';
  const gridStroke = isDark ? '#27272a' : '#e4e4e7';
  const tickColor = isDark ? '#a1a1aa' : '#52525b';
  const cursorFill = isDark ? 'rgba(255, 255, 255, 0.04)' : 'rgba(24, 24, 27, 0.04)';

  return (
    <div className="space-y-6 pb-8">
      {/* Operational Header Banner with user's theme primary color */}
      <section
        className="rounded-lg p-6 sm:p-7 text-white border border-black/10"
        style={{ backgroundColor: brand?.primaryColor || '#16428B' }}
      >
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-6">
          <div className="space-y-2 max-w-2xl">
            <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-white text-balance">
              Centre de pilotage
            </h1>
            <p className="text-sm text-white/90 leading-relaxed">
              Consultez les volumes archivés par typologie, suivez l’occupation disque et accédez directement à vos groupes documentaires.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={onOpenExplorerRoot}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-md text-sm font-semibold text-zinc-950 bg-white hover:bg-zinc-100 transition-colors cursor-pointer whitespace-nowrap"
            >
              <FolderOpen className="w-4 h-4 text-zinc-900" />
              <span>Explorer</span>
            </button>
            <button
              type="button"
              onClick={onOpenTrash}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-md text-sm font-semibold text-white border border-white/35 hover:bg-white/10 transition-colors cursor-pointer whitespace-nowrap"
            >
              {stats.trashCount > 0 ? (
                <Trash2 className="w-4 h-4 text-red-300" />
              ) : (
                <Trash className="w-4 h-4 text-emerald-300" />
              )}
              <span>Corbeille ({stats.trashCount})</span>
            </button>
          </div>
        </div>
      </section>

      {/* Architectural Single-Elevation KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="p-5 rounded-lg bg-white dark:bg-[#161920] border border-zinc-300 dark:border-zinc-700 flex flex-col justify-between">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-zinc-600 dark:text-zinc-400">
              Documents actifs
            </span>
            <FileText className="w-4 h-4 text-zinc-500 dark:text-zinc-400 shrink-0" />
          </div>
          <p className="mt-3 text-3xl font-display font-bold font-mono-tabular text-zinc-950 dark:text-zinc-50">
            {stats.totalDocuments}
          </p>
          <p className="mt-2 text-xs font-medium text-zinc-600 dark:text-zinc-400">
            Pièces indexées dans votre périmètre
          </p>
        </div>

        <div className="p-5 rounded-lg bg-white dark:bg-[#161920] border border-zinc-300 dark:border-zinc-700 flex flex-col justify-between">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-zinc-600 dark:text-zinc-400">
              Stockage utilisé
            </span>
            <HardDrive className="w-4 h-4 text-zinc-500 dark:text-zinc-400 shrink-0" />
          </div>
          <p className="mt-3 text-3xl font-display font-bold font-mono-tabular text-zinc-950 dark:text-zinc-50">
            {formatBytes(stats.totalSizeBytes)}
          </p>
          <div className="mt-2.5 space-y-1.5">
            <div className="flex items-center justify-between text-xs font-medium text-zinc-600 dark:text-zinc-400">
              <span>Capacité indicative</span>
              <span className="font-mono-tabular text-zinc-900 dark:text-zinc-100">{storageUsagePct}%</span>
            </div>
            <div className="h-1.5 w-full rounded-xs bg-zinc-200 dark:bg-zinc-800 overflow-hidden">
              <div
                className="h-full bg-brand transition-[width] duration-300"
                style={{ width: `${storageUsagePct}%` }}
              />
            </div>
          </div>
        </div>

        <div className="p-5 rounded-lg bg-white dark:bg-[#161920] border border-zinc-300 dark:border-zinc-700 flex flex-col justify-between">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-zinc-600 dark:text-zinc-400">
              Groupes & Entités
            </span>
            <Layers className="w-4 h-4 text-zinc-500 dark:text-zinc-400 shrink-0" />
          </div>
          <p className="mt-3 text-3xl font-display font-bold font-mono-tabular text-zinc-950 dark:text-zinc-50">
            {stats.totalSubCompanies}
          </p>
          <p className="mt-2 text-xs font-medium text-zinc-600 dark:text-zinc-400">
            Répartis sur <strong className="font-mono-tabular text-zinc-900 dark:text-zinc-100">{stats.totalCompanies}</strong> classeur{stats.totalCompanies > 1 ? 's' : ''}
          </p>
        </div>

        <button
          type="button"
          onClick={onOpenTrash}
          className="p-5 rounded-lg bg-white dark:bg-[#161920] border border-zinc-300 dark:border-zinc-700 hover:border-zinc-500 dark:hover:border-zinc-500 transition-colors text-left flex flex-col justify-between cursor-pointer group"
        >
          <div className="flex items-center justify-between gap-2 w-full">
            <span className="text-xs font-semibold text-zinc-600 dark:text-zinc-400">
              Corbeille
            </span>
            {stats.trashCount > 0 ? (
              <Trash2 className="w-4 h-4 shrink-0 text-red-600 dark:text-red-400" />
            ) : (
              <Trash className="w-4 h-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
            )}
          </div>
          <p className="mt-3 text-3xl font-display font-bold font-mono-tabular text-zinc-950 dark:text-zinc-50">
            {stats.trashCount}
          </p>
          <p className="mt-2 text-xs font-semibold text-brand group-hover:underline inline-flex items-center gap-1">
            <span>Rétention 30 jours</span>
            <ArrowUpRight className="w-3.5 h-3.5" />
          </p>
        </button>
      </div>

      {/* Analytics Hub: Document Type Distribution & Active Groups */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-7 p-6 rounded-lg bg-white dark:bg-[#161920] border border-zinc-300 dark:border-zinc-700 space-y-5">
          <div className="flex items-center justify-between pb-3 border-b border-zinc-200 dark:border-zinc-800">
            <h2 className="font-display text-base font-bold text-zinc-950 dark:text-zinc-50 flex items-center gap-2">
              <Database className="w-4 h-4 text-brand shrink-0" />
              <span>Répartition par typologie de pièces</span>
            </h2>
            <span className="text-xs font-mono-tabular font-semibold text-zinc-600 dark:text-zinc-400">
              {stats.byType.length} catégories
            </span>
          </div>

          <div className="divide-y divide-zinc-200 dark:divide-zinc-800">
            {stats.byType.map((item) => {
              const pct = stats.totalDocuments > 0 ? Math.round((item.count / stats.totalDocuments) * 100) : 0;
              const barWidth = stats.totalDocuments > 0 && item.count > 0 ? Math.max(4, Math.round((item.count / maxTypeCount) * 100)) : 0;
              return (
                <div key={item.typeId} className="py-3.5 first:pt-1 last:pb-1 space-y-2">
                  <div className="flex items-center justify-between gap-4 text-sm">
                    <span className="font-semibold text-zinc-900 dark:text-zinc-100 flex items-center gap-2.5 min-w-0">
                      <span className="w-2.5 h-2.5 rounded-xs shrink-0" style={{ backgroundColor: item.color }} />
                      <span className="truncate">{item.label}</span>
                    </span>
                    <span className="text-xs font-mono-tabular font-semibold text-zinc-700 dark:text-zinc-300 whitespace-nowrap shrink-0">
                      {item.count} doc{item.count > 1 ? 's' : ''} · {pct}% · {formatBytes(item.sizeBytes)}
                    </span>
                  </div>
                  <div className="h-1.5 w-full rounded-xs bg-zinc-200 dark:bg-zinc-800 overflow-hidden">
                    <div
                      className="h-full transition-[width] duration-300"
                      style={{
                        width: `${barWidth}%`,
                        backgroundColor: item.color,
                      }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        <div className="lg:col-span-5 p-6 rounded-lg bg-white dark:bg-[#161920] border border-zinc-300 dark:border-zinc-700 flex flex-col justify-between space-y-4">
          <div className="flex items-center justify-between pb-3 border-b border-zinc-200 dark:border-zinc-800">
            <h2 className="font-display text-base font-bold text-zinc-950 dark:text-zinc-50 flex items-center gap-2">
              <Layers className="w-4 h-4 text-brand shrink-0" />
              <span>Accès rapide groupes & centres</span>
            </h2>
            <span className="text-xs font-mono-tabular font-semibold text-zinc-600 dark:text-zinc-400">
              {quickSubCompanies.length} {quickSubCompanies.length > 1 ? 'totaux' : 'total'}
            </span>
          </div>

          {quickSubCompanies.length === 0 ? (
            <div className="py-12 text-center text-sm font-medium text-zinc-600 dark:text-zinc-400">
              Aucun groupe ou centre disponible.
            </div>
          ) : (
            <div className="divide-y divide-zinc-200 dark:divide-zinc-800 flex-1 overflow-y-auto overflow-x-hidden no-scrollbar max-h-[340px]">
              {quickSubCompanies.slice(0, 6).map((sc) => (
                <button
                  key={sc.id}
                  type="button"
                  onClick={() => onOpenSubCompany(sc.id)}
                  className="w-full py-3 flex items-center justify-between gap-3 text-left hover:bg-zinc-50 dark:hover:bg-zinc-800/50 px-2 rounded-md transition-colors cursor-pointer group"
                >
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-zinc-950 dark:text-zinc-50 group-hover:text-brand transition-colors truncate">
                      {sc.name}
                    </p>
                    <p className="text-xs font-medium text-zinc-600 dark:text-zinc-400 truncate mt-0.5">{sc.path}</p>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0 text-xs font-mono-tabular font-semibold text-zinc-700 dark:text-zinc-300 group-hover:text-brand">
                    <span>{sc.count}</span>
                    <ArrowUpRight className="w-3.5 h-3.5" />
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Site Documentary Volume Summary (Recharts) */}
      <section className="p-6 rounded-lg bg-white dark:bg-[#161920] border border-zinc-300 dark:border-zinc-700 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-zinc-200 dark:border-zinc-800">
          <div className="space-y-0.5">
            <h2 className="font-display text-base font-bold text-zinc-950 dark:text-zinc-50 flex items-center gap-2">
              <BarChart3 className="w-4 h-4 text-brand shrink-0" />
              <span>Volume documentaire par site</span>
            </h2>
            <p className="text-xs font-medium text-zinc-600 dark:text-zinc-400">
              <span className="font-mono-tabular">{siteStats.length}</span> site{siteStats.length > 1 ? 's' : ''} ·{' '}
              <span className="font-mono-tabular">{stats.totalDocuments}</span> document{stats.totalDocuments > 1 ? 's' : ''} ·{' '}
              <span className="font-mono-tabular">{formatBytes(stats.totalSizeBytes)}</span>
            </p>
          </div>

          <div
            role="group"
            aria-label="Métrique du graphique par site"
            className="inline-flex items-center gap-1 p-1 rounded-md bg-zinc-100 dark:bg-zinc-800/80 border border-zinc-200 dark:border-zinc-700 self-start sm:self-auto"
          >
            <button
              type="button"
              onClick={() => setSiteMetric('count')}
              className={`px-3 py-1.5 rounded text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                siteMetric === 'count'
                  ? 'bg-white dark:bg-[#161920] text-zinc-950 dark:text-zinc-50 shadow-xs'
                  : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-950 dark:hover:text-zinc-100'
              }`}
            >
              Documents
            </button>
            <button
              type="button"
              onClick={() => setSiteMetric('sizeBytes')}
              className={`px-3 py-1.5 rounded text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                siteMetric === 'sizeBytes'
                  ? 'bg-white dark:bg-[#161920] text-zinc-950 dark:text-zinc-50 shadow-xs'
                  : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-950 dark:hover:text-zinc-100'
              }`}
            >
              Stockage
            </button>
          </div>
        </div>

        {siteStats.length === 0 ? (
          <div className="py-12 text-center space-y-3">
            <MapPin className="w-6 h-6 mx-auto text-zinc-500 dark:text-zinc-400" />
            <p className="text-sm font-medium text-zinc-600 dark:text-zinc-400">
              Aucun site disponible dans votre périmètre.
            </p>
            <button
              type="button"
              onClick={onOpenExplorerRoot}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-md text-xs font-semibold text-white bg-brand cursor-pointer whitespace-nowrap"
            >
              <FolderOpen className="w-3.5 h-3.5" />
              <span>Ouvrir l’explorateur</span>
            </button>
          </div>
        ) : (
          <div className="h-[260px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={siteStats}
                margin={{ top: 8, right: 16, left: 4, bottom: 4 }}
                onClick={(state: any) => {
                  const clickedSiteId = state?.activePayload?.[0]?.payload?.siteId;
                  if (clickedSiteId && onOpenSite) {
                    onOpenSite(clickedSiteId);
                  }
                }}
              >
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={gridStroke} />
                <XAxis
                  dataKey="name"
                  axisLine={{ stroke: gridStroke }}
                  tickLine={false}
                  tick={{ fill: tickColor, fontSize: 12, fontWeight: 600 }}
                  interval={0}
                  tickFormatter={(value: string) => (value.length > 22 ? `${value.slice(0, 20)}…` : value)}
                />
                <YAxis
                  allowDecimals={false}
                  axisLine={false}
                  tickLine={false}
                  width={siteMetric === 'sizeBytes' ? 76 : 46}
                  tick={{ fill: tickColor, fontSize: 12, fontWeight: 500 }}
                  tickFormatter={(value: number) =>
                    siteMetric === 'sizeBytes' ? formatBytes(Number(value || 0)) : String(value)
                  }
                />
                <Tooltip
                  cursor={{ fill: cursorFill }}
                  content={({ active, payload }) => {
                    if (!active || !payload || payload.length === 0) return null;
                    const item = payload[0].payload as {
                      siteId: string;
                      name: string;
                      count: number;
                      sizeBytes: number;
                    };
                    return (
                      <div className="px-3.5 py-2.5 rounded-md bg-white dark:bg-[#161920] border border-zinc-300 dark:border-zinc-700 shadow-lg text-xs space-y-1">
                        <p className="font-display font-bold text-zinc-950 dark:text-zinc-50">{item.name}</p>
                        <p className="font-mono-tabular font-semibold text-zinc-700 dark:text-zinc-300">
                          {item.count} document{item.count > 1 ? 's' : ''} · {formatBytes(item.sizeBytes)}
                        </p>
                      </div>
                    );
                  }}
                />
                <Bar
                  dataKey={siteMetric}
                  radius={[4, 4, 0, 0]}
                  maxBarSize={56}
                  className={onOpenSite ? 'cursor-pointer' : undefined}
                >
                  {siteStats.map((entry, idx) => (
                    <Cell
                      key={entry.siteId}
                      fill={primaryBrandColor}
                      fillOpacity={Math.max(0.65, 1 - idx * 0.08)}
                    />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        )}
      </section>

      {/* Recent documents stream */}
      <div className="rounded-lg bg-white dark:bg-[#161920] border border-zinc-300 dark:border-zinc-700 overflow-hidden">
        <div className="px-6 py-4 border-b border-zinc-300 dark:border-zinc-700 flex items-center justify-between gap-4">
          <h2 className="font-display text-base font-bold text-zinc-950 dark:text-zinc-50">
            Derniers documents archivés
          </h2>
          <span className="text-xs font-medium text-zinc-600 dark:text-zinc-400 whitespace-nowrap">
            Classement antéchronologique
          </span>
        </div>

        {loadingDocs && recentDocs.length === 0 ? (
          <div className="p-12 text-center text-sm font-medium text-zinc-700 dark:text-zinc-300">
            Chargement des documents...
          </div>
        ) : recentDocs.length === 0 ? (
          <div className="p-12 text-center text-sm font-medium text-zinc-700 dark:text-zinc-300">
            Aucun document archivé pour le moment.
          </div>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-zinc-100 dark:bg-zinc-800/80 border-b border-zinc-300 dark:border-zinc-700 text-xs font-bold text-zinc-900 dark:text-zinc-100">
                    <th className="py-3 px-6">Document</th>
                    <th className="py-3 px-4">Type</th>
                    <th className="py-3 px-4 text-center">Emplacement</th>
                    <th className="py-3 px-6 text-right">Date d’ajout</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-200 dark:divide-zinc-800 text-sm">
                  {recentDocs.map((doc) => (
                    <tr
                      key={doc.id}
                      onClick={() => onPreviewDocument(doc)}
                      className="hover:bg-zinc-50 dark:hover:bg-zinc-800/50 transition-colors cursor-pointer group"
                    >
                      <td className="py-3 px-6 max-w-[380px]">
                        <div className="flex items-center gap-3 min-w-0">
                          {doc.format === 'image' ? (
                            <FileImage className="w-4 h-4 shrink-0 text-zinc-600 dark:text-zinc-400 group-hover:text-brand" />
                          ) : (
                            <FileText className="w-4 h-4 shrink-0 text-zinc-600 dark:text-zinc-400 group-hover:text-brand" />
                          )}
                          <div className="min-w-0 flex-1 flex items-center gap-2">
                            <p className="font-semibold text-zinc-950 dark:text-zinc-50 group-hover:text-brand truncate">
                              {doc.title}
                            </p>
                            {doc.tags && doc.tags.length > 0 && (
                              <div className="hidden sm:flex items-center gap-1 shrink-0">
                                {doc.tags.slice(0, 2).map((t) => (
                                  <span
                                    key={t.name}
                                    style={{ backgroundColor: `${t.color}18`, color: t.color, borderColor: `${t.color}45` }}
                                    className="px-1.5 py-0.5 rounded-xs text-[10px] font-bold border"
                                  >
                                    {t.name}
                                  </span>
                                ))}
                              </div>
                            )}
                          </div>
                        </div>
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap text-[13px] font-bold" style={{ color: doc.documentTypeColor }}>
                        {doc.documentTypeLabel}
                      </td>
                      <td className="py-3 px-4 text-center">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onOpenSubCompany(doc.subCompanyId);
                          }}
                          title={formatBreadcrumbPath(doc)}
                          aria-label={`Ouvrir l’emplacement : ${formatBreadcrumbPath(doc)}`}
                          className="inline-flex items-center justify-center p-1.5 rounded-md text-zinc-700 dark:text-zinc-300 hover:text-brand hover:bg-brand-soft transition-colors cursor-pointer"
                        >
                          <Folder className="w-4 h-4" />
                        </button>
                      </td>
                      <td className="py-3 px-6 text-right font-mono-tabular text-[13px] font-semibold text-zinc-800 dark:text-zinc-200 whitespace-nowrap">
                        {formatDateFr(doc.createdAt)}
                      </td>
                    </tr>
                  ))}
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
              pageSizeOptions={[10, 25, 50]}
            />
          </>
        )}
      </div>
    </div>
  );
}
