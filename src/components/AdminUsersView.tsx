import { useEffect, useState, type FormEvent } from 'react';
import { ChevronDown, ChevronRight, Edit2, Layers, MapPin, Shield, Trash2, UserPlus, X } from 'lucide-react';
import type { GedSite, UserPermissions, UserProfile, UserSubPermissions } from '../types/ged.ts';
import { api } from '../lib/api.ts';
import { formatDateFr } from '../lib/format.ts';

interface AdminUsersViewProps {
  currentUser: UserProfile;
  sites: GedSite[];
  onCurrentUserUpdated?: (user: UserProfile) => void;
  onTrashChanged?: () => void;
  onToast: (type: 'success' | 'error' | 'info', message: string) => void;
}

type EditablePermissionKey = Exclude<keyof UserPermissions, 'manageStructure' | 'sub'>;
type SubPermissionKey = keyof UserSubPermissions;

interface PermissionMetaItem {
  key: EditablePermissionKey;
  short: string;
  label: string;
  desc: string;
  subItems?: Array<{ key: SubPermissionKey; label: string }>;
}

const DOCUMENT_PERMISSION_META: PermissionMetaItem[] = [
  {
    key: 'read',
    short: 'Lecture',
    label: 'Lecture & Prévisualisation',
    desc: 'Consulter les dossiers et ouvrir la visionneuse',
    subItems: [
      { key: 'readBrowse', label: 'Consulter dossiers & listes' },
      { key: 'readPreview', label: 'Ouvrir la visionneuse' },
    ],
  },
  {
    key: 'uploadScan',
    short: 'Ajout/Scan',
    label: 'Téléversement & Scan',
    desc: 'Ajouter, numériser et éditer les métadonnées',
    subItems: [
      { key: 'uploadFiles', label: 'Téléverser des fichiers' },
      { key: 'scanDocuments', label: 'Numériser (Photo / Scanner navigateur)' },
      { key: 'editMetadata', label: 'Éditer les métadonnées' },
    ],
  },
  {
    key: 'download',
    short: 'Téléch./Export',
    label: 'Téléchargement & Export',
    desc: 'Sauvegarder les fichiers, exporter en ZIP ou en CSV',
    subItems: [
      { key: 'downloadFiles', label: 'Télécharger des fichiers' },
      { key: 'exportZip', label: 'Exporter l’archive complète (ZIP)' },
      { key: 'exportCsv', label: 'Exporter en CSV (documents & traçabilité)' },
    ],
  },
  {
    key: 'share',
    short: 'Partage',
    label: 'Partage par lien',
    desc: 'Générer et révoquer des liens de partage',
    subItems: [
      { key: 'shareCreate', label: 'Générer des liens' },
      { key: 'shareRevoke', label: 'Révoquer des liens' },
    ],
  },
  {
    key: 'print',
    short: 'Impression',
    label: 'Impression',
    desc: 'Imprimer directement les documents',
  },
  {
    key: 'moveCopy',
    short: 'Copie/Dépl.',
    label: 'Copier / Couper / Déplacer',
    desc: 'Transférer des fichiers entre groupes et centres',
    subItems: [
      { key: 'copyDocuments', label: 'Copier' },
      { key: 'moveDocuments', label: 'Couper / Déplacer' },
    ],
  },
  {
    key: 'trashManage',
    short: 'Corbeille',
    label: 'Corbeille & Suppression',
    desc: 'Mettre documents, dossiers ou listes en corbeille, restaurer ou purger',
    subItems: [
      { key: 'trashPut', label: 'Mettre à la corbeille' },
      { key: 'trashRestore', label: 'Restaurer' },
      { key: 'trashPurge', label: 'Purger définitivement' },
    ],
  },
];

