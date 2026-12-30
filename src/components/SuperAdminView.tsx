import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Crown,
  Edit2,
  Palette,
  Plus,
  RotateCcw,
  Save,
  Tag,
  Trash2,
  Upload,
  UserPlus,
  X,
} from 'lucide-react';
import type {
  AppVersionEntry,
  AppVersionReleaseType,
  BrandSettings,
  DocumentTypeItem,
  UserProfile,
} from '../types/ged.ts';
import { api } from '../lib/api.ts';
import { formatDateFr, formatFooterLegalText } from '../lib/format.ts';

function computeNextSemVer(currentVersion: string, bump: AppVersionReleaseType): string {
  const clean = (currentVersion || '1.0.0').trim().replace(/^v/i, '').split('-')[0];
  const parts = clean.split('.').map((n) => Number.parseInt(n, 10));
  const major = Number.isFinite(parts[0]) && parts[0] >= 0 ? parts[0] : 1;
  const minor = Number.isFinite(parts[1]) && parts[1] >= 0 ? parts[1] : 0;
  const patch = Number.isFinite(parts[2]) && parts[2] >= 0 ? parts[2] : 0;
  if (bump === 'major') return `${major + 1}.0.0`;
  if (bump === 'minor') return `${major}.${minor + 1}.0`;
  return `${major}.${minor}.${patch + 1}`;
}

const RELEASE_TYPE_LABELS: Record<AppVersionReleaseType, string> = {
  major: 'Majeure',
  minor: 'Mineure',
  patch: 'Correctif',
};

interface SuperAdminViewProps {
  activeTab: 'users' | 'brand';
  onTabChange: (tab: 'users' | 'brand') => void;
  currentUser: UserProfile;
  brand: BrandSettings;
  onCurrentUserUpdated?: (user: UserProfile) => void;
  onBrandUpdated: (brand: BrandSettings) => void;
  onDocumentTypesUpdated: (types: DocumentTypeItem[]) => void;
  onStructureUpdated: () => void;
  onSystemReset?: () => void;
  onTrashChanged?: () => void;
  onToast: (type: 'success' | 'error' | 'info', message: string) => void;
}

