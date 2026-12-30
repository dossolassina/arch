import type {
  AppVersionEntry,
  AppVersionReleaseType,
  AuditCategory,
  AuditLogRecord,
  BrandSettings,
  CatalogAssuranceGroup,
  CatalogEntity,
  CatalogEntityType,
  ClassificationType,
  DashboardStats,
  DocumentRecord,
  DocumentTypeItem,
  GedClassification,
  GedSite,
  PaginationMeta,
  SearchFilters,
  ShareLinkRecord,
  TrashItem,
  TrashItemKind,
  UserPermissions,
  UserProfile,
  YearNode,
} from '../types/ged.ts';

let memoryToken: string | null = null;
let unauthorizedHandler: ((message?: string) => void) | null = null;

export function setAuthToken(token: string | null): void {
  memoryToken = token;
}

export function getAuthToken(): string | null {
  return memoryToken;
}

export function setUnauthorizedHandler(handler: ((message?: string) => void) | null): void {
  unauthorizedHandler = handler;
}

function shouldNotifyUnauthorized(path: string): boolean {
  return (
    !path.startsWith('/api/auth/login') &&
    !path.startsWith('/api/auth/logout') &&
    !path.startsWith('/api/auth/me') &&
    !path.startsWith('/api/brand/public') &&
    !path.startsWith('/api/share/public/')
  );
}

async function apiRequest<T>(path: string, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers || {});
  headers.set('X-Requested-With', 'XMLHttpRequest');
  if (memoryToken) {
    headers.set('Authorization', `Bearer ${memoryToken}`);
  }
  if (!(options.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const response = await fetch(path, {
    ...options,
    credentials: 'same-origin',
    headers,
  });
  if (!response.ok) {
    let message = `Erreur serveur (${response.status})`;
    try {
      const data = await response.json();
      if (data?.error) message = data.error;
    } catch {
      // ignore non-JSON errors
    }
    if (response.status === 401 && shouldNotifyUnauthorized(path)) {
      unauthorizedHandler?.(message);
    }
    throw new Error(message);
  }
  return response.json() as Promise<T>;
}

export async function fetchAuthenticatedBlob(
  url: string
): Promise<{ blob: Blob; contentType: string; filename: string | null }> {
  const headers = new Headers();
  headers.set('X-Requested-With', 'XMLHttpRequest');
  if (memoryToken) {
    headers.set('Authorization', `Bearer ${memoryToken}`);
  }
  const response = await fetch(url, { credentials: 'same-origin', headers });
  if (!response.ok) {
    let message = 'Impossible de charger le fichier.';
    try {
      const data = await response.json();
      if (data?.error) message = data.error;
    } catch {
      // ignore
    }
    if (response.status === 401 && shouldNotifyUnauthorized(url)) {
      unauthorizedHandler?.(message);
    }
    throw new Error(message);
  }
  const disposition = response.headers.get('Content-Disposition') || '';
  const utf8FilenameMatch = disposition.match(/filename\*\s*=\s*UTF-8''([^;]+)/i);
  const asciiFilenameMatch = disposition.match(/filename="([^"]+)"/i);
  let filename: string | null = null;
  if (utf8FilenameMatch?.[1]) {
    try {
      filename = decodeURIComponent(utf8FilenameMatch[1].trim());
    } catch {
      filename = utf8FilenameMatch[1].trim();
    }
  } else if (asciiFilenameMatch?.[1]) {
    filename = asciiFilenameMatch[1];
  }
  const blob = await response.blob();
  return { blob, contentType: response.headers.get('Content-Type') || blob.type, filename };
}