const STRUCTURE_PERMISSION_META: PermissionMetaItem[] = [
  {
    key: 'manageSites',
    short: 'Sites',
    label: 'Gestion des sites',
    desc: 'Créer, renommer ou mettre en corbeille des sites',
    subItems: [
      { key: 'siteCreate', label: 'Créer' },
      { key: 'siteRename', label: 'Renommer' },
      { key: 'siteDelete', label: 'Mettre en corbeille' },
    ],
  },
  {
    key: 'manageClassifications',
    short: 'Classeurs',
    label: 'Gestion des classeurs',
    desc: 'Créer, renommer, changer le type (Assurance / Centre) ou mettre en corbeille',
    subItems: [
      { key: 'classificationCreate', label: 'Créer' },
      { key: 'classificationEdit', label: 'Renommer / modifier' },
      { key: 'classificationDelete', label: 'Mettre en corbeille' },
    ],
  },
  {
    key: 'managePeriods',
    short: 'Années/Mois',
    label: 'Gestion des années & mois',
    desc: 'Créer, renommer ou mettre en corbeille les années et mois',
    subItems: [
      { key: 'periodCreate', label: 'Créer' },
      { key: 'periodRename', label: 'Renommer' },
      { key: 'periodDelete', label: 'Mettre en corbeille' },
    ],
  },
  {
    key: 'manageEntities',
    short: 'Ass./Grp./Ctr.',
    label: 'Dossiers mensuels (Assurances, Groupes & Centres)',
    desc: 'Créer, renommer ou mettre en corbeille les dossiers dans les mois',
    subItems: [
      { key: 'entityCreate', label: 'Créer' },
      { key: 'entityRename', label: 'Renommer' },
      { key: 'entityDelete', label: 'Mettre en corbeille' },
    ],
  },
  {
    key: 'manageCatalog',
    short: 'Référentiels',
    label: 'Assurances, Groupes & Centres (Référentiels)',
    desc: 'Gérer les listes réutilisables, importer/exporter en CSV et lier aux mois',
    subItems: [
      { key: 'catalogView', label: 'Consulter Assurances & Centres' },
      { key: 'catalogManage', label: 'Ajouter / modifier Assurances & Centres' },
      { key: 'catalogGroups', label: 'Gérer les groupes d’assurance' },
      { key: 'catalogLink', label: 'Lier aux mois' },
      { key: 'catalogImportCsv', label: 'Importer en CSV' },
      { key: 'catalogExportCsv', label: 'Exporter en CSV' },
      { key: 'catalogDelete', label: 'Mettre en corbeille' },
    ],
  },
];

const ADMIN_PERMISSION_META: PermissionMetaItem[] = [
  {
    key: 'manageAdmin',
    short: 'Administration',
    label: 'Accès au menu Administration',
    desc: 'Afficher le bouton Administration (Utilisateurs, Personnalisation structurelle, Traçabilité)',
    subItems: [
      { key: 'adminUsers', label: 'Gérer les utilisateurs & droits' },
      { key: 'adminStructure', label: 'Personnalisation (Sites, Classeurs, Périodes)' },
      { key: 'adminDocumentTypes', label: 'Gérer les types de documents' },
      { key: 'adminAudit', label: 'Consulter la traçabilité' },
    ],
  },
];

const ALL_PERMISSION_META = [
  ...DOCUMENT_PERMISSION_META,
  ...STRUCTURE_PERMISSION_META,
  ...ADMIN_PERMISSION_META,
];

const ALL_TRUE_SUB_PERMS: UserSubPermissions = {
  readBrowse: true,
  readPreview: true,
  uploadFiles: true,
  scanDocuments: true,
  editMetadata: true,
  downloadFiles: true,
  exportZip: true,
  exportCsv: true,
  shareCreate: true,
  shareRevoke: true,
  copyDocuments: true,
  moveDocuments: true,
  trashPut: true,
  trashRestore: true,
  trashPurge: true,
  siteCreate: true,
  siteRename: true,
  siteDelete: true,
  classificationCreate: true,
  classificationEdit: true,
  classificationDelete: true,
  periodCreate: true,
  periodRename: true,
  periodDelete: true,
  entityCreate: true,
  entityRename: true,
  entityDelete: true,
  catalogView: true,
  catalogManage: true,
  catalogGroups: true,
  catalogLink: true,
  catalogImportCsv: true,
  catalogExportCsv: true,
  catalogDelete: true,
  adminUsers: true,
  adminStructure: true,
  adminDocumentTypes: true,
  adminAudit: true,
};

