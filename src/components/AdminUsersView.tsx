import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Edit2, Shield, Trash2, UserPlus, X } from 'lucide-react';
import type { UserPermissions, UserProfile, YearNode } from '../types/ged.ts';
import { api } from '../lib/api.ts';
import { formatDateFr } from '../lib/format.ts';

interface AdminUsersViewProps {
  currentUser: UserProfile;
  tree: YearNode[];
  onCurrentUserUpdated?: (user: UserProfile) => void;
  onToast: (type: 'success' | 'error' | 'info', message: string) => void;
}

const PERMISSION_META: Array<{ key: keyof UserPermissions; label: string; desc: string }> = [
  { key: 'read', label: 'Lecture & Prévisualisation', desc: 'Consulter les dossiers et ouvrir la visionneuse' },
  { key: 'uploadScan', label: 'Téléversement & Scan', desc: 'Ajouter, numériser et éditer les métadonnées' },
  { key: 'download', label: 'Téléchargement', desc: 'Sauvegarder les fichiers sur l’appareil' },
  { key: 'share', label: 'Partage par lien', desc: 'Générer et révoquer des liens de partage' },
  { key: 'print', label: 'Impression', desc: 'Imprimer directement les documents' },
  { key: 'moveCopy', label: 'Copier / Couper / Déplacer', desc: 'Transférer des fichiers entre groupes' },
  { key: 'trashManage', label: 'Corbeille & Suppression', desc: 'Supprimer, restaurer ou purger définitivement' },
  { key: 'manageStructure', label: 'Gestion de la structure', desc: 'Créer, renommer ou supprimer Années / Mois / Entités' },
];

const DEFAULT_READER_PERMS: UserPermissions = {
  read: true,
  uploadScan: false,
  download: true,
  share: false,
  print: true,
  moveCopy: false,
  trashManage: false,
  manageStructure: false,
};

const ALL_TRUE_PERMS: UserPermissions = {
  read: true,
  uploadScan: true,
  download: true,
  share: true,
  print: true,
  moveCopy: true,
  trashManage: true,
  manageStructure: true,
};

