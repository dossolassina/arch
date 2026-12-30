import 'dotenv/config';
import Database from 'better-sqlite3';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { AppVersionEntry, BrandSettings, UserPermissions, UserProfile, UserSubPermissions } from '../src/types/ged.ts';
import { buildDemoPdfBuffer, buildDemoScanPngBuffer } from './demoFiles.ts';

function resolveConfiguredDirectory(envValue: string | undefined, fallbackDir: string, varName: string): string {
  const trimmed = (envValue || '').trim();
  if (!trimmed) {
    return path.resolve(fallbackDir);
  }
  if (trimmed.includes('\0')) {
    throw new Error(`Invalid ${varName}: null bytes are not allowed.`);
  }
  const resolved = path.resolve(trimmed);
  const rootPath = path.parse(resolved).root;
  if (resolved === rootPath) {
    throw new Error(`Invalid ${varName}: cannot use filesystem root directory (${rootPath}).`);
  }
  return resolved;
}

export const DATA_DIR = resolveConfiguredDirectory(
  process.env.DATA_DIR,
  path.resolve(process.cwd(), 'data'),
  'DATA_DIR'
);
export const UPLOADS_DIR = resolveConfiguredDirectory(
  process.env.UPLOADS_DIR,
  path.resolve(DATA_DIR, 'uploads'),
  'UPLOADS_DIR'
);
if (UPLOADS_DIR === DATA_DIR) {
  throw new Error('Invalid UPLOADS_DIR: must be a distinct directory from DATA_DIR.');
}
export const TMP_UPLOADS_DIR = path.resolve(DATA_DIR, 'tmp_uploads');
export const BRAND_DIR = path.resolve(DATA_DIR, 'brand');
export const TRASH_RETENTION_DAYS = 30;
export const FRENCH_MONTHS_SERVER: ReadonlyArray<{ number: number; label: string }> = [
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
const DB_PATH = path.resolve(DATA_DIR, 'arch.db');

fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
fs.mkdirSync(UPLOADS_DIR, { recursive: true, mode: 0o700 });
fs.mkdirSync(TMP_UPLOADS_DIR, { recursive: true, mode: 0o700 });
fs.mkdirSync(BRAND_DIR, { recursive: true, mode: 0o700 });
try {
  fs.chmodSync(DATA_DIR, 0o700);
  fs.chmodSync(UPLOADS_DIR, 0o700);
  fs.chmodSync(TMP_UPLOADS_DIR, 0o700);
  fs.chmodSync(BRAND_DIR, 0o700);
} catch {
  // Ignore chmod errors on non-POSIX filesystems
}

export const db = new Database(DB_PATH);
try {
  if (fs.existsSync(DB_PATH)) {
    fs.chmodSync(DB_PATH, 0o600);
  }
} catch {
  // Ignore chmod errors on non-POSIX filesystems
}
db.pragma('journal_mode = WAL');
db.pragma('busy_timeout = 5000');
db.pragma('foreign_keys = ON');

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  const derived = crypto.scryptSync(password, salt, 64);
  const keyBuf = Buffer.from(keyHex, 'hex');
  if (derived.length !== keyBuf.length) return false;
  return crypto.timingSafeEqual(derived, keyBuf);
}

export function hashSessionToken(rawToken: string): string {
  return `sha256:${crypto.createHash('sha256').update(rawToken, 'utf8').digest('hex')}`;
}

export function createId(prefix = ''): string {
  return prefix ? `${prefix}_${crypto.randomUUID()}` : crypto.randomUUID();
}

export const ALL_SUB_PERMISSIONS: UserSubPermissions = {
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

export const ALL_PERMISSIONS: UserPermissions = {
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
  manageStructure: true,
  manageAdmin: true,
  sub: { ...ALL_SUB_PERMISSIONS },
};

function resolveGroupSub<K extends keyof UserSubPermissions>(
  rawSub: Record<string, unknown>,
  parentEnabled: boolean,
  keys: K[],
  fallbackByKey?: Partial<Record<K, boolean>>
): { parent: boolean; values: Pick<UserSubPermissions, K> } {
  const hasAnyExplicit = keys.some((k) => rawSub[k] !== undefined);
  const values = {} as Pick<UserSubPermissions, K>;
  for (const k of keys) {
    if (rawSub[k] !== undefined) {
      values[k] = Boolean(rawSub[k]);
    } else if (fallbackByKey && fallbackByKey[k] !== undefined) {
      values[k] = Boolean(fallbackByKey[k]);
    } else {
      values[k] = hasAnyExplicit ? parentEnabled : parentEnabled;
    }
  }
  const parent = keys.some((k) => values[k]);
  return { parent, values };
}

export function normalizeUserPermissions(raw: unknown): UserPermissions {
  const parsed = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const rawSub =
    parsed.sub && typeof parsed.sub === 'object' && !Array.isArray(parsed.sub)
      ? (parsed.sub as Record<string, unknown>)
      : {};
  const legacyStructure = Boolean(parsed.manageStructure);
  const hasGranularStructure =
    parsed.manageSites !== undefined ||
    parsed.manageClassifications !== undefined ||
    parsed.managePeriods !== undefined ||
    parsed.manageEntities !== undefined;

  const baseManageSites = hasGranularStructure ? Boolean(parsed.manageSites) : legacyStructure;
  const baseManageClassifications = hasGranularStructure ? Boolean(parsed.manageClassifications) : legacyStructure;
  const baseManagePeriods = hasGranularStructure ? Boolean(parsed.managePeriods) : legacyStructure;
  const baseManageEntities = hasGranularStructure ? Boolean(parsed.manageEntities) : legacyStructure;
  const baseManageCatalog =
    parsed.manageCatalog !== undefined ? Boolean(parsed.manageCatalog) : baseManageEntities;
  const baseManageAdmin = Boolean(parsed.manageAdmin);

  const readGroup = resolveGroupSub(rawSub, Boolean(parsed.read), ['readBrowse', 'readPreview']);
  const uploadGroup = resolveGroupSub(rawSub, Boolean(parsed.uploadScan), [
    'uploadFiles',
    'scanDocuments',
    'editMetadata',
  ]);
  const fallbackExportCsv =
    rawSub.exportZip !== undefined ? Boolean(rawSub.exportZip) : Boolean(parsed.download);
  const downloadGroup = resolveGroupSub(
    rawSub,
    Boolean(parsed.download),
    ['downloadFiles', 'exportZip', 'exportCsv'],
    { exportCsv: fallbackExportCsv }
  );
  const shareGroup = resolveGroupSub(rawSub, Boolean(parsed.share), ['shareCreate', 'shareRevoke']);
  const moveCopyGroup = resolveGroupSub(rawSub, Boolean(parsed.moveCopy), ['copyDocuments', 'moveDocuments']);
  const trashGroup = resolveGroupSub(rawSub, Boolean(parsed.trashManage), [
    'trashPut',
    'trashRestore',
    'trashPurge',
  ]);
  const sitesGroup = resolveGroupSub(rawSub, baseManageSites, ['siteCreate', 'siteRename', 'siteDelete']);
  const clsGroup = resolveGroupSub(rawSub, baseManageClassifications, [
    'classificationCreate',
    'classificationEdit',
    'classificationDelete',
  ]);
  const periodsGroup = resolveGroupSub(rawSub, baseManagePeriods, ['periodCreate', 'periodRename', 'periodDelete']);
  const entitiesGroup = resolveGroupSub(rawSub, baseManageEntities, ['entityCreate', 'entityRename', 'entityDelete']);
  const fallbackCatalogCsv =
    rawSub.catalogManage !== undefined ? Boolean(rawSub.catalogManage) : baseManageCatalog;
  const catalogGroup = resolveGroupSub(
    rawSub,
    baseManageCatalog,
    [
      'catalogView',
      'catalogManage',
      'catalogGroups',
      'catalogLink',
      'catalogImportCsv',
      'catalogExportCsv',
      'catalogDelete',
    ],
    {
      catalogImportCsv: fallbackCatalogCsv,
      catalogExportCsv: fallbackCatalogCsv,
    }
  );
  const adminGroup = resolveGroupSub(rawSub, baseManageAdmin, [
    'adminUsers',
    'adminStructure',
    'adminDocumentTypes',
    'adminAudit',
  ]);

  const sub: UserSubPermissions = {
    ...readGroup.values,
    ...uploadGroup.values,
    ...downloadGroup.values,
    ...shareGroup.values,
    ...moveCopyGroup.values,
    ...trashGroup.values,
    ...sitesGroup.values,
    ...clsGroup.values,
    ...periodsGroup.values,
    ...entitiesGroup.values,
    ...catalogGroup.values,
    ...adminGroup.values,
  };

  return {
    read: readGroup.parent,
    uploadScan: uploadGroup.parent,
    download: downloadGroup.parent,
    share: shareGroup.parent,
    print: Boolean(parsed.print),
    moveCopy: moveCopyGroup.parent,
    trashManage: trashGroup.parent,
    manageSites: sitesGroup.parent,
    manageClassifications: clsGroup.parent,
    managePeriods: periodsGroup.parent,
    manageEntities: entitiesGroup.parent,
    manageCatalog: catalogGroup.parent,
    manageStructure:
      sitesGroup.parent ||
      clsGroup.parent ||
      periodsGroup.parent ||
      entitiesGroup.parent ||
      catalogGroup.parent,
    manageAdmin: adminGroup.parent,
    sub,
  };
}

export function parseUserRow(row: any): UserProfile {
  let permissions: UserPermissions = {
    ...ALL_PERMISSIONS,
    sub: { ...ALL_SUB_PERMISSIONS },
  };
  try {
    const parsed = JSON.parse(row.permissions_json);
    permissions = normalizeUserPermissions(parsed);
  } catch {
    // fallback
  }
  const isSuperAdmin = Boolean(row.is_super_admin);
  const isAdmin = isSuperAdmin || Boolean(row.is_admin);
  if (isAdmin) {
    permissions = {
      ...ALL_PERMISSIONS,
      sub: { ...ALL_SUB_PERMISSIONS },
    };
  }
  return {
    id: row.id,
    username: row.username,
    fullName: row.full_name,
    roleLabel: row.role_label,
    isAdmin,
    isSuperAdmin,
    isActive: Boolean(row.is_active),
    permissions,
    scopeMode: isAdmin ? 'all' : row.scope_mode === 'restricted' ? 'restricted' : 'all',
    allowedSiteIds: safeJsonArray(row.allowed_site_ids_json),
    allowedClassificationIds: safeJsonArray(row.allowed_classification_ids_json),
    allowedCompanyIds: safeJsonArray(row.allowed_company_ids_json),
    allowedSubCompanyIds: safeJsonArray(row.allowed_sub_company_ids_json),
    preferredPrimaryColor: row.preferred_primary_color || null,
    preferredSecondaryColor: row.preferred_secondary_color || null,
    createdAt: row.created_at,
  };
}

export function safeJsonArray(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr.filter((v): v is string => typeof v === 'string') : [];
  } catch {
    return [];
  }
}

export type AuditCategory = 'auth' | 'document' | 'structure' | 'share' | 'admin';

export interface AuditLogInput {
  userId?: string | null;
  username: string;
  userFullName: string;
  action: string;
  actionLabel: string;
  category: AuditCategory;
  targetType: string;
  targetId?: string | null;
  targetLabel?: string;
  details?: string;
}