function withDerivedStructure(
  perms: Omit<UserPermissions, 'manageStructure' | 'sub'> & { sub?: Partial<UserSubPermissions> }
): UserPermissions {
  const existingSub = perms.sub;
  const sub = {} as UserSubPermissions;

  const resolvedParents = {
    read: perms.read,
    uploadScan: perms.uploadScan,
    download: perms.download,
    share: perms.share,
    print: perms.print,
    moveCopy: perms.moveCopy,
    trashManage: perms.trashManage,
    manageSites: perms.manageSites,
    manageClassifications: perms.manageClassifications,
    managePeriods: perms.managePeriods,
    manageEntities: perms.manageEntities,
    manageCatalog: perms.manageCatalog,
    manageAdmin: perms.manageAdmin,
  };

  for (const meta of ALL_PERMISSION_META) {
    if (!meta.subItems?.length) continue;
    for (const item of meta.subItems) {
      const explicitVal = existingSub?.[item.key];
      sub[item.key] = explicitVal !== undefined ? Boolean(explicitVal) : Boolean(perms[meta.key]);
    }
    resolvedParents[meta.key] = meta.subItems.some((item) => sub[item.key]);
  }

  return {
    ...resolvedParents,
    manageStructure:
      resolvedParents.manageSites ||
      resolvedParents.manageClassifications ||
      resolvedParents.managePeriods ||
      resolvedParents.manageEntities ||
      resolvedParents.manageCatalog,
    sub,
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
  manageCatalog: false,
  manageAdmin: false,
  sub: {
    downloadFiles: true,
    exportZip: false,
    exportCsv: false,
  },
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
  manageCatalog: true,
  manageAdmin: true,
  sub: { ...ALL_TRUE_SUB_PERMS },
});

