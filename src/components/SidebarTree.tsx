import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Building2,
  Calendar,
  ChevronDown,
  ChevronRight,
  Folder,
  FolderDown,
  FolderOpen,
  History,
  Layers,
  LayoutDashboard,
  Loader2,
  MapPin,
  Palette,
  Plus,
  Search,
  Settings,
  ShieldCheck,
  Stethoscope,
  Trash,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import type { BrandSettings, GedClassification, GedSite, MonthNode, UserProfile, YearNode } from '../types/ged.ts';
import {
  canAccessAdminAudit,
  canAccessAdminPanel,
  canAccessAdminStructure,
  canAccessAdminUsers,
  hasSubPermission,
} from '../lib/permissions.ts';
import { BrandMark } from './BrandMark.tsx';

export type ActiveNavView =
  | { kind: 'dashboard' }
  | { kind: 'search' }
  | { kind: 'catalog_assurances' }
  | { kind: 'catalog_centres' }
  | { kind: 'trash' }
  | { kind: 'admin_users' }
  | { kind: 'admin_brand' }
  | { kind: 'admin_audit' }
  | { kind: 'super_admin_users' }
  | { kind: 'super_admin_brand' }
  | { kind: 'explorer'; level: 'site' | 'root' | 'year' | 'month' | 'company' | 'sub_company'; id?: string };

function normalizeSearchText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

function getRecentMonthsForYear(year: YearNode): MonthNode[] {
  const sortedAsc = [...year.months].sort((a, b) => a.monthNumber - b.monthNumber);
  if (sortedAsc.length <= 2) return sortedAsc;

  const now = new Date();
  const currentYear = now.getFullYear();
  const currentMonth = now.getMonth() + 1;
  const parsedYear = Number.parseInt(year.label, 10);

  if (!Number.isNaN(parsedYear) && parsedYear === currentYear) {
    const upToNow = sortedAsc.filter((m) => m.monthNumber <= currentMonth);
    if (upToNow.length >= 2) return upToNow.slice(-2);
    return sortedAsc.slice(0, 2);
  }

  if (!Number.isNaN(parsedYear) && parsedYear > currentYear) {
    return sortedAsc.slice(0, 2);
  }

  return sortedAsc.slice(-2);
}

interface SidebarTreeProps {
  brand: BrandSettings;
  user: UserProfile;
  sites: GedSite[];
  classifications: GedClassification[];
  trashCount: number;
  activeView: ActiveNavView;
  mobileOpen: boolean;
  onCloseMobile: () => void;
  onNavigate: (view: ActiveNavView) => void;
  onQuickCreateSite: () => void;
  onQuickCreateYear: (classificationId: string, classificationName: string) => void;
  onQuickCreateClassification: (siteId?: string, siteName?: string) => void;
  canExportZip: boolean;
  exportingZip: boolean;
  onExportZip: () => void;
}