export function AdminUsersView({ currentUser, tree, onCurrentUserUpdated, onToast }: AdminUsersViewProps) {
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
  const [scopeMode, setScopeMode] = useState<'all' | 'restricted'>('all');
  const [allowedCompanyIds, setAllowedCompanyIds] = useState<string[]>([]);
  const [allowedSubCompanyIds, setAllowedSubCompanyIds] = useState<string[]>([]);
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

  // Flatten months & groups from tree for RBAC scope assignment
  const scopeGroups = useMemo(() => {
    const list: Array<{
      key: string;
      isCentre: boolean;
      directSubId?: string;
      label: string;
      subCompanies: Array<{ id: string; name: string }>;
    }> = [];
    for (const y of tree) {
      const clsPrefix = y.classificationName ? `${y.classificationName} · ` : '';
      const isCentre = y.classificationType === 'centre';
      for (const m of y.months) {
        if (isCentre) {
          if (m.directSubCompanyId) {
            list.push({
              key: m.id,
              isCentre: true,
              directSubId: m.directSubCompanyId,
              label: `${clsPrefix}${m.label} ${y.label}`,
              subCompanies: [],
            });
          }
          continue;
        }
        const monthSubs = m.companies.flatMap((c) => c.subCompanies.map((sc) => ({ id: sc.id, name: sc.name })));
        if (monthSubs.length > 0) {
          list.push({
            key: m.id,
            isCentre: false,
            label: `${clsPrefix}${m.label} ${y.label}`,
            subCompanies: monthSubs,
          });
        }
      }
    }
    return list;
  }, [tree]);

  const openCreateModal = () => {
    setEditingUser(null);
    setUsername('');
    setFullName('');
    setRoleLabel('Collaborateur');
    setPassword('');
    setIsAdmin(false);
    setIsActive(true);
    setPermissions({ ...DEFAULT_READER_PERMS });
    setScopeMode('all');
    setAllowedCompanyIds([]);
    setAllowedSubCompanyIds([]);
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
    setPermissions({ ...u.permissions });
    setScopeMode(u.scopeMode);
    setAllowedCompanyIds([...u.allowedCompanyIds]);
    setAllowedSubCompanyIds([...u.allowedSubCompanyIds]);
    setModalOpen(true);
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

  const toggleSubCompanyScope = (subId: string) => {
    setAllowedSubCompanyIds((prev) => (prev.includes(subId) ? prev.filter((id) => id !== subId) : [...prev, subId]));
  };

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      if (editingUser) {
        const res = await api.updateUser(editingUser.id, {
          username: username.trim(),
          fullName,
          roleLabel,
          password: password || undefined,
          isAdmin,
          isActive,
          permissions: isAdmin ? ALL_TRUE_PERMS : permissions,
          scopeMode: isAdmin ? 'all' : scopeMode,
          allowedCompanyIds: isAdmin || scopeMode === 'all' ? [] : allowedCompanyIds,
          allowedSubCompanyIds: isAdmin || scopeMode === 'all' ? [] : allowedSubCompanyIds,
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
          permissions: isAdmin ? ALL_TRUE_PERMS : permissions,
          scopeMode: isAdmin ? 'all' : scopeMode,
          allowedCompanyIds: isAdmin || scopeMode === 'all' ? [] : allowedCompanyIds,
          allowedSubCompanyIds: isAdmin || scopeMode === 'all' ? [] : allowedSubCompanyIds,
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
    const enabled = PERMISSION_META.filter((m) => u.permissions[m.key]).map((m) => m.label.split(' ')[0]);
    return enabled.length ? enabled.join(' · ') : 'Aucun droit actif';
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
                  <th className="py-3 px-4">Périmètre</th>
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
                    <td className="py-3.5 px-4 max-w-[300px]">
                      <p className="text-[13px] font-bold text-zinc-900 dark:text-zinc-100 flex items-center gap-1.5">
                        {u.isAdmin && <Shield className="w-3.5 h-3.5 text-brand" />}
                        <span>{u.roleLabel}</span>
                      </p>
                      <p className="text-xs font-medium text-zinc-700 dark:text-zinc-300 truncate mt-0.5">{summarizePerms(u)}</p>
                    </td>
                    <td className="py-3.5 px-4 text-[13px] font-medium text-zinc-800 dark:text-zinc-200 whitespace-nowrap">
                      {u.isAdmin || u.scopeMode === 'all'
                        ? 'Toutes les entités'
                        : `Restreint (${u.allowedCompanyIds.length} ent. · ${u.allowedSubCompanyIds.length} grp.)`}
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

              {/* Granular permissions matrix */}
              {!isAdmin && (
                <>
                  <div className="space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="text-xs font-bold text-zinc-900 dark:text-zinc-100">
                        Permissions granulaires
                      </h3>
                      <div className="flex items-center gap-2 text-xs font-semibold">
                        <button
                          type="button"
                          onClick={() =>
                            setPermissions({
                              read: true,
                              uploadScan: false,
                              download: false,
                              share: false,
                              print: false,
                              moveCopy: false,
                              trashManage: false,
                              manageStructure: false,
                            })
                          }
                          className="text-brand hover:underline cursor-pointer"
                        >
                          Lecture seule
                        </button>
                        <span className="text-zinc-400 dark:text-zinc-600">·</span>
                        <button
                          type="button"
                          onClick={() =>
                            setPermissions({
                              read: true,
                              uploadScan: true,
                              download: true,
                              share: true,
                              print: true,
                              moveCopy: true,
                              trashManage: false,
                              manageStructure: false,
                            })
                          }
                          className="text-brand hover:underline cursor-pointer"
                        >
                          Opérateur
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

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      {PERMISSION_META.map((item) => (
                        <label
                          key={item.key}
                          className="flex items-start gap-2.5 p-3 rounded-md border border-zinc-300 dark:border-zinc-700 hover:bg-zinc-50 dark:hover:bg-zinc-800/50 cursor-pointer"
                        >
                          <input
                            type="checkbox"
                            checked={permissions[item.key]}
                            onChange={(e) =>
                              setPermissions((prev) => ({ ...prev, [item.key]: e.target.checked }))
                            }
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

                  {/* Scope restrictions by Period / Group */}
                  <div className="space-y-3 pt-2 border-t border-zinc-300 dark:border-zinc-700">
                    <h3 className="text-xs font-bold text-zinc-900 dark:text-zinc-100">
                      Périmètre d’accès aux dossiers & groupes
                    </h3>
                    <div className="flex items-center gap-4 text-sm font-medium">
                      <label className="inline-flex items-center gap-2 cursor-pointer">
                        <input
                          type="radio"
                          name="scopeMode"
                          checked={scopeMode === 'all'}
                          onChange={() => setScopeMode('all')}
                        />
                        <span className="text-zinc-900 dark:text-zinc-100">Accès global (tous les dossiers)</span>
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
                      <div className="max-h-48 overflow-y-auto p-3 rounded-md border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-950 space-y-3">
                        {scopeGroups.length === 0 ? (
                          <p className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
                            Aucun dossier disponible dans l’arborescence.
                          </p>
                        ) : (
                          scopeGroups.map((group) => {
                            if (group.isCentre && group.directSubId) {
                              return (
                                <label
                                  key={group.key}
                                  className="flex items-center gap-2 text-xs font-bold text-zinc-950 dark:text-zinc-50 cursor-pointer"
                                >
                                  <input
                                    type="checkbox"
                                    checked={allowedSubCompanyIds.includes(group.directSubId)}
                                    onChange={() => toggleSubCompanyScope(group.directSubId!)}
                                  />
                                  <span>{group.label}</span>
                                </label>
                              );
                            }

                            const subIds = group.subCompanies.map((sc) => sc.id);
                            const allMonthChecked =
                              subIds.length > 0 && subIds.every((id) => allowedSubCompanyIds.includes(id));

                            return (
                              <div key={group.key} className="space-y-1.5">
                                <label className="flex items-center gap-2 text-xs font-bold text-zinc-950 dark:text-zinc-50 cursor-pointer">
                                  <input
                                    type="checkbox"
                                    checked={allMonthChecked}
                                    onChange={() => toggleMonthGroupsScope(subIds)}
                                  />
                                  <span>{group.label}</span>
                                </label>
                                <div className="ml-6 flex flex-wrap gap-3">
                                  {group.subCompanies.map((sc) => (
                                    <label
                                      key={sc.id}
                                      className="inline-flex items-center gap-1.5 text-xs font-medium text-zinc-800 dark:text-zinc-200 cursor-pointer"
                                    >
                                      <input
                                        type="checkbox"
                                        checked={allowedSubCompanyIds.includes(sc.id)}
                                        onChange={() => toggleSubCompanyScope(sc.id)}
                                      />
                                      <span>{sc.name}</span>
                                    </label>
                                  ))}
                                </div>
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