export const api = {
  getPublicBrand: () => apiRequest<{ brand: BrandSettings; documentTypes: DocumentTypeItem[] }>('/api/brand/public'),

  login: (username: string, password: string) =>
    apiRequest<{ token: string; user: UserProfile; brand: BrandSettings; documentTypes: DocumentTypeItem[] }>(
      '/api/auth/login',
      { method: 'POST', body: JSON.stringify({ username, password }) }
    ),

  logout: () => apiRequest<{ ok: boolean }>('/api/auth/logout', { method: 'POST' }),

  me: () =>
    apiRequest<{ user: UserProfile; brand: BrandSettings; documentTypes: DocumentTypeItem[] }>('/api/auth/me'),

  pingSession: () => apiRequest<{ ok: boolean }>('/api/auth/ping', { method: 'POST' }),

  updateUserPalette: (payload: { primaryColor?: string; secondaryColor?: string; reset?: boolean }) =>
    apiRequest<{ user: UserProfile; brand: BrandSettings }>('/api/auth/palette', {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),

  getDashboard: () => apiRequest<DashboardStats>('/api/dashboard'),

  getTree: () =>
    apiRequest<{ tree: YearNode[]; classifications: GedClassification[]; sites: GedSite[] }>('/api/tree'),

  // Sites CRUD
  getSites: () => apiRequest<{ sites: GedSite[] }>('/api/sites'),
  createSite: (name: string) =>
    apiRequest<{ site: GedSite }>('/api/sites', {
      method: 'POST',
      body: JSON.stringify({ name }),
    }),
  renameSite: (id: string, name: string) =>
    apiRequest<{ id: string; name: string }>(`/api/sites/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ name }),
    }),
  deleteSite: (id: string) => apiRequest<{ ok: boolean }>(`/api/sites/${id}`, { method: 'DELETE' }),

  // Classeurs CRUD
  createClassification: (name: string, type: ClassificationType = 'assurance', siteId?: string) =>
    apiRequest<{ classification: GedClassification }>('/api/classifications', {
      method: 'POST',
      body: JSON.stringify({ name, type, ...(siteId ? { siteId } : {}) }),
    }),
  updateClassification: (id: string, payload: { name?: string; type?: ClassificationType; siteId?: string }) =>
    apiRequest<{ id: string; name: string; type: ClassificationType; siteId: string }>(`/api/classifications/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  renameClassification: (id: string, name: string) =>
    apiRequest<{ id: string; name: string; type: ClassificationType; siteId: string }>(`/api/classifications/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ name }),
    }),
  deleteClassification: (id: string) =>
    apiRequest<{ ok: boolean }>(`/api/classifications/${id}`, { method: 'DELETE' }),

  // Structure CRUD
  createYear: (label: string, classificationId?: string) =>
    apiRequest<{
      id: string;
      classificationId: string;
      label: string;
      months: Array<{ id: string; yearId: string; monthNumber: number; label: string }>;
    }>('/api/structure/years', {
      method: 'POST',
      body: JSON.stringify({ label, classificationId }),
    }),
  renameYear: (id: string, label: string) =>
    apiRequest<{ id: string; label: string }>(`/api/structure/years/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ label }),
    }),
  deleteYear: (id: string) => apiRequest<{ ok: boolean }>(`/api/structure/years/${id}`, { method: 'DELETE' }),

  createMonth: (yearId: string, monthNumber: number, label: string) =>
    apiRequest<{ id: string; yearId: string; monthNumber: number; label: string }>('/api/structure/months', {
      method: 'POST',
      body: JSON.stringify({ yearId, monthNumber, label }),
    }),
  renameMonth: (id: string, label: string) =>
    apiRequest<{ id: string; label: string }>(`/api/structure/months/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ label }),
    }),
  deleteMonth: (id: string) => apiRequest<{ ok: boolean }>(`/api/structure/months/${id}`, { method: 'DELETE' }),

  createCompany: (monthId: string, name: string) =>
    apiRequest<{ id: string; monthId: string; name: string }>('/api/structure/companies', {
      method: 'POST',
      body: JSON.stringify({ monthId, name }),
    }),
  renameCompany: (id: string, name: string) =>
    apiRequest<{ id: string; name: string }>(`/api/structure/companies/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ name }),
    }),
  deleteCompany: (id: string) => apiRequest<{ ok: boolean }>(`/api/structure/companies/${id}`, { method: 'DELETE' }),

  createSubCompany: (companyId: string, name: string) =>
    apiRequest<{ id: string; companyId: string; name: string }>('/api/structure/sub-companies', {
      method: 'POST',
      body: JSON.stringify({ companyId, name }),
    }),
  createSubCompanyForMonth: (monthId: string, name: string) =>
    apiRequest<{ id: string; companyId: string; name: string }>('/api/structure/sub-companies', {
      method: 'POST',
      body: JSON.stringify({ monthId, name }),
    }),
  renameSubCompany: (id: string, name: string) =>
    apiRequest<{ id: string; name: string }>(`/api/structure/sub-companies/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ name }),
    }),
  deleteSubCompany: (id: string) =>
    apiRequest<{ ok: boolean }>(`/api/structure/sub-companies/${id}`, { method: 'DELETE' }),

  // Catalog: Assurances & Centres
  getCatalogEntities: (type?: CatalogEntityType) =>
    apiRequest<{ entities: CatalogEntity[] }>(
      `/api/catalog-entities${type ? `?type=${encodeURIComponent(type)}` : ''}`
    ),
  createCatalogEntity: (payload: { entityType: CatalogEntityType; name: string; notes?: string }) =>
    apiRequest<{ entity: CatalogEntity }>('/api/catalog-entities', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateCatalogEntity: (id: string, payload: { name: string; notes?: string }) =>
    apiRequest<{ entity: CatalogEntity }>(`/api/catalog-entities/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  deleteCatalogEntity: (id: string) =>
    apiRequest<{ ok: boolean; retentionDays: number }>(`/api/catalog-entities/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),
  downloadCatalogCsvTemplate: (entityType: CatalogEntityType) =>
    fetchAuthenticatedBlob(`/api/catalog-entities/csv-template?type=${encodeURIComponent(entityType)}`),
  exportCatalogCsv: (entityType: CatalogEntityType) =>
    fetchAuthenticatedBlob(`/api/catalog-entities/export-csv?type=${encodeURIComponent(entityType)}`),
  importCatalogCsv: (entityType: CatalogEntityType, file: File) => {
    const form = new FormData();
    form.append('entityType', entityType);
    form.append('file', file);
    return apiRequest<{
      ok: boolean;
      entityType: CatalogEntityType;
      totalRows: number;
      createdEntities: number;
      createdGroups: number;
      skippedDuplicates: number;
      skippedGroupsNoPermission: number;
      rejected: Array<{ lineNumber: number; reason: string }>;
      totalRejected: number;
    }>('/api/catalog-entities/import-csv', {
      method: 'POST',
      body: form,
    });
  },
  linkCatalogEntitiesToMonths: (payload: {
    entityType: CatalogEntityType;
    entityIds: string[];
    monthIds: string[];
    includeGroups?: boolean;
  }) =>
    apiRequest<{ ok: boolean; linkedCount: number; groupsLinkedCount?: number; skippedCount: number }>(
      '/api/catalog-entities/link-months',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),
  createCatalogAssuranceGroup: (assuranceId: string, payload: { name: string; notes?: string }) =>
    apiRequest<{ group: CatalogAssuranceGroup }>(
      `/api/catalog-entities/${encodeURIComponent(assuranceId)}/groups`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),
  updateCatalogAssuranceGroup: (groupId: string, payload: { name: string; notes?: string }) =>
    apiRequest<{ group: CatalogAssuranceGroup }>(
      `/api/catalog-entities/groups/${encodeURIComponent(groupId)}`,
      {
        method: 'PATCH',
        body: JSON.stringify(payload),
      }
    ),
  deleteCatalogAssuranceGroup: (groupId: string) =>
    apiRequest<{ ok: boolean; retentionDays: number }>(
      `/api/catalog-entities/groups/${encodeURIComponent(groupId)}`,
      {
        method: 'DELETE',
      }
    ),
  linkCatalogGroupsToCompanies: (
    assuranceId: string,
    payload: { groupIds: string[]; companyIds: string[] }
  ) =>
    apiRequest<{ ok: boolean; linkedCount: number; skippedCount: number }>(
      `/api/catalog-entities/${encodeURIComponent(assuranceId)}/groups/link-companies`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),

  // Documents
  getDocuments: (filters: Partial<SearchFilters>) => {
    const params = new URLSearchParams();
    Object.entries(filters).forEach(([k, v]) => {
      if (v !== undefined && v !== null && v !== '') {
        params.set(k, String(v));
      }
    });
    const qs = params.toString();
    return apiRequest<{ documents: DocumentRecord[]; pagination: PaginationMeta }>(
      `/api/documents${qs ? `?${qs}` : ''}`
    );
  },

  exportDocumentsCsv: (filters: Partial<SearchFilters>) => {
    const params = new URLSearchParams();
    Object.entries(filters).forEach(([k, v]) => {
      if (v !== undefined && v !== null && v !== '' && k !== 'page' && k !== 'pageSize') {
        params.set(k, String(v));
      }
    });
    const qs = params.toString();
    return fetchAuthenticatedBlob(`/api/documents/export-csv${qs ? `?${qs}` : ''}`);
  },

  uploadDocuments: (payload: {
    subCompanyId: string;
    documentTypeId: string;
    uploadSource?: 'upload' | 'scan';
    title?: string;
    tags?: Array<{ name: string; color: string }> | string;
    metadata?: Record<string, string>;
    notes?: string;
    files: File[];
  }) => {
    const form = new FormData();
    form.append('subCompanyId', payload.subCompanyId);
    form.append('documentTypeId', payload.documentTypeId);
    if (payload.uploadSource) form.append('uploadSource', payload.uploadSource);
    if (payload.title) form.append('title', payload.title);
    if (payload.tags) {
      if (typeof payload.tags === 'string') {
        const tagArr = payload.tags
          .split(',')
          .map((t) => t.trim())
          .filter(Boolean)
          .map((name) => ({ name, color: '#3B82F6' }));
        form.append('tags', JSON.stringify(tagArr));
      } else {
        form.append('tags', JSON.stringify(payload.tags));
      }
    }
    if (payload.metadata) form.append('metadata', JSON.stringify(payload.metadata));
    if (payload.notes) form.append('notes', payload.notes);
    form.append(
      'originalFileNames',
      JSON.stringify(payload.files.map((file) => file.name))
    );
    for (const file of payload.files) {
      form.append('files', file);
    }
    return apiRequest<{ documents: DocumentRecord[] }>('/api/documents/upload', {
      method: 'POST',
      body: form,
    });
  },

  getScannerDevices: () =>
    apiRequest<{
      available: boolean;
      devices: Array<{ id: string; label: string; source: 'sane' }>;
      message?: string;
    }>('/api/scanner/devices'),

  scanFromDevice: (payload: { deviceId: string; resolution: 150 | 300 | 600; colorMode: 'Color' | 'Gray' | 'Lineart' }) =>
    apiRequest<{ mimeType: string; dataBase64: string }>('/api/scanner/scan', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  downloadScannerExtension: () => fetchAuthenticatedBlob('/api/scanner/extension.zip'),

  updateDocument: (
    id: string,
    payload: {
      title?: string;
      documentTypeId?: string;
      notes?: string;
      tags?: Array<{ name: string; color: string }>;
      metadata?: Record<string, string>;
    }
  ) =>
    apiRequest<{ document: DocumentRecord }>(`/api/documents/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  clipboardAction: (action: 'copy' | 'move', documentIds: string[], targetSubCompanyId: string) =>
    apiRequest<{ ok: boolean; action: string; affected: number }>('/api/documents/clipboard', {
      method: 'POST',
      body: JSON.stringify({ action, documentIds, targetSubCompanyId }),
    }),

  trashDocuments: (documentIds: string[]) =>
    apiRequest<{ ok: boolean; count: number; retentionDays: number }>('/api/documents/trash', {
      method: 'POST',
      body: JSON.stringify({ documentIds }),
    }),

  getTrash: (page = 1, pageSize = 25) =>
    apiRequest<{
      items: TrashItem[];
      documents: DocumentRecord[];
      pagination: PaginationMeta;
      retentionDays: number;
    }>(`/api/trash?page=${page}&pageSize=${pageSize}`),

  restoreTrash: (items: Array<{ kind: TrashItemKind; id: string }> | string[]) => {
    const body =
      items.length > 0 && typeof items[0] === 'string'
        ? { documentIds: items }
        : { items };
    return apiRequest<{ ok: boolean; count: number }>('/api/trash/restore', {
      method: 'POST',
      body: JSON.stringify(body),
    });
  },

  purgeTrash: (items: Array<{ kind: TrashItemKind; id: string }> | string[]) => {
    const body =
      items.length > 0 && typeof items[0] === 'string'
        ? { documentIds: items }
        : { items };
    return apiRequest<{ ok: boolean; count: number }>('/api/trash/purge', {
      method: 'POST',
      body: JSON.stringify(body),
    });
  },

  // Share links
  getDocumentShares: (documentId: string) =>
    apiRequest<{ links: ShareLinkRecord[] }>(`/api/documents/${documentId}/shares`),

  createShareLink: (documentId: string, expiresInHours: number | null) =>
    apiRequest<{ link: ShareLinkRecord }>(`/api/documents/${documentId}/shares`, {
      method: 'POST',
      body: JSON.stringify({ expiresInHours }),
    }),

  revokeShareLink: (shareId: string) => apiRequest<{ ok: boolean }>(`/api/shares/${shareId}`, { method: 'DELETE' }),

  getPublicShare: (token: string) =>
    apiRequest<{
      document: DocumentRecord;
      expiresAt: string | null;
      sharedBy: string;
      brand: BrandSettings;
    }>(`/api/share/public/${encodeURIComponent(token)}`),

  // Super Admin: Super Administrator accounts
  getSuperAdmins: () => apiRequest<{ users: UserProfile[] }>('/api/super-admin/users'),

  createSuperAdmin: (payload: {
    username: string;
    fullName: string;
    roleLabel?: string;
    password: string;
    isActive?: boolean;
  }) =>
    apiRequest<{ user: UserProfile }>('/api/super-admin/users', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateSuperAdmin: (
    id: string,
    payload: Partial<{
      username: string;
      fullName: string;
      roleLabel: string;
      password: string;
      isActive: boolean;
    }>
  ) =>
    apiRequest<{ user: UserProfile }>(`/api/super-admin/users/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  deleteSuperAdmin: (id: string) =>
    apiRequest<{ ok: boolean }>(`/api/super-admin/users/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  // Admin: Users
  getUsers: () => apiRequest<{ users: UserProfile[] }>('/api/admin/users'),

  createUser: (payload: {
    username: string;
    fullName: string;
    roleLabel: string;
    password: string;
    isAdmin: boolean;
    isActive: boolean;
    permissions: UserPermissions;
    scopeMode: 'all' | 'restricted';
    allowedSiteIds: string[];
    allowedClassificationIds: string[];
    allowedCompanyIds: string[];
    allowedSubCompanyIds: string[];
  }) => apiRequest<{ user: UserProfile }>('/api/admin/users', { method: 'POST', body: JSON.stringify(payload) }),

  updateUser: (
    id: string,
    payload: Partial<{
      username: string;
      fullName: string;
      roleLabel: string;
      password: string;
      isAdmin: boolean;
      isActive: boolean;
      permissions: UserPermissions;
      scopeMode: 'all' | 'restricted';
      allowedSiteIds: string[];
      allowedClassificationIds: string[];
      allowedCompanyIds: string[];
      allowedSubCompanyIds: string[];
    }>
  ) =>
    apiRequest<{ user: UserProfile }>(`/api/admin/users/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  deleteUser: (id: string) => apiRequest<{ ok: boolean }>(`/api/admin/users/${id}`, { method: 'DELETE' }),

  // Admin: White-label
  updateBrand: (payload: Partial<BrandSettings>) =>
    apiRequest<{ brand: BrandSettings }>('/api/admin/brand', {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),

  uploadBrandAsset: (kind: 'logo' | 'favicon', file: File) => {
    const form = new FormData();
    form.append('kind', kind);
    form.append('file', file);
    return apiRequest<{ brand: BrandSettings }>('/api/admin/brand/upload', {
      method: 'POST',
      body: form,
    });
  },

  deleteBrandAsset: (kind: 'logo' | 'favicon') =>
    apiRequest<{ brand: BrandSettings }>(`/api/admin/brand/asset/${kind}`, { method: 'DELETE' }),

  // Super Admin: Application versioning
  getAppVersions: () =>
    apiRequest<{ currentVersion: string; versions: AppVersionEntry[] }>('/api/admin/versions'),

  publishAppVersion: (payload: {
    version: string;
    releaseType: AppVersionReleaseType;
    title: string;
    notes: string;
    setAsCurrent?: boolean;
  }) =>
    apiRequest<{ brand: BrandSettings; versions: AppVersionEntry[] }>('/api/admin/versions', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateAppVersion: (
    id: string,
    payload: {
      version?: string;
      releaseType?: AppVersionReleaseType;
      title?: string;
      notes?: string;
    }
  ) =>
    apiRequest<{ brand: BrandSettings; versions: AppVersionEntry[] }>(`/api/admin/versions/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  activateAppVersion: (id: string) =>
    apiRequest<{ brand: BrandSettings; versions: AppVersionEntry[] }>(`/api/admin/versions/${id}/activate`, {
      method: 'POST',
    }),

  deleteAppVersion: (id: string) =>
    apiRequest<{ versions: AppVersionEntry[] }>(`/api/admin/versions/${id}`, {
      method: 'DELETE',
    }),

  createDocumentType: (label: string, color: string) =>
    apiRequest<{ documentTypes: DocumentTypeItem[] }>('/api/admin/document-types', {
      method: 'POST',
      body: JSON.stringify({ label, color }),
    }),

  updateDocumentType: (id: string, label: string, color: string) =>
    apiRequest<{ documentTypes: DocumentTypeItem[] }>(`/api/admin/document-types/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ label, color }),
    }),

  deleteDocumentType: (id: string) =>
    apiRequest<{ documentTypes: DocumentTypeItem[] }>(`/api/admin/document-types/${id}`, { method: 'DELETE' }),

  // Admin: Audit logs (Traçabilité)
  getAuditLogs: (filters: {
    q?: string;
    category?: '' | AuditCategory;
    userId?: string;
    dateFrom?: string;
    dateTo?: string;
    page?: number;
    pageSize?: number;
  }) => {
    const params = new URLSearchParams();
    Object.entries(filters).forEach(([k, v]) => {
      if (v !== undefined && v !== null && v !== '') {
        params.set(k, String(v));
      }
    });
    const qs = params.toString();
    return apiRequest<{
      logs: AuditLogRecord[];
      users: Array<{ id: string; username: string; fullName: string }>;
      pagination: PaginationMeta;
    }>(`/api/admin/audit-logs${qs ? `?${qs}` : ''}`);
  },

  exportAuditLogsCsv: (filters: {
    q?: string;
    category?: '' | AuditCategory;
    userId?: string;
    dateFrom?: string;
    dateTo?: string;
  }) => {
    const params = new URLSearchParams();
    Object.entries(filters).forEach(([k, v]) => {
      if (v !== undefined && v !== null && v !== '') {
        params.set(k, String(v));
      }
    });
    const qs = params.toString();
    return fetchAuthenticatedBlob(`/api/admin/audit-logs/export-csv${qs ? `?${qs}` : ''}`);
  },

  // Admin: Full system data reset
  requestResetChallenge: () =>
    apiRequest<{ code: string; expiresAt: string }>('/api/admin/reset/challenge', {
      method: 'POST',
    }),

  cancelResetChallenge: () =>
    apiRequest<{ ok: boolean }>('/api/admin/reset/cancel', {
      method: 'POST',
    }),

  executeSystemReset: (code: string) =>
    apiRequest<{ ok: boolean; brand: BrandSettings; documentTypes: DocumentTypeItem[] }>('/api/admin/reset', {
      method: 'POST',
      body: JSON.stringify({ code }),
    }),
};
