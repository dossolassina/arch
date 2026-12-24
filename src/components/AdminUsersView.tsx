import { useEffect, useState, type FormEvent } from 'react';
import { ChevronDown, ChevronRight, Edit2, Layers, MapPin, Shield, Trash2, UserPlus, X } from 'lucide-react';
import type { GedSite, UserPermissions, UserProfile } from '../types/ged.ts';
import { api } from '../lib/api.ts';
import { formatDateFr } from '../lib/format.ts';

interface AdminUsersViewProps {
  currentUser: UserProfile;
  sites: GedSite[];
  onCurrentUserUpdated?: (user: UserProfile) => void;
  onToast: (type: 'success' | 'error' | 'info', message: string) => void;
}

type EditablePermissionKey = Exclude<keyof UserPermissions, 'manageStructure'>;

const DOCUMENT_PERMISSION_META: Array<{ key: EditablePermissionKey; short: string; label: string; desc: string }> = [
  { key: 'read', short: 'Lecture', label: 'Lecture & Prévisualisation', desc: 'Consulter les dossiers et ouvrir la visionneuse' },
  { key: 'uploadScan', short: 'Ajout/Scan', label: 'Téléversement & Scan', desc: 'Ajouter, numériser et éditer les métadonnées' },
  { key: 'download', short: 'Téléch.', label: 'Téléchargement', desc: 'Sauvegarder les fichiers sur l’appareil' },
  { key: 'share', short: 'Partage', label: 'Partage par lien', desc: 'Générer et révoquer des liens de partage' },
  { key: 'print', short: 'Impression', label: 'Impression', desc: 'Imprimer directement les documents' },
  { key: 'moveCopy', short: 'Copie/Dépl.', label: 'Copier / Couper / Déplacer', desc: 'Transférer des fichiers entre groupes et centres' },
  { key: 'trashManage', short: 'Corbeille', label: 'Corbeille & Suppression', desc: 'Supprimer, restaurer ou purger définitivement' },
];

const STRUCTURE_PERMISSION_META: Array<{ key: EditablePermissionKey; short: string; label: string; desc: string }> = [
  { key: 'manageSites', short: 'Sites', label: 'Gestion des sites', desc: 'Créer, renommer ou supprimer des sites' },
  {
    key: 'manageClassifications',
    short: 'Classeurs',
    label: 'Gestion des classeurs',
    desc: 'Créer, renommer, changer le type (Assurance / Centre) ou supprimer',
  },
  {
    key: 'managePeriods',
    short: 'Années/Mois',
    label: 'Gestion des années & mois',
    desc: 'Créer, renommer ou supprimer les années et mois',
  },
  {
    key: 'manageEntities',
    short: 'Ass./Grp./Ctr.',
    label: 'Gestion des assurances, groupes & centres',
    desc: 'Créer, renommer ou supprimer les assurances, groupes et centres',
  },
];

const ALL_PERMISSION_META = [...DOCUMENT_PERMISSION_META, ...STRUCTURE_PERMISSION_META];

function withDerivedStructure(perms: Omit<UserPermissions, 'manageStructure'>): UserPermissions {
  return {
    ...perms,
    manageStructure:
      perms.manageSites || perms.manageClassifications || perms.managePeriods || perms.manageEntities,
  };
}

const DEFAULT_READER_PERMS: UserPermissions = withDerivedStructure({
  read: true,
  uploadScan: false,
  download: true,
  share: false,
  print: true,
  moveCopy: false,
  trashManage: false,
  manageSites: false,
  manageClassifications: false,
  managePeriods: false,
  manageEntities: false,
});

const ALL_TRUE_PERMS: UserPermissions = withDerivedStructure({
  read: true,
  uploadScan: true,
  download: true,
  share: true,
  print: true,
  moveCopy: true,
  trashManage: true,
  manageSites: true,
  manageClassifications: true,
  managePeriods: true,
  manageEntities: true,
});

