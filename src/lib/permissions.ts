import type { UserPermissions, UserProfile, UserSubPermissions } from '../types/ged.ts';

export function hasSubPermission(
  user: UserProfile,
  parent: keyof UserPermissions,
  subKey: keyof UserSubPermissions
): boolean {
  if (user.isSuperAdmin || user.isAdmin) return true;
  if (!user.permissions[parent]) return false;
  if (!user.permissions.sub) return true;
  return Boolean(user.permissions.sub[subKey]);
}

export function canAccessAdminUsers(user: UserProfile): boolean {
  return user.isSuperAdmin || user.isAdmin || hasSubPermission(user, 'manageAdmin', 'adminUsers');
}

export function canAccessAdminStructure(user: UserProfile): boolean {
  return (
    user.isSuperAdmin ||
    user.isAdmin ||
    hasSubPermission(user, 'manageAdmin', 'adminStructure') ||
    hasSubPermission(user, 'manageAdmin', 'adminDocumentTypes')
  );
}

export function canAccessAdminDocumentTypes(user: UserProfile): boolean {
  return user.isSuperAdmin || user.isAdmin || hasSubPermission(user, 'manageAdmin', 'adminDocumentTypes');
}

export function canAccessAdminAudit(user: UserProfile): boolean {
  return user.isSuperAdmin || user.isAdmin || hasSubPermission(user, 'manageAdmin', 'adminAudit');
}

export function canAccessAdminPanel(user: UserProfile): boolean {
  return (
    canAccessAdminUsers(user) ||
    canAccessAdminStructure(user) ||
    canAccessAdminAudit(user)
  );
}
