import type { UserPermissions, UserProfile, UserSubPermissions } from '../types/ged.ts';

export function hasSubPermission(
  user: UserProfile,
  parent: keyof UserPermissions,
  subKey: keyof UserSubPermissions
): boolean {
  if (user.isAdmin) return true;
  if (!user.permissions[parent]) return false;
  if (!user.permissions.sub) return true;
  return Boolean(user.permissions.sub[subKey]);
}