export function AdminUsersView({ currentUser, sites, onCurrentUserUpdated, onToast }: AdminUsersViewProps) {
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [loading, setLoading] = useState(true);
  const [modalOpen, setModalOpen] = useState(false);
  const [editingUser, setEditingUser] = useState<UserProfile | null>(null);
  const [confirmDeleteUser, setConfirmDeleteUser] = useState<UserProfile | null>(null);

  // Form state
  const [username, setUsername] = useState('');
  const [fullName, setFullName] = useState('');
  const [roleLabel, setRoleLabel] = useState('Collaborateur');
  const [password, setPassword] = useState('');
  const [isAdmin, setIsAdmin] = useState(false);
  const [isActive, setIsActive] = useState(true);
  const [permissions, setPermissions] = useState<UserPermissions>({ ...DEFAULT_READER_PERMS });
  const [workSiteMode, setWorkSiteMode] = useState<'all' | 'specific'>('all');
  const [scopeMode, setScopeMode] = useState<'all' | 'restricted'>('all');
  const [allowedSiteIds, setAllowedSiteIds] = useState<string[]>([]);
  const [allowedClassificationIds, setAllowedClassificationIds] = useState<string[]>([]);
  const [allowedCompanyIds, setAllowedCompanyIds] = useState<string[]>([]);
  const [allowedSubCompanyIds, setAllowedSubCompanyIds] = useState<string[]>([]);
  const [expandedScopeNodes, setExpandedScopeNodes] = useState<Record<string, boolean>>({});
  const [saving, setSaving] = useState(false);

  const loadUsers = () => {
    setLoading(true);
    api
      .getUsers()
      .then((res) => setUsers(res.users))
      .catch((err: any) => onToast('error', err?.message || 'Erreur de chargement des utilisateurs.'))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    loadUsers();
  }, []);

  const initExpandedNodes = () => {
    const next: Record<string, boolean> = {};
    for (const s of sites) {
      next[s.id] = true;
    }
    setExpandedScopeNodes(next);
  };

  const openCreateModal = () => {
    setEditingUser(null);
    setUsername('');
    setFullName('');
    setRoleLabel('Collaborateur');
    setPassword('');
    setIsAdmin(false);
    setIsActive(true);
    setPermissions({ ...DEFAULT_READER_PERMS });
    setWorkSiteMode('all');
    setScopeMode('all');
    setAllowedSiteIds([]);
    setAllowedClassificationIds([]);
    setAllowedCompanyIds([]);
    setAllowedSubCompanyIds([]);
    initExpandedNodes();
    setModalOpen(true);
  };

  const openEditModal = (u: UserProfile) => {
    setEditingUser(u);
    setUsername(u.username);
    setFullName(u.fullName);
    setRoleLabel(u.roleLabel);
    setPassword('');
    setIsAdmin(u.isAdmin);
    setIsActive(u.isActive);
    setPermissions(withDerivedStructure({ ...u.permissions }));
    const nextAllowedSites = [...(u.allowedSiteIds || [])];
    setWorkSiteMode(!u.isAdmin && u.scopeMode === 'restricted' && nextAllowedSites.length > 0 ? 'specific' : 'all');
    setScopeMode(u.scopeMode);
    setAllowedSiteIds(nextAllowedSites);
    setAllowedClassificationIds([...(u.allowedClassificationIds || [])]);
    setAllowedCompanyIds([...(u.allowedCompanyIds || [])]);
    setAllowedSubCompanyIds([...(u.allowedSubCompanyIds || [])]);
    initExpandedNodes();
    setModalOpen(true);
  };

  const togglePermission = (key: EditablePermissionKey, checked: boolean) => {
    setPermissions((prev) => withDerivedStructure({ ...prev, [key]: checked }));
  };

  const toggleScopeExpand = (id: string) => {
    setExpandedScopeNodes((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const toggleIdInList = (setter: (fn: (prev: string[]) => string[]) => void, id: string) => {
    setter((prev) => (prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]));
  };

  const handleSelectWorkSiteMode = (mode: 'all' | 'specific') => {
    setWorkSiteMode(mode);
    if (mode === 'all') {
      setAllowedSiteIds([]);
      if (
        allowedClassificationIds.length === 0 &&
        allowedCompanyIds.length === 0 &&
        allowedSubCompanyIds.length === 0
      ) {
        setScopeMode('all');
      }
    } else {
      setScopeMode('restricted');
    }
  };

  const handleToggleWorkSite = (siteId: string) => {
    setAllowedSiteIds((prev) => {
      const next = prev.includes(siteId) ? prev.filter((id) => id !== siteId) : [...prev, siteId];
      if (next.length > 0) {
        setWorkSiteMode('specific');
        setScopeMode('restricted');
      }
      return next;
    });
  };

  const handleToggleScopeSite = (siteId: string) => {
    setAllowedSiteIds((prev) => {
      const next = prev.includes(siteId) ? prev.filter((id) => id !== siteId) : [...prev, siteId];
      setWorkSiteMode(next.length > 0 ? 'specific' : 'all');
      return next;
    });
  };

  const toggleMonthGroupsScope = (subIds: string[]) => {
    const allChecked = subIds.length > 0 && subIds.every((id) => allowedSubCompanyIds.includes(id));
    setAllowedSubCompanyIds((prev) => {
      if (allChecked) {
        return prev.filter((id) => !subIds.includes(id));
      }
      const next = new Set(prev);
      for (const id of subIds) next.add(id);
      return Array.from(next);
    });
  };

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    if (!isAdmin && workSiteMode === 'specific' && allowedSiteIds.length === 0) {
      onToast('error', 'Veuillez sélectionner au moins un site d’activité ou choisir « Tous les sites ».');
      return;
    }
    setSaving(true);
    try {
      const normalizedPerms = isAdmin ? ALL_TRUE_PERMS : withDerivedStructure(permissions);
      const restricted = !isAdmin && (workSiteMode === 'specific' || scopeMode === 'restricted');

      if (editingUser) {
        const res = await api.updateUser(editingUser.id, {
          username: username.trim(),
          fullName,
          roleLabel,
          password: password || undefined,
          isAdmin,
          isActive,
          permissions: normalizedPerms,
          scopeMode: restricted ? 'restricted' : 'all',
          allowedSiteIds: restricted ? allowedSiteIds : [],
          allowedClassificationIds: restricted ? allowedClassificationIds : [],
          allowedCompanyIds: restricted ? allowedCompanyIds : [],
          allowedSubCompanyIds: restricted ? allowedSubCompanyIds : [],
        });
        if (editingUser.id === currentUser.id && onCurrentUserUpdated) {
          onCurrentUserUpdated(res.user);
        }
        onToast('success', `Compte « ${res.user.username} » mis à jour.`);
      } else {
        await api.createUser({
          username,
          fullName,
          roleLabel,
          password,
          isAdmin,
          isActive,
          permissions: normalizedPerms,
          scopeMode: restricted ? 'restricted' : 'all',
          allowedSiteIds: restricted ? allowedSiteIds : [],
          allowedClassificationIds: restricted ? allowedClassificationIds : [],
          allowedCompanyIds: restricted ? allowedCompanyIds : [],
          allowedSubCompanyIds: restricted ? allowedSubCompanyIds : [],
        });
        onToast('success', `Utilisateur « ${username} » créé.`);
      }
      setModalOpen(false);
      loadUsers();
    } catch (err: any) {
      onToast('error', err?.message || 'Enregistrement impossible.');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteUser = async () => {
    if (!confirmDeleteUser) return;
    try {
      await api.deleteUser(confirmDeleteUser.id);
      onToast('info', `Compte « ${confirmDeleteUser.username} » supprimé.`);
      setConfirmDeleteUser(null);
      loadUsers();
    } catch (err: any) {
      onToast('error', err?.message || 'Suppression impossible.');
    }
  };

  const summarizePerms = (u: UserProfile) => {
    if (u.isAdmin) return 'Accès administrateur complet';
    const enabled = ALL_PERMISSION_META.filter((m) => u.permissions[m.key]).map((m) => m.short);
    return enabled.length ? enabled.join(' · ') : 'Aucun droit actif';
  };

  const summarizeScope = (u: UserProfile) => {
    if (u.isAdmin || u.scopeMode === 'all') return 'Tous les sites';
    const parts: string[] = [];
    if (u.allowedSiteIds?.length) {
      const names = u.allowedSiteIds
        .map((id) => sites.find((s) => s.id === id)?.name)
        .filter((name): name is string => Boolean(name));
      parts.push(
        names.length > 0
          ? names.join(', ')
          : `${u.allowedSiteIds.length} site${u.allowedSiteIds.length > 1 ? 's' : ''}`
      );
    }
    if (u.allowedClassificationIds?.length) parts.push(`${u.allowedClassificationIds.length} clas.`);
    if (u.allowedCompanyIds?.length) parts.push(`${u.allowedCompanyIds.length} ass.`);
    if (u.allowedSubCompanyIds?.length) parts.push(`${u.allowedSubCompanyIds.length} grp./ctr.`);
    return parts.length ? parts.join(' · ') : 'Restreint (aucun accès)';
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-zinc-950 dark:text-zinc-50 tracking-tight">
            Administration · Utilisateurs & Droits
          </h1>
        </div>
        <button
          type="button"
          onClick={openCreateModal}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-md text-sm font-semibold text-white bg-brand cursor-pointer whitespace-nowrap self-start sm:self-auto"
        >
          <UserPlus className="w-4 h-4" />
          <span>Nouvel utilisateur</span>
        </button>
      </div>

      <div className="rounded-lg bg-white dark:bg-[#161920] border border-zinc-300 dark:border-zinc-700 overflow-hidden">
        {loading ? (
          <div className="p-10 text-center text-sm font-medium text-zinc-700 dark:text-zinc-300">
            Chargement des utilisateurs...
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-zinc-100 dark:bg-zinc-800/80 border-b border-zinc-300 dark:border-zinc-700 text-xs font-bold text-zinc-800 dark:text-zinc-200">
                  <th className="py-3 px-5">Utilisateur</th>
                  <th className="py-3 px-4">Rôle & Permissions</th>
                  <th className="py-3 px-4">Site(s) d’activité</th>
                  <th className="py-3 px-4">Statut</th>
                  <th className="py-3 px-4 text-right">Créé le</th>
                  <th className="py-3 px-5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-200 dark:divide-zinc-800 text-sm">
                {users.map((u) => (
                  <tr key={u.id} className="hover:bg-zinc-50 dark:hover:bg-zinc-800/40">
                    <td className="py-3.5 px-5">
                      <p className="font-semibold text-zinc-950 dark:text-zinc-50">{u.fullName}</p>
                      <p className="text-xs font-mono-tabular font-medium text-zinc-600 dark:text-zinc-400">@{u.username}</p>
                    </td>
                    <td className="py-3.5 px-4 max-w-[340px]">
                      <p className="text-[13px] font-bold text-zinc-900 dark:text-zinc-100 flex items-center gap-1.5">
                        {u.isAdmin && <Shield className="w-3.5 h-3.5 text-brand" />}
                        <span>{u.roleLabel}</span>
                      </p>
                      <p className="text-xs font-medium text-zinc-700 dark:text-zinc-300 truncate mt-0.5" title={summarizePerms(u)}>
                        {summarizePerms(u)}
                      </p>
                    </td>
                    <td className="py-3.5 px-4 text-[13px] font-medium text-zinc-800 dark:text-zinc-200 whitespace-nowrap">
                      {summarizeScope(u)}
                    </td>
                    <td className="py-3.5 px-4 text-xs font-bold whitespace-nowrap">
                      <span className={u.isActive ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-700 dark:text-red-400'}>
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
                          title="Modifier les droits"
                          className="p-1.5 rounded text-zinc-700 dark:text-zinc-200 hover:bg-zinc-200/70 dark:hover:bg-zinc-800 cursor-pointer"
                        >
                          <Edit2 className="w-4 h-4" />
                        </button>
                        {u.id !== currentUser.id && (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteUser(u)}
                            title="Supprimer le compte"
                            className="p-1.5 rounded text-red-600 dark:text-red-400 hover:text-red-700 hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Create / Edit RBAC Modal */}
      {modalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-zinc-950/65"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-2xl max-h-[92vh] flex flex-col rounded-lg bg-white dark:bg-[#161920] border border-zinc-300 dark:border-zinc-700 shadow-2xl overflow-hidden">
            <div className="px-6 py-4 border-b border-zinc-300 dark:border-zinc-700 flex items-center justify-between">
              <h2 className="font-display text-base font-bold text-zinc-950 dark:text-zinc-50">
                {editingUser ? `Modifier le compte « ${editingUser.username} »` : 'Créer un compte utilisateur'}
              </h2>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="p-1.5 rounded text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSave} className="flex-1 overflow-y-auto p-6 space-y-6">
              {/* Identity fields */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1">
                  <label className="text-xs font-semibold text-zinc-800 dark:text-zinc-200">Identifiant *</label>
                  <input
                    type="text"
                    required
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder="ex. m.dupont"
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
                    placeholder="ex. Marc Dupont"
                    className="w-full px-3 py-2 rounded-md border border-zinc-400 dark:border-zinc-600 bg-white dark:bg-zinc-950 text-sm font-medium text-zinc-950 dark:text-zinc-50"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-semibold text-zinc-800 dark:text-zinc-200">Intitulé du rôle</label>
                  <input
                    type="text"
                    value={roleLabel}
                    onChange={(e) => setRoleLabel(e.target.value)}
                    placeholder="ex. Comptable, Auditeur"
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

              {/* Admin & active switches */}
              <div className="flex flex-wrap items-center gap-6 py-3 px-4 rounded-md bg-zinc-50 dark:bg-zinc-950 border border-zinc-300 dark:border-zinc-700">
                <label className="inline-flex items-center gap-2 text-sm font-semibold text-zinc-900 dark:text-zinc-100 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={isAdmin}
                    onChange={(e) => setIsAdmin(e.target.checked)}
                    className="rounded border-zinc-400"
                  />
                  <span>Administrateur (tous droits + personnalisation)</span>
                </label>

                <label className="inline-flex items-center gap-2 text-sm font-semibold text-zinc-900 dark:text-zinc-100 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={isActive}
                    onChange={(e) => setIsActive(e.target.checked)}
                    className="rounded border-zinc-400"
                  />
                  <span>Compte actif</span>
                </label>
              </div>

              {/* Site d'activité */}
              <div className="space-y-3 p-4 rounded-md border border-zinc-300 dark:border-zinc-700 bg-zinc-50/70 dark:bg-zinc-950">
                <div className="flex items-center gap-2">
                  <MapPin className="w-4 h-4 text-brand shrink-0" />
                  <h3 className="text-xs font-bold text-zinc-950 dark:text-zinc-50">
                    Site d’activité
                  </h3>
                </div>

                {isAdmin ? (
                  <p className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
                    Tous les sites (les administrateurs travaillent sur l’ensemble des sites).
                  </p>
                ) : (
                  <>
                    <div className="flex flex-wrap items-center gap-5 text-sm font-medium">
                      <label className="inline-flex items-center gap-2 cursor-pointer">
                        <input
                          type="radio"
                          name="workSiteMode"
                          checked={workSiteMode === 'all'}
                          onChange={() => handleSelectWorkSiteMode('all')}
                        />
                        <span className="text-zinc-900 dark:text-zinc-100">Tous les sites</span>
                      </label>
                      <label className="inline-flex items-center gap-2 cursor-pointer">
                        <input
                          type="radio"
                          name="workSiteMode"
                          checked={workSiteMode === 'specific'}
                          onChange={() => handleSelectWorkSiteMode('specific')}
                        />
                        <span className="text-zinc-900 dark:text-zinc-100">Site(s) spécifique(s)</span>
                      </label>
                    </div>

                    {workSiteMode === 'specific' && (
                      <div className="pt-1">
                        {sites.length === 0 ? (
                          <p className="text-xs font-medium text-zinc-600 dark:text-zinc-400">
                            Aucun site disponible.
                          </p>
                        ) : (
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                            {sites.map((site) => {
                              const checked = allowedSiteIds.includes(site.id);
                              return (
                                <label
                                  key={site.id}
                                  className={`flex items-center gap-2.5 px-3 py-2 rounded-md border text-xs font-semibold cursor-pointer transition-colors ${
                                    checked
                                      ? 'border-brand bg-brand-soft text-brand'
                                      : 'border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#161920] text-zinc-900 dark:text-zinc-100 hover:bg-zinc-100/70 dark:hover:bg-zinc-800/60'
                                  }`}
                                >
                                  <input
                                    type="checkbox"
                                    checked={checked}
                                    onChange={() => handleToggleWorkSite(site.id)}
                                    className="rounded border-zinc-400"
                                  />
                                  <MapPin className="w-3.5 h-3.5 shrink-0" />
                                  <span className="truncate">{site.name}</span>
                                </label>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    )}
                  </>
                )}
              </div>

              {/* Granular permissions matrix */}
              {!isAdmin && (
                <>
                  <div className="space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="text-xs font-bold text-zinc-900 dark:text-zinc-100">
                        Permissions granulaires
                      </h3>
                      <div className="flex flex-wrap items-center gap-2 text-xs font-semibold">
                        <button
                          type="button"
                          onClick={() =>
                            setPermissions(
                              withDerivedStructure({
                                read: true,
                                uploadScan: false,
                                download: false,
                                share: false,
                                print: false,
                                moveCopy: false,
                                trashManage: false,
                                manageSites: false,
                                manageClassifications: false,
                                managePeriods: false,
                                manageEntities: false,
                              })
                            )
                          }
                          className="text-brand hover:underline cursor-pointer"
                        >
                          Lecture seule
                        </button>
                        <span className="text-zinc-400 dark:text-zinc-600">·</span>
                        <button
                          type="button"
                          onClick={() =>
                            setPermissions(
                              withDerivedStructure({
                                read: true,
                                uploadScan: true,
                                download: true,
                                share: true,
                                print: true,
                                moveCopy: true,
                                trashManage: false,
                                manageSites: false,
                                manageClassifications: false,
                                managePeriods: false,
                                manageEntities: false,
                              })
                            )
                          }
                          className="text-brand hover:underline cursor-pointer"
                        >
                          Opérateur
                        </button>
                        <span className="text-zinc-400 dark:text-zinc-600">·</span>
                        <button
                          type="button"
                          onClick={() =>
                            setPermissions(
                              withDerivedStructure({
                                read: true,
                                uploadScan: true,
                                download: true,
                                share: true,
                                print: true,
                                moveCopy: true,
                                trashManage: true,
                                manageSites: false,
                                manageClassifications: false,
                                managePeriods: true,
                                manageEntities: true,
                              })
                            )
                          }
                          className="text-brand hover:underline cursor-pointer"
                        >
                          Gestionnaire
                        </button>
                        <span className="text-zinc-400 dark:text-zinc-600">·</span>
                        <button
                          type="button"
                          onClick={() => setPermissions({ ...ALL_TRUE_PERMS })}
                          className="text-brand hover:underline cursor-pointer"
                        >
                          Tout cocher
                        </button>
                      </div>
                    </div>

                    {/* Documents actions */}
                    <div className="space-y-2">
                      <p className="text-[11px] font-bold uppercase tracking-wider text-zinc-600 dark:text-zinc-400">
                        Documents
                      </p>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        {DOCUMENT_PERMISSION_META.map((item) => (
                          <label
                            key={item.key}
                            className="flex items-start gap-2.5 p-3 rounded-md border border-zinc-300 dark:border-zinc-700 hover:bg-zinc-50 dark:hover:bg-zinc-800/50 cursor-pointer"
                          >
                            <input
                              type="checkbox"
                              checked={permissions[item.key]}
                              onChange={(e) => togglePermission(item.key, e.target.checked)}
                              className="mt-0.5 rounded border-zinc-400"
                            />
                            <div>
                              <p className="text-xs font-bold text-zinc-950 dark:text-zinc-50">{item.label}</p>
                              <p className="text-[11px] font-medium text-zinc-700 dark:text-zinc-300">{item.desc}</p>
                            </div>
                          </label>
                        ))}
                      </div>
                    </div>

                    {/* Arborescence structure actions */}
                    <div className="space-y-2">
                      <p className="text-[11px] font-bold uppercase tracking-wider text-zinc-600 dark:text-zinc-400">
                        Arborescence (Sites, Classeurs, Périodes & Entités)
                      </p>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        {STRUCTURE_PERMISSION_META.map((item) => (
                          <label
                            key={item.key}
                            className="flex items-start gap-2.5 p-3 rounded-md border border-zinc-300 dark:border-zinc-700 hover:bg-zinc-50 dark:hover:bg-zinc-800/50 cursor-pointer"
                          >
                            <input
                              type="checkbox"
                              checked={permissions[item.key]}
                              onChange={(e) => togglePermission(item.key, e.target.checked)}
                              className="mt-0.5 rounded border-zinc-400"
                            />
                            <div>
                              <p className="text-xs font-bold text-zinc-950 dark:text-zinc-50">{item.label}</p>
                              <p className="text-[11px] font-medium text-zinc-700 dark:text-zinc-300">{item.desc}</p>
                            </div>
                          </label>
                        ))}
                      </div>
                    </div>
                  </div>

                  {/* Hierarchical scope restrictions: Site -> Classeur -> Période -> Assurance -> Groupe / Centre */}
                  <div className="space-y-3 pt-2 border-t border-zinc-300 dark:border-zinc-700">
                    <h3 className="text-xs font-bold text-zinc-900 dark:text-zinc-100">
                      Périmètre d’accès dans l’arborescence
                    </h3>
                    <div className="flex flex-wrap items-center gap-4 text-sm font-medium">
                      <label className="inline-flex items-center gap-2 cursor-pointer">
                        <input
                          type="radio"
                          name="scopeMode"
                          checked={scopeMode === 'all'}
                          onChange={() => {
                            setScopeMode('all');
                            setWorkSiteMode('all');
                            setAllowedSiteIds([]);
                          }}
                        />
                        <span className="text-zinc-900 dark:text-zinc-100">Accès global (toute l’arborescence)</span>
                      </label>
                      <label className="inline-flex items-center gap-2 cursor-pointer">
                        <input
                          type="radio"
                          name="scopeMode"
                          checked={scopeMode === 'restricted'}
                          onChange={() => setScopeMode('restricted')}
                        />
                        <span className="text-zinc-900 dark:text-zinc-100">Accès restreint</span>
                      </label>
                    </div>

                    {scopeMode === 'restricted' && (
                      <div className="max-h-64 overflow-y-auto p-3 rounded-md border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-950 space-y-2.5">
                        {sites.length === 0 ? (
                          <p className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
                            Aucun site disponible dans l’arborescence.
                          </p>
                        ) : (
                          sites.map((site) => {
                            const siteChecked = allowedSiteIds.includes(site.id);
                            const siteOpen = Boolean(expandedScopeNodes[site.id]);

                            return (
                              <div
                                key={site.id}
                                className="rounded-md border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#161920] p-2.5 space-y-2"
                              >
                                <div className="flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => toggleScopeExpand(site.id)}
                                    className="p-0.5 text-zinc-600 dark:text-zinc-400 hover:text-zinc-950 dark:hover:text-white cursor-pointer"
                                    aria-label={`Déplier ${site.name}`}
                                  >
                                    {siteOpen ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
                                  </button>
                                  <label className="flex items-center gap-2 text-xs font-bold text-zinc-950 dark:text-zinc-50 cursor-pointer flex-1 min-w-0">
                                    <input
                                      type="checkbox"
                                      checked={siteChecked}
                                      onChange={() => handleToggleScopeSite(site.id)}
                                    />
                                    <MapPin className="w-3.5 h-3.5 text-brand shrink-0" />
                                    <span className="truncate">{site.name}</span>
                                    <span className="text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                                      ({site.classifications.length} classeur{site.classifications.length > 1 ? 's' : ''})
                                    </span>
                                  </label>
                                </div>

                                {siteOpen && site.classifications.length > 0 && (
                                  <div className="ml-5 pl-2.5 border-l border-zinc-200 dark:border-zinc-800 space-y-2">
                                    {site.classifications.map((cls) => {
                                      const clsChecked = siteChecked || allowedClassificationIds.includes(cls.id);
                                      const clsOpen = Boolean(expandedScopeNodes[cls.id]);
                                      const isCentre = cls.type === 'centre';
                                      const nonEmptyMonths = cls.years.flatMap((y) =>
                                        y.months
                                          .map((m) => ({
                                            key: m.id,
                                            label: `${m.label} ${y.label}`,
                                            companies: m.companies,
                                            centres: m.companies.flatMap((c) => c.subCompanies),
                                          }))
                                          .filter((item) => (isCentre ? item.centres.length > 0 : item.companies.length > 0))
                                      );

                                      return (
                                        <div key={cls.id} className="space-y-1.5">
                                          <div className="flex items-center gap-1.5">
                                            {nonEmptyMonths.length > 0 ? (
                                              <button
                                                type="button"
                                                onClick={() => toggleScopeExpand(cls.id)}
                                                className="p-0.5 text-zinc-600 dark:text-zinc-400 hover:text-zinc-950 dark:hover:text-white cursor-pointer"
                                                aria-label={`Déplier ${cls.name}`}
                                              >
                                                {clsOpen ? (
                                                  <ChevronDown className="w-3.5 h-3.5" />
                                                ) : (
                                                  <ChevronRight className="w-3.5 h-3.5" />
                                                )}
                                              </button>
                                            ) : (
                                              <span className="w-4.5 shrink-0" />
                                            )}
                                            <label className="flex items-center gap-2 text-xs font-semibold text-zinc-900 dark:text-zinc-100 cursor-pointer flex-1 min-w-0">
                                              <input
                                                type="checkbox"
                                                checked={clsChecked}
                                                disabled={siteChecked}
                                                onChange={() => toggleIdInList(setAllowedClassificationIds, cls.id)}
                                              />
                                              <Layers className="w-3.5 h-3.5 text-brand shrink-0" />
                                              <span className="truncate">{cls.name}</span>
                                            </label>
                                          </div>

                                          {clsOpen && nonEmptyMonths.length > 0 && (
                                            <div className="ml-6 pl-2.5 border-l border-zinc-200 dark:border-zinc-800 space-y-2">
                                              {nonEmptyMonths.map((period) => {
                                                if (isCentre) {
                                                  const subIds = period.centres.map((sc) => sc.id);
                                                  const allMonthChecked =
                                                    clsChecked ||
                                                    (subIds.length > 0 && subIds.every((id) => allowedSubCompanyIds.includes(id)));
                                                  return (
                                                    <div key={period.key} className="space-y-1">
                                                      <label className="flex items-center gap-2 text-xs font-semibold text-zinc-800 dark:text-zinc-200 cursor-pointer">
                                                        <input
                                                          type="checkbox"
                                                          checked={allMonthChecked}
                                                          disabled={clsChecked}
                                                          onChange={() => toggleMonthGroupsScope(subIds)}
                                                        />
                                                        <span>{period.label}</span>
                                                      </label>
                                                      <div className="ml-5 flex flex-wrap gap-3">
                                                        {period.centres.map((sc) => (
                                                          <label
                                                            key={sc.id}
                                                            className="inline-flex items-center gap-1.5 text-xs font-medium text-zinc-700 dark:text-zinc-300 cursor-pointer"
                                                          >
                                                            <input
                                                              type="checkbox"
                                                              checked={clsChecked || allowedSubCompanyIds.includes(sc.id)}
                                                              disabled={clsChecked}
                                                              onChange={() => toggleIdInList(setAllowedSubCompanyIds, sc.id)}
                                                            />
                                                            <span>{sc.name}</span>
                                                          </label>
                                                        ))}
                                                      </div>
                                                    </div>
                                                  );
                                                }

                                                return (
                                                  <div key={period.key} className="space-y-1.5">
                                                    <p className="text-[11px] font-bold text-zinc-600 dark:text-zinc-400">
                                                      {period.label}
                                                    </p>
                                                    <div className="ml-2 space-y-1.5">
                                                      {period.companies.map((company) => {
                                                        const companyChecked =
                                                          clsChecked || allowedCompanyIds.includes(company.id);
                                                        return (
                                                          <div key={company.id} className="space-y-1">
                                                            <label className="flex items-center gap-2 text-xs font-semibold text-zinc-900 dark:text-zinc-100 cursor-pointer">
                                                              <input
                                                                type="checkbox"
                                                                checked={companyChecked}
                                                                disabled={clsChecked}
                                                                onChange={() => toggleIdInList(setAllowedCompanyIds, company.id)}
                                                              />
                                                              <span>{company.name}</span>
                                                            </label>
                                                            {company.subCompanies.length > 0 && (
                                                              <div className="ml-5 flex flex-wrap gap-3">
                                                                {company.subCompanies.map((sc) => (
                                                                  <label
                                                                    key={sc.id}
                                                                    className="inline-flex items-center gap-1.5 text-xs font-medium text-zinc-700 dark:text-zinc-300 cursor-pointer"
                                                                  >
                                                                    <input
                                                                      type="checkbox"
                                                                      checked={
                                                                        companyChecked || allowedSubCompanyIds.includes(sc.id)
                                                                      }
                                                                      disabled={companyChecked}
                                                                      onChange={() =>
                                                                        toggleIdInList(setAllowedSubCompanyIds, sc.id)
                                                                      }
                                                                    />
                                                                    <span>{sc.name}</span>
                                                                  </label>
                                                                ))}
                                                              </div>
                                                            )}
                                                          </div>
                                                        );
                                                      })}
                                                    </div>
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
                </>
              )}

              <div className="flex justify-end gap-2 pt-3 border-t border-zinc-300 dark:border-zinc-700">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="px-4 py-2 rounded-md text-sm font-semibold border border-zinc-400 dark:border-zinc-600 text-zinc-900 dark:text-zinc-100 cursor-pointer"
                >
                  Annuler
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 rounded-md text-sm font-semibold text-white bg-brand disabled:opacity-50 cursor-pointer"
                >
                  {saving ? 'Enregistrement...' : editingUser ? 'Mettre à jour' : 'Créer le compte'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Confirm delete user */}
      {confirmDeleteUser && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-zinc-950/65"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md rounded-lg bg-white dark:bg-[#161920] border border-zinc-300 dark:border-zinc-700 p-6 space-y-4 shadow-xl">
            <h3 className="font-display text-base font-bold text-zinc-950 dark:text-zinc-50">
              Supprimer l’utilisateur « {confirmDeleteUser.fullName} » ?
            </h3>
            <p className="text-sm font-medium text-zinc-700 dark:text-zinc-300">
              Ses sessions actives seront révoquées immédiatement. Les documents créés par cet utilisateur restent archivés.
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
                onClick={handleDeleteUser}
                className="px-4 py-2 rounded-md text-sm font-semibold text-white bg-red-600 hover:bg-red-700 cursor-pointer"
              >
                Supprimer
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
