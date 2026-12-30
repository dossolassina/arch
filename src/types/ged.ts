export interface UserSubPermissions {
  readBrowse: boolean;
  readPreview: boolean;
  uploadFiles: boolean;
  scanDocuments: boolean;
  editMetadata: boolean;
  downloadFiles: boolean;
  exportZip: boolean;
  exportCsv: boolean;
  shareCreate: boolean;
  shareRevoke: boolean;
  copyDocuments: boolean;
  moveDocuments: boolean;
  trashPut: boolean;
  trashRestore: boolean;
  trashPurge: boolean;
  siteCreate: boolean;
  siteRename: boolean;
  siteDelete: boolean;
  classificationCreate: boolean;
  classificationEdit: boolean;
  classificationDelete: boolean;
  periodCreate: boolean;
  periodRename: boolean;
  periodDelete: boolean;
  entityCreate: boolean;
  entityRename: boolean;
  entityDelete: boolean;
  catalogView: boolean;
  catalogManage: boolean;
  catalogGroups: boolean;
  catalogLink: boolean;
  catalogImportCsv: boolean;
  catalogExportCsv: boolean;
  catalogDelete: boolean;
  adminUsers: boolean;
  adminStructure: boolean;
  adminDocumentTypes: boolean;
  adminAudit: boolean;
}

export interface UserPermissions {
  read: boolean;
  uploadScan: boolean;
  download: boolean;
  share: boolean;
  print: boolean;
  moveCopy: boolean;
  trashManage: boolean;
  manageSites: boolean;
  manageClassifications: boolean;
  managePeriods: boolean;
  manageEntities: boolean;
  manageCatalog: boolean;
  manageStructure: boolean;
  manageAdmin: boolean;
  sub?: UserSubPermissions;
}

export type ScopeMode = 'all' | 'restricted';

export interface UserProfile {
  id: string;
  username: string;
  fullName: string;
  roleLabel: string;
  isAdmin: boolean;
  isSuperAdmin: boolean;
  isActive: boolean;
  permissions: UserPermissions;
  scopeMode: ScopeMode;
  allowedSiteIds: string[];
  allowedClassificationIds: string[];
  allowedCompanyIds: string[];
  allowedSubCompanyIds: string[];
  preferredPrimaryColor?: string | null;
  preferredSecondaryColor?: string | null;
  createdAt: string;
}

export interface BrandSettings {
  appName: string;
  logoUrl: string | null;
  faviconUrl: string | null;
  primaryColor: string;
  secondaryColor: string;
  themeMode: 'light' | 'dark';
  appVersion: string;
  portalSubtitle: string;
  welcomeMessage: string;
  footerLegalText: string;
}

export type AppVersionReleaseType = 'major' | 'minor' | 'patch';

export interface AppVersionEntry {
  id: string;
  version: string;
  releaseType: AppVersionReleaseType;
  title: string;
  notes: string;
  isCurrent: boolean;
  createdByName: string;
  releasedAt: string;
}

export interface DocumentTypeItem {
  id: string;
  label: string;
  color: string;
  isSystem: boolean;
  sortOrder: number;
  documentCount?: number;
}

export type ClassificationType = 'assurance' | 'centre';

export interface SubCompanyNode {
  id: string;
  companyId: string;
  name: string;
  documentCount: number;
}

export interface CompanyNode {
  id: string;
  monthId: string;
  name: string;
  subCompanies: SubCompanyNode[];
}

export interface MonthNode {
  id: string;
  yearId: string;
  monthNumber: number;
  label: string;
  documentCount?: number;
  companies: CompanyNode[];
}

export interface YearNode {
  id: string;
  classificationId: string;
  siteName?: string;
  classificationName?: string;
  classificationType?: ClassificationType;
  label: string;
  months: MonthNode[];
}

export interface GedClassification {
  id: string;
  siteId: string;
  siteName?: string;
  name: string;
  type: ClassificationType;
  sortOrder: number;
  createdAt: string;
  years: YearNode[];
}

export interface GedSite {
  id: string;
  name: string;
  sortOrder: number;
  createdAt: string;
  classifications: GedClassification[];
}

export type DocumentFormat = 'pdf' | 'image' | 'text';

export interface DocumentTag {
  name: string;
  color: string;
}

