import { useEffect, useMemo, useState } from 'react';
import { Download, Eye, FileImage, FileText, FolderOpen, MapPin, RotateCcw, Search } from 'lucide-react';
import type {
  DocumentFormat,
  DocumentRecord,
  DocumentTypeItem,
  GedSite,
  PaginationMeta,
  SearchFilters,
  UserProfile,
  YearNode,
} from '../types/ged.ts';
import { api } from '../lib/api.ts';
import { downloadDocument } from '../lib/documentActions.ts';
import { formatBreadcrumbPath, formatDateFr } from '../lib/format.ts';
import { hasSubPermission } from '../lib/permissions.ts';
import { PaginationBar } from './PaginationBar.tsx';

interface SearchViewProps {
  sites: GedSite[];
  tree: YearNode[];
  documentTypes: DocumentTypeItem[];
  user: UserProfile;
  globalQuery: string;
  onGlobalQueryChange: (q: string) => void;
  onPreviewDocument: (doc: DocumentRecord) => void;
  onOpenSubCompany: (subCompanyId: string) => void;
  onToast: (type: 'success' | 'error' | 'info', message: string) => void;
}

export function SearchView({
  sites,
  tree,
  documentTypes,
  user,
  globalQuery,
  onGlobalQueryChange,
  onPreviewDocument,
  onOpenSubCompany,
  onToast,
}: SearchViewProps) {
  const [filters, setFilters] = useState<Omit<SearchFilters, 'q' | 'page' | 'pageSize' | 'sortBy' | 'sortDir'>>({
    siteId: '',
    classificationId: '',
    yearId: '',
    monthId: '',
    companyId: '',
    subCompanyId: '',
    documentTypeId: '',
    format: '',
    dateFrom: '',
    dateTo: '',
  });
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [results, setResults] = useState<DocumentRecord[]>([]);
  const [pagination, setPagination] = useState<PaginationMeta>({
    page: 1,
    pageSize: 25,
    total: 0,
    totalPages: 1,
  });
  const [loading, setLoading] = useState(false);
  const [exportingCsv, setExportingCsv] = useState(false);

  // Reset to page 1 when filters or query change
  useEffect(() => {
    setPage(1);
  }, [filters, globalQuery]);

  // Cascading dropdown lists derived from scoped sites & tree
  const selectedSite = useMemo(
    () => (filters.siteId ? sites.find((s) => s.id === filters.siteId) || null : null),
    [sites, filters.siteId]
  );

  const classificationOptions = useMemo(() => {
    const sourceClassifications = selectedSite
      ? selectedSite.classifications
      : sites.flatMap((s) => s.classifications);
    if (sourceClassifications.length > 0) {
      return sourceClassifications.map((c) => ({
        id: c.id,
        name: c.name,
        type: c.type === 'centre' ? ('centre' as const) : ('assurance' as const),
      }));
    }
    const map = new Map<string, { id: string; name: string; type: 'assurance' | 'centre' }>();
    for (const y of tree) {
      if (!map.has(y.classificationId)) {
        map.set(y.classificationId, {
          id: y.classificationId,
          name: y.classificationName || 'Classeur principal',
          type: y.classificationType === 'centre' ? 'centre' : 'assurance',
        });
      }
    }
    return Array.from(map.values());
  }, [sites, selectedSite, tree]);

  const years = useMemo(() => {
    if (filters.classificationId) {
      return tree.filter((y) => y.classificationId === filters.classificationId);
    }
    if (selectedSite) {
      const clsIds = new Set(selectedSite.classifications.map((c) => c.id));
      return tree.filter((y) => clsIds.has(y.classificationId));
    }
    return tree;
  }, [tree, selectedSite, filters.classificationId]);

  const months = useMemo(() => {
    if (filters.yearId) {
      return years.find((y) => y.id === filters.yearId)?.months || [];
    }
    return years.flatMap((y) => y.months);
  }, [years, filters.yearId]);

  const selectedIsCentre = useMemo(() => {
    if (filters.yearId) {
      const y = tree.find((yr) => yr.id === filters.yearId);
      return y?.classificationType === 'centre';
    }
    if (filters.classificationId) {
      const cls = classificationOptions.find((c) => c.id === filters.classificationId);
      return cls?.type === 'centre';
    }
    return false;
  }, [filters.yearId, filters.classificationId, tree, classificationOptions]);

  const companies = useMemo(() => {
    if (selectedIsCentre) return [];
    const targetYears = filters.yearId ? years.filter((y) => y.id === filters.yearId) : years;
    const assuranceMonths = targetYears
      .filter((y) => y.classificationType !== 'centre')
      .flatMap((y) => y.months);
    const targetMonths = filters.monthId
      ? assuranceMonths.filter((m) => m.id === filters.monthId)
      : assuranceMonths;
    return targetMonths.flatMap((m) => m.companies);
  }, [years, filters.yearId, filters.monthId, selectedIsCentre]);

  const subCompanies = useMemo(() => {
    if (!selectedIsCentre && filters.companyId) {
      return companies
        .filter((c) => c.id === filters.companyId)
        .flatMap((c) => c.subCompanies);
    }
    const targetMonths = filters.monthId
      ? months.filter((m) => m.id === filters.monthId)
      : months;
    return targetMonths.flatMap((m) => m.companies.flatMap((c) => c.subCompanies));
  }, [months, companies, filters.monthId, filters.companyId, selectedIsCentre]);

  useEffect(() => {
    let active = true;
    const timer = setTimeout(() => {
      setLoading(true);
      api
        .getDocuments({ ...filters, q: globalQuery, page, pageSize })
        .then((res) => {
          if (active) {
            setResults(res.documents);
            setPagination(res.pagination);
          }
        })
        .catch((err: any) => {
          if (active) onToast('error', err?.message || 'Erreur lors de la recherche.');
        })
        .finally(() => {
          if (active) setLoading(false);
        });
    }, 180);

    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [filters, globalQuery, page, pageSize]);

  const handleSelectSite = (nextSiteId: string) => {
    setFilters((f) => ({
      ...f,
      siteId: nextSiteId,
      classificationId: '',
      yearId: '',
      monthId: '',
      companyId: '',
      subCompanyId: '',
    }));
  };

  const resetAll = () => {
    onGlobalQueryChange('');
    setPage(1);
    setFilters({
      siteId: '',
      classificationId: '',
      yearId: '',
      monthId: '',
      companyId: '',
      subCompanyId: '',
      documentTypeId: '',
      format: '',
      dateFrom: '',
      dateTo: '',
    });
  };

  const canDownload = hasSubPermission(user, 'download', 'downloadFiles');
  const canExportCsv =
    hasSubPermission(user, 'download', 'exportCsv') && hasSubPermission(user, 'read', 'readBrowse');
  const canPreview = hasSubPermission(user, 'read', 'readPreview');

  const handleExportCsv = async () => {
    if (exportingCsv) return;
    setExportingCsv(true);
    try {
      const { blob, filename } = await api.exportDocumentsCsv({ ...filters, q: globalQuery });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename || 'arch-documents.csv';
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      onToast('success', 'Export CSV des documents téléchargé.');
    } catch (err: any) {
      onToast('error', err?.message || 'Impossible d’exporter les résultats en CSV.');
    } finally {
      setExportingCsv(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <h1 className="font-display text-2xl font-bold text-zinc-950 dark:text-zinc-50 tracking-tight">
          Recherche &amp; Filtres combinés
        </h1>
        <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
          {canExportCsv && (
            <button
              type="button"
              disabled={exportingCsv}
              onClick={handleExportCsv}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-md text-xs font-semibold border border-brand text-brand bg-brand-soft hover:opacity-90 disabled:opacity-50 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>{exportingCsv ? 'Export...' : 'Exporter CSV'}</span>
            </button>
          )}
          <button
            type="button"
            onClick={resetAll}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-md text-xs font-semibold border border-zinc-400 dark:border-zinc-600 text-zinc-900 dark:text-zinc-100 bg-white dark:bg-[#161920] hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Réinitialiser les filtres</span>
          </button>
        </div>
      </div>

      {/* Combinable filter matrix */}
      <div className="p-5 rounded-lg bg-white dark:bg-[#161920] border border-zinc-300 dark:border-zinc-700 space-y-4">
        <div className="relative">
          <Search className="w-4 h-4 text-zinc-600 dark:text-zinc-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={globalQuery}
            onChange={(e) => onGlobalQueryChange(e.target.value)}
            placeholder="Rechercher un nom de fichier, un mot dans les notes, un tag, une assurance, un groupe ou un centre..."
            className="w-full pl-10 pr-4 py-2.5 rounded-md border border-zinc-400 dark:border-zinc-600 bg-zinc-50 dark:bg-zinc-950 text-sm font-medium text-zinc-950 dark:text-zinc-50 placeholder:text-zinc-500"
          />
        </div>

        {/* Quick filter by site / establishment */}
        {sites.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-zinc-700 dark:text-zinc-300 mr-1 whitespace-nowrap">
              <MapPin className="w-3.5 h-3.5 text-brand shrink-0" />
              <span>Site :</span>
            </span>
            <div
              role="group"
              aria-label="Filtrer par site ou établissement"
              className="flex flex-wrap items-center gap-1.5"
            >
              <button
                type="button"
                onClick={() => handleSelectSite('')}
                className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer border ${
                  !filters.siteId
                    ? 'bg-brand text-white border-brand'
                    : 'bg-zinc-100 dark:bg-zinc-800/80 text-zinc-800 dark:text-zinc-200 border-zinc-300 dark:border-zinc-700 hover:bg-zinc-200/70 dark:hover:bg-zinc-800'
                }`}
              >
                Tous les sites
              </button>
              {sites.map((site) => {
                const active = filters.siteId === site.id;
                return (
                  <button
                    key={site.id}
                    type="button"
                    onClick={() => handleSelectSite(active ? '' : site.id)}
                    className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer border ${
                      active
                        ? 'bg-brand text-white border-brand'
                        : 'bg-zinc-100 dark:bg-zinc-800/80 text-zinc-800 dark:text-zinc-200 border-zinc-300 dark:border-zinc-700 hover:bg-zinc-200/70 dark:hover:bg-zinc-800'
                    }`}
                  >
                    {site.name}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        <div className="space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="space-y-1 min-w-0">
              <label className="text-xs font-semibold text-zinc-800 dark:text-zinc-200">Classeur</label>
              <select
                value={filters.classificationId || ''}
                onChange={(e) =>
                  setFilters((f) => ({
                    ...f,
                    classificationId: e.target.value,
                    yearId: '',
                    monthId: '',
                    companyId: '',
                    subCompanyId: '',
                  }))
                }
                className="w-full px-3 py-2 rounded-md border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-[13px] font-medium text-zinc-950 dark:text-zinc-100"
              >
                <option value="">Tous les classeurs</option>
                {classificationOptions.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1 min-w-0">
              <label className="text-xs font-semibold text-zinc-800 dark:text-zinc-200">Année</label>
              <select
                value={filters.yearId}
                onChange={(e) =>
                  setFilters((f) => ({
                    ...f,
                    yearId: e.target.value,
                    monthId: '',
                    companyId: '',
                    subCompanyId: '',
                  }))
                }
                className="w-full px-3 py-2 rounded-md border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-[13px] font-medium text-zinc-950 dark:text-zinc-100"
              >
                <option value="">Toutes les années</option>
                {years.map((y) => (
                  <option key={y.id} value={y.id}>
                    {y.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1 min-w-0">
              <label className="text-xs font-semibold text-zinc-800 dark:text-zinc-200">Mois</label>
              <select
                value={filters.monthId}
                onChange={(e) =>
                  setFilters((f) => ({
                    ...f,
                    monthId: e.target.value,
                    companyId: '',
                    subCompanyId: '',
                  }))
                }
                className="w-full px-3 py-2 rounded-md border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-[13px] font-medium text-zinc-950 dark:text-zinc-100"
              >
                <option value="">Tous les mois</option>
                {months.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1 min-w-0">
              <label className="text-xs font-semibold text-zinc-800 dark:text-zinc-200">Assurance</label>
              <select
                value={selectedIsCentre ? '' : filters.companyId}
                disabled={selectedIsCentre}
                onChange={(e) =>
                  setFilters((f) => ({
                    ...f,
                    companyId: e.target.value,
                    subCompanyId: '',
                  }))
                }
                className="w-full px-3 py-2 rounded-md border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-[13px] font-medium text-zinc-950 dark:text-zinc-100 disabled:opacity-50 disabled:cursor-not-allowed"
              >
                <option value="">{selectedIsCentre ? 'Non applicable' : 'Toutes les assurances'}</option>
                {companies.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,0.8fr)_minmax(276px,1.9fr)] gap-3">
            <div className="space-y-1 min-w-0">
              <label className="text-xs font-semibold text-zinc-800 dark:text-zinc-200">
                {selectedIsCentre ? 'Centre' : 'Groupe / Centre'}
              </label>
              <select
                value={filters.subCompanyId}
                onChange={(e) => setFilters((f) => ({ ...f, subCompanyId: e.target.value }))}
                className="w-full px-3 py-2 rounded-md border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-[13px] font-medium text-zinc-950 dark:text-zinc-100"
              >
                <option value="">{selectedIsCentre ? 'Tous les centres' : 'Tous les groupes / centres'}</option>
                {subCompanies.map((sc) => (
                  <option key={sc.id} value={sc.id}>
                    {sc.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1 min-w-0">
              <label className="text-xs font-semibold text-zinc-800 dark:text-zinc-200">Type de document</label>
              <select
                value={filters.documentTypeId}
                onChange={(e) => setFilters((f) => ({ ...f, documentTypeId: e.target.value }))}
                className="w-full px-3 py-2 rounded-md border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-[13px] font-medium text-zinc-950 dark:text-zinc-100"
              >
                <option value="">Tous les types</option>
                {documentTypes.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1 min-w-0 sm:col-span-2 lg:col-span-1">
              <label className="text-xs font-semibold text-zinc-800 dark:text-zinc-200">Format</label>
              <select
                value={filters.format}
                onChange={(e) => setFilters((f) => ({ ...f, format: e.target.value as '' | DocumentFormat }))}
                className="w-full px-3 py-2 rounded-md border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-[13px] font-medium text-zinc-950 dark:text-zinc-100"
              >
                <option value="">Tous les formats</option>
                <option value="pdf">PDF</option>
                <option value="image">Image</option>
                <option value="text">Texte / Word</option>
              </select>
            </div>

            <div className="grid grid-cols-2 gap-2 min-w-0 sm:col-span-2 lg:col-span-1">
              <div className="space-y-1 min-w-0">
                <label className="text-xs font-semibold text-zinc-800 dark:text-zinc-200 whitespace-nowrap">
                  Date début
                </label>
                <input
                  type="date"
                  value={filters.dateFrom}
                  onChange={(e) => setFilters((f) => ({ ...f, dateFrom: e.target.value }))}
                  className="w-full min-w-0 px-2 py-1.5 rounded-md border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-xs sm:text-[13px] font-mono-tabular font-medium text-zinc-950 dark:text-zinc-100"
                />
              </div>

              <div className="space-y-1 min-w-0">
                <label className="text-xs font-semibold text-zinc-800 dark:text-zinc-200 whitespace-nowrap">
                  Date fin
                </label>
                <input
                  type="date"
                  value={filters.dateTo}
                  onChange={(e) => setFilters((f) => ({ ...f, dateTo: e.target.value }))}
                  className="w-full min-w-0 px-2 py-1.5 rounded-md border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-xs sm:text-[13px] font-mono-tabular font-medium text-zinc-950 dark:text-zinc-100"
                />
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Results table */}
      <div className="rounded-lg bg-white dark:bg-[#161920] border border-zinc-300 dark:border-zinc-700 overflow-hidden">
        <div className="px-5 py-3 border-b border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900/60 flex items-center justify-between text-xs font-semibold text-zinc-800 dark:text-zinc-200">
          <span>
            {loading ? (
              'Recherche en cours...'
            ) : (
              <>
                <strong className="font-mono-tabular text-zinc-950 dark:text-zinc-50">{pagination.total}</strong>{' '}
                résultat{pagination.total > 1 ? 's' : ''}
              </>
            )}
          </span>
        </div>

        {results.length === 0 && !loading ? (
          <div className="p-12 text-center text-sm font-medium text-zinc-700 dark:text-zinc-300">
            Aucun document ne correspond à vos critères de recherche.
          </div>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-zinc-100 dark:bg-zinc-800/80 border-b border-zinc-300 dark:border-zinc-700 text-xs font-bold text-zinc-800 dark:text-zinc-200">
                    <th className="py-3 px-5">Document</th>
                    <th className="py-3 px-3">Type</th>
                    <th className="py-3 px-3">Emplacement</th>
                    <th className="py-3 px-3 text-right">Date</th>
                    <th className="py-3 px-5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-200 dark:divide-zinc-800 text-sm">
                  {results.map((doc) => (
                    <tr
                      key={doc.id}
                      onClick={() => onPreviewDocument(doc)}
                      className="hover:bg-zinc-50 dark:hover:bg-zinc-800/50 transition-colors cursor-pointer"
                    >
                      <td className="py-3.5 px-5 max-w-[340px]">
                        <div className="flex items-center gap-2.5 min-w-0">
                          {doc.format === 'image' ? (
                            <FileImage className="w-4 h-4 shrink-0 text-zinc-600 dark:text-zinc-400" />
                          ) : (
                            <FileText className="w-4 h-4 shrink-0 text-zinc-600 dark:text-zinc-400" />
                          )}
                          <p className="font-semibold text-zinc-950 dark:text-zinc-50 truncate">{doc.title}</p>
                        </div>
                      </td>
                      <td className="py-3.5 px-3 whitespace-nowrap text-[13px] font-bold" style={{ color: doc.documentTypeColor }}>
                        {doc.documentTypeLabel}
                      </td>
                      <td className="py-3.5 px-3 text-[13px] font-medium text-zinc-800 dark:text-zinc-200 max-w-[280px] truncate">
                        {formatBreadcrumbPath(doc)}
                      </td>
                      <td className="py-3.5 px-3 text-right font-mono-tabular text-[13px] font-medium text-zinc-800 dark:text-zinc-200 whitespace-nowrap">
                        {formatDateFr(doc.createdAt)}
                      </td>
                      <td
                        className="py-3.5 px-5 text-right whitespace-nowrap"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <div className="inline-flex items-center gap-1">
                          {canPreview && (
                            <button
                              type="button"
                              onClick={() => onPreviewDocument(doc)}
                              title="Prévisualiser"
                              className="p-1.5 rounded text-zinc-700 dark:text-zinc-200 hover:bg-zinc-200/70 dark:hover:bg-zinc-800 cursor-pointer"
                            >
                              <Eye className="w-4 h-4" />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => onOpenSubCompany(doc.subCompanyId)}
                            title="Ouvrir le dossier"
                            className="p-1.5 rounded text-zinc-700 dark:text-zinc-200 hover:bg-zinc-200/70 dark:hover:bg-zinc-800 cursor-pointer"
                          >
                            <FolderOpen className="w-4 h-4" />
                          </button>
                          {canDownload && (
                            <button
                              type="button"
                              onClick={() => downloadDocument(doc).catch((e) => onToast('error', e?.message))}
                              title="Télécharger"
                              className="p-1.5 rounded text-zinc-700 dark:text-zinc-200 hover:bg-zinc-200/70 dark:hover:bg-zinc-800 cursor-pointer"
                            >
                              <Download className="w-4 h-4" />
                            </button>
                          )}
                        </div>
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
              itemLabel="résultats"
            />
          </>
        )}
      </div>
    </div>
  );
}