export function SuperAdminView({
  activeTab,
  onTabChange,
  currentUser,
  brand,
  onCurrentUserUpdated,
  onBrandUpdated,
  onDocumentTypesUpdated,
  onStructureUpdated,
  onSystemReset,
  onTrashChanged,
  onToast,
}: SuperAdminViewProps) {
  // Super Admins CRUD state
  const [superAdmins, setSuperAdmins] = useState<UserProfile[]>([]);
  const [loadingUsers, setLoadingUsers] = useState(true);
  const [userModalOpen, setUserModalOpen] = useState(false);
  const [editingUser, setEditingUser] = useState<UserProfile | null>(null);
  const [confirmDeleteUser, setConfirmDeleteUser] = useState<UserProfile | null>(null);

  const [username, setUsername] = useState('');
  const [fullName, setFullName] = useState('');
  const [roleLabel, setRoleLabel] = useState('Super Administrateur');
  const [password, setPassword] = useState('');
  const [isActive, setIsActive] = useState(true);
  const [savingUser, setSavingUser] = useState(false);

  // Brand Identity & Appearance state
  const logoInputRef = useRef<HTMLInputElement | null>(null);
  const faviconInputRef = useRef<HTMLInputElement | null>(null);
  const [appName, setAppName] = useState(brand.appName);
  const [portalSubtitle, setPortalSubtitle] = useState(brand.portalSubtitle);
  const [welcomeMessage, setWelcomeMessage] = useState(brand.welcomeMessage);
  const [footerLegalText, setFooterLegalText] = useState(() => formatFooterLegalText(brand.footerLegalText));
  const [savingBrand, setSavingBrand] = useState(false);

  // Versioning module state
  const [versions, setVersions] = useState<AppVersionEntry[]>([]);
  const [loadingVersions, setLoadingVersions] = useState(false);
  const [newVersion, setNewVersion] = useState(() => computeNextSemVer(brand.appVersion, 'patch'));
  const [newReleaseType, setNewReleaseType] = useState<AppVersionReleaseType>('patch');
  const [newVersionTitle, setNewVersionTitle] = useState('');
  const [newVersionNotes, setNewVersionNotes] = useState('');
  const [publishingVersion, setPublishingVersion] = useState(false);
  const [editingVersionId, setEditingVersionId] = useState<string | null>(null);
  const [editVersionStr, setEditVersionStr] = useState('');
  const [editReleaseType, setEditReleaseType] = useState<AppVersionReleaseType>('minor');
  const [editVersionTitle, setEditVersionTitle] = useState('');
  const [editVersionNotes, setEditVersionNotes] = useState('');
  const [savingVersionEdit, setSavingVersionEdit] = useState(false);
  const [activatingVersionId, setActivatingVersionId] = useState<string | null>(null);
  const [deletingVersionId, setDeletingVersionId] = useState<string | null>(null);

  // Full data reset modal state (10-char alphanumeric code + 30s cancellable countdown)
  const [resetModalOpen, setResetModalOpen] = useState(false);
  const [resetStage, setResetStage] = useState<'loading' | 'verify' | 'countdown' | 'executing'>('loading');
  const [resetChallengeCode, setResetChallengeCode] = useState('');
  const [resetCodeInput, setResetCodeInput] = useState('');
  const [resetError, setResetError] = useState<string | null>(null);
  const [resetCountdown, setResetCountdown] = useState(30);
  const resetExecutingRef = useRef(false);
  const resetDeadlineRef = useRef<number | null>(null);
  const resetCallbacksRef = useRef({
    onBrandUpdated,
    onDocumentTypesUpdated,
    onStructureUpdated,
    onSystemReset,
    onToast,
  });
  resetCallbacksRef.current = {
    onBrandUpdated,
    onDocumentTypesUpdated,
    onStructureUpdated,
    onSystemReset,
    onToast,
  };

  useEffect(() => {
    setAppName(brand.appName);
    setPortalSubtitle(brand.portalSubtitle);
    setWelcomeMessage(brand.welcomeMessage);
    setFooterLegalText(formatFooterLegalText(brand.footerLegalText));
  }, [brand.appName, brand.portalSubtitle, brand.welcomeMessage, brand.footerLegalText]);

  const loadSuperAdmins = useCallback(() => {
    setLoadingUsers(true);
    api
      .getSuperAdmins()
      .then((res) => setSuperAdmins(res.users))
      .catch((err: any) => onToast('error', err?.message || 'Erreur de chargement des super administrateurs.'))
      .finally(() => setLoadingUsers(false));
  }, [onToast]);

  const loadAppVersions = useCallback(() => {
    setLoadingVersions(true);
    api
      .getAppVersions()
      .then((res) => {
        setVersions(res.versions);
      })
      .catch((err: any) => onToast('error', err?.message || 'Erreur de chargement de l’historique des versions.'))
      .finally(() => setLoadingVersions(false));
  }, [onToast]);

  useEffect(() => {
    if (activeTab === 'users') {
      loadSuperAdmins();
    } else if (activeTab === 'brand') {
      loadAppVersions();
    }
  }, [activeTab, loadSuperAdmins, loadAppVersions]);

  const activeSuperAdminCount = superAdmins.filter((u) => u.isActive).length;

  const openCreateModal = () => {
    setEditingUser(null);
    setUsername('');
    setFullName('');
    setRoleLabel('Super Administrateur');
    setPassword('');
    setIsActive(true);
    setUserModalOpen(true);
  };

  const openEditModal = (u: UserProfile) => {
    setEditingUser(u);
    setUsername(u.username);
    setFullName(u.fullName);
    setRoleLabel(u.roleLabel || 'Super Administrateur');
    setPassword('');
    setIsActive(u.isActive);
    setUserModalOpen(true);
  };

  const handleSaveSuperAdmin = async (e: FormEvent) => {
    e.preventDefault();
    setSavingUser(true);
    try {
      if (editingUser) {
        const res = await api.updateSuperAdmin(editingUser.id, {
          username: username.trim(),
          fullName: fullName.trim(),
          roleLabel: roleLabel.trim() || 'Super Administrateur',
          password: password || undefined,
          isActive,
        });
        if (editingUser.id === currentUser.id && onCurrentUserUpdated) {
          onCurrentUserUpdated(res.user);
        }
        onToast('success', `Compte super administrateur « ${res.user.username} » mis à jour.`);
      } else {
        const res = await api.createSuperAdmin({
          username: username.trim(),
          fullName: fullName.trim(),
          roleLabel: roleLabel.trim() || 'Super Administrateur',
          password,
          isActive,
        });
        onToast('success', `Super administrateur « ${res.user.username} » créé.`);
      }
      setUserModalOpen(false);
      loadSuperAdmins();
    } catch (err: any) {
      onToast('error', err?.message || 'Enregistrement impossible.');
    } finally {
      setSavingUser(false);
    }
  };

  const handleDeleteSuperAdmin = async () => {
    if (!confirmDeleteUser) return;
    try {
      await api.deleteSuperAdmin(confirmDeleteUser.id);
      onToast('info', `Compte super administrateur « ${confirmDeleteUser.username} » déplacé dans la corbeille.`);
      setConfirmDeleteUser(null);
      loadSuperAdmins();
      onTrashChanged?.();
    } catch (err: any) {
      onToast('error', err?.message || 'Suppression impossible.');
    }
  };

  // Brand identity handlers
  const handleSaveBrand = async (e: FormEvent) => {
    e.preventDefault();
    setSavingBrand(true);
    try {
      const normalizedFooter = formatFooterLegalText(footerLegalText);
      const res = await api.updateBrand({
        appName,
        primaryColor: brand.primaryColor,
        secondaryColor: brand.secondaryColor,
        themeMode: brand.themeMode,
        portalSubtitle,
        welcomeMessage,
        footerLegalText: normalizedFooter,
      });
      setPortalSubtitle(res.brand.portalSubtitle);
      setFooterLegalText(formatFooterLegalText(res.brand.footerLegalText));
      onBrandUpdated(res.brand);
      onToast('success', 'Paramètres de marque blanche appliqués en temps réel.');
    } catch (err: any) {
      onToast('error', err?.message || 'Erreur lors de la sauvegarde.');
    } finally {
      setSavingBrand(false);
    }
  };

  const handleUploadAsset = async (kind: 'logo' | 'favicon', file: File) => {
    try {
      const res = await api.uploadBrandAsset(kind, file);
      onBrandUpdated(res.brand);
      onToast('success', kind === 'logo' ? 'Logo personnalisé mis à jour.' : 'Favicon personnalisé mis à jour.');
    } catch (err: any) {
      onToast('error', err?.message || 'Téléversement impossible.');
    }
  };

  const handleDeleteAsset = async (kind: 'logo' | 'favicon') => {
    try {
      const res = await api.deleteBrandAsset(kind);
      onBrandUpdated(res.brand);
      onToast('info', kind === 'logo' ? 'Logo réinitialisé par défaut.' : 'Favicon réinitialisé.');
    } catch (err: any) {
      onToast('error', err?.message || 'Réinitialisation impossible.');
    }
  };

  // Versioning module handlers
  const handleQuickBump = (bump: AppVersionReleaseType) => {
    setNewReleaseType(bump);
    setNewVersion(computeNextSemVer(brand.appVersion, bump));
  };

  const handlePublishVersion = async (e: FormEvent) => {
    e.preventDefault();
    const cleaned = newVersion.trim().replace(/^v/i, '');
    if (!cleaned) {
      onToast('error', 'Veuillez saisir un numéro de version.');
      return;
    }
    setPublishingVersion(true);
    try {
      const res = await api.publishAppVersion({
        version: cleaned,
        releaseType: newReleaseType,
        title: newVersionTitle.trim(),
        notes: newVersionNotes.trim(),
        setAsCurrent: true,
      });
      setVersions(res.versions);
      onBrandUpdated(res.brand);
      setNewVersion(computeNextSemVer(res.brand.appVersion, newReleaseType));
      setNewVersionTitle('');
      setNewVersionNotes('');
      onToast('success', `Version ${res.brand.appVersion} publiée et affichée dans le pied de page.`);
    } catch (err: any) {
      onToast('error', err?.message || 'Impossible de publier cette version.');
    } finally {
      setPublishingVersion(false);
    }
  };

  const handleActivateVersion = async (entry: AppVersionEntry) => {
    setActivatingVersionId(entry.id);
    try {
      const res = await api.activateAppVersion(entry.id);
      setVersions(res.versions);
      onBrandUpdated(res.brand);
      setNewVersion(computeNextSemVer(res.brand.appVersion, newReleaseType));
      onToast('success', `Version ${res.brand.appVersion} activée.`);
    } catch (err: any) {
      onToast('error', err?.message || 'Activation impossible.');
    } finally {
      setActivatingVersionId(null);
    }
  };

  const startEditVersion = (entry: AppVersionEntry) => {
    setEditingVersionId(entry.id);
    setEditVersionStr(entry.version);
    setEditReleaseType(entry.releaseType);
    setEditVersionTitle(entry.title);
    setEditVersionNotes(entry.notes);
  };

  const handleSaveVersionEdit = async (e: FormEvent) => {
    e.preventDefault();
    if (!editingVersionId) return;
    setSavingVersionEdit(true);
    try {
      const res = await api.updateAppVersion(editingVersionId, {
        version: editVersionStr.trim().replace(/^v/i, ''),
        releaseType: editReleaseType,
        title: editVersionTitle.trim(),
        notes: editVersionNotes.trim(),
      });
      setVersions(res.versions);
      onBrandUpdated(res.brand);
      setEditingVersionId(null);
      onToast('success', 'Version mise à jour.');
    } catch (err: any) {
      onToast('error', err?.message || 'Modification impossible.');
    } finally {
      setSavingVersionEdit(false);
    }
  };

  const handleDeleteVersion = async (entry: AppVersionEntry) => {
    setDeletingVersionId(entry.id);
    try {
      const res = await api.deleteAppVersion(entry.id);
      setVersions(res.versions);
      if (editingVersionId === entry.id) {
        setEditingVersionId(null);
      }
      onToast('info', `Version ${entry.version} supprimée de l’historique.`);
    } catch (err: any) {
      onToast('error', err?.message || 'Suppression impossible.');
    } finally {
      setDeletingVersionId(null);
    }
  };

  // Full data reset workflow handlers
  const openResetModal = async () => {
    setResetModalOpen(true);
    setResetStage('loading');
    setResetChallengeCode('');
    setResetCodeInput('');
    setResetError(null);
    setResetCountdown(30);
    resetDeadlineRef.current = null;
    resetExecutingRef.current = false;
    try {
      const res = await api.requestResetChallenge();
      setResetChallengeCode(res.code);
      setResetStage('verify');
    } catch (err: any) {
      setResetModalOpen(false);
      onToast('error', err?.message || 'Impossible de démarrer la réinitialisation.');
    }
  };

  const handleCancelReset = (fromCountdown = false) => {
    if (resetStage === 'executing' || resetExecutingRef.current) return;
    setResetModalOpen(false);
    setResetStage('loading');
    setResetChallengeCode('');
    setResetCodeInput('');
    setResetError(null);
    setResetCountdown(30);
    resetDeadlineRef.current = null;
    resetExecutingRef.current = false;
    api.cancelResetChallenge().catch(() => {});
    if (fromCountdown) {
      onToast('info', 'Réinitialisation annulée. Aucune donnée n’a été supprimée.');
    }
  };

  const handleValidateResetCode = (e: FormEvent) => {
    e.preventDefault();
    const cleaned = resetCodeInput.trim().toUpperCase();
    if (!/^[A-Z0-9]{10}$/.test(cleaned)) {
      setResetError('Le code doit contenir exactement 10 caractères alphanumériques.');
      return;
    }
    if (cleaned !== resetChallengeCode) {
      setResetError('Le code saisi ne correspond pas au code de confirmation affiché.');
      return;
    }
    setResetError(null);
    setResetCountdown(30);
    resetExecutingRef.current = false;
    resetDeadlineRef.current = Date.now() + 30_000;
    setResetStage('countdown');
  };

  useEffect(() => {
    if (!resetModalOpen || resetStage !== 'countdown') return;

    const triggerReset = async () => {
      if (resetExecutingRef.current) return;
      resetExecutingRef.current = true;
      resetDeadlineRef.current = null;
      setResetCountdown(0);
      setResetStage('executing');
      try {
        const res = await api.executeSystemReset(resetChallengeCode);
        const cbs = resetCallbacksRef.current;
        setAppName(res.brand.appName);
        setPortalSubtitle(res.brand.portalSubtitle);
        setWelcomeMessage(res.brand.welcomeMessage);
        setFooterLegalText(formatFooterLegalText(res.brand.footerLegalText));
        setNewVersion(computeNextSemVer(res.brand.appVersion, 'patch'));
        loadAppVersions();
        cbs.onBrandUpdated(res.brand);
        cbs.onDocumentTypesUpdated(res.documentTypes);
        if (cbs.onSystemReset) {
          cbs.onSystemReset();
        } else {
          cbs.onStructureUpdated();
        }
        setResetModalOpen(false);
        setResetStage('loading');
        setResetChallengeCode('');
        setResetCodeInput('');
        setResetCountdown(30);
        resetExecutingRef.current = false;
        cbs.onToast(
          'success',
          'Toutes les données enregistrées ont été supprimées et l’application a été réinitialisée.'
        );
      } catch (err: any) {
        const msg = err?.message || 'Erreur lors de la réinitialisation.';
        resetExecutingRef.current = false;
        resetCallbacksRef.current.onToast('error', msg);
        setResetError(msg);
        setResetCodeInput('');
        setResetCountdown(30);
        try {
          const fresh = await api.requestResetChallenge();
          setResetChallengeCode(fresh.code);
        } catch {
          // keep verify stage with error message
        }
        setResetStage('verify');
      }
    };

    const tick = () => {
      const deadline = resetDeadlineRef.current;
      if (deadline === null) return;
      const remainingMs = deadline - Date.now();
      if (remainingMs <= 0) {
        window.clearInterval(intervalId);
        void triggerReset();
        return;
      }
      const nextSeconds = Math.ceil(remainingMs / 1000);
      setResetCountdown((prev) => (prev !== nextSeconds ? nextSeconds : prev));
    };

    if (resetDeadlineRef.current === null) {
      resetDeadlineRef.current = Date.now() + 30_000;
    }

    const intervalId = window.setInterval(tick, 200);
    tick();
    return () => window.clearInterval(intervalId);
  }, [resetModalOpen, resetStage, resetChallengeCode]);

  return (
    <div className="space-y-6">
      {/* Page title & Super Administration menu bar */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-4 border-b border-zinc-300 dark:border-zinc-800">
        <div className="flex items-center gap-2.5">
          <div className="p-2 rounded-md bg-brand-soft text-brand shrink-0">
            <Crown className="w-5 h-5" />
          </div>
          <div>
            <h1 className="font-display text-2xl font-bold tracking-tight text-zinc-950 dark:text-zinc-50">
              Super Administration
            </h1>
            <p className="text-xs font-medium text-zinc-600 dark:text-zinc-400">
              Espace réservé aux super administrateurs · Gestion des super comptes et de l’identité globale
            </p>
          </div>
        </div>

        <nav
          aria-label="Menus de Super Administration"
          className="inline-flex items-center gap-1 p-1 rounded-lg bg-zinc-200/70 dark:bg-zinc-900 border border-zinc-300 dark:border-zinc-700 self-start md:self-auto"
        >
          <button
            type="button"
            onClick={() => onTabChange('users')}
            className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-md text-xs font-bold transition-colors cursor-pointer whitespace-nowrap ${
              activeTab === 'users'
                ? 'bg-white dark:bg-[#161920] text-brand shadow-xs'
                : 'text-zinc-700 dark:text-zinc-300 hover:text-zinc-950 dark:hover:text-white'
            }`}
          >
            <Crown className="w-4 h-4 shrink-0" />
            <span>Super Admins</span>
          </button>
          <button
            type="button"
            onClick={() => onTabChange('brand')}
            className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-md text-xs font-bold transition-colors cursor-pointer whitespace-nowrap ${
              activeTab === 'brand'
                ? 'bg-white dark:bg-[#161920] text-brand shadow-xs'
                : 'text-zinc-700 dark:text-zinc-300 hover:text-zinc-950 dark:hover:text-white'
            }`}
          >
            <Palette className="w-4 h-4 shrink-0" />
            <span>Personnalisation</span>
          </button>
        </nav>
      </div>

      {/* TAB 1: Super Admins */}
      {activeTab === 'users' && (
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <h2 className="font-display text-lg font-bold text-zinc-950 dark:text-zinc-50">
              Comptes Super Administrateurs
            </h2>
            <button
              type="button"
              onClick={openCreateModal}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-md text-sm font-semibold text-white bg-brand cursor-pointer whitespace-nowrap self-start sm:self-auto"
            >
              <UserPlus className="w-4 h-4" />
              <span>Nouveau Super Admin</span>
            </button>
          </div>

          <div className="rounded-lg bg-white dark:bg-[#161920] border border-zinc-300 dark:border-zinc-700 overflow-hidden">
            {loadingUsers ? (
              <div className="p-10 text-center text-sm font-medium text-zinc-700 dark:text-zinc-300">
                Chargement des comptes super administrateurs...
              </div>
            ) : superAdmins.length === 0 ? (
              <div className="p-10 text-center text-sm font-medium text-zinc-700 dark:text-zinc-300">
                Aucun super administrateur enregistré.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="bg-zinc-100 dark:bg-zinc-800/80 border-b border-zinc-300 dark:border-zinc-700 text-xs font-bold text-zinc-800 dark:text-zinc-200">
                      <th className="py-3 px-5">Super Administrateur</th>
                      <th className="py-3 px-4">Intitulé du rôle</th>
                      <th className="py-3 px-4">Privilèges</th>
                      <th className="py-3 px-4">Statut</th>
                      <th className="py-3 px-4 text-right">Créé le</th>
                      <th className="py-3 px-5 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-200 dark:divide-zinc-800 text-sm">
                    {superAdmins.map((u) => {
                      const canDelete =
                        u.id !== currentUser.id && (!u.isActive || activeSuperAdminCount > 1);
                      return (
                        <tr key={u.id} className="hover:bg-zinc-50 dark:hover:bg-zinc-800/40">
                          <td className="py-3.5 px-5">
                            <p className="font-semibold text-zinc-950 dark:text-zinc-50 flex items-center gap-1.5">
                              <span>{u.fullName}</span>
                              {u.id === currentUser.id && (
                                <span className="text-[11px] font-bold text-brand">(Vous)</span>
                              )}
                            </p>
                            <p className="text-xs font-mono-tabular font-medium text-zinc-600 dark:text-zinc-400">
                              @{u.username}
                            </p>
                          </td>
                          <td className="py-3.5 px-4 text-[13px] font-bold text-zinc-900 dark:text-zinc-100">
                            <span className="inline-flex items-center gap-1.5">
                              <Crown className="w-3.5 h-3.5 text-brand shrink-0" />
                              <span>{u.roleLabel}</span>
                            </span>
                          </td>
                          <td className="py-3.5 px-4 text-xs font-medium text-zinc-700 dark:text-zinc-300">
                            Accès intégral · Super Administration &amp; Identité globale
                          </td>
                          <td className="py-3.5 px-4 text-xs font-bold whitespace-nowrap">
                            <span
                              className={
                                u.isActive
                                  ? 'text-emerald-700 dark:text-emerald-400'
                                  : 'text-red-700 dark:text-red-400'
                              }
                            >
                              {u.isActive ? 'Actif' : 'Désactivé'}
                            </span>
                          </td>
                          <td className="py-3.5 px-4 text-right font-mono-tabular text-xs font-medium text-zinc-700 dark:text-zinc-300 whitespace-nowrap">
                            {formatDateFr(u.createdAt)}
                          </td>
                          <td className="py-3.5 px-5 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => openEditModal(u)}
                                title="Modifier le compte super administrateur"
                                className="p-1.5 rounded text-zinc-700 dark:text-zinc-200 hover:bg-zinc-200/70 dark:hover:bg-zinc-800 cursor-pointer"
                              >
                                <Edit2 className="w-4 h-4" />
                              </button>
                              {canDelete && (
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteUser(u)}
                                  title="Mettre le compte à la corbeille"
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
            )}
          </div>
        </div>
      )}

      {/* TAB 2: Personnalisation (Identité & Apparence + Réinitialisation système) */}
      {activeTab === 'brand' && (
        <div className="space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <h2 className="font-display text-lg font-bold text-zinc-950 dark:text-zinc-50">
              Personnalisation · Identité &amp; Apparence
            </h2>
            <button
              type="button"
              onClick={openResetModal}
              className="inline-flex items-center gap-2 px-3.5 py-2 rounded-md text-sm font-semibold border border-red-300 dark:border-red-900/70 bg-white dark:bg-[#161920] text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer whitespace-nowrap"
            >
              <RotateCcw className="w-4 h-4" />
              <span>Réinitialiser les données</span>
            </button>
          </div>

          <form
            onSubmit={handleSaveBrand}
            className="max-w-3xl p-6 rounded-lg bg-white dark:bg-[#161920] border border-zinc-300 dark:border-zinc-700 space-y-6"
          >
            <div className="space-y-4">
              <h3 className="font-display text-base font-bold text-zinc-950 dark:text-zinc-50">
                Identité &amp; Apparence
              </h3>

              <div className="space-y-1.5">
                <label className="block text-xs font-semibold text-zinc-800 dark:text-zinc-200">
                  Nom de l’application (titre, barre latérale, page de connexion)
                </label>
                <input
                  type="text"
                  required
                  value={appName}
                  onChange={(e) => setAppName(e.target.value)}
                  className="w-full px-3.5 py-2 rounded-md border border-zinc-400 dark:border-zinc-600 bg-white dark:bg-zinc-950 text-sm font-medium text-zinc-950 dark:text-zinc-50"
                />
              </div>

              {/* Logo & Favicon Uploads */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-1">
                <div className="p-4 rounded-md border border-zinc-300 dark:border-zinc-700 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-zinc-900 dark:text-zinc-100">Logo personnalisé</span>
                    {brand.logoUrl && (
                      <button
                        type="button"
                        onClick={() => handleDeleteAsset('logo')}
                        className="text-xs font-semibold text-red-700 dark:text-red-400 hover:underline cursor-pointer"
                      >
                        Réinitialiser
                      </button>
                    )}
                  </div>
                  <div className="flex items-center gap-3">
                    <div className="h-12 w-12 rounded-md border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-950 flex items-center justify-center overflow-hidden shrink-0">
                      {brand.logoUrl ? (
                        <img src={brand.logoUrl} alt="Logo" className="h-full w-full object-contain p-1" />
                      ) : (
                        <span className="text-[11px] font-medium text-zinc-600 dark:text-zinc-400">Défaut</span>
                      )}
                    </div>
                    <div>
                      <input
                        ref={logoInputRef}
                        type="file"
                        accept=".png,.jpg,.jpeg,.webp"
                        className="hidden"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (f) handleUploadAsset('logo', f);
                          e.target.value = '';
                        }}
                      />
                      <button
                        type="button"
                        onClick={() => logoInputRef.current?.click()}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold border border-zinc-400 dark:border-zinc-600 text-zinc-900 dark:text-zinc-100 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
                      >
                        <Upload className="w-3.5 h-3.5" />
                        <span>Téléverser</span>
                      </button>
                      <p className="text-xs text-zinc-600 dark:text-zinc-400 mt-1">PNG, JPG ou WEBP</p>
                    </div>
                  </div>
                </div>

                <div className="p-4 rounded-md border border-zinc-300 dark:border-zinc-700 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-zinc-900 dark:text-zinc-100">Favicon navigateur</span>
                    {brand.faviconUrl && (
                      <button
                        type="button"
                        onClick={() => handleDeleteAsset('favicon')}
                        className="text-xs font-semibold text-red-700 dark:text-red-400 hover:underline cursor-pointer"
                      >
                        Réinitialiser
                      </button>
                    )}
                  </div>
                  <div className="flex items-center gap-3">
                    <div className="h-12 w-12 rounded-md border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-950 flex items-center justify-center overflow-hidden shrink-0">
                      {brand.faviconUrl ? (
                        <img src={brand.faviconUrl} alt="Favicon" className="h-7 w-7 object-contain" />
                      ) : (
                        <span className="text-[11px] font-medium text-zinc-600 dark:text-zinc-400">Défaut</span>
                      )}
                    </div>
                    <div>
                      <input
                        ref={faviconInputRef}
                        type="file"
                        accept=".png,.ico,.jpg,.webp"
                        className="hidden"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (f) handleUploadAsset('favicon', f);
                          e.target.value = '';
                        }}
                      />
                      <button
                        type="button"
                        onClick={() => faviconInputRef.current?.click()}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold border border-zinc-400 dark:border-zinc-600 text-zinc-900 dark:text-zinc-100 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
                      >
                        <Upload className="w-3.5 h-3.5" />
                        <span>Téléverser</span>
                      </button>
                      <p className="text-xs text-zinc-600 dark:text-zinc-400 mt-1">ICO ou PNG carré</p>
                    </div>
                  </div>
                </div>
              </div>

              {/* Welcome & Legal texts */}
              <div className="space-y-4 pt-3 border-t border-zinc-200 dark:border-zinc-800">
                <div className="space-y-1.5">
                  <label className="block text-xs font-semibold text-zinc-800 dark:text-zinc-200">
                    Phrase d’en-tête (page de connexion)
                  </label>
                  <input
                    type="text"
                    maxLength={120}
                    value={portalSubtitle}
                    onChange={(e) => setPortalSubtitle(e.target.value)}
                    placeholder="Portail d’archivage documentaire"
                    className="w-full px-3.5 py-2 rounded-md border border-zinc-400 dark:border-zinc-600 bg-white dark:bg-zinc-950 text-sm text-zinc-950 dark:text-zinc-50"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs font-semibold text-zinc-800 dark:text-zinc-200">
                    Message d’accueil (page de connexion)
                  </label>
                  <textarea
                    rows={2}
                    value={welcomeMessage}
                    onChange={(e) => setWelcomeMessage(e.target.value)}
                    className="w-full px-3.5 py-2 rounded-md border border-zinc-400 dark:border-zinc-600 bg-white dark:bg-zinc-950 text-sm text-zinc-950 dark:text-zinc-50"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs font-semibold text-zinc-800 dark:text-zinc-200">
                    Mention légale / Copyright (pied de page)
                  </label>
                  <input
                    type="text"
                    value={footerLegalText}
                    onChange={(e) => setFooterLegalText(e.target.value)}
                    className="w-full px-3.5 py-2 rounded-md border border-zinc-400 dark:border-zinc-600 bg-white dark:bg-zinc-950 text-sm text-zinc-950 dark:text-zinc-50"
                  />
                </div>
              </div>
            </div>

            <div className="pt-2 flex justify-end">
              <button
                type="submit"
                disabled={savingBrand}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-md text-sm font-semibold text-white bg-brand disabled:opacity-50 cursor-pointer"
              >
                <Save className="w-4 h-4" />
                <span>{savingBrand ? 'Enregistrement...' : 'Appliquer la personnalisation'}</span>
              </button>
            </div>
          </form>

          {/* Module de versionning */}
          <section className="max-w-3xl p-6 rounded-lg bg-white dark:bg-[#161920] border border-zinc-300 dark:border-zinc-700 space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <Tag className="w-4 h-4 text-brand shrink-0" />
                <div>
                  <h3 className="font-display text-base font-bold text-zinc-950 dark:text-zinc-50">
                    Module de versionning
                  </h3>
                  <p className="text-xs text-zinc-600 dark:text-zinc-400">
                    Gérez la version affichée dans le pied de page et l’historique des évolutions.
                  </p>
                </div>
              </div>
              <div className="text-right">
                <span className="block text-[11px] font-semibold uppercase tracking-wide text-zinc-500 dark:text-zinc-400">
                  Version active
                </span>
                <span className="font-mono-tabular text-sm font-bold text-brand">
                  {brand.appName} v{brand.appVersion}
                </span>
              </div>
            </div>

            <form
              onSubmit={handlePublishVersion}
              className="space-y-4 pt-4 border-t border-zinc-200 dark:border-zinc-800"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-bold text-zinc-900 dark:text-zinc-100">
                  Publier une nouvelle version
                </span>
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => handleQuickBump('patch')}
                    className="px-2.5 py-1 rounded-md text-xs font-semibold font-mono-tabular border border-zinc-300 dark:border-zinc-700 text-zinc-800 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
                  >
                    + Correctif ({computeNextSemVer(brand.appVersion, 'patch')})
                  </button>
                  <button
                    type="button"
                    onClick={() => handleQuickBump('minor')}
                    className="px-2.5 py-1 rounded-md text-xs font-semibold font-mono-tabular border border-zinc-300 dark:border-zinc-700 text-zinc-800 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
                  >
                    + Mineure ({computeNextSemVer(brand.appVersion, 'minor')})
                  </button>
                  <button
                    type="button"
                    onClick={() => handleQuickBump('major')}
                    className="px-2.5 py-1 rounded-md text-xs font-semibold font-mono-tabular border border-zinc-300 dark:border-zinc-700 text-zinc-800 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
                  >
                    + Majeure ({computeNextSemVer(brand.appVersion, 'major')})
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label className="block text-xs font-semibold text-zinc-800 dark:text-zinc-200">
                    Numéro de version (SemVer)
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={32}
                    value={newVersion}
                    onChange={(e) => setNewVersion(e.target.value)}
                    placeholder="1.0.1"
                    className="w-full px-3.5 py-2 rounded-md border border-zinc-400 dark:border-zinc-600 bg-white dark:bg-zinc-950 text-sm font-mono-tabular font-medium text-zinc-950 dark:text-zinc-50"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs font-semibold text-zinc-800 dark:text-zinc-200">
                    Type d’évolution
                  </label>
                  <select
                    value={newReleaseType}
                    onChange={(e) => setNewReleaseType(e.target.value as AppVersionReleaseType)}
                    className="w-full px-3.5 py-2 rounded-md border border-zinc-400 dark:border-zinc-600 bg-white dark:bg-zinc-950 text-sm text-zinc-950 dark:text-zinc-50"
                  >
                    <option value="patch">Correctif (Patch)</option>
                    <option value="minor">Évolution (Mineure)</option>
                    <option value="major">Version majeure</option>
                  </select>
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-semibold text-zinc-800 dark:text-zinc-200">
                  Intitulé de la version (optionnel)
                </label>
                <input
                  type="text"
                  maxLength={120}
                  value={newVersionTitle}
                  onChange={(e) => setNewVersionTitle(e.target.value)}
                  placeholder="Ex. : Amélioration de la prévisualisation PDF"
                  className="w-full px-3.5 py-2 rounded-md border border-zinc-400 dark:border-zinc-600 bg-white dark:bg-zinc-950 text-sm text-zinc-950 dark:text-zinc-50"
                />
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-semibold text-zinc-800 dark:text-zinc-200">
                  Notes de version (optionnel)
                </label>
                <textarea
                  rows={2}
                  maxLength={1000}
                  value={newVersionNotes}
                  onChange={(e) => setNewVersionNotes(e.target.value)}
                  placeholder="Décrivez les changements apportés par cette version..."
                  className="w-full px-3.5 py-2 rounded-md border border-zinc-400 dark:border-zinc-600 bg-white dark:bg-zinc-950 text-sm text-zinc-950 dark:text-zinc-50"
                />
              </div>

              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={publishingVersion}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-md text-sm font-semibold text-white bg-brand disabled:opacity-50 cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  <span>{publishingVersion ? 'Publication...' : 'Publier et activer la version'}</span>
                </button>
              </div>
            </form>

            {/* Historique des versions */}
            <div className="space-y-3 pt-4 border-t border-zinc-200 dark:border-zinc-800">
              <div className="flex items-center justify-between">
                <h4 className="text-xs font-bold uppercase tracking-wide text-zinc-700 dark:text-zinc-300">
                  Historique des versions ({versions.length})
                </h4>
              </div>

              {loadingVersions ? (
                <p className="text-xs text-zinc-600 dark:text-zinc-400 py-3">
                  Chargement de l’historique des versions...
                </p>
              ) : versions.length === 0 ? (
                <p className="text-xs text-zinc-600 dark:text-zinc-400 py-3">
                  Aucune version enregistrée.
                </p>
              ) : (
                <div className="divide-y divide-zinc-200 dark:divide-zinc-800 rounded-md border border-zinc-300 dark:border-zinc-700 overflow-hidden">
                  {versions.map((entry) => {
                    const isEditing = editingVersionId === entry.id;
                    return (
                      <div
                        key={entry.id}
                        className={`p-4 ${
                          entry.isCurrent
                            ? 'bg-zinc-50/90 dark:bg-zinc-900/50'
                            : 'bg-white dark:bg-[#161920]'
                        }`}
                      >
                        {isEditing ? (
                          <form onSubmit={handleSaveVersionEdit} className="space-y-3">
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                              <input
                                type="text"
                                required
                                maxLength={32}
                                value={editVersionStr}
                                onChange={(e) => setEditVersionStr(e.target.value)}
                                className="px-3 py-1.5 rounded-md border border-zinc-400 dark:border-zinc-600 bg-white dark:bg-zinc-950 text-sm font-mono-tabular text-zinc-950 dark:text-zinc-50"
                              />
                              <select
                                value={editReleaseType}
                                onChange={(e) => setEditReleaseType(e.target.value as AppVersionReleaseType)}
                                className="px-3 py-1.5 rounded-md border border-zinc-400 dark:border-zinc-600 bg-white dark:bg-zinc-950 text-sm text-zinc-950 dark:text-zinc-50"
                              >
                                <option value="patch">Correctif (Patch)</option>
                                <option value="minor">Évolution (Mineure)</option>
                                <option value="major">Version majeure</option>
                              </select>
                            </div>
                            <input
                              type="text"
                              maxLength={120}
                              value={editVersionTitle}
                              onChange={(e) => setEditVersionTitle(e.target.value)}
                              placeholder="Intitulé de la version"
                              className="w-full px-3 py-1.5 rounded-md border border-zinc-400 dark:border-zinc-600 bg-white dark:bg-zinc-950 text-sm text-zinc-950 dark:text-zinc-50"
                            />
                            <textarea
                              rows={2}
                              maxLength={1000}
                              value={editVersionNotes}
                              onChange={(e) => setEditVersionNotes(e.target.value)}
                              placeholder="Notes de version"
                              className="w-full px-3 py-1.5 rounded-md border border-zinc-400 dark:border-zinc-600 bg-white dark:bg-zinc-950 text-sm text-zinc-950 dark:text-zinc-50"
                            />
                            <div className="flex justify-end gap-2">
                              <button
                                type="button"
                                onClick={() => setEditingVersionId(null)}
                                className="px-3 py-1.5 rounded-md text-xs font-semibold border border-zinc-300 dark:border-zinc-700 text-zinc-800 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
                              >
                                Annuler
                              </button>
                              <button
                                type="submit"
                                disabled={savingVersionEdit}
                                className="px-3 py-1.5 rounded-md text-xs font-semibold text-white bg-brand disabled:opacity-50 cursor-pointer"
                              >
                                {savingVersionEdit ? 'Enregistrement...' : 'Enregistrer'}
                              </button>
                            </div>
                          </form>
                        ) : (
                          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                            <div className="space-y-1 min-w-0">
                              <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                                <span className="font-mono-tabular text-sm font-bold text-zinc-950 dark:text-zinc-50">
                                  {brand.appName} v{entry.version}
                                </span>
                                <span className="text-xs font-semibold text-zinc-600 dark:text-zinc-400">
                                  {RELEASE_TYPE_LABELS[entry.releaseType]}
                                </span>
                                {entry.isCurrent && (
                                  <span className="inline-flex items-center gap-1 text-xs font-bold text-brand">
                                    <CheckCircle2 className="w-3.5 h-3.5" />
                                    <span>Active</span>
                                  </span>
                                )}
                              </div>
                              {entry.title && (
                                <p className="text-sm font-medium text-zinc-900 dark:text-zinc-100">
                                  {entry.title}
                                </p>
                              )}
                              {entry.notes && (
                                <p className="text-xs text-zinc-700 dark:text-zinc-300 whitespace-pre-line">
                                  {entry.notes}
                                </p>
                              )}
                              <p className="text-[11px] font-mono-tabular text-zinc-500 dark:text-zinc-400">
                                {formatDateFr(entry.releasedAt)} · {entry.createdByName}
                              </p>
                            </div>

                            <div className="flex items-center gap-1.5 shrink-0">
                              {!entry.isCurrent && (
                                <button
                                  type="button"
                                  disabled={activatingVersionId === entry.id}
                                  onClick={() => handleActivateVersion(entry)}
                                  className="px-2.5 py-1.5 rounded-md text-xs font-semibold border border-zinc-400 dark:border-zinc-600 text-zinc-900 dark:text-zinc-100 hover:bg-zinc-100 dark:hover:bg-zinc-800 disabled:opacity-50 cursor-pointer"
                                >
                                  {activatingVersionId === entry.id ? 'Activation...' : 'Activer'}
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => startEditVersion(entry)}
                                title="Modifier cette version"
                                className="p-1.5 rounded text-zinc-700 dark:text-zinc-200 hover:bg-zinc-200/70 dark:hover:bg-zinc-800 cursor-pointer"
                              >
                                <Edit2 className="w-4 h-4" />
                              </button>
                              {!entry.isCurrent && (
                                <button
                                  type="button"
                                  disabled={deletingVersionId === entry.id}
                                  onClick={() => handleDeleteVersion(entry)}
                                  title="Supprimer de l’historique"
                                  className="p-1.5 rounded text-red-600 dark:text-red-400 hover:text-red-700 hover:bg-red-50 dark:hover:bg-red-950/40 disabled:opacity-50 cursor-pointer"
                                >
                                  <Trash2 className="w-4 h-4" />
                                </button>
                              )}
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </section>
        </div>
      )}

      {/* Create / Edit Super Admin Modal */}
      {userModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-zinc-950/65"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-lg rounded-lg bg-white dark:bg-[#161920] border border-zinc-300 dark:border-zinc-700 shadow-2xl overflow-hidden">
            <div className="px-6 py-4 border-b border-zinc-300 dark:border-zinc-700 flex items-center justify-between">
              <h2 className="font-display text-base font-bold text-zinc-950 dark:text-zinc-50">
                {editingUser
                  ? `Modifier le Super Admin « ${editingUser.username} »`
                  : 'Créer un compte Super Administrateur'}
              </h2>
              <button
                type="button"
                onClick={() => setUserModalOpen(false)}
                className="p-1.5 rounded text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveSuperAdmin} className="p-6 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1">
                  <label className="text-xs font-semibold text-zinc-800 dark:text-zinc-200">Identifiant *</label>
                  <input
                    type="text"
                    required
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder="ex. superadmin"
                    className="w-full px-3 py-2 rounded-md border border-zinc-400 dark:border-zinc-600 bg-white dark:bg-zinc-950 text-sm font-medium text-zinc-950 dark:text-zinc-50"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-semibold text-zinc-800 dark:text-zinc-200">Nom complet *</label>
                  <input
                    type="text"
                    required
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="ex. Administrateur Principal"
                    className="w-full px-3 py-2 rounded-md border border-zinc-400 dark:border-zinc-600 bg-white dark:bg-zinc-950 text-sm font-medium text-zinc-950 dark:text-zinc-50"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1">
                  <label className="text-xs font-semibold text-zinc-800 dark:text-zinc-200">Intitulé du rôle</label>
                  <input
                    type="text"
                    value={roleLabel}
                    onChange={(e) => setRoleLabel(e.target.value)}
                    placeholder="Super Administrateur"
                    className="w-full px-3 py-2 rounded-md border border-zinc-400 dark:border-zinc-600 bg-white dark:bg-zinc-950 text-sm font-medium text-zinc-950 dark:text-zinc-50"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-semibold text-zinc-800 dark:text-zinc-200">
                    Mot de passe {editingUser ? '(laisser vide pour conserver)' : '*'}
                  </label>
                  <input
                    type="password"
                    required={!editingUser}
                    minLength={4}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="••••••••"
                    className="w-full px-3 py-2 rounded-md border border-zinc-400 dark:border-zinc-600 bg-white dark:bg-zinc-950 text-sm font-medium text-zinc-950 dark:text-zinc-50"
                  />
                </div>
              </div>

              <div className="py-3 px-4 rounded-md bg-zinc-50 dark:bg-zinc-950 border border-zinc-300 dark:border-zinc-700">
                <label className="inline-flex items-center gap-2 text-sm font-semibold text-zinc-900 dark:text-zinc-100 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={isActive}
                    disabled={
                      editingUser?.id === currentUser.id ||
                      (editingUser?.isActive === true && activeSuperAdminCount <= 1)
                    }
                    onChange={(e) => setIsActive(e.target.checked)}
                    className="rounded border-zinc-400 disabled:opacity-50"
                  />
                  <span>Compte actif</span>
                </label>
                <p className="text-xs font-medium text-zinc-600 dark:text-zinc-400 mt-1">
                  Les comptes super administrateurs disposent de l’accès intégral sur tous les sites, classeurs et
                  réglages système.
                </p>
              </div>

              <div className="flex justify-end gap-2 pt-2 border-t border-zinc-200 dark:border-zinc-800">
                <button
                  type="button"
                  onClick={() => setUserModalOpen(false)}
                  className="px-4 py-2 rounded-md text-sm font-semibold border border-zinc-400 dark:border-zinc-600 text-zinc-900 dark:text-zinc-100 cursor-pointer"
                >
                  Annuler
                </button>
                <button
                  type="submit"
                  disabled={savingUser}
                  className="px-4 py-2 rounded-md text-sm font-semibold text-white bg-brand disabled:opacity-50 cursor-pointer"
                >
                  {savingUser ? 'Enregistrement...' : editingUser ? 'Mettre à jour' : 'Créer le Super Admin'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Confirm delete Super Admin */}
      {confirmDeleteUser && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-zinc-950/65"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md rounded-lg bg-white dark:bg-[#161920] border border-zinc-300 dark:border-zinc-700 p-6 space-y-4 shadow-xl">
            <h3 className="font-display text-base font-bold text-zinc-950 dark:text-zinc-50">
              Envoyer « {confirmDeleteUser.fullName} » à la corbeille ?
            </h3>
            <p className="text-sm font-medium text-zinc-700 dark:text-zinc-300">
              Ses sessions actives seront révoquées immédiatement et ce compte super administrateur sera placé dans la
              corbeille (conservé 30 jours avant suppression définitive).
            </p>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setConfirmDeleteUser(null)}
                className="px-4 py-2 rounded-md text-sm font-semibold border border-zinc-400 dark:border-zinc-600 text-zinc-900 dark:text-zinc-100 cursor-pointer"
              >
                Annuler
              </button>
              <button
                type="button"
                onClick={handleDeleteSuperAdmin}
                className="px-4 py-2 rounded-md text-sm font-semibold text-white bg-red-600 hover:bg-red-700 cursor-pointer"
              >
                Mettre à la corbeille
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Full data reset modal (10-char alphanumeric code + 30s cancellable countdown) */}
      {resetModalOpen && (
        <div
          className="fixed inset-0 z-[55] flex items-center justify-center p-4 bg-zinc-950/70"
          role="dialog"
          aria-modal="true"
          aria-label="Réinitialisation complète des données"
        >
          <div className="w-full max-w-md rounded-lg bg-white dark:bg-[#161920] border border-zinc-300 dark:border-zinc-700 p-6 space-y-4 shadow-2xl">
            <div className="flex items-start gap-3">
              <AlertTriangle className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
              <div className="space-y-1">
                <h3 className="font-display text-base font-bold text-zinc-950 dark:text-zinc-50">
                  Réinitialiser toutes les données
                </h3>
                <p className="text-xs font-medium text-zinc-700 dark:text-zinc-300 leading-relaxed">
                  Cette action supprimera définitivement tous les documents, sites (y compris le site principal),
                  classeurs (y compris le classeur principal), années, assurances, centres, groupes, partages,
                  utilisateurs secondaires, l’historique de traçabilité et les réglages de personnalisation. Seul votre
                  compte super administrateur actif sera conservé.
                </p>
              </div>
            </div>

            {resetStage === 'loading' && (
              <div className="py-6 text-center text-sm font-medium text-zinc-600 dark:text-zinc-400">
                Génération du code de validation...
              </div>
            )}

            {resetStage === 'verify' && (
              <form onSubmit={handleValidateResetCode} className="space-y-4">
                <div className="p-3.5 rounded-md bg-zinc-100 dark:bg-zinc-900 border border-zinc-300 dark:border-zinc-700 text-center space-y-1.5">
                  <p className="text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                    Saisissez le code alphanumérique ci-dessous (10 caractères) pour confirmer :
                  </p>
                  <p className="font-mono-tabular text-xl font-bold tracking-[0.22em] text-red-700 dark:text-red-400 select-all">
                    {resetChallengeCode}
                  </p>
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs font-semibold text-zinc-800 dark:text-zinc-200">
                    Code de validation (10 caractères alphanumériques)
                  </label>
                  <input
                    type="text"
                    autoFocus
                    maxLength={10}
                    value={resetCodeInput}
                    onChange={(e) => {
                      const next = e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 10);
                      setResetCodeInput(next);
                      if (resetError) setResetError(null);
                    }}
                    placeholder="EX: A1B2C3D4E5"
                    className="w-full px-3.5 py-2.5 rounded-md border border-zinc-400 dark:border-zinc-600 bg-white dark:bg-zinc-950 font-mono-tabular text-base font-bold tracking-[0.18em] text-center uppercase text-zinc-950 dark:text-zinc-50 focus:outline-none focus:border-red-600"
                  />
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-red-700 dark:text-red-400">{resetError || ''}</span>
                    <span className="font-mono-tabular font-semibold text-zinc-600 dark:text-zinc-400">
                      {resetCodeInput.length}/10
                    </span>
                  </div>
                </div>

                <div className="flex justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => handleCancelReset(false)}
                    className="px-4 py-2 rounded-md text-sm font-semibold border border-zinc-400 dark:border-zinc-600 text-zinc-900 dark:text-zinc-100 cursor-pointer"
                  >
                    Annuler
                  </button>
                  <button
                    type="submit"
                    disabled={resetCodeInput.length !== 10}
                    className="px-4 py-2 rounded-md text-sm font-semibold text-white bg-red-600 hover:bg-red-700 disabled:opacity-45 cursor-pointer"
                  >
                    Valider la réinitialisation
                  </button>
                </div>
              </form>
            )}

            {(resetStage === 'countdown' || resetStage === 'executing') && (
              <div className="space-y-4">
                <div className="p-4 rounded-md bg-red-50 dark:bg-red-950/35 border border-red-300 dark:border-red-900 text-center space-y-2.5">
                  <p className="text-xs font-bold uppercase tracking-wider text-red-700 dark:text-red-400">
                    {resetStage === 'executing'
                      ? 'Suppression des données en cours...'
                      : 'Réinitialisation imminente'}
                  </p>
                  <p className="font-mono-tabular text-4xl font-bold text-red-700 dark:text-red-400">
                    {resetCountdown}
                  </p>
                  <div className="w-full h-2 rounded-full bg-red-200 dark:bg-red-950 overflow-hidden">
                    <div
                      className="h-full bg-red-600 transition-all duration-1000 ease-linear"
                      style={{ width: `${Math.max(0, Math.min(100, (resetCountdown / 30) * 100))}%` }}
                    />
                  </div>
                  <p className="text-xs font-medium text-red-900 dark:text-red-200">
                    Vous pouvez encore annuler cette opération avant la fin du décompte.
                  </p>
                </div>

                <div className="flex justify-end">
                  <button
                    type="button"
                    disabled={resetStage === 'executing'}
                    onClick={() => handleCancelReset(true)}
                    className="w-full px-4 py-2.5 rounded-md text-sm font-bold border-2 border-zinc-900 dark:border-zinc-200 bg-white dark:bg-zinc-900 text-zinc-950 dark:text-zinc-50 hover:bg-zinc-100 dark:hover:bg-zinc-800 disabled:opacity-50 cursor-pointer"
                  >
                    Annuler la réinitialisation
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