export interface DocumentRecord {
  id: string;
  subCompanyId: string;
  title: string;
  originalFilename: string;
  format: DocumentFormat;
  mimeType: string;
  sizeBytes: number;
  documentTypeId: string;
  documentTypeLabel: string;
  documentTypeColor: string;
  tags: DocumentTag[];
  metadata: Record<string, string>;
  notes: string;
  authorId: string;
  authorName: string;
  createdAt: string;
  deletedAt: string | null;
  deletedByName: string | null;
  // Resolved strict hierarchy breadcrumb fields
  classificationId?: string;
  classificationName?: string;
  classificationType?: ClassificationType;
  yearId: string;
  yearLabel: string;
  monthId: string;
  monthLabel: string;
  companyId: string;
  companyName: string;
  subCompanyName: string;
}

export interface ShareLinkRecord {
  id: string;
  token: string;
  documentId: string;
  createdByName: string;
  expiresAt: string | null;
  revokedAt: string | null;
  createdAt: string;
}

export type CatalogEntityType = ClassificationType;

export interface CatalogAssuranceGroup {
  id: string;
  catalogEntityId: string;
  name: string;
  notes: string;
  linkedCompanyCount: number;
  createdAt: string;
}

export interface CatalogEntity {
  id: string;
  entityType: CatalogEntityType;
  name: string;
  notes: string;
  linkedMonthCount: number;
  groups?: CatalogAssuranceGroup[];
  createdAt: string;
}

export type TrashItemKind =
  | 'document'
  | 'site'
  | 'classification'
  | 'year'
  | 'month'
  | 'company'
  | 'sub_company'
  | 'user'
  | 'document_type'
  | 'catalog_entity'
  | 'catalog_group';

export interface TrashItem {
  key: string;
  kind: TrashItemKind;
  id: string;
  title: string;
  subtitle?: string;
  color?: string;
  originPath: string;
  summary?: string;
  deletedAt: string;
  deletedByName: string | null;
  document?: DocumentRecord;
}

export interface DashboardStats {
  totalDocuments: number;
  totalSizeBytes: number;
  totalCompanies: number;
  totalSubCompanies: number;
  trashCount: number;
  byType: Array<{
    typeId: string;
    label: string;
    color: string;
    count: number;
    sizeBytes: number;
  }>;
  byFormat: Array<{
    format: DocumentFormat;
    count: number;
  }>;
  bySite: Array<{
    siteId: string;
    name: string;
    count: number;
    sizeBytes: number;
  }>;
  recentDocuments: DocumentRecord[];
}

export interface ClipboardState {
  mode: 'copy' | 'move';
  documents: Array<{
    id: string;
    title: string;
    sourceSubCompanyId: string;
    sourceLabel: string;
  }>;
}

export interface PaginationMeta {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

export interface SearchFilters {
  q: string;
  siteId?: string;
  classificationId?: string;
  yearId: string;
  monthId: string;
  companyId: string;
  subCompanyId: string;
  documentTypeId: string;
  format: '' | DocumentFormat;
  dateFrom: string;
  dateTo: string;
  tag?: string;
  page?: number;
  pageSize?: number;
  sortBy?: 'title' | 'type' | 'createdAt';
  sortDir?: 'asc' | 'desc';
}

export type AuditCategory = 'auth' | 'document' | 'structure' | 'share' | 'admin';

export interface AuditLogRecord {
  id: string;
  userId: string | null;
  username: string;
  userFullName: string;
  action: string;
  actionLabel: string;
  category: AuditCategory;
  targetType: string;
  targetId: string | null;
  targetLabel: string;
  details: string;
  createdAt: string;
}

export interface ToastItem {
  id: string;
  type: 'success' | 'error' | 'info';
  message: string;
}

export const FRENCH_MONTHS: Array<{ number: number; label: string }> = [
  { number: 1, label: 'Janvier' },
  { number: 2, label: 'Février' },
  { number: 3, label: 'Mars' },
  { number: 4, label: 'Avril' },
  { number: 5, label: 'Mai' },
  { number: 6, label: 'Juin' },
  { number: 7, label: 'Juillet' },
  { number: 8, label: 'Août' },
  { number: 9, label: 'Septembre' },
  { number: 10, label: 'Octobre' },
  { number: 11, label: 'Novembre' },
  { number: 12, label: 'Décembre' },
];