export function recordAuditLog(entry: AuditLogInput): void {
  try {
    db.prepare(
      `INSERT INTO audit_logs (
        id, user_id, username, user_full_name, action, action_label, category,
        target_type, target_id, target_label, details, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      createId('aud'),
      entry.userId ?? null,
      entry.username,
      entry.userFullName,
      entry.action,
      entry.actionLabel,
      entry.category,
      entry.targetType,
      entry.targetId ?? null,
      (entry.targetLabel || '').slice(0, 240),
      (entry.details || '').slice(0, 500),
      new Date().toISOString()
    );
  } catch (err) {
    console.error('Audit log write failed:', err);
  }
}

const UUID_FILENAME_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.[a-z0-9]+$/i;

const MOJIBAKE_UTF8_PATTERN =
  /(?:[\u00C2-\u00DF][\u0080-\u00BF]|[\u00E0-\u00EF][\u0080-\u00BF]{2}|[\u00F0-\u00F4][\u0080-\u00BF]{3})/;

/**
 * Repairs UTF-8 strings that were mistakenly decoded as ISO-8859-1 / Latin-1
 * (e.g. "ReÃ§u de paiement NÂ°..." -> "Reçu de paiement N°...") and normalizes to NFC.
 */
export function fixUtf8Mojibake(raw: string): string {
  const input = String(raw || '');
  if (!input) return '';

  // Only attempt Latin-1 -> UTF-8 recovery if every code point fits in 0x00..0xFF
  // and the string contains a valid multi-byte UTF-8 sequence represented as Latin-1 chars.
  let allLatin1 = true;
  for (let i = 0; i < input.length; i++) {
    if (input.charCodeAt(i) > 0xff) {
      allLatin1 = false;
      break;
    }
  }

  if (allLatin1 && MOJIBAKE_UTF8_PATTERN.test(input)) {
    const decoded = Buffer.from(input, 'latin1').toString('utf8');
    if (
      !decoded.includes('\uFFFD') &&
      Buffer.from(decoded, 'utf8').toString('latin1') === input
    ) {
      return decoded.normalize('NFC');
    }
  }

  return input.normalize('NFC');
}

export function sanitizeFsSegment(raw: string, fallback = 'Sans_nom'): string {
  const cleaned = fixUtf8Mojibake(raw)
    .replace(/[\x00-\x1F\x7F]/g, '')
    .replace(/[<>:"/\\|?*]/g, '_')
    .replace(/\s+/g, ' ')
    .replace(/^[.\s]+|[.\s]+$/g, '')
    .slice(0, 90)
    .trim();
  if (!cleaned || cleaned === '.' || cleaned === '..') {
    return fallback;
  }
  return cleaned;
}

export function sanitizeUploadFilename(originalName: string, fallbackExt = ''): string {
  const rawExt = path.extname(originalName || '').toLowerCase() || fallbackExt.toLowerCase();
  const safeExt = /^\.[a-z0-9]{1,8}$/.test(rawExt) ? rawExt : '';
  const rawBase = safeExt && (originalName || '').toLowerCase().endsWith(safeExt)
    ? (originalName || '').slice(0, -safeExt.length)
    : path.basename(originalName || 'document', rawExt);
  const safeBase = sanitizeFsSegment(rawBase, 'document');
  return `${safeBase}${safeExt}`;
}

export function resolveConfinedUploadPath(relativePath: string): string | null {
  if (!relativePath || typeof relativePath !== 'string') return null;
  if (relativePath.includes('\0') || relativePath.includes('\\') || relativePath.startsWith('/')) {
    return null;
  }
  const segments = relativePath.split('/');
  if (segments.length === 0) return null;
  for (const seg of segments) {
    if (!seg || seg === '.' || seg === '..') return null;
  }
  const resolved = path.resolve(UPLOADS_DIR, ...segments);
  if (!resolved.startsWith(UPLOADS_DIR + path.sep)) {
    return null;
  }
  return resolved;
}

export const INTERNAL_COMPANY_NAME = '__default_company__';
export const CENTRE_LEAF_GROUP_NAME = '__centre_docs__';

export function ensureCentreMonthLeafSubCompany(monthId: string): string {
  const existing = db
    .prepare(
      `SELECT sc.id FROM sub_companies sc
       JOIN companies c ON c.id = sc.company_id
       WHERE c.month_id = ? AND sc.name = ?
       LIMIT 1`
    )
    .get(monthId, CENTRE_LEAF_GROUP_NAME) as { id: string } | undefined;
  if (existing) return existing.id;

  const now = new Date().toISOString();
  let company = db
    .prepare('SELECT id FROM companies WHERE month_id = ? AND name = ? LIMIT 1')
    .get(monthId, INTERNAL_COMPANY_NAME) as { id: string } | undefined;
  if (!company) {
    const companyId = createId('co');
    db.prepare('INSERT INTO companies (id, month_id, name, created_at) VALUES (?, ?, ?, ?)').run(
      companyId,
      monthId,
      INTERNAL_COMPANY_NAME,
      now
    );
    company = { id: companyId };
  }

  const subId = createId('sub');
  db.prepare('INSERT INTO sub_companies (id, company_id, name, created_at) VALUES (?, ?, ?, ?)').run(
    subId,
    company.id,
    CENTRE_LEAF_GROUP_NAME,
    now
  );
  return subId;
}

export function getSubCompanyFolderSegments(subCompanyId: string): string[] | null {
  const row = db
    .prepare(
      `SELECT
        gs.name as site_name,
        gc.name as classification_name,
        gc.classification_type as classification_type,
        y.label as year_label,
        m.label as month_label,
        c.name as company_name,
        sc.name as sub_company_name
       FROM sub_companies sc
       JOIN companies c ON c.id = sc.company_id
       JOIN months m ON m.id = c.month_id
       JOIN years y ON y.id = m.year_id
       JOIN ged_classifications gc ON gc.id = y.classification_id
       LEFT JOIN ged_sites gs ON gs.id = gc.site_id
       WHERE sc.id = ?`
    )
    .get(subCompanyId) as
    | {
        site_name: string | null;
        classification_name: string;
        classification_type: string;
        year_label: string;
        month_label: string;
        company_name: string;
        sub_company_name: string;
      }
    | undefined;
  if (!row) return null;
  const baseSegments = [
    sanitizeFsSegment(row.site_name || 'Site principal', 'Site'),
    sanitizeFsSegment(row.classification_name, 'Classeur'),
    sanitizeFsSegment(row.year_label, 'Annee'),
    sanitizeFsSegment(row.month_label, 'Mois'),
  ];
  if (row.classification_type === 'centre') {
    return [...baseSegments, sanitizeFsSegment(row.sub_company_name, 'Centre')];
  }
  return [
    ...baseSegments,
    sanitizeFsSegment(row.company_name === INTERNAL_COMPANY_NAME ? 'Assurance générale' : row.company_name, 'Assurance'),
    sanitizeFsSegment(row.sub_company_name, 'Groupe'),
  ];
}

export function ensureUploadSubdir(segments: string[]): string | null {
  if (segments.length === 0) return null;
  const rel = segments.join('/');
  const resolved = resolveConfinedUploadPath(rel);
  if (!resolved) return null;
  fs.mkdirSync(resolved, { recursive: true });
  return resolved;
}

export function allocateUniqueUploadFilePath(
  subCompanyId: string,
  desiredFilename: string,
  fallbackExt = ''
): { fullPath: string; storedRelativePath: string } | null {
  const segments = getSubCompanyFolderSegments(subCompanyId);
  if (!segments) return null;
  const targetDir = ensureUploadSubdir(segments);
  if (!targetDir) return null;

  const cleanName = sanitizeUploadFilename(desiredFilename, fallbackExt);
  const ext = path.extname(cleanName);
  const base = ext ? cleanName.slice(0, -ext.length) : cleanName;

  let candidateName = cleanName;
  let candidateRel = [...segments, candidateName].join('/');
  let candidateFull = resolveConfinedUploadPath(candidateRel);
  if (!candidateFull) return null;

  let counter = 2;
  while (fs.existsSync(candidateFull) && counter < 1000) {
    candidateName = `${base} (${counter})${ext}`;
    candidateRel = [...segments, candidateName].join('/');
    candidateFull = resolveConfinedUploadPath(candidateRel);
    if (!candidateFull) return null;
    counter++;
  }

  if (fs.existsSync(candidateFull)) {
    candidateName = `${base}_${crypto.randomUUID().slice(0, 8)}${ext}`;
    candidateRel = [...segments, candidateName].join('/');
    candidateFull = resolveConfinedUploadPath(candidateRel);
    if (!candidateFull) return null;
  }

  return { fullPath: candidateFull, storedRelativePath: candidateRel };
}

export function moveFileSafely(srcPath: string, dstPath: string): void {
  if (srcPath === dstPath) return;
  fs.mkdirSync(path.dirname(dstPath), { recursive: true });
  try {
    fs.renameSync(srcPath, dstPath);
  } catch (err: any) {
    if (err?.code === 'EXDEV') {
      fs.copyFileSync(srcPath, dstPath);
      fs.unlinkSync(srcPath);
    } else {
      throw err;
    }
  }
}

export function deleteUploadFileSafely(storedRelativePath: string): void {
  const fullPath = resolveConfinedUploadPath(storedRelativePath);
  if (!fullPath || !fs.existsSync(fullPath)) return;
  try {
    const stat = fs.lstatSync(fullPath);
    if (stat.isFile()) {
      fs.unlinkSync(fullPath);
    }
  } catch (err) {
    console.error('Failed to unlink upload file:', err);
  }
}

export function deleteDocumentsForSubtree(
  kind: 'site' | 'classification' | 'year' | 'month' | 'company' | 'sub_company',
  nodeId: string
): void {
  let sql = '';
  switch (kind) {
    case 'site':
      sql = `SELECT d.stored_filename FROM documents d
             JOIN sub_companies sc ON sc.id = d.sub_company_id
             JOIN companies c ON c.id = sc.company_id
             JOIN months m ON m.id = c.month_id
             JOIN years y ON y.id = m.year_id
             JOIN ged_classifications gc ON gc.id = y.classification_id
             WHERE gc.site_id = ?`;
      break;
    case 'classification':
      sql = `SELECT d.stored_filename FROM documents d
             JOIN sub_companies sc ON sc.id = d.sub_company_id
             JOIN companies c ON c.id = sc.company_id
             JOIN months m ON m.id = c.month_id
             JOIN years y ON y.id = m.year_id
             WHERE y.classification_id = ?`;
      break;
    case 'year':
      sql = `SELECT d.stored_filename FROM documents d
             JOIN sub_companies sc ON sc.id = d.sub_company_id
             JOIN companies c ON c.id = sc.company_id
             JOIN months m ON m.id = c.month_id
             WHERE m.year_id = ?`;
      break;
    case 'month':
      sql = `SELECT d.stored_filename FROM documents d
             JOIN sub_companies sc ON sc.id = d.sub_company_id
             JOIN companies c ON c.id = sc.company_id
             WHERE c.month_id = ?`;
      break;
    case 'company':
      sql = `SELECT d.stored_filename FROM documents d
             JOIN sub_companies sc ON sc.id = d.sub_company_id
             WHERE sc.company_id = ?`;
      break;
    case 'sub_company':
      sql = `SELECT d.stored_filename FROM documents d WHERE d.sub_company_id = ?`;
      break;
  }
  const rows = db.prepare(sql).all(nodeId) as Array<{ stored_filename: string }>;
  for (const row of rows) {
    deleteUploadFileSafely(row.stored_filename);
  }
}

function pruneEmptyUploadDirs(currentDir: string, expectedAbsDirs: Set<string>): void {
  if (!fs.existsSync(currentDir)) return;
  for (const entry of fs.readdirSync(currentDir)) {
    if (!entry || entry.includes('/') || entry.includes('\\') || entry === '.' || entry === '..') continue;
    const childPath = path.resolve(currentDir, entry);
    if (!childPath.startsWith(UPLOADS_DIR + path.sep)) continue;
    try {
      const stat = fs.lstatSync(childPath);
      if (stat.isDirectory()) {
        pruneEmptyUploadDirs(childPath, expectedAbsDirs);
        if (!expectedAbsDirs.has(childPath) && fs.readdirSync(childPath).length === 0) {
          fs.rmdirSync(childPath);
        }
      }
    } catch {
      // ignore transient filesystem errors
    }
  }
}

export function syncUploadDirectoryTree(): void {
  const expectedAbsDirs = new Set<string>();
  const registerDir = (segments: string[]) => {
    for (let i = 1; i <= segments.length; i++) {
      const dir = ensureUploadSubdir(segments.slice(0, i));
      if (dir) expectedAbsDirs.add(dir);
    }
  };

  // 1. Ensure every level of the DB hierarchy exists in /data/uploads
  const sites = db.prepare('SELECT id, name FROM ged_sites').all() as Array<{ id: string; name: string }>;
  const siteSegMap = new Map<string, string>();
  for (const s of sites) {
    const seg = sanitizeFsSegment(s.name, 'Site');
    siteSegMap.set(s.id, seg);
    registerDir([seg]);
  }
  const fallbackSiteSeg = sites[0] ? siteSegMap.get(sites[0].id) || 'Site_principal' : 'Site_principal';

  const classifications = db
    .prepare('SELECT id, site_id, name, classification_type FROM ged_classifications')
    .all() as Array<{
    id: string;
    site_id: string;
    name: string;
    classification_type: string;
  }>;
  const clsMap = new Map<string, string[]>();
  const clsTypeMap = new Map<string, string>();
  for (const cls of classifications) {
    const siteSeg = siteSegMap.get(cls.site_id) || fallbackSiteSeg;
    const clsSegs = [siteSeg, sanitizeFsSegment(cls.name, 'Classeur')];
    clsMap.set(cls.id, clsSegs);
    clsTypeMap.set(cls.id, cls.classification_type === 'centre' ? 'centre' : 'assurance');
    registerDir(clsSegs);
  }

  const years = db.prepare('SELECT id, classification_id, label FROM years').all() as Array<{
    id: string;
    classification_id: string;
    label: string;
  }>;
  const yearSegMap = new Map<string, string[]>();
  const yearClsTypeMap = new Map<string, string>();
  for (const y of years) {
    const clsSegs = clsMap.get(y.classification_id);
    if (!clsSegs) continue;
    const segs = [...clsSegs, sanitizeFsSegment(y.label, 'Annee')];
    yearSegMap.set(y.id, segs);
    yearClsTypeMap.set(y.id, clsTypeMap.get(y.classification_id) || 'assurance');
    registerDir(segs);
  }

  const months = db.prepare('SELECT id, year_id, label FROM months').all() as Array<{
    id: string;
    year_id: string;
    label: string;
  }>;
  const monthSegMap = new Map<string, string[]>();
  const monthClsTypeMap = new Map<string, string>();
  for (const m of months) {
    const ySegs = yearSegMap.get(m.year_id);
    if (!ySegs) continue;
    const segs = [...ySegs, sanitizeFsSegment(m.label, 'Mois')];
    monthSegMap.set(m.id, segs);
    monthClsTypeMap.set(m.id, yearClsTypeMap.get(m.year_id) || 'assurance');
    registerDir(segs);
  }

  const companies = db.prepare('SELECT id, month_id, name FROM companies').all() as Array<{
    id: string;
    month_id: string;
    name: string;
  }>;
  const compMonthMap = new Map<string, string>();
  const compSegMap = new Map<string, string[]>();
  for (const c of companies) {
    compMonthMap.set(c.id, c.month_id);
    const mSegs = monthSegMap.get(c.month_id);
    if (!mSegs) continue;
    const clsType = monthClsTypeMap.get(c.month_id) || 'assurance';
    if (clsType === 'assurance' && c.name !== INTERNAL_COMPANY_NAME) {
      const segs = [...mSegs, sanitizeFsSegment(c.name, 'Assurance')];
      compSegMap.set(c.id, segs);
      registerDir(segs);
    }
  }

  const subCompanies = db.prepare('SELECT id, company_id, name FROM sub_companies').all() as Array<{
    id: string;
    company_id: string;
    name: string;
  }>;
  const subSegMap = new Map<string, string[]>();
  for (const sc of subCompanies) {
    if (sc.name === CENTRE_LEAF_GROUP_NAME) continue;
    const monthId = compMonthMap.get(sc.company_id);
    if (!monthId) continue;
    const mSegs = monthSegMap.get(monthId);
    if (!mSegs) continue;
    const clsType = monthClsTypeMap.get(monthId) || 'assurance';
    if (clsType === 'centre') {
      const segs = [...mSegs, sanitizeFsSegment(sc.name, 'Centre')];
      subSegMap.set(sc.id, segs);
      registerDir(segs);
    } else {
      const cSegs = compSegMap.get(sc.company_id) || [...mSegs, sanitizeFsSegment('Assurance générale', 'Assurance')];
      const segs = [...cSegs, sanitizeFsSegment(sc.name, 'Groupe')];
      subSegMap.set(sc.id, segs);
      registerDir(segs);
    }
  }

  // 2. Relocate any document whose physical path does not match its current sub-company directory
  const docs = db
    .prepare('SELECT id, sub_company_id, original_filename, stored_filename FROM documents')
    .all() as Array<{
    id: string;
    sub_company_id: string;
    original_filename: string;
    stored_filename: string;
  }>;
  const updateStoredStmt = db.prepare('UPDATE documents SET stored_filename = ? WHERE id = ?');

  for (const doc of docs) {
    const targetSegs = subSegMap.get(doc.sub_company_id);
    if (!targetSegs) continue;
    const expectedDirRel = targetSegs.join('/');
    const currentStored = String(doc.stored_filename || '');
    const currentDirRel = currentStored.includes('/') ? currentStored.slice(0, currentStored.lastIndexOf('/')) : '';
    const currentBase = currentStored.includes('/')
      ? currentStored.slice(currentStored.lastIndexOf('/') + 1)
      : currentStored;
    const isLegacyUuid = UUID_FILENAME_REGEX.test(currentBase);

    if (currentDirRel === expectedDirRel && !isLegacyUuid) {
      continue;
    }

    const desiredName = isLegacyUuid ? doc.original_filename || currentBase : currentBase || doc.original_filename;
    const fallbackExt = path.extname(currentBase || doc.original_filename || '').toLowerCase();
    const allocated = allocateUniqueUploadFilePath(doc.sub_company_id, desiredName, fallbackExt);
    if (!allocated) continue;

    const currentFull = resolveConfinedUploadPath(currentStored);
    if (currentFull && fs.existsSync(currentFull)) {
      try {
        moveFileSafely(currentFull, allocated.fullPath);
        updateStoredStmt.run(allocated.storedRelativePath, doc.id);
      } catch (err) {
        console.error(`Failed to relocate document ${doc.id}:`, err);
      }
    } else {
      // Update DB path so self-healing demo files are created in the right subfolder
      updateStoredStmt.run(allocated.storedRelativePath, doc.id);
    }
  }

  // 3. Remove any orphaned legacy flat files at the root of /data/uploads that are no longer referenced in DB
  const referencedStored = new Set(
    (db.prepare('SELECT stored_filename FROM documents').all() as Array<{ stored_filename: string }>).map(
      (r) => r.stored_filename
    )
  );
  if (fs.existsSync(UPLOADS_DIR)) {
    for (const entry of fs.readdirSync(UPLOADS_DIR)) {
      if (!entry || entry.includes('/') || entry.includes('\\') || entry === '.' || entry === '..') continue;
      if (referencedStored.has(entry)) continue;
      const fullPath = path.resolve(UPLOADS_DIR, entry);
      if (!fullPath.startsWith(UPLOADS_DIR + path.sep)) continue;
      try {
        if (fs.lstatSync(fullPath).isFile()) {
          fs.unlinkSync(fullPath);
        }
      } catch {
        // ignore cleanup errors
      }
    }
  }

  // 4. Remove obsolete empty directories left behind by renames or deletions
  pruneEmptyUploadDirs(UPLOADS_DIR, expectedAbsDirs);
}

let lastTrashPurgeCheckAt = 0;
const TRASH_PURGE_COOLDOWN_MS = 5 * 60 * 1000;

export function purgeExpiredTrashDocuments(force = false): number {
  const nowMs = Date.now();
  if (!force && nowMs - lastTrashPurgeCheckAt < TRASH_PURGE_COOLDOWN_MS) {
    return 0;
  }
  lastTrashPurgeCheckAt = nowMs;
  const cutoffIso = new Date(nowMs - TRASH_RETENTION_DAYS * 86_400_000).toISOString();
  let purged = 0;
  let structureChanged = false;

  const expiredDocs = db
    .prepare('SELECT id, title, stored_filename FROM documents WHERE deleted_at IS NOT NULL AND deleted_at <= ?')
    .all(cutoffIso) as Array<{ id: string; title: string; stored_filename: string }>;
  const delDocStmt = db.prepare('DELETE FROM documents WHERE id = ?');
  for (const row of expiredDocs) {
    deleteUploadFileSafely(row.stored_filename || '');
    delDocStmt.run(row.id);
    recordAuditLog({
      userId: null,
      username: 'system',
      userFullName: `Système (Rétention ${TRASH_RETENTION_DAYS} j)`,
      action: 'document.auto_purge',
      actionLabel: 'Purge automatique (corbeille)',
      category: 'document',
      targetType: 'document',
      targetId: row.id,
      targetLabel: row.title,
      details: `Conservation maximale de ${TRASH_RETENTION_DAYS} jours dépassée`,
    });
    purged++;
  }

  const structureConfigs: Array<{
    kind: 'sub_company' | 'company' | 'month' | 'year' | 'classification' | 'site';
    table: string;
    labelCol: string;
    auditAction: string;
  }> = [
    { kind: 'sub_company', table: 'sub_companies', labelCol: 'name', auditAction: 'structure.sub_company_auto_purge' },
    { kind: 'company', table: 'companies', labelCol: 'name', auditAction: 'structure.company_auto_purge' },
    { kind: 'month', table: 'months', labelCol: 'label', auditAction: 'structure.month_auto_purge' },
    { kind: 'year', table: 'years', labelCol: 'label', auditAction: 'structure.year_auto_purge' },
    { kind: 'classification', table: 'ged_classifications', labelCol: 'name', auditAction: 'structure.classification_auto_purge' },
    { kind: 'site', table: 'ged_sites', labelCol: 'name', auditAction: 'structure.site_auto_purge' },
  ];

  for (const cfg of structureConfigs) {
    const rows = db
      .prepare(`SELECT id, ${cfg.labelCol} as label FROM ${cfg.table} WHERE deleted_at IS NOT NULL AND deleted_at <= ?`)
      .all(cutoffIso) as Array<{ id: string; label: string }>;
    const delStmt = db.prepare(`DELETE FROM ${cfg.table} WHERE id = ?`);
    for (const row of rows) {
      deleteDocumentsForSubtree(cfg.kind, row.id);
      delStmt.run(row.id);
      recordAuditLog({
        userId: null,
        username: 'system',
        userFullName: `Système (Rétention ${TRASH_RETENTION_DAYS} j)`,
        action: cfg.auditAction,
        actionLabel: 'Purge automatique (corbeille)',
        category: 'structure',
        targetType: cfg.kind,
        targetId: row.id,
        targetLabel: row.label,
        details: `Conservation maximale de ${TRASH_RETENTION_DAYS} jours dépassée`,
      });
      purged++;
      structureChanged = true;
    }
  }

  const expiredUsers = db
    .prepare('SELECT id, username, full_name FROM users WHERE deleted_at IS NOT NULL AND deleted_at <= ?')
    .all(cutoffIso) as Array<{ id: string; username: string; full_name: string }>;
  const delUserStmt = db.prepare('DELETE FROM users WHERE id = ?');
  for (const row of expiredUsers) {
    delUserStmt.run(row.id);
    recordAuditLog({
      userId: null,
      username: 'system',
      userFullName: `Système (Rétention ${TRASH_RETENTION_DAYS} j)`,
      action: 'admin.user_auto_purge',
      actionLabel: 'Purge automatique (utilisateur)',
      category: 'admin',
      targetType: 'user',
      targetId: row.id,
      targetLabel: `${row.full_name} (@${row.username})`,
      details: `Conservation maximale de ${TRASH_RETENTION_DAYS} jours dépassée`,
    });
    purged++;
  }

  const expiredTypes = db
    .prepare('SELECT id, label FROM document_types WHERE deleted_at IS NOT NULL AND deleted_at <= ?')
    .all(cutoffIso) as Array<{ id: string; label: string }>;
  const countTypeRefsStmt = db.prepare('SELECT COUNT(*) as c FROM documents WHERE document_type_id = ?');
  const delTypeStmt = db.prepare('DELETE FROM document_types WHERE id = ?');
  for (const row of expiredTypes) {
    const refs = (countTypeRefsStmt.get(row.id) as any)?.c ?? 0;
    if (refs > 0) continue;
    delTypeStmt.run(row.id);
    recordAuditLog({
      userId: null,
      username: 'system',
      userFullName: `Système (Rétention ${TRASH_RETENTION_DAYS} j)`,
      action: 'admin.type_auto_purge',
      actionLabel: 'Purge automatique (catégorie)',
      category: 'admin',
      targetType: 'document_type',
      targetId: row.id,
      targetLabel: row.label,
      details: `Conservation maximale de ${TRASH_RETENTION_DAYS} jours dépassée`,
    });
    purged++;
  }

  const expiredCatalogEntities = db
    .prepare('SELECT id, entity_type, name FROM entity_catalog WHERE deleted_at IS NOT NULL AND deleted_at <= ?')
    .all(cutoffIso) as Array<{ id: string; entity_type: string; name: string }>;
  const delCatalogStmt = db.prepare('DELETE FROM entity_catalog WHERE id = ?');
  for (const row of expiredCatalogEntities) {
    delCatalogStmt.run(row.id);
    recordAuditLog({
      userId: null,
      username: 'system',
      userFullName: `Système (Rétention ${TRASH_RETENTION_DAYS} j)`,
      action: 'catalog.entity_auto_purge',
      actionLabel:
        row.entity_type === 'centre'
          ? 'Purge automatique (centre du référentiel)'
          : 'Purge automatique (assurance du référentiel)',
      category: 'structure',
      targetType: 'catalog_entity',
      targetId: row.id,
      targetLabel: row.name,
      details: `Conservation maximale de ${TRASH_RETENTION_DAYS} jours dépassée`,
    });
    purged++;
  }

  const expiredCatalogGroups = db
    .prepare('SELECT id, name FROM entity_catalog_groups WHERE deleted_at IS NOT NULL AND deleted_at <= ?')
    .all(cutoffIso) as Array<{ id: string; name: string }>;
  const delCatalogGroupStmt = db.prepare('DELETE FROM entity_catalog_groups WHERE id = ?');
  for (const row of expiredCatalogGroups) {
    delCatalogGroupStmt.run(row.id);
    recordAuditLog({
      userId: null,
      username: 'system',
      userFullName: `Système (Rétention ${TRASH_RETENTION_DAYS} j)`,
      action: 'catalog.group_auto_purge',
      actionLabel: 'Purge automatique (groupe d’assurance)',
      category: 'structure',
      targetType: 'catalog_group',
      targetId: row.id,
      targetLabel: row.name,
      details: `Conservation maximale de ${TRASH_RETENTION_DAYS} jours dépassée`,
    });
    purged++;
  }

  if (structureChanged) {
    syncUploadDirectoryTree();
  }

  return purged;
}

function syncCopyrightYear(text: string): string {
  const currentYear = String(new Date().getFullYear());
  return text.replace(/(©|copyright)\s*\d{4}/gi, (_match, prefix: string) => `${prefix} ${currentYear}`);
}

export function getBrandSettings(): BrandSettings {
  const currentYear = new Date().getFullYear();
  const row = db.prepare('SELECT * FROM brand_settings WHERE id = 1').get() as any;
  if (!row) {
    return {
      appName: 'Arch',
      logoUrl: null,
      faviconUrl: null,
      primaryColor: '#1D4ED8',
      secondaryColor: '#0F172A',
      themeMode: 'light',
      appVersion: '1.0.0',
      portalSubtitle: 'Portail d’archivage documentaire',
      welcomeMessage:
        'Accédez à votre espace sécurisé de gestion électronique de documents et d’archivage multi-classeurs.',
      footerLegalText: `© ${currentYear} Arch — Gestion Électronique de Documents. Tous droits réservés.`,
    };
  }
  return {
    appName: row.app_name,
    logoUrl: row.logo_filename ? `/api/brand/asset/${row.logo_filename}` : null,
    faviconUrl: row.favicon_filename ? `/api/brand/asset/${row.favicon_filename}` : null,
    primaryColor: row.primary_color,
    secondaryColor: row.secondary_color,
    themeMode: row.theme_mode === 'dark' ? 'dark' : 'light',
    appVersion: typeof row.app_version === 'string' && row.app_version.trim() ? row.app_version.trim() : '1.0.0',
    portalSubtitle:
      typeof row.portal_subtitle === 'string' ? row.portal_subtitle : 'Portail d’archivage documentaire',
    welcomeMessage: row.welcome_message,
    footerLegalText: syncCopyrightYear(row.footer_legal_text),
  };
}

export function getAppVersions(): AppVersionEntry[] {
  const rows = db
    .prepare(
      `SELECT id, version, release_type, title, notes, is_current, created_by_name, released_at
       FROM app_versions
       ORDER BY is_current DESC, released_at DESC, rowid DESC`
    )
    .all() as any[];

  return rows.map((row) => ({
    id: row.id,
    version: row.version,
    releaseType: row.release_type === 'major' || row.release_type === 'patch' ? row.release_type : 'minor',
    title: row.title || '',
    notes: row.notes || '',
    isCurrent: Boolean(row.is_current),
    createdByName: row.created_by_name || 'Système',
    releasedAt: row.released_at,
  }));
}

function clearDirectoryTreeSafely(baseDir: string, currentDir: string = baseDir): void {
  if (!fs.existsSync(currentDir)) return;
  for (const entry of fs.readdirSync(currentDir)) {
    if (!entry || entry.includes('/') || entry.includes('\\') || entry === '.' || entry === '..') continue;
    const fullPath = path.resolve(currentDir, entry);
    if (!fullPath.startsWith(baseDir + path.sep)) continue;
    try {
      const stat = fs.lstatSync(fullPath);
      if (stat.isDirectory()) {
        clearDirectoryTreeSafely(baseDir, fullPath);
        fs.rmdirSync(fullPath);
      } else if (stat.isFile()) {
        fs.unlinkSync(fullPath);
      }
    } catch (err) {
      console.error('Failed to remove path during reset:', err);
    }
  }
}

export function insertDefaultCatalogEntities(nowIso: string = new Date().toISOString()): void {
  const defaults: Array<{ id: string; entityType: 'assurance' | 'centre'; name: string; notes: string }> = [
    {
      id: 'cat_ass_nsia',
      entityType: 'assurance',
      name: 'NSIA Assurances',
      notes: 'Assurance santé et prévoyance — Abidjan Plateau',
    },
    {
      id: 'cat_ass_allianz',
      entityType: 'assurance',
      name: 'Allianz Côte d’Ivoire',
      notes: 'Assurance santé et dommages — Abidjan Plateau',
    },
    {
      id: 'cat_ctr_pisam',
      entityType: 'centre',
      name: 'PISAM Cocody',
      notes: 'Polyclinique Internationale Sainte Anne-Marie — Cocody, Abidjan',
    },
    {
      id: 'cat_ctr_farah',
      entityType: 'centre',
      name: 'Polyclinique Farah',
      notes: 'Clinique médico-chirurgicale — Marcory, Abidjan',
    },
  ];
  const existsStmt = db.prepare(
    'SELECT id FROM entity_catalog WHERE entity_type = ? AND lower(name) = lower(?) AND deleted_at IS NULL'
  );
  const insertStmt = db.prepare(
    'INSERT OR IGNORE INTO entity_catalog (id, entity_type, name, notes, created_at) VALUES (?, ?, ?, ?, ?)'
  );
  for (const item of defaults) {
    const existing = existsStmt.get(item.entityType, item.name);
    if (!existing) {
      insertStmt.run(item.id, item.entityType, item.name, item.notes, nowIso);
    }
  }
}

export function ensureCatalogEntityExists(
  entityType: 'assurance' | 'centre',
  name: string,
  notes = ''
): string | null {
  const trimmed = name.trim();
  if (trimmed.length < 2) return null;
  if (trimmed === INTERNAL_COMPANY_NAME || trimmed === CENTRE_LEAF_GROUP_NAME) return null;
  const existing = db
    .prepare('SELECT id FROM entity_catalog WHERE entity_type = ? AND lower(name) = lower(?) AND deleted_at IS NULL')
    .get(entityType, trimmed) as { id: string } | undefined;
  if (existing) return existing.id;
  const id = createId(entityType === 'centre' ? 'cat_ctr' : 'cat_ass');
  db.prepare(
    'INSERT INTO entity_catalog (id, entity_type, name, notes, created_at) VALUES (?, ?, ?, ?, ?)'
  ).run(id, entityType, trimmed, notes.trim(), new Date().toISOString());
  return id;
}

export function insertDefaultCatalogGroups(nowIso: string = new Date().toISOString()): void {
  const defaults: Array<{
    id: string;
    assuranceId: string;
    assuranceName: string;
    name: string;
    notes: string;
  }> = [
    {
      id: 'cat_grp_nsia_plateau',
      assuranceId: 'cat_ass_nsia',
      assuranceName: 'NSIA Assurances',
      name: 'Agence Plateau',
      notes: 'Siège social & entreprises du Plateau',
    },
    {
      id: 'cat_grp_nsia_zi',
      assuranceId: 'cat_ass_nsia',
      assuranceName: 'NSIA Assurances',
      name: 'Entreprises Zone Industrielle',
      notes: 'Contrats collectifs Vridi & Yopougon',
    },
    {
      id: 'cat_grp_allianz_cocody',
      assuranceId: 'cat_ass_allianz',
      assuranceName: 'Allianz Côte d’Ivoire',
      name: 'Agence Cocody',
      notes: 'Assurés particuliers & familles Cocody',
    },
    {
      id: 'cat_grp_allianz_gc',
      assuranceId: 'cat_ass_allianz',
      assuranceName: 'Allianz Côte d’Ivoire',
      name: 'Grands Comptes',
      notes: 'Polices santé sociétés & institutions',
    },
  ];

  const findAssuranceById = db.prepare(
    "SELECT id FROM entity_catalog WHERE id = ? AND entity_type = 'assurance' AND deleted_at IS NULL"
  );
  const findAssuranceByName = db.prepare(
    "SELECT id FROM entity_catalog WHERE entity_type = 'assurance' AND lower(name) = lower(?) AND deleted_at IS NULL"
  );
  const existsGroupStmt = db.prepare(
    'SELECT id FROM entity_catalog_groups WHERE catalog_entity_id = ? AND lower(name) = lower(?) AND deleted_at IS NULL'
  );
  const insertGroupStmt = db.prepare(
    'INSERT OR IGNORE INTO entity_catalog_groups (id, catalog_entity_id, name, notes, created_at) VALUES (?, ?, ?, ?, ?)'
  );

  for (const grp of defaults) {
    const target =
      (findAssuranceById.get(grp.assuranceId) as { id: string } | undefined) ||
      (findAssuranceByName.get(grp.assuranceName) as { id: string } | undefined);
    if (!target) continue;
    if (!existsGroupStmt.get(target.id, grp.name)) {
      insertGroupStmt.run(grp.id, target.id, grp.name, grp.notes, nowIso);
    }
  }
}

export function ensureCatalogGroupExists(assuranceName: string, groupName: string, notes = ''): void {
  const trimmedGroup = groupName.trim();
  if (trimmedGroup.length < 2) return;
  if (trimmedGroup === INTERNAL_COMPANY_NAME || trimmedGroup === CENTRE_LEAF_GROUP_NAME) return;
  const catalogId = ensureCatalogEntityExists('assurance', assuranceName);
  if (!catalogId) return;
  const existing = db
    .prepare(
      'SELECT id FROM entity_catalog_groups WHERE catalog_entity_id = ? AND lower(name) = lower(?) AND deleted_at IS NULL'
    )
    .get(catalogId, trimmedGroup);
  if (existing) return;
  db.prepare(
    'INSERT INTO entity_catalog_groups (id, catalog_entity_id, name, notes, created_at) VALUES (?, ?, ?, ?, ?)'
  ).run(createId('cat_grp'), catalogId, trimmedGroup, notes.trim(), new Date().toISOString());
}

export function resetAllApplicationData(
  actor: { id: string; username: string; fullName: string },
  keepSessionToken?: string
): void {
  clearDirectoryTreeSafely(UPLOADS_DIR);
  clearDirectoryTreeSafely(TMP_UPLOADS_DIR);
  clearDirectoryTreeSafely(BRAND_DIR);

  const nowIso = new Date().toISOString();
  const currentYear = new Date().getFullYear();

  const runResetTx = db.transaction(() => {
    db.prepare('DELETE FROM share_links').run();
    db.prepare('DELETE FROM documents').run();
    db.prepare('DELETE FROM sub_companies').run();
    db.prepare('DELETE FROM companies').run();
    db.prepare('DELETE FROM months').run();
    db.prepare('DELETE FROM years').run();
    db.prepare('DELETE FROM ged_classifications').run();
    db.prepare('DELETE FROM ged_sites').run();
    db.prepare('DELETE FROM audit_logs').run();

    if (keepSessionToken) {
      const hashedKeep = keepSessionToken.startsWith('sha256:')
        ? keepSessionToken
        : hashSessionToken(keepSessionToken);
      db.prepare('DELETE FROM sessions WHERE token != ? AND token != ?').run(hashedKeep, keepSessionToken);
    } else {
      db.prepare('DELETE FROM sessions WHERE user_id != ?').run(actor.id);
    }
    db.prepare('DELETE FROM users WHERE id != ?').run(actor.id);
    db.prepare('UPDATE users SET preferred_primary_color = NULL, preferred_secondary_color = NULL').run();

    db.prepare('DELETE FROM document_types').run();
    const insertType = db.prepare(
      'INSERT INTO document_types (id, label, color, is_system, sort_order) VALUES (?, ?, ?, 1, ?)'
    );
    insertType.run('type_courrier_emis', 'Courrier émis', '#16428B', 1);
    insertType.run('type_courrier_recu', 'Courrier reçu', '#0F766E', 2);
    insertType.run('type_cheque', 'Chèque', '#B45309', 3);
    insertType.run('type_autre', 'Autre', '#475569', 4);

    db.prepare(
      `INSERT OR REPLACE INTO brand_settings (
        id, app_name, logo_filename, favicon_filename,
        primary_color, secondary_color, theme_mode,
        app_version, portal_subtitle, welcome_message, footer_legal_text
      ) VALUES (1, ?, NULL, NULL, ?, ?, 'light', ?, ?, ?, ?)`
    ).run(
      'Arch',
      '#16428B',
      '#101216',
      '1.0.0',
      'Portail d’archivage documentaire',
      'Accédez à votre espace sécurisé de gestion électronique de documents et d’archivage multi-classeurs.',
      `© ${currentYear} Arch — Gestion Électronique de Documents. Tous droits réservés.`
    );

    db.prepare('DELETE FROM app_versions').run();
    db.prepare(
      `INSERT INTO app_versions (
        id, version, release_type, title, notes, is_current, created_by_name, released_at
      ) VALUES (?, ?, 'major', ?, ?, 1, ?, ?)`
    ).run(
      'ver_initial',
      '1.0.0',
      'Version initiale',
      'Mise en service initiale de la plateforme.',
      actor.fullName,
      new Date().toISOString()
    );

    db.prepare('DELETE FROM entity_catalog_groups').run();
    db.prepare('DELETE FROM entity_catalog').run();
    db.prepare("DELETE FROM app_meta WHERE key LIKE 'reset_challenge:%'").run();

    db.prepare("INSERT OR REPLACE INTO app_meta (key, value) VALUES ('demo_seeded', '1')").run();
    db.prepare("INSERT OR REPLACE INTO app_meta (key, value) VALUES ('initial_structure_seeded', '1')").run();
    db.prepare("INSERT OR REPLACE INTO app_meta (key, value) VALUES ('entity_catalog_seeded_v1', '1')").run();
    db.prepare("INSERT OR REPLACE INTO app_meta (key, value) VALUES ('entity_catalog_groups_seeded_v1', '1')").run();
    db.prepare("INSERT OR REPLACE INTO app_meta (key, value) VALUES ('default_role_accounts_seeded_v1', '1')").run();
  });

  runResetTx();
  syncUploadDirectoryTree();

  recordAuditLog({
    userId: actor.id,
    username: actor.username,
    userFullName: actor.fullName,
    action: 'admin.system_reset',
    actionLabel: 'Réinitialisation complète',
    category: 'admin',
    targetType: 'system',
    targetLabel: 'Toutes les données enregistrées',
    details: 'Documents, sites, classeurs, années, assurances, centres, groupes, partages, utilisateurs secondaires et personnalisation réinitialisés',
  });
}

export function initDatabase(): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      username TEXT NOT NULL,
      full_name TEXT NOT NULL,
      role_label TEXT NOT NULL DEFAULT 'Collaborateur',
      password_hash TEXT NOT NULL,
      is_admin INTEGER NOT NULL DEFAULT 0,
      is_super_admin INTEGER NOT NULL DEFAULT 0,
      is_active INTEGER NOT NULL DEFAULT 1,
      permissions_json TEXT NOT NULL,
      scope_mode TEXT NOT NULL DEFAULT 'all',
      allowed_site_ids_json TEXT NOT NULL DEFAULT '[]',
      allowed_classification_ids_json TEXT NOT NULL DEFAULT '[]',
      allowed_company_ids_json TEXT NOT NULL DEFAULT '[]',
      allowed_sub_company_ids_json TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL,
      deleted_at TEXT,
      deleted_by_name TEXT
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS brand_settings (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      app_name TEXT NOT NULL,
      logo_filename TEXT,
      favicon_filename TEXT,
      primary_color TEXT NOT NULL,
      secondary_color TEXT NOT NULL,
      theme_mode TEXT NOT NULL DEFAULT 'light',
      app_version TEXT NOT NULL DEFAULT '1.0.0',
      portal_subtitle TEXT NOT NULL DEFAULT 'Portail d’archivage documentaire',
      welcome_message TEXT NOT NULL,
      footer_legal_text TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS app_versions (
      id TEXT PRIMARY KEY,
      version TEXT NOT NULL UNIQUE,
      release_type TEXT NOT NULL DEFAULT 'minor',
      title TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      is_current INTEGER NOT NULL DEFAULT 0,
      created_by_name TEXT NOT NULL DEFAULT 'Système',
      released_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS document_types (
      id TEXT PRIMARY KEY,
      label TEXT NOT NULL,
      color TEXT NOT NULL DEFAULT '#1D4ED8',
      is_system INTEGER NOT NULL DEFAULT 0,
      sort_order INTEGER NOT NULL DEFAULT 0,
      deleted_at TEXT,
      deleted_by_name TEXT
    );

    CREATE TABLE IF NOT EXISTS ged_sites (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      deleted_at TEXT,
      deleted_by_name TEXT
    );

    CREATE TABLE IF NOT EXISTS ged_classifications (
      id TEXT PRIMARY KEY,
      site_id TEXT NOT NULL DEFAULT 'site_default' REFERENCES ged_sites(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      classification_type TEXT NOT NULL DEFAULT 'assurance',
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      deleted_at TEXT,
      deleted_by_name TEXT
    );

    CREATE TABLE IF NOT EXISTS years (
      id TEXT PRIMARY KEY,
      classification_id TEXT NOT NULL DEFAULT 'cls_default' REFERENCES ged_classifications(id) ON DELETE CASCADE,
      label TEXT NOT NULL,
      created_at TEXT NOT NULL,
      deleted_at TEXT,
      deleted_by_name TEXT
    );

    CREATE TABLE IF NOT EXISTS months (
      id TEXT PRIMARY KEY,
      year_id TEXT NOT NULL REFERENCES years(id) ON DELETE CASCADE,
      month_number INTEGER NOT NULL,
      label TEXT NOT NULL,
      created_at TEXT NOT NULL,
      deleted_at TEXT,
      deleted_by_name TEXT
    );

    CREATE TABLE IF NOT EXISTS companies (
      id TEXT PRIMARY KEY,
      month_id TEXT NOT NULL REFERENCES months(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      created_at TEXT NOT NULL,
      deleted_at TEXT,
      deleted_by_name TEXT
    );

    CREATE TABLE IF NOT EXISTS sub_companies (
      id TEXT PRIMARY KEY,
      company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      created_at TEXT NOT NULL,
      deleted_at TEXT,
      deleted_by_name TEXT
    );

    CREATE TABLE IF NOT EXISTS documents (
      id TEXT PRIMARY KEY,
      sub_company_id TEXT NOT NULL REFERENCES sub_companies(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      original_filename TEXT NOT NULL,
      stored_filename TEXT NOT NULL,
      format TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      size_bytes INTEGER NOT NULL,
      document_type_id TEXT NOT NULL REFERENCES document_types(id),
      tags_json TEXT NOT NULL DEFAULT '[]',
      metadata_json TEXT NOT NULL DEFAULT '{}',
      notes TEXT NOT NULL DEFAULT '',
      author_id TEXT REFERENCES users(id) ON DELETE SET NULL,
      author_name TEXT NOT NULL,
      created_at TEXT NOT NULL,
      deleted_at TEXT,
      deleted_by_name TEXT
    );

    CREATE TABLE IF NOT EXISTS share_links (
      id TEXT PRIMARY KEY,
      token TEXT UNIQUE NOT NULL,
      document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
      created_by_id TEXT REFERENCES users(id) ON DELETE SET NULL,
      created_by_name TEXT NOT NULL,
      expires_at TEXT,
      revoked_at TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id TEXT PRIMARY KEY,
      user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
      username TEXT NOT NULL,
      user_full_name TEXT NOT NULL,
      action TEXT NOT NULL,
      action_label TEXT NOT NULL,
      category TEXT NOT NULL,
      target_type TEXT NOT NULL,
      target_id TEXT,
      target_label TEXT NOT NULL DEFAULT '',
      details TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS app_meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS entity_catalog (
      id TEXT PRIMARY KEY,
      entity_type TEXT NOT NULL CHECK (entity_type IN ('assurance', 'centre')),
      name TEXT NOT NULL,
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      deleted_at TEXT,
      deleted_by_name TEXT
    );

    CREATE TABLE IF NOT EXISTS entity_catalog_groups (
      id TEXT PRIMARY KEY,
      catalog_entity_id TEXT NOT NULL REFERENCES entity_catalog(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      deleted_at TEXT,
      deleted_by_name TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_classifications_site ON ged_classifications(site_id, deleted_at);
    CREATE INDEX IF NOT EXISTS idx_years_classification ON years(classification_id, deleted_at);
    CREATE INDEX IF NOT EXISTS idx_months_year ON months(year_id);
    CREATE INDEX IF NOT EXISTS idx_companies_month ON companies(month_id);
    CREATE INDEX IF NOT EXISTS idx_sub_companies_company ON sub_companies(company_id);
    CREATE INDEX IF NOT EXISTS idx_documents_sub_company ON documents(sub_company_id);
    CREATE INDEX IF NOT EXISTS idx_documents_deleted ON documents(deleted_at);
    CREATE INDEX IF NOT EXISTS idx_documents_type ON documents(document_type_id);
    CREATE INDEX IF NOT EXISTS idx_documents_deleted_created ON documents(deleted_at, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_documents_sub_deleted ON documents(sub_company_id, deleted_at);
    CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
    CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at);
    CREATE INDEX IF NOT EXISTS idx_share_links_doc ON share_links(document_id);
    CREATE INDEX IF NOT EXISTS idx_share_links_active_doc ON share_links(document_id, revoked_at);
    CREATE INDEX IF NOT EXISTS idx_audit_logs_created ON audit_logs(created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_audit_logs_user ON audit_logs(user_id);
    CREATE INDEX IF NOT EXISTS idx_audit_logs_category ON audit_logs(category);
    CREATE INDEX IF NOT EXISTS idx_entity_catalog_type ON entity_catalog(entity_type, deleted_at);
    CREATE INDEX IF NOT EXISTS idx_entity_catalog_groups_parent ON entity_catalog_groups(catalog_entity_id, deleted_at);
    CREATE INDEX IF NOT EXISTS idx_users_lower_username ON users(lower(username));
  `);

  // Safely migrate users table for hierarchical Site & Classeur scope columns + user color palette preferences
  const userCols = db.prepare('PRAGMA table_info(users)').all() as Array<{ name: string }>;
  if (!userCols.some((c) => c.name === 'allowed_site_ids_json')) {
    db.exec("ALTER TABLE users ADD COLUMN allowed_site_ids_json TEXT NOT NULL DEFAULT '[]'");
  }
  if (!userCols.some((c) => c.name === 'allowed_classification_ids_json')) {
    db.exec("ALTER TABLE users ADD COLUMN allowed_classification_ids_json TEXT NOT NULL DEFAULT '[]'");
  }
  if (!userCols.some((c) => c.name === 'preferred_primary_color')) {
    db.exec('ALTER TABLE users ADD COLUMN preferred_primary_color TEXT');
  }
  if (!userCols.some((c) => c.name === 'preferred_secondary_color')) {
    db.exec('ALTER TABLE users ADD COLUMN preferred_secondary_color TEXT');
  }
  if (!userCols.some((c) => c.name === 'is_super_admin')) {
    db.exec('ALTER TABLE users ADD COLUMN is_super_admin INTEGER NOT NULL DEFAULT 0');
  }

  // Seed default site only on genuine initial installation (never re-create after a full reset)
  const initialStructureSeeded = db
    .prepare("SELECT value FROM app_meta WHERE key = 'initial_structure_seeded'")
    .get() as { value: string } | undefined;
  const siteCount = (db.prepare('SELECT COUNT(*) as c FROM ged_sites').get() as any).c;
  if (!initialStructureSeeded && siteCount === 0) {
    db.prepare('INSERT INTO ged_sites (id, name, sort_order, created_at) VALUES (?, ?, ?, ?)').run(
      'site_default',
      'Site principal',
      0,
      new Date().toISOString()
    );
  }
  const firstSiteRow = db
    .prepare('SELECT id FROM ged_sites ORDER BY sort_order ASC, created_at ASC LIMIT 1')
    .get() as { id: string } | undefined;
  const fallbackSiteId = firstSiteRow?.id || 'site_default';

  // Safely migrate ged_classifications to add classification_type and site_id
  const clsCols = db.prepare('PRAGMA table_info(ged_classifications)').all() as Array<{ name: string }>;
  if (!clsCols.some((c) => c.name === 'classification_type')) {
    db.exec("ALTER TABLE ged_classifications ADD COLUMN classification_type TEXT NOT NULL DEFAULT 'assurance'");
  }
  if (!clsCols.some((c) => c.name === 'site_id')) {
    db.exec("ALTER TABLE ged_classifications ADD COLUMN site_id TEXT NOT NULL DEFAULT 'site_default'");
  }
  if (firstSiteRow) {
    db.prepare(
      `UPDATE ged_classifications
       SET site_id = ?
       WHERE site_id IS NULL OR trim(site_id) = '' OR site_id NOT IN (SELECT id FROM ged_sites)`
    ).run(firstSiteRow.id);
  }

  // Migrate legacy global UNIQUE(name) constraint on ged_classifications to UNIQUE(site_id, name)
  const clsIndexes = db.prepare('PRAGMA index_list(ged_classifications)').all() as Array<{ name: string; unique: number }>;
  const hasGlobalUniqueClsName = clsIndexes.some((idx) => {
    if (!idx.unique) return false;
    const cols = db
      .prepare(`PRAGMA index_info("${idx.name.replace(/"/g, '""')}")`)
      .all() as Array<{ name: string }>;
    return cols.length === 1 && cols[0].name === 'name';
  });
  if (hasGlobalUniqueClsName) {
    db.pragma('foreign_keys = OFF');
    try {
      const migrateClassifications = db.transaction(() => {
        db.exec(`
          CREATE TABLE ged_classifications_new (
            id TEXT PRIMARY KEY,
            site_id TEXT NOT NULL DEFAULT 'site_default' REFERENCES ged_sites(id) ON DELETE CASCADE,
            name TEXT NOT NULL,
            classification_type TEXT NOT NULL DEFAULT 'assurance',
            sort_order INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL,
            UNIQUE(site_id, name)
          );
          INSERT INTO ged_classifications_new (id, site_id, name, classification_type, sort_order, created_at)
          SELECT id, site_id, name, classification_type, sort_order, created_at FROM ged_classifications;
          DROP TABLE ged_classifications;
          ALTER TABLE ged_classifications_new RENAME TO ged_classifications;
        `);
      });
      migrateClassifications();
    } finally {
      db.pragma('foreign_keys = ON');
    }
  }
  db.exec('CREATE INDEX IF NOT EXISTS idx_classifications_site ON ged_classifications(site_id);');

  // Seed default classeur only on genuine initial installation, and mark initial structure seeded
  const classificationCount = (db.prepare('SELECT COUNT(*) as c FROM ged_classifications').get() as any).c;
  if (!initialStructureSeeded && classificationCount === 0 && firstSiteRow) {
    db.prepare(
      'INSERT INTO ged_classifications (id, site_id, name, classification_type, sort_order, created_at) VALUES (?, ?, ?, ?, ?, ?)'
    ).run('cls_default', fallbackSiteId, 'Classeur principal', 'assurance', 0, new Date().toISOString());
  } else if (classificationCount > 0) {
    db.prepare("UPDATE ged_classifications SET name = 'Classeur principal' WHERE id = 'cls_default' AND name = 'Classement GED'").run();
  }
  if (!initialStructureSeeded) {
    db.prepare("INSERT OR REPLACE INTO app_meta (key, value) VALUES ('initial_structure_seeded', '1')").run();
  }

  // Migrate any legacy __centre_docs__ placeholders into named Centres (or delete if empty)
  const legacyCentreLeaves = db
    .prepare(
      `SELECT sc.id, c.month_id FROM sub_companies sc
       JOIN companies c ON c.id = sc.company_id
       WHERE sc.name = ?`
    )
    .all(CENTRE_LEAF_GROUP_NAME) as Array<{ id: string; month_id: string }>;
  for (const leaf of legacyCentreLeaves) {
    const docCount = (db.prepare('SELECT COUNT(*) as c FROM documents WHERE sub_company_id = ?').get(leaf.id) as any)?.c ?? 0;
    if (docCount === 0) {
      db.prepare('DELETE FROM sub_companies WHERE id = ?').run(leaf.id);
    } else {
      let candidate = 'Centre principal';
      let counter = 2;
      while (
        db
          .prepare(
            `SELECT sc.id FROM sub_companies sc
             JOIN companies c ON c.id = sc.company_id
             WHERE c.month_id = ? AND lower(sc.name) = lower(?) AND sc.id != ?`
          )
          .get(leaf.month_id, candidate, leaf.id)
      ) {
        candidate = `Centre principal (${counter})`;
        counter++;
      }
      db.prepare('UPDATE sub_companies SET name = ? WHERE id = ?').run(candidate, leaf.id);
    }
  }

  // Ensure no internal __default_company__ container remains visible inside 'assurance' classeurs
  const legacyAssuranceContainers = db
    .prepare(
      `SELECT c.id, c.month_id FROM companies c
       JOIN months m ON m.id = c.month_id
       JOIN years y ON y.id = m.year_id
       JOIN ged_classifications gc ON gc.id = y.classification_id
       WHERE gc.classification_type = 'assurance' AND c.name = ?`
    )
    .all(INTERNAL_COMPANY_NAME) as Array<{ id: string; month_id: string }>;
  for (const co of legacyAssuranceContainers) {
    const subCount = (db.prepare('SELECT COUNT(*) as c FROM sub_companies WHERE company_id = ?').get(co.id) as any)?.c ?? 0;
    if (subCount === 0) {
      db.prepare('DELETE FROM companies WHERE id = ?').run(co.id);
    } else {
      let candidate = 'Assurance générale';
      let counter = 2;
      while (
        db
          .prepare('SELECT id FROM companies WHERE month_id = ? AND lower(name) = lower(?) AND id != ?')
          .get(co.month_id, candidate, co.id)
      ) {
        candidate = `Assurance générale (${counter})`;
        counter++;
      }
      db.prepare('UPDATE companies SET name = ? WHERE id = ?').run(candidate, co.id);
    }
  }

  // Safely migrate legacy `years` table (which had UNIQUE(label) without classification_id)
  const yearCols = db.prepare('PRAGMA table_info(years)').all() as Array<{ name: string }>;
  const hasClassificationCol = yearCols.some((c) => c.name === 'classification_id');
  if (!hasClassificationCol) {
    const firstCls = db
      .prepare('SELECT id FROM ged_classifications ORDER BY sort_order ASC, created_at ASC LIMIT 1')
      .get() as { id: string } | undefined;
    const defaultClsId = firstCls?.id || 'cls_default';
    db.pragma('foreign_keys = OFF');
    const migrateYears = db.transaction(() => {
      db.exec(`
        CREATE TABLE years_new (
          id TEXT PRIMARY KEY,
          classification_id TEXT NOT NULL REFERENCES ged_classifications(id) ON DELETE CASCADE,
          label TEXT NOT NULL,
          created_at TEXT NOT NULL,
          UNIQUE(classification_id, label)
        );
      `);
      db.prepare(
        `INSERT INTO years_new (id, classification_id, label, created_at)
         SELECT id, ?, label, created_at FROM years`
      ).run(defaultClsId);
      db.exec(`
        DROP TABLE years;
        ALTER TABLE years_new RENAME TO years;
      `);
    });
    migrateYears();
    db.pragma('foreign_keys = ON');
  }
  db.exec('CREATE INDEX IF NOT EXISTS idx_years_classification ON years(classification_id);');

  const docCols = db.prepare('PRAGMA table_info(documents)').all() as Array<{ name: string }>;
  const hasMetadataCol = docCols.some((c) => c.name === 'metadata_json');
  if (!hasMetadataCol) {
    db.exec("ALTER TABLE documents ADD COLUMN metadata_json TEXT NOT NULL DEFAULT '{}'");
  }

  // Ensure soft-delete columns & partial unique indexes (WHERE deleted_at IS NULL) across all entity tables
  const softDeleteTableMigrations: Array<{
    table: string;
    createNewSql: string;
    columnsCsv: string;
  }> = [
    {
      table: 'users',
      createNewSql: `CREATE TABLE users_new (
        id TEXT PRIMARY KEY,
        username TEXT NOT NULL,
        full_name TEXT NOT NULL,
        role_label TEXT NOT NULL DEFAULT 'Collaborateur',
        password_hash TEXT NOT NULL,
        is_admin INTEGER NOT NULL DEFAULT 0,
        is_super_admin INTEGER NOT NULL DEFAULT 0,
        is_active INTEGER NOT NULL DEFAULT 1,
        permissions_json TEXT NOT NULL,
        scope_mode TEXT NOT NULL DEFAULT 'all',
        allowed_site_ids_json TEXT NOT NULL DEFAULT '[]',
        allowed_classification_ids_json TEXT NOT NULL DEFAULT '[]',
        allowed_company_ids_json TEXT NOT NULL DEFAULT '[]',
        allowed_sub_company_ids_json TEXT NOT NULL DEFAULT '[]',
        preferred_primary_color TEXT,
        preferred_secondary_color TEXT,
        created_at TEXT NOT NULL,
        deleted_at TEXT,
        deleted_by_name TEXT
      );`,
      columnsCsv:
        'id, username, full_name, role_label, password_hash, is_admin, is_super_admin, is_active, permissions_json, scope_mode, allowed_site_ids_json, allowed_classification_ids_json, allowed_company_ids_json, allowed_sub_company_ids_json, preferred_primary_color, preferred_secondary_color, created_at, deleted_at, deleted_by_name',
    },
    {
      table: 'document_types',
      createNewSql: `CREATE TABLE document_types_new (
        id TEXT PRIMARY KEY,
        label TEXT NOT NULL,
        color TEXT NOT NULL DEFAULT '#1D4ED8',
        is_system INTEGER NOT NULL DEFAULT 0,
        sort_order INTEGER NOT NULL DEFAULT 0,
        deleted_at TEXT,
        deleted_by_name TEXT
      );`,
      columnsCsv: 'id, label, color, is_system, sort_order, deleted_at, deleted_by_name',
    },
    {
      table: 'ged_sites',
      createNewSql: `CREATE TABLE ged_sites_new (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        sort_order INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        deleted_at TEXT,
        deleted_by_name TEXT
      );`,
      columnsCsv: 'id, name, sort_order, created_at, deleted_at, deleted_by_name',
    },
    {
      table: 'ged_classifications',
      createNewSql: `CREATE TABLE ged_classifications_new (
        id TEXT PRIMARY KEY,
        site_id TEXT NOT NULL DEFAULT 'site_default' REFERENCES ged_sites(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        classification_type TEXT NOT NULL DEFAULT 'assurance',
        sort_order INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        deleted_at TEXT,
        deleted_by_name TEXT
      );`,
      columnsCsv: 'id, site_id, name, classification_type, sort_order, created_at, deleted_at, deleted_by_name',
    },
    {
      table: 'years',
      createNewSql: `CREATE TABLE years_new (
        id TEXT PRIMARY KEY,
        classification_id TEXT NOT NULL DEFAULT 'cls_default' REFERENCES ged_classifications(id) ON DELETE CASCADE,
        label TEXT NOT NULL,
        created_at TEXT NOT NULL,
        deleted_at TEXT,
        deleted_by_name TEXT
      );`,
      columnsCsv: 'id, classification_id, label, created_at, deleted_at, deleted_by_name',
    },
    {
      table: 'months',
      createNewSql: `CREATE TABLE months_new (
        id TEXT PRIMARY KEY,
        year_id TEXT NOT NULL REFERENCES years(id) ON DELETE CASCADE,
        month_number INTEGER NOT NULL,
        label TEXT NOT NULL,
        created_at TEXT NOT NULL,
        deleted_at TEXT,
        deleted_by_name TEXT
      );`,
      columnsCsv: 'id, year_id, month_number, label, created_at, deleted_at, deleted_by_name',
    },
    {
      table: 'companies',
      createNewSql: `CREATE TABLE companies_new (
        id TEXT PRIMARY KEY,
        month_id TEXT NOT NULL REFERENCES months(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        created_at TEXT NOT NULL,
        deleted_at TEXT,
        deleted_by_name TEXT
      );`,
      columnsCsv: 'id, month_id, name, created_at, deleted_at, deleted_by_name',
    },
    {
      table: 'sub_companies',
      createNewSql: `CREATE TABLE sub_companies_new (
        id TEXT PRIMARY KEY,
        company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        created_at TEXT NOT NULL,
        deleted_at TEXT,
        deleted_by_name TEXT
      );`,
      columnsCsv: 'id, company_id, name, created_at, deleted_at, deleted_by_name',
    },
  ];

  for (const spec of softDeleteTableMigrations) {
    const cols = db.prepare(`PRAGMA table_info(${spec.table})`).all() as Array<{ name: string }>;
    if (!cols.some((c) => c.name === 'deleted_at')) {
      db.exec(`ALTER TABLE ${spec.table} ADD COLUMN deleted_at TEXT`);
    }
    if (!cols.some((c) => c.name === 'deleted_by_name')) {
      db.exec(`ALTER TABLE ${spec.table} ADD COLUMN deleted_by_name TEXT`);
    }
    const idxList = db.prepare(`PRAGMA index_list(${spec.table})`).all() as Array<{
      name: string;
      unique: number;
      origin: string;
    }>;
    const hasInlineUnique = idxList.some((idx) => idx.unique && idx.origin === 'u');
    if (hasInlineUnique) {
      db.pragma('foreign_keys = OFF');
      try {
        const rebuildTable = db.transaction(() => {
          db.exec(`
            ${spec.createNewSql}
            INSERT INTO ${spec.table}_new (${spec.columnsCsv})
            SELECT ${spec.columnsCsv} FROM ${spec.table};
            DROP TABLE ${spec.table};
            ALTER TABLE ${spec.table}_new RENAME TO ${spec.table};
          `);
        });
        rebuildTable();
      } finally {
        db.pragma('foreign_keys = ON');
      }
    }
  }

  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_classifications_site ON ged_classifications(site_id);
    CREATE INDEX IF NOT EXISTS idx_years_classification ON years(classification_id);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_users_active_username ON users(username) WHERE deleted_at IS NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS idx_doc_types_active_label ON document_types(label) WHERE deleted_at IS NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS idx_ged_sites_active_name ON ged_sites(name) WHERE deleted_at IS NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS idx_ged_cls_active_site_name ON ged_classifications(site_id, name) WHERE deleted_at IS NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS idx_years_active_cls_label ON years(classification_id, label) WHERE deleted_at IS NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS idx_months_active_year_num ON months(year_id, month_number) WHERE deleted_at IS NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS idx_companies_active_month_name ON companies(month_id, name) WHERE deleted_at IS NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS idx_sub_companies_active_comp_name ON sub_companies(company_id, name) WHERE deleted_at IS NULL;
    CREATE INDEX IF NOT EXISTS idx_users_deleted ON users(deleted_at);
    CREATE INDEX IF NOT EXISTS idx_doc_types_deleted ON document_types(deleted_at);
    CREATE INDEX IF NOT EXISTS idx_ged_sites_deleted ON ged_sites(deleted_at);
    CREATE INDEX IF NOT EXISTS idx_ged_cls_deleted ON ged_classifications(deleted_at);
    CREATE INDEX IF NOT EXISTS idx_years_deleted ON years(deleted_at);
    CREATE INDEX IF NOT EXISTS idx_months_deleted ON months(deleted_at);
    CREATE INDEX IF NOT EXISTS idx_companies_deleted ON companies(deleted_at);
    CREATE INDEX IF NOT EXISTS idx_sub_companies_deleted ON sub_companies(deleted_at);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_entity_catalog_active_type_name ON entity_catalog(entity_type, lower(name)) WHERE deleted_at IS NULL;
    CREATE INDEX IF NOT EXISTS idx_entity_catalog_type_deleted ON entity_catalog(entity_type, deleted_at);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_entity_catalog_groups_active_name ON entity_catalog_groups(catalog_entity_id, lower(name)) WHERE deleted_at IS NULL;
    CREATE INDEX IF NOT EXISTS idx_entity_catalog_groups_entity ON entity_catalog_groups(catalog_entity_id);
    CREATE INDEX IF NOT EXISTS idx_entity_catalog_groups_deleted ON entity_catalog_groups(deleted_at);
  `);

  // Ensure portal_subtitle and app_version columns exist on existing databases
  const brandCols = db.prepare('PRAGMA table_info(brand_settings)').all() as Array<{ name: string }>;
  if (!brandCols.some((c) => c.name === 'portal_subtitle')) {
    db.exec(
      "ALTER TABLE brand_settings ADD COLUMN portal_subtitle TEXT NOT NULL DEFAULT 'Portail d’archivage documentaire'"
    );
  }
  if (!brandCols.some((c) => c.name === 'app_version')) {
    db.exec("ALTER TABLE brand_settings ADD COLUMN app_version TEXT NOT NULL DEFAULT '1.0.0'");
  }

  // Seed white-label defaults
  const brandRow = db.prepare('SELECT id, app_version FROM brand_settings WHERE id = 1').get() as
    | { id: number; app_version?: string }
    | undefined;
  if (!brandRow) {
    db.prepare(
      `INSERT INTO brand_settings (
        id, app_name, logo_filename, favicon_filename, primary_color, secondary_color,
        theme_mode, app_version, portal_subtitle, welcome_message, footer_legal_text
      ) VALUES (1, ?, NULL, NULL, ?, ?, 'light', ?, ?, ?, ?)`
    ).run(
      'Arch',
      '#16428B',
      '#101216',
      '1.0.0',
      'Portail d’archivage documentaire',
      'Accédez à votre espace sécurisé de gestion électronique de documents et d’archivage multi-classeurs.',
      `© ${new Date().getFullYear()} Arch — Gestion Électronique de Documents. Tous droits réservés.`
    );
  } else {
    db.prepare(
      "UPDATE brand_settings SET welcome_message = REPLACE(welcome_message, 'multi-filiales', 'multi-classeurs') WHERE welcome_message LIKE '%multi-filiales%'"
    ).run();
  }

  // Seed initial version history entry if empty
  const versionCount = (db.prepare('SELECT COUNT(*) as c FROM app_versions').get() as any).c;
  if (versionCount === 0) {
    const initialVer =
      brandRow && typeof brandRow.app_version === 'string' && brandRow.app_version.trim()
        ? brandRow.app_version.trim()
        : '1.0.0';
    db.prepare(
      `INSERT INTO app_versions (
        id, version, release_type, title, notes, is_current, created_by_name, released_at
      ) VALUES ('ver_initial', ?, 'major', ?, ?, 1, 'Système', ?)`
    ).run(
      initialVer,
      'Version initiale',
      'Mise en service initiale de la plateforme.',
      new Date().toISOString()
    );
  }

  // Seed mandatory default document types
  const typeCount = (db.prepare('SELECT COUNT(*) as c FROM document_types').get() as any).c;
  if (typeCount === 0) {
    const insertType = db.prepare(
      'INSERT INTO document_types (id, label, color, is_system, sort_order) VALUES (?, ?, ?, 1, ?)'
    );
    insertType.run('type_courrier_emis', 'Courrier émis', '#16428B', 1);
    insertType.run('type_courrier_recu', 'Courrier reçu', '#0F766E', 2);
    insertType.run('type_cheque', 'Chèque', '#B45309', 3);
    insertType.run('type_autre', 'Autre', '#475569', 4);
  }

  // Seed default administrator account and migrate legacy 'admin' account if present
  const userCount = (db.prepare('SELECT COUNT(*) as c FROM users').get() as any).c;
  const now = new Date().toISOString();
  let adminId = 'usr_admin';
  const envAdminPass = process.env.ADMIN_DEFAULT_PASSWORD?.trim();
  const initialAdminPass =
    envAdminPass && envAdminPass.length > 0 && envAdminPass !== 'admin' ? envAdminPass : 'administrateur';

  if (userCount === 0) {
    db.prepare(
      `INSERT INTO users (
        id, username, full_name, role_label, password_hash, is_admin, is_super_admin, is_active,
        permissions_json, scope_mode, allowed_company_ids_json, allowed_sub_company_ids_json, created_at
      ) VALUES (?, ?, ?, ?, ?, 1, 1, 1, ?, 'all', '[]', '[]', ?)`
    ).run(
      adminId,
      'administrateur',
      'Dosso Lassina',
      'Super Administrateur',
      hashPassword(initialAdminPass),
      JSON.stringify(ALL_PERMISSIONS),
      now
    );
    db.prepare("INSERT OR REPLACE INTO app_meta (key, value) VALUES ('admin_account_migrated_v2', '1')").run();
  } else {
    const existingAdmin = db.prepare('SELECT id FROM users WHERE is_admin = 1 LIMIT 1').get() as any;
    if (existingAdmin) adminId = existingAdmin.id;

    const adminMigratedRow = db
      .prepare("SELECT value FROM app_meta WHERE key = 'admin_account_migrated_v2'")
      .get() as { value: string } | undefined;

    if (!adminMigratedRow) {
      const legacyAdmin = db
        .prepare("SELECT id FROM users WHERE id = 'usr_admin' OR lower(username) IN ('admin', 'administrateur') LIMIT 1")
        .get() as { id: string } | undefined;
      if (legacyAdmin) {
        const conflict = db
          .prepare("SELECT id FROM users WHERE lower(username) = 'administrateur' AND id != ?")
          .get(legacyAdmin.id) as { id: string } | undefined;
        if (!conflict) {
          db.prepare(
            `UPDATE users
             SET username = ?, full_name = ?, role_label = ?, password_hash = ?
             WHERE id = ?`
          ).run(
            'administrateur',
            'Dosso Lassina',
            'Super Administrateur',
            hashPassword(initialAdminPass),
            legacyAdmin.id
          );
          db.prepare(
            "UPDATE documents SET author_name = ? WHERE author_id = ? AND author_name = 'Administrateur Principal'"
          ).run('Dosso Lassina', legacyAdmin.id);
          db.prepare(
            "UPDATE documents SET deleted_by_name = ? WHERE deleted_by_name = 'Administrateur Principal'"
          ).run('Dosso Lassina');
          db.prepare(
            "UPDATE audit_logs SET username = ?, user_full_name = ? WHERE user_id = ? AND lower(username) = 'admin'"
          ).run('administrateur', 'Dosso Lassina', legacyAdmin.id);
          db.prepare(
            "UPDATE audit_logs SET target_label = ? WHERE target_label = 'Administrateur Principal'"
          ).run('Dosso Lassina');
        }
      }
      db.prepare("INSERT OR REPLACE INTO app_meta (key, value) VALUES ('admin_account_migrated_v2', '1')").run();
    }
  }

  // Seed realistic demo hierarchy & real documents only on very first launch (not after an admin reset)
  const demoSeededRow = db.prepare("SELECT value FROM app_meta WHERE key = 'demo_seeded'").get() as
    | { value: string }
    | undefined;
  const yearCount = (db.prepare('SELECT COUNT(*) as c FROM years').get() as any).c;
  if (!demoSeededRow) {
    if (yearCount === 0) {
      seedDemoData(adminId);
    }
    db.prepare("INSERT OR REPLACE INTO app_meta (key, value) VALUES ('demo_seeded', '1')").run();
  }

  // Ensure legacy demo user "claire" is removed
  const claireRemovedRow = db.prepare("SELECT value FROM app_meta WHERE key = 'claire_removed_v1'").get() as
    | { value: string }
    | undefined;
  if (!claireRemovedRow) {
    db.prepare("DELETE FROM users WHERE id = 'usr_claire' OR lower(username) = 'claire'").run();
    db.prepare("INSERT OR REPLACE INTO app_meta (key, value) VALUES ('claire_removed_v1', '1')").run();
  }

  // Ensure default Côte d'Ivoire Assurances & Centres catalog is seeded once
  const catalogSeededRow = db.prepare("SELECT value FROM app_meta WHERE key = 'entity_catalog_seeded_v1'").get() as
    | { value: string }
    | undefined;
  if (!catalogSeededRow) {
    insertDefaultCatalogEntities(now);
    db.prepare("INSERT OR REPLACE INTO app_meta (key, value) VALUES ('entity_catalog_seeded_v1', '1')").run();
  }

  // Ensure default groups for seeded Côte d'Ivoire Assurances are seeded once
  const catalogGroupsSeededRow = db
    .prepare("SELECT value FROM app_meta WHERE key = 'entity_catalog_groups_seeded_v1'")
    .get() as { value: string } | undefined;
  if (!catalogGroupsSeededRow) {
    insertDefaultCatalogGroups(now);
    db.prepare("INSERT OR REPLACE INTO app_meta (key, value) VALUES ('entity_catalog_groups_seeded_v1', '1')").run();
  }

  // Seed requested role accounts (Lecture seule, Opérateur, Gestionnaire) once (never re-create after a full reset)
  const roleAccountsSeededRow = db
    .prepare("SELECT value FROM app_meta WHERE key = 'default_role_accounts_seeded_v1'")
    .get() as { value: string } | undefined;
  if (!roleAccountsSeededRow) {
    const insertRoleUser = db.prepare(
      `INSERT INTO users (
        id, username, full_name, role_label, password_hash, is_admin, is_active,
        permissions_json, scope_mode, allowed_site_ids_json, allowed_classification_ids_json,
        allowed_company_ids_json, allowed_sub_company_ids_json, created_at
      ) VALUES (?, ?, ?, ?, ?, 0, 1, ?, 'all', '[]', '[]', '[]', '[]', ?)`
    );
    const existsByUsername = db.prepare(
      'SELECT id FROM users WHERE lower(username) = lower(?) AND deleted_at IS NULL LIMIT 1'
    );

    const roleAccounts: Array<{
      id: string;
      username: string;
      fullName: string;
      roleLabel: string;
      password: string;
      permissions: UserPermissions;
    }> = [
      {
        id: 'usr_role_reader',
        username: 'l.dosso',
        fullName: 'L. Dosso',
        roleLabel: 'Lecture seule',
        password: 'l.dosso',
        permissions: normalizeUserPermissions({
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
        }),
      },
      {
        id: 'usr_role_operator',
        username: 'la.dosso',
        fullName: 'La. Dosso',
        roleLabel: 'Opérateur',
        password: 'la.dosso',
        permissions: normalizeUserPermissions({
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
        }),
      },
      {
        id: 'usr_role_manager',
        username: 'lassina.dosso',
        fullName: 'Lassina Dosso',
        roleLabel: 'Gestionnaire',
        password: 'lassina.dosso',
        permissions: normalizeUserPermissions({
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
        }),
      },
    ];

    for (const acc of roleAccounts) {
      if (!existsByUsername.get(acc.username)) {
        insertRoleUser.run(
          acc.id,
          acc.username,
          acc.fullName,
          acc.roleLabel,
          hashPassword(acc.password),
          JSON.stringify(acc.permissions),
          now
        );
      }
    }
    db.prepare("INSERT OR REPLACE INTO app_meta (key, value) VALUES ('default_role_accounts_seeded_v1', '1')").run();
  }

  // One-time migration: ensure at least one Super Admin exists and grant Gestionnaire accounts Administration + CSV permissions
  const superAdminRbacMigrated = db
    .prepare("SELECT value FROM app_meta WHERE key = 'super_admin_and_manager_rbac_v1'")
    .get() as { value: string } | undefined;
  if (!superAdminRbacMigrated) {
    const existingSuperCount = (
      db.prepare('SELECT COUNT(*) as c FROM users WHERE is_super_admin = 1 AND deleted_at IS NULL').get() as any
    ).c;
    if (existingSuperCount === 0) {
      db.prepare(
        `UPDATE users
         SET is_super_admin = 1, is_admin = 1
         WHERE deleted_at IS NULL
           AND is_admin = 1
           AND (id = 'usr_admin' OR lower(username) = 'administrateur' OR lower(role_label) LIKE '%super%')`
      ).run();
      const afterPrimarySuperCount = (
        db.prepare('SELECT COUNT(*) as c FROM users WHERE is_super_admin = 1 AND deleted_at IS NULL').get() as any
      ).c;
      if (afterPrimarySuperCount === 0) {
        db.prepare('UPDATE users SET is_super_admin = 1 WHERE deleted_at IS NULL AND is_admin = 1').run();
      }
    }

    const managerRows = db
      .prepare(
        `SELECT id, permissions_json FROM users
         WHERE deleted_at IS NULL AND is_admin = 0 AND is_super_admin = 0
           AND (id = 'usr_role_manager' OR lower(role_label) LIKE '%gestionnaire%')`
      )
      .all() as Array<{ id: string; permissions_json: string }>;
    const updatePermsStmt = db.prepare('UPDATE users SET permissions_json = ? WHERE id = ?');
    for (const row of managerRows) {
      let currentPerms: Record<string, unknown> = {};
      try {
        currentPerms = JSON.parse(row.permissions_json || '{}');
      } catch {
        currentPerms = {};
      }
      const existingSub =
        currentPerms.sub && typeof currentPerms.sub === 'object' && !Array.isArray(currentPerms.sub)
          ? (currentPerms.sub as Record<string, unknown>)
          : {};
      const upgraded = normalizeUserPermissions({
        ...currentPerms,
        manageAdmin: true,
        sub: {
          ...existingSub,
          exportCsv: true,
          catalogImportCsv: true,
          catalogExportCsv: true,
          adminUsers: true,
          adminStructure: true,
          adminDocumentTypes: true,
          adminAudit: true,
        },
      });
      updatePermsStmt.run(JSON.stringify(upgraded), row.id);
    }
    db.prepare("INSERT OR REPLACE INTO app_meta (key, value) VALUES ('super_admin_and_manager_rbac_v1', '1')").run();
  }

  // One-time migration: grant Gestionnaire accounts access to Gestion de Classeurs in Personnalisation
  const managerClassificationsMigrated = db
    .prepare("SELECT value FROM app_meta WHERE key = 'manager_classifications_access_v1'")
    .get() as { value: string } | undefined;
  if (!managerClassificationsMigrated) {
    const managerRows = db
      .prepare(
        `SELECT id, permissions_json FROM users
         WHERE deleted_at IS NULL AND is_admin = 0 AND is_super_admin = 0
           AND (id = 'usr_role_manager' OR lower(role_label) LIKE '%gestionnaire%')`
      )
      .all() as Array<{ id: string; permissions_json: string }>;
    const updateManagerPermsStmt = db.prepare('UPDATE users SET permissions_json = ? WHERE id = ?');
    const upgradeTx = db.transaction(() => {
      for (const row of managerRows) {
        let currentPerms: Record<string, unknown> = {};
        try {
          currentPerms = JSON.parse(row.permissions_json || '{}');
        } catch {
          currentPerms = {};
        }
        const existingSub =
          currentPerms.sub && typeof currentPerms.sub === 'object' && !Array.isArray(currentPerms.sub)
            ? (currentPerms.sub as Record<string, unknown>)
            : {};
        const upgraded = normalizeUserPermissions({
          ...currentPerms,
          manageClassifications: true,
          manageAdmin: true,
          sub: {
            ...existingSub,
            classificationCreate: true,
            classificationEdit: true,
            classificationDelete: true,
            adminStructure: true,
          },
        });
        updateManagerPermsStmt.run(JSON.stringify(upgraded), row.id);
      }
      db.prepare("INSERT OR REPLACE INTO app_meta (key, value) VALUES ('manager_classifications_access_v1', '1')").run();
    });
    upgradeTx();
  }

  // Repair any legacy document titles/filenames or audit labels corrupted by Multer Latin-1 decoding
  const mojibakeMigration = db
    .prepare("SELECT value FROM app_meta WHERE key = 'repair_mojibake_filenames_v1'")
    .get() as { value: string } | undefined;
  if (!mojibakeMigration) {
    const docRows = db
      .prepare('SELECT id, title, original_filename FROM documents')
      .all() as Array<{ id: string; title: string; original_filename: string }>;
    const updateDocNames = db.prepare(
      'UPDATE documents SET title = ?, original_filename = ? WHERE id = ?'
    );
    const auditRows = db
      .prepare('SELECT id, target_label FROM audit_logs')
      .all() as Array<{ id: string; target_label: string }>;
    const updateAuditLabel = db.prepare('UPDATE audit_logs SET target_label = ? WHERE id = ?');

    const repairTx = db.transaction(() => {
      for (const row of docRows) {
        const fixedTitle = fixUtf8Mojibake(row.title);
        const fixedOrig = fixUtf8Mojibake(row.original_filename);
        if (fixedTitle !== row.title || fixedOrig !== row.original_filename) {
          updateDocNames.run(fixedTitle, fixedOrig, row.id);
        }
      }
      for (const row of auditRows) {
        const fixedLabel = fixUtf8Mojibake(row.target_label);
        if (fixedLabel !== row.target_label) {
          updateAuditLabel.run(fixedLabel, row.id);
        }
      }
      db.prepare("INSERT OR REPLACE INTO app_meta (key, value) VALUES ('repair_mojibake_filenames_v1', '1')").run();
    });
    repairTx();
  }

  // Synchronize the complete folder hierarchy inside /data/uploads (including migrating legacy flat files)
  syncUploadDirectoryTree();

  // Self-heal any missing demo binaries on disk (e.g. after volume/snapshot sync)
  ensureDemoFilesExist();

  // Automatically purge trash documents older than 30 days on boot
  purgeExpiredTrashDocuments(true);
}

const DEMO_FILE_BUILDERS: Record<string, () => Buffer> = {
  doc_demo_01: () =>
    buildDemoPdfBuffer({
      company: 'Groupe Alpha',
      subCompany: 'Filiale Sud',
      docType: 'Courrier emis',
      title: 'Notification de renouvellement de contrat cadre 2027',
      reference: 'ALP-SUD-2026-418',
      date: '18/12/2026',
      lines: [
        'Madame, Monsieur,',
        '',
        'Nous avons le plaisir de vous confirmer le renouvellement de notre accord',
        'cadre de prestations logistiques pour l exercice fiscal 2027, applicable',
        'au perimetre de la Filiale Sud a compter du 1er janvier 2027.',
        '',
        'Les conditions tarifaires revisees ainsi que les engagements de niveaux',
        'de service (SLA) figurent en annexe du dossier contractuel.',
        '',
        'Nous restons a votre disposition pour toute precision complementaire.',
        '',
        'La Direction Regionale - Groupe Alpha / Filiale Sud',
      ],
    }),
  doc_demo_02: () => buildDemoScanPngBuffer('cheque'),
  doc_demo_03: () =>
    buildDemoPdfBuffer({
      company: 'Groupe Alpha',
      subCompany: 'Filiale Sud',
      docType: 'Courrier recu',
      title: 'Avis de controle annuel de conformite securite incendie',
      reference: 'EXT-PREV-2026-902',
      date: '14/12/2026',
      lines: [
        'Objet : Rapport de verification periodique des installations',
        '',
        'A la suite de notre intervention sur le site de Marseille - Filiale Sud,',
        'nous confirmons la conformite complete des dispositifs de detection et',
        'd extinction automatique pour la periode 2026-2027.',
        '',
        'Aucune non-conformite majeure n a ete relevee lors de l inspection.',
        'Prochaine visite reglementaire planifiee en decembre 2027.',
      ],
    }),
  doc_demo_04: () =>
    Buffer.from(
      [
        'COMPTE RENDU DE RÉUNION — CLÔTURE MENSUELLE DÉCEMBRE 2026',
        'Entité : Groupe Alpha / Filiale Sud',
        'Date : 16 décembre 2026',
        'Participants : Direction régionale, Comptabilité, Service Achats',
        '====================================================================',
        '',
        '1. SUIVI DES COURRIERS ET RÈGLEMENTS',
        '   - 100 % des courriers entrants ont été numérisés dans Arch sous 24h.',
        '   - Les bordereaux de chèques de décembre sont validés et rapprochés.',
        '',
        '2. ARCHIVAGE ET QUALITÉ',
        '   - Vérification systématique de la typologie (Courrier émis / reçu / Chèque).',
        '   - Préparation de l’ouverture de l’exercice 2027 dès le 2 janvier.',
        '',
        '3. ACTIONS À SUIVRE',
        '   - Transmettre le récapitulatif annuel au Siège Paris avant le 28 décembre.',
      ].join('\n'),
      'utf8'
    ),
  doc_demo_05: () => buildDemoScanPngBuffer('scan_letter'),
  doc_demo_06: () =>
    buildDemoPdfBuffer({
      company: 'Holding Horizon',
      subCompany: 'Direction Financiere',
      docType: 'Courrier emis',
      title: 'Note de cadrage budgetaire T1 2027',
      reference: 'HOR-FIN-2026-109',
      date: '19/12/2026',
      lines: [
        'A l attention des directions financieres de filiales,',
        '',
        'Veuillez trouver ci-joint les directives de consolidation de tresorerie',
        'pour le premier trimestre 2027. Les remontees de pieces justificatives',
        'doivent etre classees par mois et par groupe dans les classeurs.',
        '',
        'Direction Financiere - Holding Horizon',
      ],
    }),
  doc_demo_07: () =>
    Buffer.from(
      'BORDEREAU DE REMISE DE CHÈQUES — NOVEMBRE 2026\nFiliale Sud — Banque Populaire\nTotal remis : 28 430,00 € (3 chèques)\nStatut : Encaissé et lettré en comptabilité.',
      'utf8'
    ),
  doc_demo_trash_01: () =>
    Buffer.from(
      'BROUILLON OBSOLÈTE — NOTE INTERNE DE TEST\nCe document a été placé dans la corbeille pour illustrer la restauration et la suppression définitive.',
      'utf8'
    ),
  doc_demo_09: () =>
    buildDemoPdfBuffer({
      company: 'Groupe Alpha',
      subCompany: 'Siege Paris',
      docType: 'Autre',
      title: 'Synthese annuelle d archivage exercice 2025',
      reference: 'ALP-PAR-2025-880',
      date: '29/12/2025',
      lines: [
        'Bilan de cloture documentaire de l exercice 2025.',
        '',
        'L ensemble des pieces justificatives, courriers reglementaires et',
        'remises bancaires de l annee 2025 ont ete controles et archives.',
      ],
    }),
};

function ensureDemoFilesExist(): void {
  const rows = db
    .prepare("SELECT id, stored_filename FROM documents WHERE id LIKE 'doc_demo_%'")
    .all() as Array<{ id: string; stored_filename: string }>;
  const updateSize = db.prepare('UPDATE documents SET size_bytes = ? WHERE id = ?');

  for (const row of rows) {
    const builder = DEMO_FILE_BUILDERS[row.id];
    if (!builder) continue;
    const fullPath = resolveConfinedUploadPath(row.stored_filename);
    if (!fullPath) continue;
    if (!fs.existsSync(fullPath)) {
      fs.mkdirSync(path.dirname(fullPath), { recursive: true });
      const buf = builder();
      fs.writeFileSync(fullPath, buf);
      updateSize.run(buf.length, row.id);
    }
  }
}

function writeDemoFile(
  subCompanyId: string,
  originalFilename: string,
  content: Buffer | string
): { storedFilename: string; sizeBytes: number } {
  const ext = path.extname(originalFilename || '').toLowerCase();
  const allocated = allocateUniqueUploadFilePath(subCompanyId, originalFilename, ext);
  if (!allocated) {
    throw new Error(`Impossible de créer le chemin de stockage pour ${originalFilename}`);
  }
  const buf = typeof content === 'string' ? Buffer.from(content, 'utf8') : content;
  fs.writeFileSync(allocated.fullPath, buf);
  return { storedFilename: allocated.storedRelativePath, sizeBytes: buf.length };
}

function seedDemoData(adminId: string): void {
  const now = new Date();
  const daysAgo = (d: number) => new Date(now.getTime() - d * 86400000).toISOString();

  // Years (inside default classification)
  const y2026 = 'yr_2026';
  const y2025 = 'yr_2025';
  db.prepare('INSERT INTO years (id, classification_id, label, created_at) VALUES (?, ?, ?, ?)').run(
    y2026,
    'cls_default',
    '2026',
    daysAgo(60)
  );
  db.prepare('INSERT INTO years (id, classification_id, label, created_at) VALUES (?, ?, ?, ?)').run(
    y2025,
    'cls_default',
    '2025',
    daysAgo(400)
  );

  // Months
  const m2026Dec = 'mo_2026_12';
  const m2026Nov = 'mo_2026_11';
  const m2025Dec = 'mo_2025_12';
  db.prepare('INSERT INTO months (id, year_id, month_number, label, created_at) VALUES (?, ?, ?, ?, ?)').run(
    m2026Dec,
    y2026,
    12,
    'Décembre',
    daysAgo(20)
  );
  db.prepare('INSERT INTO months (id, year_id, month_number, label, created_at) VALUES (?, ?, ?, ?, ?)').run(
    m2026Nov,
    y2026,
    11,
    'Novembre',
    daysAgo(50)
  );
  db.prepare('INSERT INTO months (id, year_id, month_number, label, created_at) VALUES (?, ?, ?, ?, ?)').run(
    m2025Dec,
    y2025,
    12,
    'Décembre',
    daysAgo(380)
  );

  // Companies
  const cAlphaDec = 'co_alpha_2026_12';
  const cHorizonDec = 'co_horizon_2026_12';
  const cAlphaNov = 'co_alpha_2026_11';
  const cAlpha2025 = 'co_alpha_2025_12';
  db.prepare('INSERT INTO companies (id, month_id, name, created_at) VALUES (?, ?, ?, ?)').run(
    cAlphaDec,
    m2026Dec,
    'Groupe Alpha',
    daysAgo(20)
  );
  db.prepare('INSERT INTO companies (id, month_id, name, created_at) VALUES (?, ?, ?, ?)').run(
    cHorizonDec,
    m2026Dec,
    'Holding Horizon',
    daysAgo(19)
  );
  db.prepare('INSERT INTO companies (id, month_id, name, created_at) VALUES (?, ?, ?, ?)').run(
    cAlphaNov,
    m2026Nov,
    'Groupe Alpha',
    daysAgo(49)
  );
  db.prepare('INSERT INTO companies (id, month_id, name, created_at) VALUES (?, ?, ?, ?)').run(
    cAlpha2025,
    m2025Dec,
    'Groupe Alpha',
    daysAgo(375)
  );

  // Sub-companies
  const scFilialeSudDec = 'sub_filiale_sud_2026_12';
  const scSiegeParisDec = 'sub_siege_paris_2026_12';
  const scDirFinDec = 'sub_dir_fin_2026_12';
  const scFilialeSudNov = 'sub_filiale_sud_2026_11';
  const scSiegeParis2025 = 'sub_siege_paris_2025_12';

  db.prepare('INSERT INTO sub_companies (id, company_id, name, created_at) VALUES (?, ?, ?, ?)').run(
    scFilialeSudDec,
    cAlphaDec,
    'Filiale Sud',
    daysAgo(20)
  );
  db.prepare('INSERT INTO sub_companies (id, company_id, name, created_at) VALUES (?, ?, ?, ?)').run(
    scSiegeParisDec,
    cAlphaDec,
    'Siège Paris',
    daysAgo(20)
  );
  db.prepare('INSERT INTO sub_companies (id, company_id, name, created_at) VALUES (?, ?, ?, ?)').run(
    scDirFinDec,
    cHorizonDec,
    'Direction Financière',
    daysAgo(19)
  );
  db.prepare('INSERT INTO sub_companies (id, company_id, name, created_at) VALUES (?, ?, ?, ?)').run(
    scFilialeSudNov,
    cAlphaNov,
    'Filiale Sud',
    daysAgo(48)
  );
  db.prepare('INSERT INTO sub_companies (id, company_id, name, created_at) VALUES (?, ?, ?, ?)').run(
    scSiegeParis2025,
    cAlpha2025,
    'Siège Paris',
    daysAgo(370)
  );

  const insertDoc = db.prepare(
    `INSERT INTO documents (
      id, sub_company_id, title, original_filename, stored_filename, format, mime_type,
      size_bytes, document_type_id, tags_json, notes, author_id, author_name, created_at,
      deleted_at, deleted_by_name
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );

  // 1. Courrier émis PDF — Filiale Sud (Déc 2026)
  const f1 = writeDemoFile(
    scFilialeSudDec,
    'Courrier_Renouvellement_Contrat_2027.pdf',
    buildDemoPdfBuffer({
      company: 'Groupe Alpha',
      subCompany: 'Filiale Sud',
      docType: 'Courrier emis',
      title: 'Notification de renouvellement de contrat cadre 2027',
      reference: 'ALP-SUD-2026-418',
      date: '18/12/2026',
      lines: [
        'Madame, Monsieur,',
        '',
        'Nous avons le plaisir de vous confirmer le renouvellement de notre accord',
        'cadre de prestations logistiques pour l exercice fiscal 2027, applicable',
        'au perimetre de la Filiale Sud a compter du 1er janvier 2027.',
        '',
        'Les conditions tarifaires revisees ainsi que les engagements de niveaux',
        'de service (SLA) figurent en annexe du dossier contractuel.',
        '',
        'Nous restons a votre disposition pour toute precision complementaire.',
        '',
        'La Direction Regionale - Groupe Alpha / Filiale Sud',
      ],
    })
  );
  insertDoc.run(
    'doc_demo_01',
    scFilialeSudDec,
    'Renouvellement contrat cadre 2027',
    'Courrier_Renouvellement_Contrat_2027.pdf',
    f1.storedFilename,
    'pdf',
    'application/pdf',
    f1.sizeBytes,
    'type_courrier_emis',
    JSON.stringify(['contrat', '2027', 'logistique']),
    'Courrier recommandé envoyé au partenaire logistique régional avec accusé de réception.',
    adminId,
    'Dosso Lassina',
    daysAgo(2),
    null,
    null
  );

  // 2. Chèque PNG — Filiale Sud (Déc 2026)
  const f2 = writeDemoFile(scFilialeSudDec, 'Scan_Cheque_BatiPro_084912.png', buildDemoScanPngBuffer('cheque'));
  insertDoc.run(
    'doc_demo_02',
    scFilialeSudDec,
    'Chèque règlement fournisseur BatiPro #084912',
    'Scan_Cheque_BatiPro_084912.png',
    f2.storedFilename,
    'image',
    'image/png',
    f2.sizeBytes,
    'type_cheque',
    JSON.stringify(['règlement', 'fournisseur', 'banque']),
    'Numérisation recto du chèque n°084912 d’un montant de 14 850,00 € remis en banque.',
    adminId,
    'Dosso Lassina',
    daysAgo(1),
    null,
    null
  );

  // 3. Courrier reçu PDF — Filiale Sud (Déc 2026)
  const f3 = writeDemoFile(
    scFilialeSudDec,
    'Courrier_Conformite_Incendie_2026.pdf',
    buildDemoPdfBuffer({
      company: 'Groupe Alpha',
      subCompany: 'Filiale Sud',
      docType: 'Courrier recu',
      title: 'Avis de controle annuel de conformite securite incendie',
      reference: 'EXT-PREV-2026-902',
      date: '14/12/2026',
      lines: [
        'Objet : Rapport de verification periodique des installations',
        '',
        'A la suite de notre intervention sur le site de Marseille - Filiale Sud,',
        'nous confirmons la conformite complete des dispositifs de detection et',
        'd extinction automatique pour la periode 2026-2027.',
        '',
        'Aucune non-conformite majeure n a ete relevee lors de l inspection.',
        'Prochaine visite reglementaire planifiee en decembre 2027.',
      ],
    })
  );
  insertDoc.run(
    'doc_demo_03',
    scFilialeSudDec,
    'Rapport conformité sécurité incendie 2026',
    'Courrier_Conformite_Incendie_2026.pdf',
    f3.storedFilename,
    'pdf',
    'application/pdf',
    f3.sizeBytes,
    'type_courrier_recu',
    JSON.stringify(['conformité', 'sécurité', 'audit']),
    'Attestation reçue du bureau de contrôle certifié — aucune réserve signalée.',
    adminId,
    'Dosso Lassina',
    daysAgo(5),
    null,
    null
  );

  // 4. Autre TXT — Filiale Sud (Déc 2026)
  const txtContent = [
    'COMPTE RENDU DE RÉUNION — CLÔTURE MENSUELLE DÉCEMBRE 2026',
    'Entité : Groupe Alpha / Filiale Sud',
    'Date : 16 décembre 2026',
    'Participants : Direction régionale, Comptabilité, Service Achats',
    '====================================================================',
    '',
    '1. SUIVI DES COURRIERS ET RÈGLEMENTS',
    '   - 100 % des courriers entrants ont été numérisés dans Arch sous 24h.',
    '   - Les bordereaux de chèques de décembre sont validés et rapprochés.',
    '',
    '2. ARCHIVAGE ET QUALITÉ',
    '   - Vérification systématique de la typologie (Courrier émis / reçu / Chèque).',
    '   - Préparation de l’ouverture de l’exercice 2027 dès le 2 janvier.',
    '',
    '3. ACTIONS À SUIVRE',
    '   - Transmettre le récapitulatif annuel au Siège Paris avant le 28 décembre.',
  ].join('\n');
  const f4 = writeDemoFile(scFilialeSudDec, 'CR_Cloture_Decembre_2026.txt', txtContent);
  insertDoc.run(
    'doc_demo_04',
    scFilialeSudDec,
    'Compte rendu clôture mensuelle décembre',
    'CR_Cloture_Decembre_2026.txt',
    f4.storedFilename,
    'text',
    'text/plain',
    f4.sizeBytes,
    'type_autre',
    JSON.stringify(['réunion', 'clôture', 'interne']),
    'Synthèse des décisions opérationnelles et actions de fin d’année.',
    adminId,
    'Dosso Lassina',
    daysAgo(3),
    null,
    null
  );

  // 5. Courrier reçu Image Scan — Siège Paris (Déc 2026)
  const f5 = writeDemoFile(scSiegeParisDec, 'Scan_Courrier_Juridique_Paris.png', buildDemoScanPngBuffer('scan_letter'));
  insertDoc.run(
    'doc_demo_05',
    scSiegeParisDec,
    'Courrier signé Direction Juridique (Scan)',
    'Scan_Courrier_Juridique_Paris.png',
    f5.storedFilename,
    'image',
    'image/png',
    f5.sizeBytes,
    'type_courrier_recu',
    JSON.stringify(['juridique', 'original', 'signé']),
    'Original papier scanné avec tampon de réception du secrétariat général.',
    adminId,
    'Dosso Lassina',
    daysAgo(4),
    null,
    null
  );

  // 6. Courrier émis PDF — Direction Financière (Holding Horizon, Déc 2026)
  const f6 = writeDemoFile(
    scDirFinDec,
    'Note_Cadrage_Budget_T1_2027.pdf',
    buildDemoPdfBuffer({
      company: 'Holding Horizon',
      subCompany: 'Direction Financiere',
      docType: 'Courrier emis',
      title: 'Note de cadrage budgetaire T1 2027',
      reference: 'HOR-FIN-2026-109',
      date: '19/12/2026',
      lines: [
        'A l attention des directions financieres de filiales,',
        '',
        'Veuillez trouver ci-joint les directives de consolidation de tresorerie',
        'pour le premier trimestre 2027. Les remontees de pieces justificatives',
        'doivent etre classees par mois et par groupe dans les classeurs.',
        '',
        'Direction Financiere - Holding Horizon',
      ],
    })
  );
  insertDoc.run(
    'doc_demo_06',
    scDirFinDec,
    'Note de cadrage budgétaire T1 2027',
    'Note_Cadrage_Budget_T1_2027.pdf',
    f6.storedFilename,
    'pdf',
    'application/pdf',
    f6.sizeBytes,
    'type_courrier_emis',
    JSON.stringify(['budget', 'holding', 'trésorerie']),
    'Circulaire financière adressée à l’ensemble des contrôleurs de gestion.',
    adminId,
    'Dosso Lassina',
    daysAgo(1),
    null,
    null
  );

  // 7. Bordereau TXT — Filiale Sud (Nov 2026)
  const f7 = writeDemoFile(
    scFilialeSudNov,
    'Bordereau_Remise_Nov2026.txt',
    'BORDEREAU DE REMISE DE CHÈQUES — NOVEMBRE 2026\nFiliale Sud — Banque Populaire\nTotal remis : 28 430,00 € (3 chèques)\nStatut : Encaissé et lettré en comptabilité.'
  );
  insertDoc.run(
    'doc_demo_07',
    scFilialeSudNov,
    'Bordereau remise chèques novembre 2026',
    'Bordereau_Remise_Nov2026.txt',
    f7.storedFilename,
    'text',
    'text/plain',
    f7.sizeBytes,
    'type_cheque',
    JSON.stringify(['remise', 'novembre', 'comptabilité']),
    'Récapitulatif des encaissements par chèque du mois de novembre.',
    adminId,
    'Dosso Lassina',
    daysAgo(28),
    null,
    null
  );

  // 8. Soft-deleted demo document in Trash — Filiale Sud (Nov 2026)
  const f8 = writeDemoFile(
    scFilialeSudNov,
    'Brouillon_Note_Interne_Nov2026.txt',
    'BROUILLON OBSOLÈTE — NOTE INTERNE DE TEST\nCe document a été placé dans la corbeille pour illustrer la restauration et la suppression définitive.'
  );
  insertDoc.run(
    'doc_demo_trash_01',
    scFilialeSudNov,
    'Brouillon note interne (à vérifier)',
    'Brouillon_Note_Interne_Nov2026.txt',
    f8.storedFilename,
    'text',
    'text/plain',
    f8.sizeBytes,
    'type_autre',
    JSON.stringify(['brouillon']),
    'Document envoyé à la corbeille suite à la publication de la version finale.',
    adminId,
    'Dosso Lassina',
    daysAgo(25),
    daysAgo(1),
    'Dosso Lassina'
  );

  // 9. Historical archive PDF — 2025 / Décembre / Groupe Alpha / Siège Paris
  const f9 = writeDemoFile(
    scSiegeParis2025,
    'Synthese_Archivage_2025.pdf',
    buildDemoPdfBuffer({
      company: 'Groupe Alpha',
      subCompany: 'Siege Paris',
      docType: 'Autre',
      title: 'Synthese annuelle d archivage exercice 2025',
      reference: 'ALP-PAR-2025-880',
      date: '29/12/2025',
      lines: [
        'Bilan de cloture documentaire de l exercice 2025.',
        '',
        'L ensemble des pieces justificatives, courriers reglementaires et',
        'remises bancaires de l annee 2025 ont ete controles et archives.',
      ],
    })
  );
  insertDoc.run(
    'doc_demo_09',
    scSiegeParis2025,
    'Synthèse annuelle d’archivage 2025',
    'Synthese_Archivage_2025.pdf',
    f9.storedFilename,
    'pdf',
    'application/pdf',
    f9.sizeBytes,
    'type_autre',
    JSON.stringify(['bilan', '2025', 'archive']),
    'Clôture documentaire de l’exercice précédent.',
    adminId,
    'Dosso Lassina',
    daysAgo(360),
    null,
    null
  );
}