export function SidebarTree({
  brand,
  user,
  sites,
  classifications,
  trashCount,
  activeView,
  mobileOpen,
  onCloseMobile,
  onNavigate,
  onQuickCreateSite,
  onQuickCreateYear,
  onQuickCreateClassification,
  canExportZip,
  exportingZip,
  onExportZip,
}: SidebarTreeProps) {
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [adminMenuOpen, setAdminMenuOpen] = useState(false);
  const [treeSearchOpen, setTreeSearchOpen] = useState(false);
  const [treeSearchQuery, setTreeSearchQuery] = useState('');
  const adminMenuRef = useRef<HTMLDivElement | null>(null);
  const treeSearchInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (sites.length === 0) return;
    setExpanded((prev) => {
      if (Object.keys(prev).length > 0) return prev;
      const next: Record<string, boolean> = {};
      const firstSite = sites[0];
      if (firstSite) {
        next[firstSite.id] = true;
        const firstCls = firstSite.classifications[0];
        if (firstCls) {
          next[firstCls.id] = true;
          const firstYear = firstCls.years[0];
          if (firstYear) {
            next[firstYear.id] = true;
            const recentMonths = getRecentMonthsForYear(firstYear);
            const defaultMonth = recentMonths[recentMonths.length - 1];
            if (defaultMonth) {
              next[defaultMonth.id] = true;
              if (firstCls.type !== 'centre' && defaultMonth.companies[0]) {
                next[defaultMonth.companies[0].id] = true;
              }
            }
          }
        }
      }
      return next;
    });
  }, [sites]);

  // Dismiss bottom-left admin settings popover on outside click or Escape
  useEffect(() => {
    if (!adminMenuOpen) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (adminMenuRef.current && !adminMenuRef.current.contains(e.target as Node)) {
        setAdminMenuOpen(false);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setAdminMenuOpen(false);
    };
    document.addEventListener('mousedown', handlePointerDown);
    window.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      window.removeEventListener('keydown', handleKey);
    };
  }, [adminMenuOpen]);

  const toggleExpand = (id: string) => {
    setExpanded((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const handleSelect = (view: ActiveNavView) => {
    setAdminMenuOpen(false);
    onNavigate(view);
    onCloseMobile();
  };

  const isSelected = (kind: ActiveNavView['kind'], level?: string, id?: string) => {
    if (activeView.kind !== kind) return false;
    if (kind === 'explorer' && activeView.kind === 'explorer') {
      return activeView.level === level && activeView.id === id;
    }
    return true;
  };

  useEffect(() => {
    if (treeSearchOpen) {
      treeSearchInputRef.current?.focus();
    }
  }, [treeSearchOpen]);

  const normalizedTreeQuery = useMemo(() => normalizeSearchText(treeSearchQuery.trim()), [treeSearchQuery]);
  const isFilteringTree = normalizedTreeQuery.length > 0;

  const filteredSites = useMemo<GedSite[]>(() => {
    if (!isFilteringTree) return sites;
    const matches = (value: string) => normalizeSearchText(value).includes(normalizedTreeQuery);

    const filterClassifications = (list: GedClassification[]): GedClassification[] => {
      const next: GedClassification[] = [];
      for (const cls of list) {
        if (matches(cls.name)) {
          next.push(cls);
          continue;
        }
        const matchedYears = cls.years
          .map((year) => {
            if (matches(year.label)) return year;
            const matchedMonths = year.months
              .map((month) => {
                if (matches(month.label)) return month;
                const matchedCompanies = month.companies
                  .map((company) => {
                    if (cls.type !== 'centre' && matches(company.name)) {
                      return company;
                    }
                    const matchedSubs = company.subCompanies.filter((sc) => matches(sc.name));
                    if (matchedSubs.length === 0) return null;
                    return { ...company, subCompanies: matchedSubs };
                  })
                  .filter((c): c is NonNullable<typeof c> => c !== null);
                if (matchedCompanies.length === 0) return null;
                return { ...month, companies: matchedCompanies };
              })
              .filter((m): m is NonNullable<typeof m> => m !== null);
            if (matchedMonths.length === 0) return null;
            return { ...year, months: matchedMonths };
          })
          .filter((y): y is NonNullable<typeof y> => y !== null);

        if (matchedYears.length > 0) {
          next.push({ ...cls, years: matchedYears });
        }
      }
      return next;
    };

    const nextSites: GedSite[] = [];
    for (const site of sites) {
      if (matches(site.name)) {
        nextSites.push(site);
        continue;
      }
      const matchedClassifications = filterClassifications(site.classifications);
      if (matchedClassifications.length > 0) {
        nextSites.push({ ...site, classifications: matchedClassifications });
      }
    }
    return nextSites;
  }, [sites, isFilteringTree, normalizedTreeQuery]);

  const canCreateSite = hasSubPermission(user, 'manageSites', 'siteCreate') && (user.isAdmin || user.scopeMode === 'all');
  const canViewCatalog = hasSubPermission(user, 'manageCatalog', 'catalogView');
  const canCreateClassificationInSite = (siteId: string) =>
    hasSubPermission(user, 'manageClassifications', 'classificationCreate') &&
    (user.isAdmin || user.scopeMode === 'all' || (user.allowedSiteIds || []).includes(siteId));
  const canCreateYearInClassification = (siteId: string, clsId: string) =>
    hasSubPermission(user, 'managePeriods', 'periodCreate') &&
    (user.isAdmin ||
      user.scopeMode === 'all' ||
      (user.allowedSiteIds || []).includes(siteId) ||
      (user.allowedClassificationIds || []).includes(clsId));
  const canSeeAdminPanel = canAccessAdminPanel(user);
  const canSeeAdminUsers = canAccessAdminUsers(user);
  const canSeeAdminStructure = canAccessAdminStructure(user);
  const canSeeAdminAudit = canAccessAdminAudit(user);
  const adminActive =
    activeView.kind === 'admin_users' ||
    activeView.kind === 'admin_brand' ||
    activeView.kind === 'admin_audit';

  const iconNavBtnClass = (active: boolean) =>
    `relative h-9 w-9 inline-flex items-center justify-center rounded-md transition-colors cursor-pointer shrink-0 ${
      active
        ? 'bg-brand-soft text-brand'
        : 'text-zinc-700 dark:text-zinc-300 hover:bg-zinc-200/80 dark:hover:bg-zinc-800 hover:text-zinc-950 dark:hover:text-white'
    }`;

  const content = (
    <div className="flex flex-col h-full bg-[#F7F8FA] dark:bg-[#14171D] border-r border-zinc-300 dark:border-zinc-800">
      {/* Brand header */}
      <div className="h-16 px-4 flex items-center justify-between border-b border-zinc-300 dark:border-zinc-800 bg-white dark:bg-[#161920] shrink-0">
        <button
          type="button"
          onClick={() => handleSelect({ kind: 'dashboard' })}
          className="min-w-0 text-left cursor-pointer"
        >
          <BrandMark brand={brand} size="md" />
        </button>
        <button
          type="button"
          onClick={onCloseMobile}
          aria-label="Fermer le menu"
          className="lg:hidden p-1.5 rounded-md text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      {/* Compact single-row primary icon navigation */}
      <div className="px-3 py-2.5 border-b border-zinc-300/80 dark:border-zinc-800 shrink-0">
        <nav className="flex items-center gap-1.5" aria-label="Navigation principale">
          <button
            type="button"
            onClick={() => handleSelect({ kind: 'dashboard' })}
            title="Tableau de bord"
            aria-label="Tableau de bord"
            className={iconNavBtnClass(isSelected('dashboard'))}
          >
            <LayoutDashboard className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={() => handleSelect({ kind: 'search' })}
            title="Recherche avancée"
            aria-label="Recherche avancée"
            className={iconNavBtnClass(isSelected('search'))}
          >
            <Search className="w-4 h-4" />
          </button>

          {canViewCatalog && (
            <>
              <button
                type="button"
                onClick={() => handleSelect({ kind: 'catalog_assurances' })}
                title="Assurances"
                aria-label="Assurances"
                className={iconNavBtnClass(isSelected('catalog_assurances'))}
              >
                <ShieldCheck className="w-4 h-4" />
              </button>

              <button
                type="button"
                onClick={() => handleSelect({ kind: 'catalog_centres' })}
                title="Centres"
                aria-label="Centres"
                className={iconNavBtnClass(isSelected('catalog_centres'))}
              >
                <Stethoscope className="w-4 h-4" />
              </button>
            </>
          )}
        </nav>
      </div>

      {/* Scrollable multi-classeur hierarchy tree (scrollbar visually hidden) */}
      <div className="flex-1 overflow-y-auto no-scrollbar px-3 py-3 space-y-3">
        <div className="space-y-2">
          <div className="px-2 flex items-center justify-between gap-1.5">
            <div className="flex items-center gap-1.5 min-w-0">
              <button
                type="button"
                onClick={() => {
                  setTreeSearchOpen((open) => {
                    if (open) setTreeSearchQuery('');
                    return !open;
                  });
                }}
                title="Rechercher dans les sites et classeurs"
                aria-label="Rechercher dans les sites et classeurs"
                aria-expanded={treeSearchOpen}
                className={`p-1 rounded transition-colors cursor-pointer shrink-0 ${
                  treeSearchOpen || isFilteringTree
                    ? 'bg-brand-soft text-brand'
                    : 'text-zinc-700 dark:text-zinc-300 hover:bg-zinc-200 dark:hover:bg-zinc-800'
                }`}
              >
                <Search className="w-3.5 h-3.5" />
              </button>
              <span className="text-base font-extrabold text-zinc-900 dark:text-zinc-100 truncate">
                BIBLIOTHEQUE
              </span>
            </div>
            <div className="flex items-center gap-0.5 shrink-0">
              {canExportZip && (
                <button
                  type="button"
                  onClick={onExportZip}
                  disabled={exportingZip}
                  title="Exporter l’arborescence complète en ZIP"
                  aria-label="Exporter l’arborescence complète en ZIP"
                  className="p-1 rounded hover:bg-zinc-200 dark:hover:bg-zinc-800 text-zinc-700 dark:text-zinc-300 cursor-pointer disabled:opacity-50 disabled:cursor-wait shrink-0"
                >
                  {exportingZip ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <FolderDown className="w-3.5 h-3.5" />
                  )}
                </button>
              )}
              {canCreateSite && (
                <button
                  type="button"
                  onClick={onQuickCreateSite}
                  title="Nouveau site"
                  aria-label="Nouveau site"
                  className="p-1 rounded hover:bg-zinc-200 dark:hover:bg-zinc-800 text-zinc-700 dark:text-zinc-300 cursor-pointer shrink-0"
                >
                  <Plus className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>

          {treeSearchOpen && (
            <div className="px-1.5">
              <div className="relative">
                <input
                  ref={treeSearchInputRef}
                  type="text"
                  value={treeSearchQuery}
                  onChange={(e) => setTreeSearchQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') {
                      setTreeSearchQuery('');
                      setTreeSearchOpen(false);
                    }
                  }}
                  placeholder="Filtrer les sites et classeurs..."
                  aria-label="Filtrer les sites et classeurs"
                  className="w-full pl-2.5 pr-7 py-1.5 rounded-md border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-xs font-medium text-zinc-950 dark:text-zinc-50 placeholder:text-zinc-500 dark:placeholder:text-zinc-400 focus:outline-none focus:border-zinc-900 dark:focus:border-zinc-300"
                />
                <button
                  type="button"
                  onClick={() => {
                    if (treeSearchQuery) {
                      setTreeSearchQuery('');
                      treeSearchInputRef.current?.focus();
                    } else {
                      setTreeSearchOpen(false);
                    }
                  }}
                  aria-label="Effacer le filtre"
                  className="absolute right-1.5 top-1/2 -translate-y-1/2 p-0.5 text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )}
        </div>

        {sites.length === 0 ? (
          <div className="px-2.5 py-4 space-y-2.5 text-xs font-medium text-zinc-600 dark:text-zinc-400">
            <p>
              {canCreateSite
                ? 'Aucun site configuré pour le moment.'
                : 'Aucun dossier accessible dans votre périmètre.'}
            </p>
            {canCreateSite && (
              <button
                type="button"
                onClick={onQuickCreateSite}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold text-white bg-brand cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Créer un site</span>
              </button>
            )}
          </div>
        ) : filteredSites.length === 0 ? (
          <div className="px-2.5 py-4 text-xs font-medium text-zinc-600 dark:text-zinc-400">
            Aucun résultat dans les sites et classeurs.
          </div>
        ) : (
          <div className="space-y-2.5 text-sm">
            {filteredSites.map((site) => {
              const siteOpen = isFilteringTree || Boolean(expanded[site.id]);
              const siteActive = isSelected('explorer', 'site', site.id);

              return (
                <div key={site.id} className="space-y-1">
                  <div
                    className={`flex items-center gap-1 px-1.5 py-1.5 rounded-md transition-colors ${
                      siteActive
                        ? 'bg-brand-soft text-brand font-bold'
                        : 'text-zinc-950 dark:text-zinc-50 font-bold hover:bg-zinc-200/70 dark:hover:bg-zinc-800'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => toggleExpand(site.id)}
                      aria-label={`Déplier ${site.name}`}
                      className="p-0.5 text-zinc-600 dark:text-zinc-400 hover:text-zinc-950 dark:hover:text-white cursor-pointer"
                    >
                      {siteOpen ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setExpanded((p) => ({ ...p, [site.id]: true }));
                        handleSelect({ kind: 'explorer', level: 'site', id: site.id });
                      }}
                      className="flex-1 flex items-center gap-2 min-w-0 text-left cursor-pointer"
                    >
                      <MapPin className="w-3.5 h-3.5 shrink-0 text-brand" />
                      <span className="truncate text-[14px] tracking-tight">{site.name}</span>
                    </button>
                    {canCreateClassificationInSite(site.id) && (
                      <button
                        type="button"
                        onClick={() => {
                          setExpanded((p) => ({ ...p, [site.id]: true }));
                          onQuickCreateClassification(site.id, site.name);
                        }}
                        title={`Nouveau classeur dans ${site.name}`}
                        aria-label={`Nouveau classeur dans ${site.name}`}
                        className="p-1 rounded text-zinc-600 dark:text-zinc-400 hover:bg-zinc-200 dark:hover:bg-zinc-700 hover:text-zinc-950 dark:hover:text-white cursor-pointer shrink-0"
                      >
                        <Plus className="w-3 h-3" />
                      </button>
                    )}
                  </div>

                  {siteOpen && (
                    <div className="ml-2.5 pl-2 border-l border-zinc-300 dark:border-zinc-700 space-y-1.5">
                      {site.classifications.length === 0 ? (
                        <div className="px-2 py-1.5 text-xs font-medium text-zinc-600 dark:text-zinc-400">
                          Aucun classeur
                        </div>
                      ) : (
                        site.classifications.map((cls) => {
                          const clsOpen = isFilteringTree || Boolean(expanded[cls.id]);
                          const clsActive =
                            activeView.kind === 'explorer' &&
                            activeView.level === 'root' &&
                            (activeView.id === cls.id || (!activeView.id && cls.id === classifications[0]?.id));
                          const visibleYears = isFilteringTree
                            ? cls.years
                            : [...cls.years]
                                .sort((a, b) => b.label.localeCompare(a.label, undefined, { numeric: true }))
                                .slice(0, 2);

                          return (
                            <div key={cls.id} className="space-y-0.5">
                              <div
                                className={`flex items-center gap-1 px-1.5 py-1.5 rounded-md transition-colors ${
                                  clsActive
                                    ? 'bg-brand-soft text-brand font-bold'
                                    : 'text-zinc-950 dark:text-zinc-50 font-bold hover:bg-zinc-200/70 dark:hover:bg-zinc-800'
                                }`}
                              >
                                <button
                                  type="button"
                                  onClick={() => toggleExpand(cls.id)}
                                  aria-label={`Déplier ${cls.name}`}
                                  className="p-0.5 text-zinc-600 dark:text-zinc-400 hover:text-zinc-950 dark:hover:text-white cursor-pointer"
                                >
                                  {clsOpen ? (
                                    <ChevronDown className="w-3.5 h-3.5" />
                                  ) : (
                                    <ChevronRight className="w-3.5 h-3.5" />
                                  )}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setExpanded((p) => ({ ...p, [cls.id]: true }));
                                    handleSelect({ kind: 'explorer', level: 'root', id: cls.id });
                                  }}
                                  className="flex-1 flex items-center gap-2 min-w-0 text-left cursor-pointer"
                                >
                                  <Layers className="w-3.5 h-3.5 shrink-0 text-brand" />
                                  <span className="truncate text-[14px]">{cls.name}</span>
                                </button>
                                {canCreateYearInClassification(site.id, cls.id) && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setExpanded((p) => ({ ...p, [cls.id]: true }));
                                      onQuickCreateYear(cls.id, cls.name);
                                    }}
                                    title={`Nouvelle année dans ${cls.name}`}
                                    aria-label={`Nouvelle année dans ${cls.name}`}
                                    className="p-1 rounded text-zinc-600 dark:text-zinc-400 hover:bg-zinc-200 dark:hover:bg-zinc-700 hover:text-zinc-950 dark:hover:text-white cursor-pointer shrink-0"
                                  >
                                    <Plus className="w-3 h-3" />
                                  </button>
                                )}
                              </div>

                              {clsOpen && (
                                <div className="ml-3 pl-2 border-l border-zinc-300 dark:border-zinc-700 space-y-0.5">
                                  {visibleYears.length === 0 ? (
                                    <div className="px-2 py-1.5 text-xs font-medium text-zinc-600 dark:text-zinc-400">
                                      Aucune année
                                    </div>
                      ) : (
                        visibleYears.map((year) => {
                          const yearOpen = isFilteringTree || Boolean(expanded[year.id]);
                          const yearActive = isSelected('explorer', 'year', year.id);
                          return (
                            <div key={year.id}>
                              <div
                                className={`flex items-center gap-1 px-2 py-1.5 rounded-md transition-colors ${
                                  yearActive
                                    ? 'bg-brand-soft text-brand font-bold'
                                    : 'text-zinc-900 dark:text-zinc-100 font-semibold hover:bg-zinc-200/70 dark:hover:bg-zinc-800'
                                }`}
                              >
                                <button
                                  type="button"
                                  onClick={() => toggleExpand(year.id)}
                                  aria-label={`Déplier l'année ${year.label}`}
                                  className="p-0.5 text-zinc-600 dark:text-zinc-400 hover:text-zinc-950 dark:hover:text-white cursor-pointer"
                                >
                                  {yearOpen ? (
                                    <ChevronDown className="w-3.5 h-3.5" />
                                  ) : (
                                    <ChevronRight className="w-3.5 h-3.5" />
                                  )}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setExpanded((p) => ({ ...p, [year.id]: true }));
                                    handleSelect({ kind: 'explorer', level: 'year', id: year.id });
                                  }}
                                  className="flex-1 flex items-center gap-2 min-w-0 text-left cursor-pointer"
                                >
                                  <Calendar className="w-3.5 h-3.5 shrink-0" />
                                  <span className="truncate font-mono-tabular">{year.label}</span>
                                </button>
                              </div>

                              {yearOpen && (
                                <div className="ml-3.5 pl-2 border-l border-zinc-300 dark:border-zinc-700 mt-0.5 space-y-0.5">
                                  {(isFilteringTree ? year.months : getRecentMonthsForYear(year)).map((month) => {
                                    const monthActive = isSelected('explorer', 'month', month.id);
                                    const monthOpen = isFilteringTree || Boolean(expanded[month.id]);
                                    const monthCentres =
                                      cls.type === 'centre'
                                        ? month.companies.flatMap((c) => c.subCompanies)
                                        : [];

                                    return (
                                      <div key={month.id}>
                                        <div
                                          className={`flex items-center gap-1 px-2 py-1.5 rounded-md transition-colors ${
                                            monthActive
                                              ? 'bg-brand-soft text-brand font-bold'
                                              : 'text-zinc-800 dark:text-zinc-200 font-medium hover:bg-zinc-200/70 dark:hover:bg-zinc-800'
                                          }`}
                                        >
                                          <button
                                            type="button"
                                            onClick={() => toggleExpand(month.id)}
                                            aria-label={`Déplier ${month.label}`}
                                            className="p-0.5 text-zinc-600 dark:text-zinc-400 hover:text-zinc-950 dark:hover:text-white cursor-pointer"
                                          >
                                            {monthOpen ? (
                                              <ChevronDown className="w-3.5 h-3.5" />
                                            ) : (
                                              <ChevronRight className="w-3.5 h-3.5" />
                                            )}
                                          </button>
                                          <button
                                            type="button"
                                            onClick={() => {
                                              setExpanded((p) => ({ ...p, [month.id]: true }));
                                              handleSelect({ kind: 'explorer', level: 'month', id: month.id });
                                            }}
                                            className="flex-1 flex items-center gap-2 min-w-0 text-left cursor-pointer"
                                          >
                                            {monthOpen ? (
                                              <FolderOpen className="w-3.5 h-3.5 shrink-0" />
                                            ) : (
                                              <Folder className="w-3.5 h-3.5 shrink-0" />
                                            )}
                                            <span className="truncate">{month.label}</span>
                                          </button>
                                        </div>

                                        {monthOpen && cls.type === 'centre' && monthCentres.length > 0 && (
                                          <div className="ml-3.5 pl-2 border-l border-zinc-300 dark:border-zinc-700 mt-0.5 space-y-0.5">
                                            {monthCentres.map((sc) => {
                                              const scActive = isSelected('explorer', 'sub_company', sc.id);
                                              return (
                                                <button
                                                  key={sc.id}
                                                  type="button"
                                                  onClick={() =>
                                                    handleSelect({
                                                      kind: 'explorer',
                                                      level: 'sub_company',
                                                      id: sc.id,
                                                    })
                                                  }
                                                  className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-md text-left transition-colors cursor-pointer ${
                                                    scActive
                                                      ? 'bg-brand-soft text-brand font-bold'
                                                      : 'text-zinc-800 dark:text-zinc-300 font-medium hover:bg-zinc-200/70 dark:hover:bg-zinc-800 hover:text-zinc-950 dark:hover:text-white'
                                                  }`}
                                                >
                                                  <span className="truncate text-[13px]">{sc.name}</span>
                                                  <span className="text-xs font-mono-tabular font-semibold text-zinc-600 dark:text-zinc-400 shrink-0">
                                                    {sc.documentCount}
                                                  </span>
                                                </button>
                                              );
                                            })}
                                          </div>
                                        )}

                                        {monthOpen && cls.type !== 'centre' && month.companies.length > 0 && (
                                          <div className="ml-3.5 pl-2 border-l border-zinc-300 dark:border-zinc-700 mt-0.5 space-y-0.5">
                                            {month.companies.map((company) => {
                                              const companyActive = isSelected('explorer', 'company', company.id);
                                              const companyOpen = isFilteringTree || Boolean(expanded[company.id]);
                                              return (
                                                <div key={company.id}>
                                                  <div
                                                    className={`flex items-center gap-1 px-1.5 py-1.5 rounded-md transition-colors ${
                                                      companyActive
                                                        ? 'bg-brand-soft text-brand font-bold'
                                                        : 'text-zinc-800 dark:text-zinc-200 font-medium hover:bg-zinc-200/70 dark:hover:bg-zinc-800'
                                                    }`}
                                                  >
                                                    <button
                                                      type="button"
                                                      onClick={() => toggleExpand(company.id)}
                                                      aria-label={`Déplier ${company.name}`}
                                                      className="p-0.5 text-zinc-600 dark:text-zinc-400 hover:text-zinc-950 dark:hover:text-white cursor-pointer"
                                                    >
                                                      {companyOpen ? (
                                                        <ChevronDown className="w-3.5 h-3.5" />
                                                      ) : (
                                                        <ChevronRight className="w-3.5 h-3.5" />
                                                      )}
                                                    </button>
                                                    <button
                                                      type="button"
                                                      onClick={() => {
                                                        setExpanded((p) => ({ ...p, [company.id]: true }));
                                                        handleSelect({
                                                          kind: 'explorer',
                                                          level: 'company',
                                                          id: company.id,
                                                        });
                                                      }}
                                                      className="flex-1 flex items-center gap-1.5 min-w-0 text-left cursor-pointer"
                                                    >
                                                      <Building2 className="w-3.5 h-3.5 shrink-0" />
                                                      <span className="truncate text-[13px]">{company.name}</span>
                                                    </button>
                                                  </div>

                                                  {companyOpen && company.subCompanies.length > 0 && (
                                                    <div className="ml-3.5 pl-2 border-l border-zinc-300 dark:border-zinc-700 mt-0.5 space-y-0.5">
                                                      {company.subCompanies.map((sc) => {
                                                        const scActive = isSelected('explorer', 'sub_company', sc.id);
                                                        return (
                                                          <button
                                                            key={sc.id}
                                                            type="button"
                                                            onClick={() =>
                                                              handleSelect({
                                                                kind: 'explorer',
                                                                level: 'sub_company',
                                                                id: sc.id,
                                                              })
                                                            }
                                                            className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-md text-left transition-colors cursor-pointer ${
                                                              scActive
                                                                ? 'bg-brand-soft text-brand font-bold'
                                                                : 'text-zinc-800 dark:text-zinc-300 font-medium hover:bg-zinc-200/70 dark:hover:bg-zinc-800 hover:text-zinc-950 dark:hover:text-white'
                                                            }`}
                                                          >
                                                            <span className="truncate text-[13px]">{sc.name}</span>
                                                            <span className="text-xs font-mono-tabular font-semibold text-zinc-600 dark:text-zinc-400 shrink-0">
                                                              {sc.documentCount}
                                                            </span>
                                                          </button>
                                                        );
                                                      })}
                                                    </div>
                                                  )}
                                                </div>
                                              );
                                            })}
                                          </div>
                                        )}
                                      </div>
                                    );
                                  })}
                                </div>
                              )}
                            </div>
                          );
                        })
                      )}
                    </div>
                              )}
                            </div>
                          );
                        })
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Bottom-left compact navigation & Administration Settings */}
      <div
        ref={adminMenuRef}
        className="relative h-14 px-3 border-t border-zinc-300 dark:border-zinc-800 bg-white dark:bg-[#161920] shrink-0 flex items-center justify-between"
      >
        {canSeeAdminPanel ? (
          <>
            <button
              type="button"
              onClick={() => setAdminMenuOpen((open) => !open)}
              title="Administration"
              aria-label="Administration"
              aria-expanded={adminMenuOpen}
              aria-haspopup="menu"
              className={iconNavBtnClass(adminActive || adminMenuOpen)}
            >
              <Settings className="w-4 h-4" />
            </button>

            {adminMenuOpen && (
              <div
                role="menu"
                className="absolute bottom-full left-3 mb-2 w-56 rounded-lg bg-white dark:bg-[#161920] border border-zinc-300 dark:border-zinc-700 shadow-xl py-1.5 z-50"
              >
                <p className="px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                  Administration
                </p>
                {canSeeAdminUsers && (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => handleSelect({ kind: 'admin_users' })}
                    className={`w-full px-3 py-2 text-left text-[13px] flex items-center gap-2.5 cursor-pointer ${
                      isSelected('admin_users')
                        ? 'bg-brand-soft text-brand font-bold'
                        : 'text-zinc-900 dark:text-zinc-100 font-medium hover:bg-zinc-100 dark:hover:bg-zinc-800'
                    }`}
                  >
                    <Users className="w-4 h-4 shrink-0" />
                    <span>Utilisateurs &amp; Droits</span>
                  </button>
                )}
                {canSeeAdminStructure && (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => handleSelect({ kind: 'admin_brand' })}
                    className={`w-full px-3 py-2 text-left text-[13px] flex items-center gap-2.5 cursor-pointer ${
                      isSelected('admin_brand')
                        ? 'bg-brand-soft text-brand font-bold'
                        : 'text-zinc-900 dark:text-zinc-100 font-medium hover:bg-zinc-100 dark:hover:bg-zinc-800'
                    }`}
                  >
                    <Palette className="w-4 h-4 shrink-0" />
                    <span>Personnalisation</span>
                  </button>
                )}
                {canSeeAdminAudit && (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => handleSelect({ kind: 'admin_audit' })}
                    className={`w-full px-3 py-2 text-left text-[13px] flex items-center gap-2.5 cursor-pointer ${
                      isSelected('admin_audit')
                        ? 'bg-brand-soft text-brand font-bold'
                        : 'text-zinc-900 dark:text-zinc-100 font-medium hover:bg-zinc-100 dark:hover:bg-zinc-800'
                    }`}
                  >
                    <History className="w-4 h-4 shrink-0" />
                    <span>Traçabilité</span>
                  </button>
                )}
              </div>
            )}
          </>
        ) : (
          <div />
        )}

        <button
          type="button"
          onClick={() => handleSelect({ kind: 'trash' })}
          title={trashCount > 0 ? `Corbeille (${trashCount})` : 'Corbeille vide'}
          aria-label={trashCount > 0 ? `Corbeille (${trashCount})` : 'Corbeille vide'}
          className={iconNavBtnClass(isSelected('trash'))}
        >
          {trashCount > 0 ? (
            <Trash2 className="w-4 h-4 text-red-600 dark:text-red-400" />
          ) : (
            <Trash className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
          )}
          {trashCount > 0 && (
            <span className="absolute -top-0.5 -right-0.5 min-w-[16px] h-4 px-1 rounded-sm bg-red-600 text-white text-[10px] font-mono-tabular font-bold leading-none inline-flex items-center justify-center">
              {trashCount > 99 ? '99+' : trashCount}
            </span>
          )}
        </button>
      </div>
    </div>
  );

  return (
    <>
      <aside className="hidden lg:block w-[276px] shrink-0 h-screen sticky top-0">{content}</aside>

      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="fixed inset-0 bg-zinc-950/55" onClick={onCloseMobile} aria-hidden="true" />
          <aside className="relative z-10 w-[290px] max-w-[85vw] h-full shadow-xl">{content}</aside>
        </div>
      )}
    </>
  );
}