export function AdminUsersView({
  currentUser,
  sites,
  onCurrentUserUpdated,
  onTrashChanged,
  onToast,
}: AdminUsersViewProps) {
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

  const actorIsFullAdmin = Boolean(currentUser.isAdmin || currentUser.isSuperAdmin);
  const actorNormalizedPerms = actorIsFullAdmin
    ? ALL_TRUE_PERMS
    : withDerivedStructure({ ...currentUser.permissions });

  const canActorGrantParent = (key: EditablePermissionKey): boolean => {
    if (actorIsFullAdmin) return true;
    return Boolean(actorNormalizedPerms[key]);
  };

  const canActorGrantSub = (parentKey: EditablePermissionKey, subKey: SubPermissionKey): boolean => {
    if (actorIsFullAdmin) return true;
    return Boolean(actorNormalizedPerms[parentKey] && actorNormalizedPerms.sub?.[subKey]);
  };

  const clampPermsToActor = (candidate: UserPermissions): UserPermissions => {
    if (actorIsFullAdmin) return candidate;
    const clampedSub = { ...ALL_TRUE_SUB_PERMS };
    for (const meta of ALL_PERMISSION_META) {
      if (!meta.subItems?.length) continue;
      for (const s of meta.subItems) {
        clampedSub[s.key] = Boolean(candidate.sub?.[s.key] && canActorGrantSub(meta.key, s.key));
      }
    }
    return withDerivedStructure({
      read: Boolean(candidate.read && actorNormalizedPerms.read),
      uploadScan: Boolean(candidate.uploadScan && actorNormalizedPerms.uploadScan),
      download: Boolean(candidate.download && actorNormalizedPerms.download),
      share: Boolean(candidate.share && actorNormalizedPerms.share),
      print: Boolean(candidate.print && actorNormalizedPerms.print),
      moveCopy: Boolean(candidate.moveCopy && actorNormalizedPerms.moveCopy),
      trashManage: Boolean(candidate.trashManage && actorNormalizedPerms.trashManage),
      manageSites: Boolean(candidate.manageSites && actorNormalizedPerms.manageSites),
      manageClassifications: Boolean(candidate.manageClassifications && actorNormalizedPerms.manageClassifications),
      managePeriods: Boolean(candidate.managePeriods && actorNormalizedPerms.managePeriods),
      manageEntities: Boolean(candidate.manageEntities && actorNormalizedPerms.manageEntities),
      manageCatalog: Boolean(candidate.manageCatalog && actorNormalizedPerms.manageCatalog),
      manageAdmin: Boolean(candidate.manageAdmin && actorNormalizedPerms.manageAdmin),
      sub: clampedSub,
    });
  };

  const togglePermission = (item: PermissionMetaItem, checked: boolean) => {
    setPermissions((prev) => {
      const nextSub: UserSubPermissions = {
        ...(prev.sub || ALL_TRUE_SUB_PERMS),
      };
      if (item.subItems?.length) {
        for (const subItem of item.subItems) {
          if (!checked || canActorGrantSub(item.key, subItem.key)) {
            nextSub[subItem.key] = checked;
          }
        }
      }
      return withDerivedStructure({
        ...prev,
        [item.key]: checked && canActorGrantParent(item.key),
        sub: nextSub,
      });
    });
  };

  const toggleSubPermission = (item: PermissionMetaItem, subKey: SubPermissionKey, checked: boolean) => {
    if (checked && !canActorGrantSub(item.key, subKey)) return;
    setPermissions((prev) => {
      const baseSub: UserSubPermissions = {
        ...(withDerivedStructure(prev).sub as UserSubPermissions),
      };
      baseSub[subKey] = checked;
      const anyChecked = item.subItems ? item.subItems.some((s) => baseSub[s.key]) : checked;
      return withDerivedStructure({
        ...prev,
        [item.key]: anyChecked,
        sub: baseSub,
      });
    });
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
      onToast('info', `Compte « ${confirmDeleteUser.username} » déplacé dans la corbeille.`);
      setConfirmDeleteUser(null);
      loadUsers();
      onTrashChanged?.();
    } catch (err: any) {
      onToast('error', err?.message || 'Suppression impossible.');
    }
  };

  const summarizePerms = (u: UserProfile) => {
    if (u.isAdmin) return 'Accès administrateur complet';
    const enabled = ALL_PERMISSION_META.filter((m) => u.permissions[m.key]).map((m) => {
      if (m.subItems?.length && u.permissions.sub) {
        const count = m.subItems.filter((s) => u.permissions.sub?.[s.key]).length;
        if (count > 0 && count < m.subItems.length) {
          return `${m.short} (${count}/${m.subItems.length})`;
        }
      }
      return m.short;
    });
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
                        {(actorIsFullAdmin || !u.isAdmin) && (
                          <button
                            type="button"
                            onClick={() => openEditModal(u)}
                            title="Modifier les droits"
                            className="p-1.5 rounded text-zinc-700 dark:text-zinc-200 hover:bg-zinc-200/70 dark:hover:bg-zinc-800 cursor-pointer"
                          >
                            <Edit2 className="w-4 h-4" />
                          </button>
                        )}
                        {u.id !== currentUser.id && (actorIsFullAdmin || !u.isAdmin) && (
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
                    placeholder="ex. dosso.lassina"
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
                    placeholder="ex. Dosso Lassina"
                    className="w-full px-3 py-2 rounded-md border border-zinc-400 dark:border-zinc-600 bg-white dark:bg-zinc-950 text-sm font-medium text-zinc-950 dark:text-zinc-50"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-semibold text-zinc-800 dark:text-zinc-200">Intitulé du rôle</label>
                  <input
                    type="text"
                    value={roleLabel}
                    onChange={(e) => setRoleLabel(e.target.value)}
                    placeholder="ex. Gestionnaire Santé, Comptable"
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
                {actorIsFullAdmin && (
                  <label className="inline-flex items-center gap-2 text-sm font-semibold text-zinc-900 dark:text-zinc-100 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={isAdmin}
                      onChange={(e) => setIsAdmin(e.target.checked)}
                      className="rounded border-zinc-400"
                    />
                    <span>Administrateur (tous droits + administration)</span>
                  </label>
                )}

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
                              clampPermsToActor(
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
                                  manageCatalog: false,
                                  manageAdmin: false,
                                })
                              )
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
                              clampPermsToActor(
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
                                  manageCatalog: true,
                                  manageAdmin: false,
                                  sub: {
                                    downloadFiles: true,
                                    exportZip: false,
                                    exportCsv: false,
                                    catalogView: true,
                                    catalogManage: false,
                                    catalogGroups: false,
                                    catalogLink: true,
                                    catalogImportCsv: false,
                                    catalogExportCsv: false,
                                    catalogDelete: false,
                                  },
                                })
                              )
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
                              clampPermsToActor(
                                withDerivedStructure({
                                  read: true,
                                  uploadScan: true,
                                  download: true,
                                  share: true,
                                  print: true,
                                  moveCopy: true,
                                  trashManage: true,
                                  manageSites: false,
                                  manageClassifications: true,
                                  managePeriods: true,
                                  manageEntities: true,
                                  manageCatalog: true,
                                  manageAdmin: true,
                                  sub: {
                                    downloadFiles: true,
                                    exportZip: true,
                                    exportCsv: true,
                                    trashPut: true,
                                    trashRestore: true,
                                    trashPurge: false,
                                    classificationCreate: true,
                                    classificationEdit: true,
                                    classificationDelete: true,
                                    catalogView: true,
                                    catalogManage: true,
                                    catalogGroups: true,
                                    catalogLink: true,
                                    catalogImportCsv: true,
                                    catalogExportCsv: true,
                                    catalogDelete: true,
                                    adminUsers: true,
                                    adminStructure: true,
                                    adminDocumentTypes: true,
                                    adminAudit: true,
                                  },
                                })
                              )
                            )
                          }
                          className="text-brand hover:underline cursor-pointer"
                        >
                          Gestionnaire
                        </button>
                        <span className="text-zinc-400 dark:text-zinc-600">·</span>
                        <button
                          type="button"
                          onClick={() => setPermissions(clampPermsToActor({ ...ALL_TRUE_PERMS }))}
                          className="text-brand hover:underline cursor-pointer"
                        >
                          Tout cocher
                        </button>
                      </div>
                    </div>

                    {/* Documents actions */}
                    <div className="space-y-2">
                      <p className="text-[11px] font-bold uppercase tracking-wider text-zinc-600 dark:text-zinc-400">
                        Documents &amp; Exports
                      </p>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        {DOCUMENT_PERMISSION_META.map((item) => (
                          <PermissionCard
                            key={item.key}
                            item={item}
                            permissions={permissions}
                            canGrantParent={canActorGrantParent(item.key)}
                            canGrantSub={(subKey) => canActorGrantSub(item.key, subKey)}
                            onToggleParent={(checked) => togglePermission(item, checked)}
                            onToggleSub={(subKey, checked) => toggleSubPermission(item, subKey, checked)}
                          />
                        ))}
                      </div>
                    </div>

                    {/* Arborescence & Référentiels structure actions */}
                    <div className="space-y-2">
                      <p className="text-[11px] font-bold uppercase tracking-wider text-zinc-600 dark:text-zinc-400">
                        Arborescence &amp; Référentiels (Sites, Classeurs, Périodes, Listes &amp; CSV)
                      </p>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        {STRUCTURE_PERMISSION_META.map((item) => (
                          <PermissionCard
                            key={item.key}
                            item={item}
                            permissions={permissions}
                            canGrantParent={canActorGrantParent(item.key)}
                            canGrantSub={(subKey) => canActorGrantSub(item.key, subKey)}
                            onToggleParent={(checked) => togglePermission(item, checked)}
                            onToggleSub={(subKey, checked) => toggleSubPermission(item, subKey, checked)}
                          />
                        ))}
                      </div>
                    </div>

                    {/* Delegated Administration menu access */}
                    <div className="space-y-2">
                      <p className="text-[11px] font-bold uppercase tracking-wider text-zinc-600 dark:text-zinc-400">
                        Administration (Bouton Administration)
                      </p>
                      <div className="grid grid-cols-1 gap-2.5">
                        {ADMIN_PERMISSION_META.map((item) => (
                          <PermissionCard
                            key={item.key}
                            item={item}
                            permissions={permissions}
                            canGrantParent={canActorGrantParent(item.key)}
                            canGrantSub={(subKey) => canActorGrantSub(item.key, subKey)}
                            onToggleParent={(checked) => togglePermission(item, checked)}
                            onToggleSub={(subKey, checked) => toggleSubPermission(item, subKey, checked)}
                          />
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
              Envoyer « {confirmDeleteUser.fullName} » à la corbeille ?
            </h3>
            <p className="text-sm font-medium text-zinc-700 dark:text-zinc-300">
              Ses sessions actives seront révoquées immédiatement et son compte sera placé dans la corbeille (conservé 30 jours avant suppression définitive). Les documents créés par cet utilisateur restent archivés.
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
                Mettre à la corbeille
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function PermissionCard({
  item,
  permissions,
  canGrantParent,
  canGrantSub,
  onToggleParent,
  onToggleSub,
}: {
  item: PermissionMetaItem;
  permissions: UserPermissions;
  canGrantParent: boolean;
  canGrantSub: (subKey: SubPermissionKey) => boolean;
  onToggleParent: (checked: boolean) => void;
  onToggleSub: (subKey: SubPermissionKey, checked: boolean) => void;
}) {
  const subItems = item.subItems || [];
  const hasSubs = subItems.length > 0;
  const subValues = permissions.sub || ALL_TRUE_SUB_PERMS;
  const enabledSubCount = hasSubs
    ? subItems.filter((s) => (permissions.sub ? Boolean(subValues[s.key]) : permissions[item.key])).length
    : permissions[item.key]
      ? 1
      : 0;
  const allChecked = hasSubs ? enabledSubCount === subItems.length : Boolean(permissions[item.key]);
  const isPartial = hasSubs && enabledSubCount > 0 && enabledSubCount < subItems.length;

  return (
    <div
      className={`p-3 rounded-md border transition-colors ${
        allChecked || isPartial
          ? 'border-zinc-400 dark:border-zinc-600 bg-zinc-50/70 dark:bg-zinc-900/50'
          : 'border-zinc-300 dark:border-zinc-700 hover:bg-zinc-50 dark:hover:bg-zinc-800/50'
      }`}
    >
      <label className={`flex items-start gap-2.5 ${canGrantParent ? 'cursor-pointer' : 'cursor-not-allowed opacity-60'}`}>
        <input
          type="checkbox"
          disabled={!canGrantParent}
          ref={(el) => {
            if (el) el.indeterminate = isPartial;
          }}
          checked={allChecked}
          onChange={(e) => onToggleParent(e.target.checked)}
          className="mt-0.5 rounded border-zinc-400"
        />
        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-bold text-zinc-950 dark:text-zinc-50">{item.label}</p>
            {hasSubs && enabledSubCount > 0 && (
              <span className="text-[10px] font-mono-tabular font-bold text-brand shrink-0">
                {enabledSubCount}/{subItems.length}
              </span>
            )}
          </div>
          <p className="text-[11px] font-medium text-zinc-700 dark:text-zinc-300">{item.desc}</p>
        </div>
      </label>

      {hasSubs && (
        <div className="ml-6 mt-2 pt-2 border-t border-zinc-200 dark:border-zinc-800 flex flex-wrap gap-x-4 gap-y-1.5">
          {subItems.map((sub) => {
            const subChecked = permissions.sub ? Boolean(subValues[sub.key]) : Boolean(permissions[item.key]);
            const grantable = canGrantSub(sub.key);
            return (
              <label
                key={sub.key}
                className={`inline-flex items-center gap-1.5 text-[11px] font-semibold text-zinc-800 dark:text-zinc-200 ${
                  grantable ? 'cursor-pointer' : 'cursor-not-allowed opacity-55'
                }`}
              >
                <input
                  type="checkbox"
                  disabled={!grantable}
                  checked={subChecked}
                  onChange={(e) => onToggleSub(sub.key, e.target.checked)}
                  className="rounded border-zinc-400"
                />
                <span>{sub.label}</span>
              </label>
            );
          })}
        </div>
      )}
    </div>
  );
}

