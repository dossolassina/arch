import { useCallback, useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  Clipboard,
  Clock,
  Info,
  Menu,
  Moon,
  Power,
  Search,
  Sun,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import type {
  BrandSettings,
  ClassificationType,
  ClipboardState,
  DashboardStats,
  DocumentRecord,
  DocumentTypeItem,
  GedClassification,
  GedSite,
  ToastItem,
  UserProfile,
  YearNode,
} from './types/ged.ts';
import { api, setAuthToken } from './lib/api.ts';
import { exportFullTreeZip } from './lib/documentActions.ts';
import { formatFooterLegalText, getSuggestedNextYear, TRASH_RETENTION_DAYS } from './lib/format.ts';
import { hasSubPermission } from './lib/permissions.ts';
import { applyWhiteLabelTheme } from './lib/theme.ts';
import { LoginView } from './components/LoginView.tsx';
import { SidebarTree, type ActiveNavView } from './components/SidebarTree.tsx';
import { DashboardView } from './components/DashboardView.tsx';
import { ExplorerView } from './components/ExplorerView.tsx';
import { SearchView } from './components/SearchView.tsx';
import { TrashView } from './components/TrashView.tsx';
import { AdminUsersView } from './components/AdminUsersView.tsx';
import { AdminBrandView } from './components/AdminBrandView.tsx';
import { AdminAuditView } from './components/AdminAuditView.tsx';
import { DocumentPreviewModal } from './components/DocumentPreviewModal.tsx';
import { UploadModal } from './components/UploadModal.tsx';
import { CameraScannerModal } from './components/CameraScannerModal.tsx';
import { ScannerModal } from './components/ScannerModal.tsx';
import { ShareModal } from './components/ShareModal.tsx';
import { MoveCopyModal } from './components/MoveCopyModal.tsx';
import { PublicShareView } from './components/PublicShareView.tsx';
import { ClassificationTypeCheckboxes } from './components/ClassificationTypeCheckboxes.tsx';

const DEFAULT_BRAND: BrandSettings = {
  appName: 'Arch',
  logoUrl: null,
  faviconUrl: null,
  primaryColor: '#1D4ED8',
  secondaryColor: '#0F172A',
  themeMode: 'light',
  welcomeMessage:
    'Accédez à votre espace sécurisé de gestion électronique de documents et d’archivage multi-classeurs.',
  footerLegalText: `© ${new Date().getFullYear()} Arch — Gestion Électronique de Documents. Tous droits réservés.`,
};

export default function App() {
  const shareMatch = window.location.pathname.match(/^\/share\/([^/]+)$/);
  if (shareMatch) {
    return <PublicShareView token={decodeURIComponent(shareMatch[1])} />;
  }
  return <ArchApp />;
}

function getUserInitials(fullName: string, username: string): string {
  const parts = fullName
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  if (parts.length === 1 && parts[0].length >= 2) {
    return parts[0].slice(0, 2).toUpperCase();
  }
  return username.slice(0, 2).toUpperCase();
}

function HeaderClock() {
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  const dateStr = new Intl.DateTimeFormat('fr-FR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(now);

  const timeShort = new Intl.DateTimeFormat('fr-FR', {
    hour: '2-digit',
    minute: '2-digit',
  }).format(now);

  const timeFull = new Intl.DateTimeFormat('fr-FR', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).format(now);

  return (
    <div
      className="inline-flex items-center gap-1.5 h-9 px-2.5 rounded-md border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900/70 text-xs font-mono-tabular font-semibold text-zinc-800 dark:text-zinc-200 select-none whitespace-nowrap"
      aria-label={`Date et heure actuelles : ${dateStr} à ${timeFull}`}
      title={`${dateStr} · ${timeFull}`}
    >
      <Clock className="w-3.5 h-3.5 text-zinc-600 dark:text-zinc-400 shrink-0 hidden sm:block" />
      <span>{dateStr}</span>
      <span className="text-zinc-400 dark:text-zinc-500">·</span>
      <span className="sm:hidden">{timeShort}</span>
      <span className="hidden sm:inline">{timeFull}</span>
    </div>
  );
}

function ArchApp() {
  const [brand, setBrand] = useState<BrandSettings>(DEFAULT_BRAND);
  const [localThemeOverride, setLocalThemeOverride] = useState<'light' | 'dark' | null>(null);
  const [documentTypes, setDocumentTypes] = useState<DocumentTypeItem[]>([]);
  const [user, setUser] = useState<UserProfile | null>(null);
  const [booting, setBooting] = useState(true);

  const [sites, setSites] = useState<GedSite[]>([]);
  const [classifications, setClassifications] = useState<GedClassification[]>([]);
  const [tree, setTree] = useState<YearNode[]>([]);
  const [stats, setStats] = useState<DashboardStats | null>(null);
  const [loadingDash, setLoadingDash] = useState(false);
  const [refreshTick, setRefreshTick] = useState(0);

  const [activeView, setActiveView] = useState<ActiveNavView>({ kind: 'dashboard' });
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const userMenuRef = useRef<HTMLDivElement | null>(null);
  const [globalQuery, setGlobalQuery] = useState('');

  // Clipboard & Modals
  const [clipboard, setClipboard] = useState<ClipboardState | null>(null);
  const [previewDoc, setPreviewDoc] = useState<DocumentRecord | null>(null);
  const [shareDoc, setShareDoc] = useState<DocumentRecord | null>(null);
  const [uploadTarget, setUploadTarget] = useState<{
    subCompanyId: string;
    pathLabel: string;
    droppedFiles?: File[];
  } | null>(null);
  const [scannerTarget, setScannerTarget] = useState<{
    subCompanyId: string;
    pathLabel: string;
  } | null>(null);
  const [physicalScannerTarget, setPhysicalScannerTarget] = useState<{
    subCompanyId: string;
    pathLabel: string;
  } | null>(null);
  const [moveCopyDialog, setMoveCopyDialog] = useState<{
    mode: 'copy' | 'move';
    docs: DocumentRecord[];
  } | null>(null);
  const [quickYearTarget, setQuickYearTarget] = useState<{
    classificationId: string;
    classificationName: string;
  } | null>(null);
  const [quickYearInput, setQuickYearInput] = useState(String(new Date().getFullYear() + 1));
  const [quickSiteOpen, setQuickSiteOpen] = useState(false);
  const [quickSiteInput, setQuickSiteInput] = useState('');
  const [quickClassificationOpen, setQuickClassificationOpen] = useState(false);
  const [quickClassificationSiteId, setQuickClassificationSiteId] = useState('');
  const [quickClassificationInput, setQuickClassificationInput] = useState('');
  const [quickClassificationType, setQuickClassificationType] = useState<ClassificationType>('assurance');
  const [pendingTrashDocs, setPendingTrashDocs] = useState<DocumentRecord[] | null>(null);
  const [trashingBusy, setTrashingBusy] = useState(false);
  const [exportingZip, setExportingZip] = useState(false);

  // Toasts
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const addToast = useCallback((type: ToastItem['type'], message: string) => {
    const id = `t_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    setToasts((prev) => [...prev, { id, type, message }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4200);
  }, []);

  // Restore existing authenticated session on boot (e.g. after browser refresh) or load public white-label settings
  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const sessionRes = await api.me();
        if (!active) return;
        setUser(sessionRes.user);
        setBrand(sessionRes.brand);
        setDocumentTypes(sessionRes.documentTypes);
        applyWhiteLabelTheme(sessionRes.brand, null);
      } catch {
        setAuthToken(null);
        try {
          const publicRes = await api.getPublicBrand();
          if (!active) return;
          setBrand(publicRes.brand);
          setDocumentTypes(publicRes.documentTypes);
          applyWhiteLabelTheme(publicRes.brand, null);
        } catch {
          // ignore boot fallback error
        }
      } finally {
        if (active) setBooting(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  // Keep white-label theme synchronized
  useEffect(() => {
    applyWhiteLabelTheme(brand, localThemeOverride);
  }, [brand, localThemeOverride]);

  const refreshWorkspace = useCallback(async () => {
    setLoadingDash(true);
    try {
      const [treeRes, dashRes, publicRes] = await Promise.all([
        api.getTree(),
        api.getDashboard(),
        api.getPublicBrand(),
      ]);
      setSites(treeRes.sites || []);
      setClassifications(treeRes.classifications || []);
      setTree(treeRes.tree);
      setStats(dashRes);
      if (publicRes?.documentTypes) {
        setDocumentTypes(publicRes.documentTypes);
      }
      setRefreshTick((t) => t + 1);
    } catch (err: any) {
      addToast('error', err?.message || 'Erreur lors de l’actualisation des données.');
    } finally {
      setLoadingDash(false);
    }
  }, [addToast]);

  const handleLogin = async (username: string, password: string) => {
    const res = await api.login(username, password);
    setAuthToken(res.token);
    setUser(res.user);
    setBrand(res.brand);
    setDocumentTypes(res.documentTypes);
    setLocalThemeOverride(null);
    setActiveView({ kind: 'dashboard' });
    addToast('success', `Bienvenue, ${res.user.fullName}.`);
  };

  useEffect(() => {
    if (user) {
      refreshWorkspace();
    }
  }, [user, refreshWorkspace]);

  // Close compact user menu on outside click or Escape
  useEffect(() => {
    if (!userMenuOpen) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (userMenuRef.current && !userMenuRef.current.contains(e.target as Node)) {
        setUserMenuOpen(false);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setUserMenuOpen(false);
    };
    document.addEventListener('mousedown', handlePointerDown);
    window.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      window.removeEventListener('keydown', handleKey);
    };
  }, [userMenuOpen]);

  const handleLogout = async () => {
    setUserMenuOpen(false);
    try {
      await api.logout();
    } catch {
      // ignore
    }
    setAuthToken(null);
    setUser(null);
    setClipboard(null);
    setPreviewDoc(null);
    setSites([]);
    setClassifications([]);
    setTree([]);
    setStats(null);
    addToast('info', 'Vous avez été déconnecté.');
  };

  const handlePasteHere = async (targetSubCompanyId: string) => {
    if (!clipboard) return;
    try {
      const res = await api.clipboardAction(
        clipboard.mode,
        clipboard.documents.map((d) => d.id),
        targetSubCompanyId
      );
      addToast(
        'success',
        clipboard.mode === 'copy'
          ? `${res.affected} document(s) copié(s) dans ce groupe.`
          : `${res.affected} document(s) déplacé(s) avec succès.`
      );
      if (clipboard.mode === 'move') setClipboard(null);
      await refreshWorkspace();
    } catch (err: any) {
      addToast('error', err?.message || 'Impossible de coller les documents ici.');
    }
  };

  const handleTrashDocs = async (docs: DocumentRecord[]) => {
    if (docs.length === 0) return;
    setPendingTrashDocs(docs);
  };

  const handleConfirmTrashDocs = async () => {
    if (!pendingTrashDocs || pendingTrashDocs.length === 0) return;
    setTrashingBusy(true);
    try {
      const res = await api.trashDocuments(pendingTrashDocs.map((d) => d.id));
      const days = res.retentionDays || TRASH_RETENTION_DAYS;
      addToast(
        'info',
        `${res.count} document${res.count > 1 ? 's envoyés' : ' envoyé'} à la corbeille (conservé${res.count > 1 ? 's' : ''} ${days} jours avant suppression définitive).`
      );
      if (previewDoc && pendingTrashDocs.some((d) => d.id === previewDoc.id)) {
        setPreviewDoc(null);
      }
      setPendingTrashDocs(null);
      await refreshWorkspace();
    } catch (err: any) {
      addToast('error', err?.message || 'Suppression impossible.');
    } finally {
      setTrashingBusy(false);
    }
  };

  const handleCreateQuickYear = async () => {
    if (!quickYearTarget) return;
    try {
      const res = await api.createYear(quickYearInput.trim(), quickYearTarget.classificationId);
      setQuickYearTarget(null);
      addToast('success', `Année ${res.label} créée avec ses 12 mois.`);
      await refreshWorkspace();
      setActiveView({ kind: 'explorer', level: 'year', id: res.id });
    } catch (err: any) {
      addToast('error', err?.message || 'Création impossible.');
    }
  };

  const handleCreateQuickSite = async () => {
    const trimmed = quickSiteInput.trim();
    if (trimmed.length < 2) {
      addToast('error', 'Veuillez saisir au moins 2 caractères.');
      return;
    }
    try {
      const res = await api.createSite(trimmed);
      setQuickSiteOpen(false);
      setQuickSiteInput('');
      addToast('success', `Site « ${res.site.name} » créé.`);
      await refreshWorkspace();
      setActiveView({ kind: 'explorer', level: 'site', id: res.site.id });
    } catch (err: any) {
      addToast('error', err?.message || 'Création impossible.');
    }
  };

  const openQuickCreateClassification = useCallback(
    (siteId?: string) => {
      setQuickClassificationInput('');
      setQuickClassificationType('assurance');
      setQuickClassificationSiteId(siteId || sites[0]?.id || '');
      setQuickClassificationOpen(true);
    },
    [sites]
  );

  const handleCreateQuickClassification = async () => {
    const trimmed = quickClassificationInput.trim();
    if (trimmed.length < 2) {
      addToast('error', 'Veuillez saisir au moins 2 caractères.');
      return;
    }
    try {
      const targetSiteId = quickClassificationSiteId || sites[0]?.id || undefined;
      const res = await api.createClassification(trimmed, quickClassificationType, targetSiteId);
      setQuickClassificationOpen(false);
      setQuickClassificationInput('');
      setQuickClassificationType('assurance');
      addToast('success', `Classeur « ${res.classification.name} » créé.`);
      await refreshWorkspace();
      setActiveView({ kind: 'explorer', level: 'root', id: res.classification.id });
    } catch (err: any) {
      addToast('error', err?.message || 'Création impossible.');
    }
  };

  const handleExportZip = useCallback(async () => {
    if (exportingZip) return;
    setExportingZip(true);
    addToast('info', 'Préparation de l’archive ZIP complète...');
    try {
      const filename = await exportFullTreeZip();
      addToast('success', `Archive « ${filename} » téléchargée avec succès.`);
    } catch (err: any) {
      addToast('error', err?.message || 'Impossible d’exporter l’arborescence en ZIP.');
    } finally {
      setExportingZip(false);
    }
  }, [exportingZip, addToast]);

  const effectiveThemeMode = localThemeOverride ?? brand.themeMode;

  if (booting) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#F2F3F5] dark:bg-[#101216] text-sm font-medium text-zinc-700 dark:text-zinc-300">
        Chargement d’Arch...
      </div>
    );
  }

  if (!user) {
    return (
      <>
        <LoginView brand={brand} onLogin={handleLogin} />
        <ToastStack toasts={toasts} onDismiss={(id) => setToasts((p) => p.filter((t) => t.id !== id))} />
      </>
    );
  }

  const isSuperAdmin = user.username === 'administrateur' || user.roleLabel === 'Super Administrateur';
  const canExportZip = isSuperAdmin;
  const openPreviewDocument = (doc: DocumentRecord) => {
    if (!hasSubPermission(user, 'read', 'readPreview')) {
      addToast('error', 'Action non autorisée : votre compte ne dispose pas du droit de prévisualisation.');
      return;
    }
    setPreviewDoc(doc);
  };

  return (
    <div className="min-h-screen flex bg-[#F2F3F5] dark:bg-[#101216] text-zinc-950 dark:text-zinc-50">
      {/* Sidebar Tree (Sticky desktop + Mobile Drawer) */}
      <SidebarTree
        brand={brand}
        user={user}
        sites={sites}
        classifications={classifications}
        trashCount={stats?.trashCount ?? 0}
        activeView={activeView}
        mobileOpen={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
        onNavigate={(v) => setActiveView(v)}
        onQuickCreateSite={() => {
          setQuickSiteInput('');
          setQuickSiteOpen(true);
        }}
        onQuickCreateYear={(classificationId, classificationName) => {
          const targetCls = classifications.find((c) => c.id === classificationId);
          setQuickYearInput(getSuggestedNextYear(targetCls?.years || []));
          setQuickYearTarget({ classificationId, classificationName });
        }}
        onQuickCreateClassification={(siteId) => openQuickCreateClassification(siteId)}
        canExportZip={canExportZip}
        exportingZip={exportingZip}
        onExportZip={handleExportZip}
      />

      {/* Right Main Column */}
      <div className="flex-1 min-w-0 flex flex-col min-h-screen">
        {/* Global Top Header */}
        <header className="sticky top-0 z-30 h-16 px-4 sm:px-6 bg-white dark:bg-[#161920] border-b border-zinc-300 dark:border-zinc-800 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 flex-1 min-w-0 max-w-xl">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Ouvrir le menu"
              className="lg:hidden p-2 rounded-md text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer shrink-0"
            >
              <Menu className="w-5 h-5" />
            </button>

            {/* Real-time Global Search */}
            <div className="relative flex-1 min-w-0">
              <Search className="w-4 h-4 text-zinc-600 dark:text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={globalQuery}
                onChange={(e) => {
                  const val = e.target.value;
                  setGlobalQuery(val);
                  if (val.trim().length > 0 && activeView.kind !== 'search') {
                    setActiveView({ kind: 'search' });
                  }
                }}
                placeholder="Rechercher un document, une note, une entreprise..."
                aria-label="Recherche globale"
                className="w-full pl-9 pr-3 py-2 rounded-md border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-950 text-sm font-medium text-zinc-950 dark:text-zinc-50 placeholder:text-zinc-500 dark:placeholder:text-zinc-400 focus:outline-none focus:border-zinc-900 dark:focus:border-zinc-300 transition-colors"
              />
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {clipboard && (
              <div className="hidden md:flex items-center gap-2 px-3 py-1.5 rounded-md bg-brand-soft text-brand text-xs font-bold">
                <Clipboard className="w-3.5 h-3.5 shrink-0" />
                <span className="whitespace-nowrap font-mono-tabular">
                  {clipboard.documents.length} {clipboard.mode === 'copy' ? 'copié(s)' : 'coupé(s)'}
                </span>
                <button
                  type="button"
                  onClick={() => setClipboard(null)}
                  aria-label="Vider le presse-papiers"
                  className="hover:opacity-70 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            <HeaderClock />

            <button
              type="button"
              onClick={() => setLocalThemeOverride(effectiveThemeMode === 'dark' ? 'light' : 'dark')}
              aria-label="Basculer le mode clair/sombre"
              title={effectiveThemeMode === 'dark' ? 'Passer en mode clair' : 'Passer en mode sombre'}
              className="h-9 w-9 inline-flex items-center justify-center rounded-md border border-zinc-300 dark:border-zinc-700 text-zinc-800 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
            >
              {effectiveThemeMode === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>

            <div className="relative" ref={userMenuRef}>
              <button
                type="button"
                onClick={() => setUserMenuOpen((open) => !open)}
                title={`${user.fullName} (${user.roleLabel})`}
                aria-label={`Compte connecté : ${user.fullName}`}
                aria-expanded={userMenuOpen}
                aria-haspopup="menu"
                className="h-9 w-9 inline-flex items-center justify-center rounded-md bg-brand text-white text-xs font-bold tracking-wide hover:opacity-90 transition-opacity cursor-pointer select-none"
              >
                {getUserInitials(user.fullName, user.username)}
              </button>

              {userMenuOpen && (
                <div
                  role="menu"
                  className="absolute right-0 mt-2 w-60 rounded-lg bg-white dark:bg-[#161920] border border-zinc-300 dark:border-zinc-700 shadow-xl px-3 py-2.5 z-50"
                >
                  <div className="flex items-center justify-between gap-2.5">
                    <div className="min-w-0">
                      <p className="text-sm font-bold text-zinc-950 dark:text-zinc-50 truncate">{user.fullName}</p>
                      <p className="text-xs font-medium text-zinc-600 dark:text-zinc-400 truncate mt-0.5">
                        {user.roleLabel} · @{user.username}
                      </p>
                    </div>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={handleLogout}
                      title="Déconnexion"
                      aria-label="Se déconnecter"
                      className="h-9 w-9 shrink-0 inline-flex items-center justify-center rounded-md text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer"
                    >
                      <Power className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </header>

        {/* Mobile clipboard banner */}
        {clipboard && (
          <div className="md:hidden px-4 py-2 bg-brand-soft text-brand text-xs font-semibold flex items-center justify-between border-b border-zinc-300 dark:border-zinc-800">
            <span>
              Presse-papiers : {clipboard.documents.length} document(s) {clipboard.mode === 'copy' ? 'copié(s)' : 'coupé(s)'}
            </span>
            <button type="button" onClick={() => setClipboard(null)} className="underline cursor-pointer">
              Effacer
            </button>
          </div>
        )}

        {/* Active Page Viewport */}
        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-[1440px] w-full mx-auto">
          {activeView.kind === 'dashboard' && (
            <DashboardView
              stats={stats}
              loading={loadingDash}
              tree={tree}
              refreshTick={refreshTick}
              brand={brand}
              onOpenSite={(siteId) => setActiveView({ kind: 'explorer', level: 'site', id: siteId })}
              onOpenSubCompany={(subId) => setActiveView({ kind: 'explorer', level: 'sub_company', id: subId })}
              onPreviewDocument={openPreviewDocument}
              onOpenTrash={() => setActiveView({ kind: 'trash' })}
              onOpenExplorerRoot={() => setActiveView({ kind: 'explorer', level: 'root' })}
            />
          )}

          {activeView.kind === 'explorer' && (
            <ExplorerView
              sites={sites}
              classifications={classifications}
              tree={tree}
              level={activeView.level}
              nodeId={activeView.id}
              user={user}
              documentTypes={documentTypes}
              clipboard={clipboard}
              refreshTick={refreshTick}
              onNavigateLevel={(lvl, id) => setActiveView({ kind: 'explorer', level: lvl, id })}
              onQuickCreateClassification={(siteId) => openQuickCreateClassification(siteId)}
              onRefreshAll={refreshWorkspace}
              onOpenUpload={(subCompanyId, pathLabel, droppedFiles) =>
                setUploadTarget({ subCompanyId, pathLabel, droppedFiles })
              }
              onOpenScanner={(subCompanyId, pathLabel) => setScannerTarget({ subCompanyId, pathLabel })}
              onOpenPhysicalScanner={(subCompanyId, pathLabel) => setPhysicalScannerTarget({ subCompanyId, pathLabel })}
              onPreviewDocument={openPreviewDocument}
              onShareDocument={(doc) => setShareDoc(doc)}
              onSetClipboard={setClipboard}
              onPasteHere={handlePasteHere}
              onOpenMoveCopyModal={(mode, docs) => setMoveCopyDialog({ mode, docs })}
              onTrashDocuments={handleTrashDocs}
              onToast={addToast}
            />
          )}

          {activeView.kind === 'search' && (
            <SearchView
              sites={sites}
              tree={tree}
              documentTypes={documentTypes}
              user={user}
              globalQuery={globalQuery}
              onGlobalQueryChange={setGlobalQuery}
              onPreviewDocument={openPreviewDocument}
              onOpenSubCompany={(subId) => setActiveView({ kind: 'explorer', level: 'sub_company', id: subId })}
              onToast={addToast}
            />
          )}

          {activeView.kind === 'trash' && (
            <TrashView
              user={user}
              refreshTick={refreshTick}
              onRefreshAll={refreshWorkspace}
              onPreviewDocument={openPreviewDocument}
              onToast={addToast}
            />
          )}

          {activeView.kind === 'admin_users' && user.isAdmin && (
            <AdminUsersView
              currentUser={user}
              sites={sites}
              onCurrentUserUpdated={(updated) => setUser(updated)}
              onTrashChanged={refreshWorkspace}
              onToast={addToast}
            />
          )}

          {activeView.kind === 'admin_brand' && user.isAdmin && (
            <AdminBrandView
              brand={brand}
              documentTypes={documentTypes}
              sites={sites}
              classifications={classifications}
              tree={tree}
              onBrandUpdated={(next) => {
                setBrand(next);
                setLocalThemeOverride(null);
              }}
              onDocumentTypesUpdated={(types) => {
                setDocumentTypes(types);
                refreshWorkspace();
              }}
              onStructureUpdated={refreshWorkspace}
              onToast={addToast}
            />
          )}

          {activeView.kind === 'admin_audit' && user.isAdmin && <AdminAuditView onToast={addToast} />}
        </main>

        {/* Fixed white-label footer aligned with sidebar bottom bar */}
        <footer className="sticky bottom-0 z-20 min-h-14 sm:h-14 px-4 sm:px-6 py-2 sm:py-0 border-t border-zinc-300 dark:border-zinc-800 bg-white dark:bg-[#161920] text-xs font-medium text-zinc-700 dark:text-zinc-300 flex flex-col sm:flex-row items-center justify-between gap-1 sm:gap-2 shrink-0">
          <span className="font-mono-tabular">{formatFooterLegalText(brand.footerLegalText)}</span>
          <span className="font-semibold text-zinc-900 dark:text-zinc-100">{brand.appName}</span>
        </footer>
      </div>

      {/* Modals */}
      {previewDoc && (
        <DocumentPreviewModal
          doc={previewDoc}
          user={user}
          documentTypes={documentTypes}
          onClose={() => setPreviewDoc(null)}
          onUpdated={(updated) => {
            setPreviewDoc(updated);
            refreshWorkspace();
          }}
          onShare={(d) => setShareDoc(d)}
          onCopy={(d) => {
            setClipboard({
              mode: 'copy',
              documents: [
                {
                  id: d.id,
                  title: d.title,
                  sourceSubCompanyId: d.subCompanyId,
                  sourceLabel: d.subCompanyName,
                },
              ],
            });
            addToast('info', `« ${d.title} » copié dans le presse-papiers.`);
          }}
          onCut={(d) => {
            setClipboard({
              mode: 'move',
              documents: [
                {
                  id: d.id,
                  title: d.title,
                  sourceSubCompanyId: d.subCompanyId,
                  sourceLabel: d.subCompanyName,
                },
              ],
            });
            addToast('info', `« ${d.title} » coupé. Choisissez un groupe cible pour coller.`);
          }}
          onTrash={(d) => handleTrashDocs([d])}
          onToast={addToast}
        />
      )}

      {uploadTarget && (
        <UploadModal
          subCompanyId={uploadTarget.subCompanyId}
          destinationPath={uploadTarget.pathLabel}
          documentTypes={documentTypes}
          initialFiles={uploadTarget.droppedFiles}
          onClose={() => setUploadTarget(null)}
          onUploaded={(count) => {
            setUploadTarget(null);
            addToast('success', `${count} document${count > 1 ? 's ajoutés' : ' ajouté'} avec succès.`);
            refreshWorkspace();
          }}
        />
      )}

      {scannerTarget && (
        <CameraScannerModal
          subCompanyId={scannerTarget.subCompanyId}
          destinationPath={scannerTarget.pathLabel}
          documentTypes={documentTypes}
          onClose={() => setScannerTarget(null)}
          onSaved={() => {
            setScannerTarget(null);
            addToast('success', 'Document numérisé enregistré dans le groupe.');
            refreshWorkspace();
          }}
        />
      )}

      {physicalScannerTarget && (
        <ScannerModal
          subCompanyId={physicalScannerTarget.subCompanyId}
          destinationPath={physicalScannerTarget.pathLabel}
          documentTypes={documentTypes}
          onClose={() => setPhysicalScannerTarget(null)}
          onSaved={() => {
            setPhysicalScannerTarget(null);
            addToast('success', 'Document numérisé depuis le scanner enregistré avec succès.');
            refreshWorkspace();
          }}
        />
      )}

      {shareDoc && <ShareModal doc={shareDoc} user={user} onClose={() => setShareDoc(null)} onToast={addToast} />}

      {moveCopyDialog && (
        <MoveCopyModal
          mode={moveCopyDialog.mode}
          count={moveCopyDialog.docs.length}
          tree={tree}
          onClose={() => setMoveCopyDialog(null)}
          onConfirm={async (targetSubCompanyId) => {
            try {
              const res = await api.clipboardAction(
                moveCopyDialog.mode,
                moveCopyDialog.docs.map((d) => d.id),
                targetSubCompanyId
              );
              addToast(
                'success',
                moveCopyDialog.mode === 'copy'
                  ? `${res.affected} document(s) copié(s).`
                  : `${res.affected} document(s) déplacé(s).`
              );
              setMoveCopyDialog(null);
              await refreshWorkspace();
            } catch (err: any) {
              addToast('error', err?.message || 'Opération impossible.');
            }
          }}
        />
      )}

      {quickYearTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-zinc-950/65"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-sm rounded-lg bg-white dark:bg-[#161920] border border-zinc-300 dark:border-zinc-700 p-6 space-y-4 shadow-xl">
            <h3 className="font-display text-base font-bold text-zinc-950 dark:text-zinc-50">
              Nouvelle année · {quickYearTarget.classificationName}
            </h3>
            <input
              type="text"
              autoFocus
              value={quickYearInput}
              onChange={(e) => setQuickYearInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleCreateQuickYear();
              }}
              placeholder={getSuggestedNextYear(
                classifications.find((c) => c.id === quickYearTarget.classificationId)?.years || []
              )}
              className="w-full px-3 py-2 rounded-md border border-zinc-400 dark:border-zinc-600 bg-white dark:bg-zinc-950 text-sm font-mono-tabular text-zinc-950 dark:text-zinc-50"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setQuickYearTarget(null)}
                className="px-4 py-2 rounded-md text-sm font-semibold border border-zinc-400 dark:border-zinc-600 text-zinc-900 dark:text-zinc-100 cursor-pointer"
              >
                Annuler
              </button>
              <button
                type="button"
                onClick={handleCreateQuickYear}
                className="px-4 py-2 rounded-md text-sm font-semibold text-white bg-brand cursor-pointer"
              >
                Créer
              </button>
            </div>
          </div>
        </div>
      )}

      {quickSiteOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-zinc-950/65"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-sm rounded-lg bg-white dark:bg-[#161920] border border-zinc-300 dark:border-zinc-700 p-6 space-y-4 shadow-xl">
            <h3 className="font-display text-base font-bold text-zinc-950 dark:text-zinc-50">Nouveau site</h3>
            <input
              type="text"
              autoFocus
              value={quickSiteInput}
              onChange={(e) => setQuickSiteInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleCreateQuickSite();
              }}
              placeholder="ex. Siège, Agence Nord, Site Principal"
              className="w-full px-3 py-2 rounded-md border border-zinc-400 dark:border-zinc-600 bg-white dark:bg-zinc-950 text-sm text-zinc-950 dark:text-zinc-50"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setQuickSiteOpen(false)}
                className="px-4 py-2 rounded-md text-sm font-semibold border border-zinc-400 dark:border-zinc-600 text-zinc-900 dark:text-zinc-100 cursor-pointer"
              >
                Annuler
              </button>
              <button
                type="button"
                onClick={handleCreateQuickSite}
                className="px-4 py-2 rounded-md text-sm font-semibold text-white bg-brand cursor-pointer"
              >
                Créer
              </button>
            </div>
          </div>
        </div>
      )}

      {quickClassificationOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-zinc-950/65"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-sm rounded-lg bg-white dark:bg-[#161920] border border-zinc-300 dark:border-zinc-700 p-6 space-y-4 shadow-xl">
            <h3 className="font-display text-base font-bold text-zinc-950 dark:text-zinc-50">
              Nouveau classeur
            </h3>
            <div className="space-y-3">
              <div className="space-y-1">
                <label className="block text-xs font-semibold text-zinc-800 dark:text-zinc-200">
                  Nom du classeur
                </label>
                <input
                  type="text"
                  autoFocus
                  value={quickClassificationInput}
                  onChange={(e) => setQuickClassificationInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') handleCreateQuickClassification();
                  }}
                  placeholder="ex. Archives RH, Direction Juridique"
                  className="w-full px-3 py-2 rounded-md border border-zinc-400 dark:border-zinc-600 bg-white dark:bg-zinc-950 text-sm text-zinc-950 dark:text-zinc-50"
                />
              </div>
              <ClassificationTypeCheckboxes
                value={quickClassificationType}
                onChange={setQuickClassificationType}
                label="Type de classeur"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setQuickClassificationOpen(false)}
                className="px-4 py-2 rounded-md text-sm font-semibold border border-zinc-400 dark:border-zinc-600 text-zinc-900 dark:text-zinc-100 cursor-pointer"
              >
                Annuler
              </button>
              <button
                type="button"
                onClick={handleCreateQuickClassification}
                className="px-4 py-2 rounded-md text-sm font-semibold text-white bg-brand cursor-pointer"
              >
                Créer
              </button>
            </div>
          </div>
        </div>
      )}

      {pendingTrashDocs && (
        <div
          className="fixed inset-0 z-[55] flex items-center justify-center p-4 bg-zinc-950/65"
          role="dialog"
          aria-modal="true"
          aria-label="Confirmation de mise à la corbeille"
        >
          <div className="w-full max-w-md rounded-lg bg-white dark:bg-[#161920] border border-zinc-300 dark:border-zinc-700 p-6 space-y-4 shadow-xl">
            <div className="flex items-start gap-3">
              <Trash2 className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
              <div className="space-y-1.5">
                <h3 className="font-display text-base font-bold text-zinc-950 dark:text-zinc-50">
                  Envoyer à la corbeille
                </h3>
                <p className="text-sm font-medium text-zinc-700 dark:text-zinc-300">
                  {pendingTrashDocs.length === 1 ? (
                    <>
                      Le document{' '}
                      <strong className="font-bold text-zinc-950 dark:text-zinc-50">
                        « {pendingTrashDocs[0].title} »
                      </strong>{' '}
                      va être déplacé dans la corbeille.
                    </>
                  ) : (
                    <>
                      <strong className="font-bold text-zinc-950 dark:text-zinc-50">
                        {pendingTrashDocs.length} documents
                      </strong>{' '}
                      vont être déplacés dans la corbeille.
                    </>
                  )}
                </p>
                <p className="text-xs font-semibold text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-800 rounded-md px-3 py-2">
                  Délai de conservation : les documents placés dans la corbeille sont conservés pendant{' '}
                  <strong>{TRASH_RETENTION_DAYS} jours</strong> avant d’être supprimés définitivement.
                </p>
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={trashingBusy}
                onClick={() => setPendingTrashDocs(null)}
                className="px-4 py-2 rounded-md text-sm font-semibold border border-zinc-400 dark:border-zinc-600 text-zinc-900 dark:text-zinc-100 cursor-pointer"
              >
                Annuler
              </button>
              <button
                type="button"
                disabled={trashingBusy}
                onClick={handleConfirmTrashDocs}
                className="px-4 py-2 rounded-md text-sm font-semibold text-white bg-red-600 hover:bg-red-700 disabled:opacity-50 cursor-pointer"
              >
                {trashingBusy ? 'Suppression...' : 'Mettre à la corbeille'}
              </button>
            </div>
          </div>
        </div>
      )}

      <ToastStack toasts={toasts} onDismiss={(id) => setToasts((p) => p.filter((t) => t.id !== id))} />
    </div>
  );
}

function ToastStack({ toasts, onDismiss }: { toasts: ToastItem[]; onDismiss: (id: string) => void }) {
  if (toasts.length === 0) return null;
  return (
    <div
      className="fixed bottom-4 right-4 z-[60] flex flex-col gap-2 max-w-sm w-[calc(100vw-2rem)]"
      aria-live="polite"
    >
      {toasts.map((t) => (
        <div
          key={t.id}
          className="flex items-start gap-2.5 p-3.5 rounded-lg bg-white dark:bg-[#161920] border border-zinc-300 dark:border-zinc-700 shadow-md text-sm text-zinc-900 dark:text-zinc-100"
        >
          {t.type === 'success' && <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />}
          {t.type === 'error' && <XCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />}
          {t.type === 'info' && <Info className="w-4 h-4 text-brand shrink-0 mt-0.5" />}
          <span className="flex-1 text-xs font-medium leading-relaxed">{t.message}</span>
          <button
            type="button"
            onClick={() => onDismiss(t.id)}
            aria-label="Fermer la notification"
            className="text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      ))}
    </div>
  );
}
