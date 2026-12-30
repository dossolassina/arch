import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import multer from 'multer';
import yazl from 'yazl';
import {
  ALL_PERMISSIONS,
  allocateUniqueUploadFilePath,
  BRAND_DIR,
  CENTRE_LEAF_GROUP_NAME,
  createId,
  DATA_DIR,
  db,
  deleteDocumentsForSubtree,
  deleteUploadFileSafely,
  ensureCatalogEntityExists,
  ensureCatalogGroupExists,
  fixUtf8Mojibake,
  FRENCH_MONTHS_SERVER,
  getAppVersions,
  getBrandSettings,
  hashPassword,
  hashSessionToken,
  initDatabase,
  INTERNAL_COMPANY_NAME,
  moveFileSafely,
  normalizeUserPermissions,
  parseUserRow,
  purgeExpiredTrashDocuments,
  recordAuditLog,
  resetAllApplicationData,
  resolveConfinedUploadPath,
  safeJsonArray,
  sanitizeFsSegment,
  sanitizeUploadFilename,
  syncUploadDirectoryTree,
  TMP_UPLOADS_DIR,
  TRASH_RETENTION_DAYS,
  UPLOADS_DIR,
  verifyPassword,
} from './server/db.ts';
import { getBrowserExtensionFiles } from './server/scannerExtension.ts';
import {
  buildCatalogCsvTemplate,
  buildSafeCsvContent,
  CSV_MAX_FILE_BYTES,
  parseAssurancesCsv,
  parseCentresCsv,
  type CsvRowRejection,
} from './server/csvImport.ts';
import type {
  CatalogAssuranceGroup,
  CatalogEntity,
  CatalogEntityType,
  ClassificationType,
  CompanyNode,
  DocumentFormat,
  DocumentRecord,
  DocumentTypeItem,
  GedClassification,
  GedSite,
  MonthNode,
  SubCompanyNode,
  TrashItem,
  TrashItemKind,
  UserPermissions,
  UserProfile,
  UserSubPermissions,
  YearNode,
} from './src/types/ged.ts';

initDatabase();
setInterval(() => {
  try {
    purgeExpiredTrashDocuments(true);
    db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(new Date().toISOString());
  } catch (err) {
    console.error('Periodic maintenance failed:', err);
  }
}, 60 * 60 * 1000).unref();

interface AuthedRequest extends Request {
  user?: UserProfile;
  authToken?: string;
}

const ALLOWED_DOC_EXTENSIONS = new Set(['.pdf', '.jpg', '.jpeg', '.png', '.webp', '.txt', '.doc', '.docx']);
const ALLOWED_BRAND_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.ico']);

function resolveConfinedPath(baseDir: string, filename: string): string | null {
  if (!filename || filename.includes('/') || filename.includes('\\') || filename.includes('..')) {
    return null;
  }
  const resolved = path.resolve(baseDir, filename);
  if (!resolved.startsWith(baseDir + path.sep)) {
    return null;
  }
  return resolved;
}

function detectDocumentFormat(ext: string, mimeType: string): DocumentFormat | null {
  const lower = ext.toLowerCase();
  if (lower === '.pdf' || mimeType === 'application/pdf') return 'pdf';
  if (['.jpg', '.jpeg', '.png', '.webp'].includes(lower) || mimeType.startsWith('image/')) return 'image';
  if (['.txt', '.doc', '.docx'].includes(lower) || mimeType.startsWith('text/')) return 'text';
  return null;
}

function getSafeContentType(ext: string, _fallbackMime?: string): string {
  switch (ext.toLowerCase()) {
    case '.pdf':
      return 'application/pdf';
    case '.png':
      return 'image/png';
    case '.jpg':
    case '.jpeg':
      return 'image/jpeg';
    case '.webp':
      return 'image/webp';
    case '.ico':
      return 'image/x-icon';
    case '.txt':
      return 'text/plain; charset=utf-8';
    case '.doc':
      return 'application/msword';
    case '.docx':
      return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
    default:
      return 'application/octet-stream';
  }
}

function normalizeUploadedFilename(rawName: string): string {
  const repaired = fixUtf8Mojibake(rawName || '')
    .replace(/[\x00-\x1F\x7F]/g, '')
    .replace(/[\\/]+/g, ' ')
    .trim();
  return repaired || 'document';
}

function sanitizeDownloadFilename(name: string): string {
  return fixUtf8Mojibake(name || '')
    .replace(/[\x00-\x1F\x7F"\\;\r\n/]/g, '_')
    .trim()
    .slice(0, 180) || 'document';
}

function buildContentDispositionHeader(disposition: 'inline' | 'attachment', rawFilename: string): string {
  const utf8Name = sanitizeDownloadFilename(rawFilename);
  const asciiFallback =
    utf8Name
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^\x20-\x7E]/g, '_')
      .replace(/["\\;]/g, '_')
      .replace(/\s+/g, ' ')
      .trim() || 'document';
  const encodedUtf8 = encodeURIComponent(utf8Name).replace(
    /['()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`
  );
  return `${disposition}; filename="${asciiFallback}"; filename*=UTF-8''${encodedUtf8}`;
}

function isValidHexColor(value: unknown): value is string {
  return typeof value === 'string' && /^#[0-9a-fA-F]{6}$/.test(value);
}

const FORBIDDEN_OBJECT_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const MAX_TAGS_COUNT = 30;
const MAX_TAG_LENGTH = 40;
const MAX_METADATA_KEYS = 40;
const MAX_METADATA_KEY_LENGTH = 60;
const MAX_METADATA_VALUE_LENGTH = 500;
const MAX_DOC_TITLE_LENGTH = 240;
const MAX_DOC_NOTES_LENGTH = 5000;
const MAX_PASSWORD_LENGTH = 128;
const MAX_BATCH_IDS = 200;
const SHARE_TOKEN_REGEX = /^[a-zA-Z0-9_-]{16,128}$/;
// Constant pre-computed scrypt hash used to equalize login latency when a username does not exist
const DUMMY_PASSWORD_HASH = hashPassword('dummy_timing_equalizer_arch_ged_2026');

function isValidShareToken(token: unknown): token is string {
  return typeof token === 'string' && SHARE_TOKEN_REGEX.test(token);
}

function sanitizeDocumentTags(raw: unknown): Array<{ name: string; color: string }> {
  let items: unknown[] = [];
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        items = parsed;
      } else {
        items = raw.split(',').map((t) => ({ name: t.trim(), color: '#3B82F6' }));
      }
    } catch {
      items = raw.split(',').map((t) => ({ name: t.trim(), color: '#3B82F6' }));
    }
  } else if (Array.isArray(raw)) {
    items = raw;
  } else {
    return [];
  }

  const out: Array<{ name: string; color: string }> = [];
  const seen = new Set<string>();
  for (const item of items) {
    if (out.length >= MAX_TAGS_COUNT) break;
    const rawName =
      typeof item === 'string'
        ? item
        : item && typeof item === 'object'
          ? String((item as any).name || '')
          : '';
    const name = rawName.trim().slice(0, MAX_TAG_LENGTH);
    if (!name) continue;
    const lower = name.toLowerCase();
    if (seen.has(lower)) continue;
    seen.add(lower);
    const rawColor =
      item && typeof item === 'object' ? (item as any).color : '#3B82F6';
    const color = isValidHexColor(rawColor) ? rawColor : '#3B82F6';
    out.push({ name, color });
  }
  return out;
}

function sanitizeDocumentMetadata(raw: unknown): Record<string, string> {
  let source: unknown = raw;
  if (typeof raw === 'string') {
    try {
      source = JSON.parse(raw);
    } catch {
      return {};
    }
  }
  if (!source || typeof source !== 'object' || Array.isArray(source)) {
    return {};
  }
  const clean: Record<string, string> = {};
  let count = 0;
  for (const [key, val] of Object.entries(source as Record<string, unknown>)) {
    if (count >= MAX_METADATA_KEYS) break;
    if (typeof key !== 'string' || FORBIDDEN_OBJECT_KEYS.has(key)) continue;
    const trimmedKey = key.trim().slice(0, MAX_METADATA_KEY_LENGTH);
    if (!trimmedKey || FORBIDDEN_OBJECT_KEYS.has(trimmedKey)) continue;
    if (val === null || val === undefined || typeof val === 'object') continue;
    clean[trimmedKey] = String(val).trim().slice(0, MAX_METADATA_VALUE_LENGTH);
    count++;
  }
  return clean;
}

function readFileHeaderBytes(filePath: string, length = 16): Buffer | null {
  try {
    const fd = fs.openSync(filePath, 'r');
    try {
      const buf = Buffer.alloc(length);
      const bytesRead = fs.readSync(fd, buf, 0, length, 0);
      return buf.subarray(0, bytesRead);
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return null;
  }
}

function validateFileMagicBytes(filePath: string, ext: string): boolean {
  const header = readFileHeaderBytes(filePath, 16);
  if (!header) return false;
  const lower = ext.toLowerCase();
  if (header.length === 0) return lower === '.txt';

  switch (lower) {
    case '.pdf':
      return header.subarray(0, 5).toString('ascii') === '%PDF-';
    case '.png':
      return (
        header.length >= 8 &&
        header[0] === 0x89 &&
        header[1] === 0x50 &&
        header[2] === 0x4e &&
        header[3] === 0x47 &&
        header[4] === 0x0d &&
        header[5] === 0x0a &&
        header[6] === 0x1a &&
        header[7] === 0x0a
      );
    case '.jpg':
    case '.jpeg':
      return header.length >= 3 && header[0] === 0xff && header[1] === 0xd8 && header[2] === 0xff;
    case '.webp':
      return (
        header.length >= 12 &&
        header.subarray(0, 4).toString('ascii') === 'RIFF' &&
        header.subarray(8, 12).toString('ascii') === 'WEBP'
      );
    case '.ico':
      return (
        (header.length >= 4 && header[0] === 0x00 && header[1] === 0x00 && header[2] === 0x01 && header[3] === 0x00) ||
        (header.length >= 8 && header[0] === 0x89 && header[1] === 0x50 && header[2] === 0x4e && header[3] === 0x47)
      );
    case '.docx':
      return (
        header.length >= 4 &&
        header[0] === 0x50 &&
        header[1] === 0x4b &&
        (header[2] === 0x03 || header[2] === 0x05 || header[2] === 0x07) &&
        (header[3] === 0x04 || header[3] === 0x06 || header[3] === 0x08)
      );
    case '.doc':
      return (
        header.length >= 8 &&
        header[0] === 0xd0 &&
        header[1] === 0xcf &&
        header[2] === 0x11 &&
        header[3] === 0xe0 &&
        header[4] === 0xa1 &&
        header[5] === 0xb1 &&
        header[6] === 0x1a &&
        header[7] === 0xe1
      );
    case '.txt': {
      const sample = readFileHeaderBytes(filePath, 512);
      if (!sample) return false;
      return !sample.includes(0x00);
    }
    default:
      return false;
  }
}

function canAccessSite(user: UserProfile, siteId: string | null | undefined): boolean {
  if (user.isAdmin || user.scopeMode === 'all') return true;
  return Boolean(siteId && user.allowedSiteIds.includes(siteId));
}

function canAccessClassification(
  user: UserProfile,
  siteId: string | null | undefined,
  classificationId: string | null | undefined
): boolean {
  if (canAccessSite(user, siteId)) return true;
  return Boolean(classificationId && user.allowedClassificationIds.includes(classificationId));
}

function canAccessHierarchy(
  user: UserProfile,
  target: {
    siteId?: string | null;
    classificationId?: string | null;
    companyId?: string | null;
    subCompanyId?: string | null;
  }
): boolean {
  if (user.isAdmin || user.scopeMode === 'all') return true;
  if (target.siteId && user.allowedSiteIds.includes(target.siteId)) return true;
  if (target.classificationId && user.allowedClassificationIds.includes(target.classificationId)) return true;
  if (target.companyId && user.allowedCompanyIds.includes(target.companyId)) return true;
  if (target.subCompanyId && user.allowedSubCompanyIds.includes(target.subCompanyId)) return true;
  return false;
}

function buildDocumentScopeClause(user: UserProfile, params: unknown[]): string | 'EMPTY' | null {
  if (user.isAdmin || user.scopeMode === 'all') return null;
  const scopeParts: string[] = [];
  if (user.allowedSiteIds.length > 0) {
    scopeParts.push(`gc.site_id IN (${user.allowedSiteIds.map(() => '?').join(',')})`);
    params.push(...user.allowedSiteIds);
  }
  if (user.allowedClassificationIds.length > 0) {
    scopeParts.push(`gc.id IN (${user.allowedClassificationIds.map(() => '?').join(',')})`);
    params.push(...user.allowedClassificationIds);
  }
  if (user.allowedCompanyIds.length > 0) {
    scopeParts.push(`c.id IN (${user.allowedCompanyIds.map(() => '?').join(',')})`);
    params.push(...user.allowedCompanyIds);
  }
  if (user.allowedSubCompanyIds.length > 0) {
    scopeParts.push(`sc.id IN (${user.allowedSubCompanyIds.map(() => '?').join(',')})`);
    params.push(...user.allowedSubCompanyIds);
  }
  if (scopeParts.length === 0) return 'EMPTY';
  return `(${scopeParts.join(' OR ')})`;
}

function formatDocumentAuditLocation(row: {
  classification_type?: string;
  company_name?: string;
  sub_company_name?: string;
}): string {
  if (row.classification_type === 'centre' || row.company_name === INTERNAL_COMPANY_NAME) {
    return row.sub_company_name || '';
  }
  return `${row.company_name || ''} / ${row.sub_company_name || ''}`;
}

const ACTIVE_HIERARCHY_WHERE =
  'sc.deleted_at IS NULL AND c.deleted_at IS NULL AND m.deleted_at IS NULL AND y.deleted_at IS NULL AND gc.deleted_at IS NULL AND gs.deleted_at IS NULL';

function getSubCompanyHierarchy(subCompanyId: string): {
  subCompanyId: string;
  companyId: string;
  monthId: string;
  yearId: string;
  classificationId: string;
  siteId: string;
} | null {
  const row = db
    .prepare(
      `SELECT sc.id as subCompanyId, c.id as companyId, m.id as monthId, y.id as yearId,
              gc.id as classificationId, gc.site_id as siteId
       FROM sub_companies sc
       JOIN companies c ON c.id = sc.company_id
       JOIN months m ON m.id = c.month_id
       JOIN years y ON y.id = m.year_id
       JOIN ged_classifications gc ON gc.id = y.classification_id
       JOIN ged_sites gs ON gs.id = gc.site_id
       WHERE sc.id = ? AND ${ACTIVE_HIERARCHY_WHERE}`
    )
    .get(subCompanyId) as any;
  return row ?? null;
}

function parseDocumentTags(raw: string): Array<{ name: string; color: string }> {
  return sanitizeDocumentTags(raw);
}

function parseDocumentMetadata(raw: string): Record<string, string> {
  return sanitizeDocumentMetadata(raw);
}

function mapDocumentRow(row: any): DocumentRecord {
  return {
    id: row.id,
    subCompanyId: row.sub_company_id,
    title: row.title,
    originalFilename: row.original_filename,
    format: row.format as DocumentFormat,
    mimeType: row.mime_type,
    sizeBytes: Number(row.size_bytes),
    documentTypeId: row.document_type_id,
    documentTypeLabel: row.document_type_label,
    documentTypeColor: row.document_type_color,
    tags: parseDocumentTags(row.tags_json),
    metadata: parseDocumentMetadata(row.metadata_json),
    notes: row.notes || '',
    authorId: row.author_id || '',
    authorName: row.author_name || 'Système',
    createdAt: row.created_at,
    deletedAt: row.deleted_at || null,
    deletedByName: row.deleted_by_name || null,
    classificationId: row.classification_id,
    classificationName: row.classification_name,
    classificationType: (row.classification_type === 'centre' ? 'centre' : 'assurance') as ClassificationType,
    yearId: row.year_id,
    yearLabel: row.year_label,
    monthId: row.month_id,
    monthLabel: row.month_label,
    companyId: row.company_id,
    companyName: row.company_name,
    subCompanyName: row.sub_company_name,
  };
}

const DOC_SELECT_JOIN = `
  SELECT
    d.*,
    dt.label as document_type_label,
    dt.color as document_type_color,
    sc.name as sub_company_name,
    c.id as company_id,
    c.name as company_name,
    m.id as month_id,
    m.label as month_label,
    y.id as year_id,
    y.label as year_label,
    gc.id as classification_id,
    gc.site_id as site_id,
    gs.name as site_name,
    gc.name as classification_name,
    gc.classification_type as classification_type
  FROM documents d
  JOIN document_types dt ON dt.id = d.document_type_id
  JOIN sub_companies sc ON sc.id = d.sub_company_id
  JOIN companies c ON c.id = sc.company_id
  JOIN months m ON m.id = c.month_id
  JOIN years y ON y.id = m.year_id
  JOIN ged_classifications gc ON gc.id = y.classification_id
  JOIN ged_sites gs ON gs.id = gc.site_id
`;

function getDocumentTypes(): DocumentTypeItem[] {
  const rows = db
    .prepare(
      `SELECT dt.*, COUNT(active_d.id) as document_count
       FROM document_types dt
       LEFT JOIN (
         SELECT d.id, d.document_type_id
         FROM documents d
         JOIN sub_companies sc ON sc.id = d.sub_company_id
         JOIN companies c ON c.id = sc.company_id
         JOIN months m ON m.id = c.month_id
         JOIN years y ON y.id = m.year_id
         JOIN ged_classifications gc ON gc.id = y.classification_id
         JOIN ged_sites gs ON gs.id = gc.site_id
         WHERE d.deleted_at IS NULL AND ${ACTIVE_HIERARCHY_WHERE}
       ) active_d ON active_d.document_type_id = dt.id
       WHERE dt.deleted_at IS NULL
       GROUP BY dt.id
       ORDER BY dt.sort_order ASC, dt.label ASC`
    )
    .all() as any[];

  return rows.map((r) => ({
    id: r.id,
    label: r.label,
    color: r.color,
    isSystem: Boolean(r.is_system),
    sortOrder: Number(r.sort_order),
    documentCount: Number(r.document_count || 0),
  }));
}

function getScopedClassifications(user: UserProfile): GedClassification[] {
  const unrestricted = user.isAdmin || user.scopeMode === 'all';
  const allowedSiteSet = new Set(user.allowedSiteIds);
  const allowedClsSet = new Set(user.allowedClassificationIds);
  const allowedCompanySet = new Set(user.allowedCompanyIds);
  const allowedSubSet = new Set(user.allowedSubCompanyIds);

  const sites = db
    .prepare('SELECT id, name FROM ged_sites WHERE deleted_at IS NULL ORDER BY sort_order ASC, created_at ASC, name ASC')
    .all() as Array<{ id: string; name: string }>;
  const siteNameById = new Map<string, string>(sites.map((s) => [s.id, s.name]));

  const rawClassifications = db
    .prepare('SELECT * FROM ged_classifications WHERE deleted_at IS NULL ORDER BY sort_order ASC, created_at ASC, name ASC')
    .all() as any[];
  const classifications = rawClassifications.filter((c) => Boolean(c.site_id && siteNameById.has(c.site_id)));

  const clsSiteById = new Map<string, string>();
  const clsTypeById = new Map<string, ClassificationType>();
  const clsExplicitlyAllowed = new Set<string>();
  for (const c of classifications) {
    clsSiteById.set(c.id, c.site_id);
    clsTypeById.set(c.id, c.classification_type === 'centre' ? 'centre' : 'assurance');
    if (unrestricted || allowedSiteSet.has(c.site_id) || allowedClsSet.has(c.id)) {
      clsExplicitlyAllowed.add(c.id);
    }
  }

  const rawYears = db.prepare('SELECT * FROM years WHERE deleted_at IS NULL ORDER BY label DESC').all() as any[];
  const years = rawYears.filter((y) => clsTypeById.has(y.classification_id));
  const yearClsById = new Map<string, string>(years.map((y) => [y.id, y.classification_id]));

  const rawMonths = db.prepare('SELECT * FROM months WHERE deleted_at IS NULL ORDER BY month_number ASC').all() as any[];
  const months = rawMonths.filter((m) => yearClsById.has(m.year_id));
  const monthClsById = new Map<string, string>(months.map((m) => [m.id, yearClsById.get(m.year_id)!]));

  const rawCompanies = db.prepare('SELECT * FROM companies WHERE deleted_at IS NULL ORDER BY name ASC').all() as any[];
  const companies = rawCompanies.filter((c) => monthClsById.has(c.month_id));
  const companyMonthById = new Map<string, string>(companies.map((c) => [c.id, c.month_id]));

  const rawSubCompanies = db
    .prepare('SELECT * FROM sub_companies WHERE deleted_at IS NULL ORDER BY name ASC')
    .all() as any[];
  const subCompanies = rawSubCompanies.filter((sc) => companyMonthById.has(sc.company_id));

  // Single grouped query for active document counts (avoids correlated subquery per sub_company)
  const docCountRows = db
    .prepare('SELECT sub_company_id, COUNT(*) as c FROM documents WHERE deleted_at IS NULL GROUP BY sub_company_id')
    .all() as Array<{ sub_company_id: string; c: number }>;
  const docCountBySubId = new Map<string, number>(docCountRows.map((r) => [r.sub_company_id, Number(r.c || 0)]));

  const subByCompany = new Map<string, SubCompanyNode[]>();
  const accessibleDocCountByMonth = new Map<string, number>();

  for (const sc of subCompanies) {
    if (sc.name === CENTRE_LEAF_GROUP_NAME) continue;
    const monthId = companyMonthById.get(sc.company_id);
    if (!monthId) continue;
    const clsId = monthClsById.get(monthId) || 'cls_default';
    const isAllowed =
      clsExplicitlyAllowed.has(clsId) || allowedCompanySet.has(sc.company_id) || allowedSubSet.has(sc.id);
    if (!isAllowed) continue;

    const docCount = docCountBySubId.get(sc.id) || 0;
    accessibleDocCountByMonth.set(monthId, (accessibleDocCountByMonth.get(monthId) || 0) + docCount);

    const list = subByCompany.get(sc.company_id) || [];
    list.push({
      id: sc.id,
      companyId: sc.company_id,
      name: sc.name,
      documentCount: docCount,
    });
    subByCompany.set(sc.company_id, list);
  }

  const companyByMonth = new Map<string, CompanyNode[]>();
  const explicitlyAllowedMonthSet = new Set<string>();
  for (const c of companies) {
    const clsId = monthClsById.get(c.month_id) || 'cls_default';
    const clsType = clsTypeById.get(clsId) || 'assurance';
    const explicitlyAllowedCompany = clsExplicitlyAllowed.has(clsId) || allowedCompanySet.has(c.id);
    if (explicitlyAllowedCompany) {
      explicitlyAllowedMonthSet.add(c.month_id);
    }
    const allowedSubs = subByCompany.get(c.id) || [];

    if (clsType === 'centre') {
      if (allowedSubs.length === 0) continue;
      const list = companyByMonth.get(c.month_id) || [];
      list.push({
        id: c.id,
        monthId: c.month_id,
        name: c.name,
        subCompanies: allowedSubs,
      });
      companyByMonth.set(c.month_id, list);
      continue;
    }

    if (c.name === INTERNAL_COMPANY_NAME && allowedSubs.length === 0) continue;
    if (!explicitlyAllowedCompany && allowedSubs.length === 0) continue;
    const list = companyByMonth.get(c.month_id) || [];
    list.push({
      id: c.id,
      monthId: c.month_id,
      name: c.name === INTERNAL_COMPANY_NAME ? 'Assurance générale' : c.name,
      subCompanies: allowedSubs,
    });
    companyByMonth.set(c.month_id, list);
  }

  const monthByYear = new Map<string, MonthNode[]>();
  for (const m of months) {
    const clsId = monthClsById.get(m.id) || 'cls_default';
    const clsType = clsTypeById.get(clsId) || 'assurance';
    const allowedCompanies = companyByMonth.get(m.id) || [];
    const centreSubsCount =
      clsType === 'centre'
        ? allowedCompanies.reduce((acc, c) => acc + c.subCompanies.length, 0)
        : 0;

    if (!clsExplicitlyAllowed.has(clsId)) {
      if (clsType === 'centre') {
        if (centreSubsCount === 0 && !explicitlyAllowedMonthSet.has(m.id)) continue;
      } else if (allowedCompanies.length === 0) {
        continue;
      }
    }

    const list = monthByYear.get(m.year_id) || [];
    list.push({
      id: m.id,
      yearId: m.year_id,
      monthNumber: Number(m.month_number),
      label: m.label,
      documentCount: accessibleDocCountByMonth.get(m.id) || 0,
      companies: allowedCompanies,
    });
    monthByYear.set(m.year_id, list);
  }

  const classificationNameById = new Map<string, string>(classifications.map((c) => [c.id, c.name]));
  const yearsByClassification = new Map<string, YearNode[]>();
  for (const y of years) {
    const clsId = y.classification_id;
    const allowedMonths = monthByYear.get(y.id) || [];
    if (!clsExplicitlyAllowed.has(clsId) && allowedMonths.length === 0) continue;
    const list = yearsByClassification.get(clsId) || [];
    const resolvedSiteId = clsSiteById.get(clsId) || '';
    list.push({
      id: y.id,
      classificationId: clsId,
      siteName: siteNameById.get(resolvedSiteId) || 'Site principal',
      classificationName: classificationNameById.get(clsId) || 'Classeur principal',
      classificationType: clsTypeById.get(clsId) || 'assurance',
      label: y.label,
      months: allowedMonths,
    });
    yearsByClassification.set(clsId, list);
  }

  const result: GedClassification[] = [];
  for (const cls of classifications) {
    const clsYears = yearsByClassification.get(cls.id) || [];
    if (!clsExplicitlyAllowed.has(cls.id) && clsYears.length === 0) continue;
    const resolvedSiteId = clsSiteById.get(cls.id) || '';
    result.push({
      id: cls.id,
      siteId: resolvedSiteId,
      siteName: siteNameById.get(resolvedSiteId) || 'Site principal',
      name: cls.name,
      type: cls.classification_type === 'centre' ? 'centre' : 'assurance',
      sortOrder: Number(cls.sort_order || 0),
      createdAt: cls.created_at,
      years: clsYears,
    });
  }
  return result;
}

function getScopedSites(user: UserProfile, precomputed?: GedClassification[]): GedSite[] {
  const unrestricted = user.isAdmin || user.scopeMode === 'all';
  const allowedSiteSet = new Set(user.allowedSiteIds);
  const sites = db
    .prepare('SELECT * FROM ged_sites WHERE deleted_at IS NULL ORDER BY sort_order ASC, created_at ASC, name ASC')
    .all() as any[];
  const siteIdSet = new Set<string>(sites.map((s) => s.id));
  const classifications = precomputed ?? getScopedClassifications(user);
  const bySite = new Map<string, GedClassification[]>();
  for (const cls of classifications) {
    if (!siteIdSet.has(cls.siteId)) continue;
    const list = bySite.get(cls.siteId) || [];
    list.push(cls);
    bySite.set(cls.siteId, list);
  }
  const result: GedSite[] = [];
  for (const site of sites) {
    const siteClassifications = bySite.get(site.id) || [];
    if (!unrestricted && !allowedSiteSet.has(site.id) && siteClassifications.length === 0) continue;
    result.push({
      id: site.id,
      name: site.name,
      sortOrder: Number(site.sort_order || 0),
      createdAt: site.created_at,
      classifications: siteClassifications,
    });
  }
  return result;
}

function getScopedTree(user: UserProfile): YearNode[] {
  return getScopedClassifications(user).flatMap((cls) => cls.years);
}

// Multer staging storage for documents (strict extension check; moved to hierarchical /data/uploads after validation)
const documentUpload = multer({
  defParamCharset: 'utf8',
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, TMP_UPLOADS_DIR),
    filename: (_req, file, cb) => {
      const cleanName = normalizeUploadedFilename(file.originalname || '');
      const ext = path.extname(cleanName).toLowerCase();
      cb(null, `${crypto.randomUUID()}${ext}`);
    },
  }),
  limits: { fileSize: 25 * 1024 * 1024, files: 20 },
  fileFilter: (_req, file, cb) => {
    const cleanName = normalizeUploadedFilename(file.originalname || '');
    const ext = path.extname(cleanName).toLowerCase();
    if (!ALLOWED_DOC_EXTENSIONS.has(ext)) {
      cb(new Error('Format de fichier non pris en charge. Formats acceptés : PDF, JPG, PNG, WEBP, TXT, DOC, DOCX.'));
      return;
    }
    cb(null, true);
  },
});

// Multer storage for brand assets (raster images only)
const brandUpload = multer({
  defParamCharset: 'utf8',
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, BRAND_DIR),
    filename: (_req, file, cb) => {
      const cleanName = normalizeUploadedFilename(file.originalname || '');
      const ext = path.extname(cleanName).toLowerCase();
      cb(null, `${crypto.randomUUID()}${ext}`);
    },
  }),
  limits: { fileSize: 5 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, cb) => {
    const cleanName = normalizeUploadedFilename(file.originalname || '');
    const ext = path.extname(cleanName).toLowerCase();
    if (!ALLOWED_BRAND_EXTENSIONS.has(ext)) {
      cb(new Error('Format d’image non autorisé pour le logo/favicon (PNG, JPG, WEBP, ICO uniquement).'));
      return;
    }
    cb(null, true);
  },
});

// Memory-only Multer storage for CSV catalog imports (strictly .csv, max 1 MB, never written to disk)
const ALLOWED_CSV_MIMES = new Set([
  'text/csv',
  'application/csv',
  'application/vnd.ms-excel',
  'text/plain',
  'text/x-csv',
  'application/x-csv',
  'application/octet-stream',
]);

const csvUpload = multer({
  defParamCharset: 'utf8',
  storage: multer.memoryStorage(),
  limits: { fileSize: CSV_MAX_FILE_BYTES, files: 1, fields: 5 },
  fileFilter: (_req, file, cb) => {
    const cleanName = normalizeUploadedFilename(file.originalname || '');
    const ext = path.extname(cleanName).toLowerCase();
    const mime = String(file.mimetype || '').toLowerCase().split(';')[0].trim();
    if (ext !== '.csv') {
      cb(new Error('Format non autorisé : seuls les fichiers .csv sont acceptés.'));
      return;
    }
    if (mime && !ALLOWED_CSV_MIMES.has(mime)) {
      cb(new Error('Type MIME CSV non autorisé.'));
      return;
    }
    cb(null, true);
  },
});

const SESSION_COOKIE_NAME = 'arch_session';
const SESSION_TTL_SECONDS = 5 * 60;
const SESSION_IDLE_TIMEOUT_MS = SESSION_TTL_SECONDS * 1000;
const SESSION_ABSOLUTE_MAX_MS = 12 * 60 * 60 * 1000;

function normalizeUppercaseEntityName(value: unknown): string {
  return typeof value === 'string' ? value.trim().toLocaleUpperCase('fr-FR') : '';
}

function isReservedEntityName(value: string): boolean {
  const lower = value.trim().toLowerCase();
  return lower === INTERNAL_COMPANY_NAME.toLowerCase() || lower === CENTRE_LEAF_GROUP_NAME.toLowerCase();
}

function parseCookieValue(req: Request, name: string): string {
  const raw = req.headers.cookie;
  if (!raw) return '';
  const parts = raw.split(';');
  for (const part of parts) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    if (key === name) {
      try {
        return decodeURIComponent(part.slice(idx + 1).trim());
      } catch {
        return part.slice(idx + 1).trim();
      }
    }
  }
  return '';
}

function isSecureRequest(req: Request): boolean {
  const forwardedProto = String(req.headers['x-forwarded-proto'] || '')
    .split(',')[0]
    .trim()
    .toLowerCase();
  if (req.secure || forwardedProto === 'https') return true;
  const origin = String(req.headers.origin || '').toLowerCase();
  if (origin.startsWith('https://')) return true;
  const referer = String(req.headers.referer || '').toLowerCase();
  return referer.startsWith('https://');
}

function setSessionCookie(req: Request, res: Response, token: string, maxAgeSeconds: number): void {
  const attrs = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    `Max-Age=${maxAgeSeconds}`,
  ];
  if (isSecureRequest(req)) {
    attrs.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    attrs.push('SameSite=Strict');
  }
  res.setHeader('Set-Cookie', attrs.join('; '));
}

function isValidCookieCsrf(req: Request): boolean {
  const secFetchSite = String(req.headers['sec-fetch-site'] || '').trim().toLowerCase();
  if (secFetchSite === 'cross-site') return false;

  const origin = String(req.headers.origin || '').trim();
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || '')
    .split(',')[0]
    .trim()
    .toLowerCase();

  // If Origin is present, it MUST match the application host regardless of custom headers
  if (origin) {
    if (!host) return false;
    try {
      const originHost = new URL(origin).host.toLowerCase();
      if (originHost !== host) return false;
      return true;
    } catch {
      return false;
    }
  }

  const xrw = String(req.headers['x-requested-with'] || '').trim().toLowerCase();
  return xrw === 'xmlhttprequest';
}

function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): void {
  const header = req.headers.authorization || '';
  const bearerToken = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  const cookieToken = !bearerToken ? parseCookieValue(req, SESSION_COOKIE_NAME) : '';
  const token = bearerToken || cookieToken;
  const usingCookieAuth = !bearerToken && Boolean(cookieToken);

  if (!token) {
    res.status(401).json({ error: 'Authentification requise.' });
    return;
  }

  if (usingCookieAuth && !['GET', 'HEAD', 'OPTIONS'].includes(req.method.toUpperCase())) {
    if (!isValidCookieCsrf(req)) {
      res.status(403).json({ error: 'Requête non autorisée.' });
      return;
    }
  }

  const hashedToken = hashSessionToken(token);
  let sessionRow = db
    .prepare(
      `SELECT s.token, s.expires_at, s.created_at as session_created_at, u.*
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token = ? AND u.deleted_at IS NULL`
    )
    .get(hashedToken) as any;

  let storedTokenKey = hashedToken;
  if (!sessionRow) {
    // Transparent one-time upgrade for any legacy unhashed session created before SHA-256 session storage
    const legacyRow = db
      .prepare(
        `SELECT s.token, s.expires_at, s.created_at as session_created_at, u.*
         FROM sessions s
         JOIN users u ON u.id = s.user_id
         WHERE s.token = ? AND u.deleted_at IS NULL`
      )
      .get(token) as any;
    if (legacyRow) {
      db.prepare('UPDATE sessions SET token = ? WHERE token = ?').run(hashedToken, token);
      sessionRow = legacyRow;
    }
  }

  if (!sessionRow) {
    if (usingCookieAuth) setSessionCookie(req, res, '', 0);
    res.status(401).json({ error: 'Session invalide ou expirée.' });
    return;
  }

  const nowMs = Date.now();
  const createdMs = sessionRow.session_created_at ? new Date(sessionRow.session_created_at).getTime() : nowMs;
  const isIdleExpired = new Date(sessionRow.expires_at).getTime() <= nowMs;
  const isAbsoluteExpired = Number.isFinite(createdMs) && nowMs - createdMs >= SESSION_ABSOLUTE_MAX_MS;

  if (isIdleExpired || isAbsoluteExpired) {
    db.prepare('DELETE FROM sessions WHERE token = ?').run(storedTokenKey);
    if (usingCookieAuth) setSessionCookie(req, res, '', 0);
    res.status(401).json({
      error: isAbsoluteExpired
        ? 'Durée maximale de session atteinte. Veuillez vous reconnecter.'
        : 'Session expirée après 5 minutes d’inactivité. Veuillez vous reconnecter.',
      code: 'SESSION_EXPIRED',
    });
    return;
  }
  if (!sessionRow.is_active) {
    if (usingCookieAuth) setSessionCookie(req, res, '', 0);
    res.status(403).json({ error: 'Ce compte utilisateur est désactivé.' });
    return;
  }

  // Sliding 5-minute inactivity window capped by the absolute 12-hour session ceiling
  const absoluteCutoffMs = Number.isFinite(createdMs) ? createdMs + SESSION_ABSOLUTE_MAX_MS : nowMs + SESSION_IDLE_TIMEOUT_MS;
  const nextExpiryMs = Math.min(nowMs + SESSION_IDLE_TIMEOUT_MS, absoluteCutoffMs);
  const nextExpiresAt = new Date(nextExpiryMs).toISOString();
  db.prepare('UPDATE sessions SET expires_at = ? WHERE token = ?').run(nextExpiresAt, storedTokenKey);
  if (usingCookieAuth) {
    const remainingSeconds = Math.max(1, Math.ceil((nextExpiryMs - nowMs) / 1000));
    setSessionCookie(req, res, token, Math.min(SESSION_TTL_SECONDS, remainingSeconds));
  }

  req.user = parseUserRow(sessionRow);
  req.authToken = storedTokenKey;
  next();
}

function hasSubPermission(
  user: UserProfile,
  parent: keyof UserPermissions,
  subKey: keyof UserSubPermissions
): boolean {
  if (user.isSuperAdmin || user.isAdmin) return true;
  if (!user.permissions[parent]) return false;
  if (!user.permissions.sub) return true;
  return Boolean(user.permissions.sub[subKey]);
}

function requirePermission(perm: keyof UserPermissions) {
  return (req: AuthedRequest, res: Response, next: NextFunction): void => {
    if (!req.user) {
      res.status(401).json({ error: 'Authentification requise.' });
      return;
    }
    if (req.user.isSuperAdmin || req.user.isAdmin || req.user.permissions[perm]) {
      next();
      return;
    }
    res.status(403).json({ error: 'Vous ne disposez pas des droits nécessaires pour cette action.' });
  };
}

function requireSubPermission(parent: keyof UserPermissions, subKey: keyof UserSubPermissions) {
  return (req: AuthedRequest, res: Response, next: NextFunction): void => {
    if (!req.user) {
      res.status(401).json({ error: 'Authentification requise.' });
      return;
    }
    if (hasSubPermission(req.user, parent, subKey)) {
      next();
      return;
    }
    res.status(403).json({ error: 'Vous ne disposez pas des droits nécessaires pour cette action.' });
  };
}

function requireAdmin(req: AuthedRequest, res: Response, next: NextFunction): void {
  if (!req.user?.isAdmin && !req.user?.isSuperAdmin) {
    res.status(403).json({ error: 'Accès réservé aux administrateurs.' });
    return;
  }
  next();
}

function requireSuperAdmin(req: AuthedRequest, res: Response, next: NextFunction): void {
  if (!req.user?.isSuperAdmin) {
    res.status(403).json({ error: 'Accès réservé aux super administrateurs.' });
    return;
  }
  next();
}

function requireAdminOrSub(subKey: 'adminUsers' | 'adminStructure' | 'adminDocumentTypes' | 'adminAudit') {
  return (req: AuthedRequest, res: Response, next: NextFunction): void => {
    if (!req.user) {
      res.status(401).json({ error: 'Authentification requise.' });
      return;
    }
    if (req.user.isSuperAdmin || req.user.isAdmin || hasSubPermission(req.user, 'manageAdmin', subKey)) {
      next();
      return;
    }
    res.status(403).json({ error: 'Vous ne disposez pas des droits d’administration requis pour cette action.' });
  };
}

function clampPermissionsForDelegatedAdmin(actor: UserProfile, requested: UserPermissions): UserPermissions {
  if (actor.isSuperAdmin || actor.isAdmin) return requested;
  const actorPerms = actor.permissions;
  const actorSub = actorPerms.sub;
  const reqSub = requested.sub;
  const clampedSub: Record<string, boolean> = {};
  if (reqSub && actorSub) {
    for (const key of Object.keys(reqSub) as Array<keyof UserSubPermissions>) {
      clampedSub[key] = Boolean(reqSub[key]) && Boolean(actorSub[key]);
    }
  }
  return normalizeUserPermissions({
    read: requested.read && actorPerms.read,
    uploadScan: requested.uploadScan && actorPerms.uploadScan,
    download: requested.download && actorPerms.download,
    share: requested.share && actorPerms.share,
    print: requested.print && actorPerms.print,
    moveCopy: requested.moveCopy && actorPerms.moveCopy,
    trashManage: requested.trashManage && actorPerms.trashManage,
    manageSites: requested.manageSites && actorPerms.manageSites,
    manageClassifications: requested.manageClassifications && actorPerms.manageClassifications,
    managePeriods: requested.managePeriods && actorPerms.managePeriods,
    manageEntities: requested.manageEntities && actorPerms.manageEntities,
    manageCatalog: requested.manageCatalog && actorPerms.manageCatalog,
    manageAdmin: requested.manageAdmin && actorPerms.manageAdmin,
    sub: clampedSub,
  });
}

function isPermissionsSubsetOfActor(actor: UserProfile, target: UserProfile): boolean {
  if (actor.isSuperAdmin || actor.isAdmin) return true;
  if (target.isSuperAdmin || target.isAdmin) return false;
  const topKeys: Array<keyof Omit<UserPermissions, 'sub' | 'manageStructure'>> = [
    'read',
    'uploadScan',
    'download',
    'share',
    'print',
    'moveCopy',
    'trashManage',
    'manageSites',
    'manageClassifications',
    'managePeriods',
    'manageEntities',
    'manageCatalog',
    'manageAdmin',
  ];
  for (const key of topKeys) {
    if (target.permissions[key] && !actor.permissions[key]) return false;
  }
  const actorSub = actor.permissions.sub;
  const targetSub = target.permissions.sub;
  if (targetSub && actorSub) {
    for (const key of Object.keys(targetSub) as Array<keyof UserSubPermissions>) {
      if (targetSub[key] && !actorSub[key]) return false;
    }
  }
  return true;
}

function isScopeSubsetOfActor(actor: UserProfile, target: UserProfile): boolean {
  if (actor.isSuperAdmin || actor.isAdmin || actor.scopeMode === 'all') return true;
  if (target.isSuperAdmin || target.isAdmin || target.scopeMode === 'all') return false;

  for (const siteId of target.allowedSiteIds) {
    if (!canAccessSite(actor, siteId)) return false;
  }
  for (const clsId of target.allowedClassificationIds) {
    const clsRow = db.prepare('SELECT site_id FROM ged_classifications WHERE id = ?').get(clsId) as
      | { site_id: string }
      | undefined;
    if (!canAccessClassification(actor, clsRow?.site_id, clsId)) return false;
  }
  for (const compId of target.allowedCompanyIds) {
    const compRow = db
      .prepare(
        `SELECT c.id as company_id, gc.id as classification_id, gc.site_id as site_id
         FROM companies c
         JOIN months m ON m.id = c.month_id
         JOIN years y ON y.id = m.year_id
         JOIN ged_classifications gc ON gc.id = y.classification_id
         WHERE c.id = ?`
      )
      .get(compId) as { company_id: string; classification_id: string; site_id: string } | undefined;
    if (
      !canAccessHierarchy(actor, {
        siteId: compRow?.site_id,
        classificationId: compRow?.classification_id,
        companyId: compId,
      })
    ) {
      return false;
    }
  }
  for (const subId of target.allowedSubCompanyIds) {
    const subRow = db
      .prepare(
        `SELECT sc.id as sub_company_id, c.id as company_id, gc.id as classification_id, gc.site_id as site_id
         FROM sub_companies sc
         JOIN companies c ON c.id = sc.company_id
         JOIN months m ON m.id = c.month_id
         JOIN years y ON y.id = m.year_id
         JOIN ged_classifications gc ON gc.id = y.classification_id
         WHERE sc.id = ?`
      )
      .get(subId) as
      | { sub_company_id: string; company_id: string; classification_id: string; site_id: string }
      | undefined;
    if (
      !canAccessHierarchy(actor, {
        siteId: subRow?.site_id,
        classificationId: subRow?.classification_id,
        companyId: subRow?.company_id,
        subCompanyId: subId,
      })
    ) {
      return false;
    }
  }
  return true;
}

function canManageTargetUser(actor: UserProfile, target: UserProfile): boolean {
  if (target.isSuperAdmin) return actor.isSuperAdmin;
  if (actor.isSuperAdmin || actor.isAdmin) return true;
  if (target.isAdmin) return false;
  if (target.id === actor.id) return true;
  return isPermissionsSubsetOfActor(actor, target) && isScopeSubsetOfActor(actor, target);
}

function clampScopeForDelegatedAdmin(
  actor: UserProfile,
  input: {
    allowedSiteIds: string[];
    allowedClassificationIds: string[];
    allowedCompanyIds: string[];
    allowedSubCompanyIds: string[];
  }
): {
  allowedSiteIds: string[];
  allowedClassificationIds: string[];
  allowedCompanyIds: string[];
  allowedSubCompanyIds: string[];
} {
  const allowedSiteIds = input.allowedSiteIds.filter((siteId) => canAccessSite(actor, siteId));
  const allowedClassificationIds = input.allowedClassificationIds.filter((clsId) => {
    const clsRow = db.prepare('SELECT site_id FROM ged_classifications WHERE id = ?').get(clsId) as
      | { site_id: string }
      | undefined;
    return canAccessClassification(actor, clsRow?.site_id, clsId);
  });
  const allowedCompanyIds = input.allowedCompanyIds.filter((compId) => {
    const compRow = db
      .prepare(
        `SELECT gc.id as classification_id, gc.site_id as site_id
         FROM companies c
         JOIN months m ON m.id = c.month_id
         JOIN years y ON y.id = m.year_id
         JOIN ged_classifications gc ON gc.id = y.classification_id
         WHERE c.id = ?`
      )
      .get(compId) as { classification_id: string; site_id: string } | undefined;
    return canAccessHierarchy(actor, {
      siteId: compRow?.site_id,
      classificationId: compRow?.classification_id,
      companyId: compId,
    });
  });
  const allowedSubCompanyIds = input.allowedSubCompanyIds.filter((subId) => {
    const subRow = db
      .prepare(
        `SELECT c.id as company_id, gc.id as classification_id, gc.site_id as site_id
         FROM sub_companies sc
         JOIN companies c ON c.id = sc.company_id
         JOIN months m ON m.id = c.month_id
         JOIN years y ON y.id = m.year_id
         JOIN ged_classifications gc ON gc.id = y.classification_id
         WHERE sc.id = ?`
      )
      .get(subId) as { company_id: string; classification_id: string; site_id: string } | undefined;
    return canAccessHierarchy(actor, {
      siteId: subRow?.site_id,
      classificationId: subRow?.classification_id,
      companyId: subRow?.company_id,
      subCompanyId: subId,
    });
  });

  if (
    allowedSiteIds.length === 0 &&
    allowedClassificationIds.length === 0 &&
    allowedCompanyIds.length === 0 &&
    allowedSubCompanyIds.length === 0
  ) {
    return {
      allowedSiteIds: [...actor.allowedSiteIds],
      allowedClassificationIds: [...actor.allowedClassificationIds],
      allowedCompanyIds: [...actor.allowedCompanyIds],
      allowedSubCompanyIds: [...actor.allowedSubCompanyIds],
    };
  }
  return { allowedSiteIds, allowedClassificationIds, allowedCompanyIds, allowedSubCompanyIds };
}

async function startServer() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  // Baseline security response headers (no X-Frame-Options because preview runs inside AI Studio iframe)
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader('X-DNS-Prefetch-Control', 'off');
    res.setHeader('Permissions-Policy', 'geolocation=(), microphone=(), payment=(), camera=(self), usb=(self)');
    if (isSecureRequest(req)) {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }
    if (req.path.startsWith('/api/')) {
      res.setHeader('Cache-Control', 'private, no-store');
      res.setHeader('Pragma', 'no-cache');
    }
    next();
  });

  app.use(express.json({ limit: '5mb' }));

  // Bounded sliding-window login rate limiter (brute-force protection)
  const LOGIN_WINDOW_MS = 15 * 60 * 1000;
  const LOGIN_MAX_PER_KEY = 10;
  const LOGIN_MAX_PER_IP = 30;
  const LOGIN_MAX_TRACKED = 5000;
  const loginFailuresByKey = new Map<string, { count: number; resetAt: number }>();
  const loginFailuresByIp = new Map<string, { count: number; resetAt: number }>();

  // Bounded sliding-window rate limiter for unauthenticated public share endpoints
  const SHARE_PUBLIC_WINDOW_MS = 5 * 60 * 1000;
  const SHARE_PUBLIC_MAX_PER_IP = 60;
  const sharePublicHitsByIp = new Map<string, { count: number; resetAt: number }>();

  const pruneLoginMap = (map: Map<string, { count: number; resetAt: number }>, now: number) => {
    if (map.size < LOGIN_MAX_TRACKED) return;
    for (const [k, v] of map) {
      if (v.resetAt <= now) map.delete(k);
    }
    if (map.size >= LOGIN_MAX_TRACKED) {
      const oldestKey = map.keys().next().value;
      if (oldestKey !== undefined) map.delete(oldestKey);
    }
  };

  const getLoginFailureCount = (map: Map<string, { count: number; resetAt: number }>, key: string, now: number) => {
    const entry = map.get(key);
    if (!entry) return 0;
    if (entry.resetAt <= now) {
      map.delete(key);
      return 0;
    }
    return entry.count;
  };

  const recordLoginFailure = (map: Map<string, { count: number; resetAt: number }>, key: string, now: number) => {
    pruneLoginMap(map, now);
    const entry = map.get(key);
    if (!entry || entry.resetAt <= now) {
      map.set(key, { count: 1, resetAt: now + LOGIN_WINDOW_MS });
    } else {
      entry.count += 1;
    }
  };

  const checkPublicShareRateLimit = (req: Request, res: Response): boolean => {
    const nowMs = Date.now();
    const clientIp = String(req.ip || req.socket.remoteAddress || 'unknown').slice(0, 64);
    pruneLoginMap(sharePublicHitsByIp, nowMs);
    const entry = sharePublicHitsByIp.get(clientIp);
    if (!entry || entry.resetAt <= nowMs) {
      sharePublicHitsByIp.set(clientIp, { count: 1, resetAt: nowMs + SHARE_PUBLIC_WINDOW_MS });
      return true;
    }
    if (entry.count >= SHARE_PUBLIC_MAX_PER_IP) {
      res.status(429).json({ error: 'Trop de requêtes sur les liens de partage. Veuillez patienter quelques minutes.' });
      return false;
    }
    entry.count += 1;
    return true;
  };

  // Public white-label configuration (strips internal document counts for unauthenticated callers)
  app.get('/api/brand/public', (_req, res) => {
    res.json({
      brand: getBrandSettings(),
      documentTypes: getDocumentTypes().map((t) => ({ ...t, documentCount: 0 })),
    });
  });

  // Public brand logo / favicon asset serving (confined to BRAND_DIR)
  app.get('/api/brand/asset/:filename', (req, res) => {
    const filePath = resolveConfinedPath(BRAND_DIR, req.params.filename);
    if (!filePath || !fs.existsSync(filePath)) {
      res.status(404).json({ error: 'Ressource introuvable.' });
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    if (!ALLOWED_BRAND_EXTENSIONS.has(ext)) {
      res.status(400).json({ error: 'Format non autorisé.' });
      return;
    }
    res.setHeader('Content-Type', getSafeContentType(ext, 'image/png'));
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "sandbox; default-src 'none'");
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.removeHeader('Pragma');
    res.sendFile(filePath);
  });

  // Authentication
  app.post('/api/auth/login', (req, res) => {
    const username = typeof req.body?.username === 'string' ? req.body.username.trim().slice(0, 120) : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';

    if (!username || !password) {
      res.status(400).json({ error: 'Veuillez renseigner votre identifiant et votre mot de passe.' });
      return;
    }
    if (password.length > MAX_PASSWORD_LENGTH) {
      res.status(400).json({ error: 'Identifiant ou mot de passe invalide.' });
      return;
    }

    const nowMs = Date.now();
    const clientIp = String(req.ip || req.socket.remoteAddress || 'unknown').slice(0, 64);
    const attemptKey = `${clientIp}::${username.toLowerCase()}`;
    if (
      getLoginFailureCount(loginFailuresByKey, attemptKey, nowMs) >= LOGIN_MAX_PER_KEY ||
      getLoginFailureCount(loginFailuresByIp, clientIp, nowMs) >= LOGIN_MAX_PER_IP
    ) {
      res.status(429).json({
        error: 'Trop de tentatives de connexion échouées. Veuillez réessayer dans 15 minutes.',
      });
      return;
    }

    const row = db
      .prepare('SELECT * FROM users WHERE lower(username) = lower(?) AND deleted_at IS NULL')
      .get(username) as any;
    const passwordValid = row
      ? verifyPassword(password, row.password_hash)
      : (verifyPassword(password, DUMMY_PASSWORD_HASH), false);
    if (!row || !passwordValid) {
      recordLoginFailure(loginFailuresByKey, attemptKey, nowMs);
      recordLoginFailure(loginFailuresByIp, clientIp, nowMs);
      res.status(401).json({ error: 'Identifiant ou mot de passe incorrect.' });
      return;
    }
    if (!row.is_active) {
      res.status(403).json({ error: 'Votre compte est désactivé. Contactez un administrateur.' });
      return;
    }

    loginFailuresByKey.delete(attemptKey);

    // Purge expired sessions
    db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(new Date().toISOString());

    const token = crypto.randomBytes(32).toString('hex');
    const hashedToken = hashSessionToken(token);
    const now = new Date();
    const expiresAt = new Date(now.getTime() + SESSION_IDLE_TIMEOUT_MS).toISOString();
    db.prepare('INSERT INTO sessions (token, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)').run(
      hashedToken,
      row.id,
      expiresAt,
      now.toISOString()
    );

    recordAuditLog({
      userId: row.id,
      username: row.username,
      userFullName: row.full_name,
      action: 'auth.login',
      actionLabel: 'Connexion',
      category: 'auth',
      targetType: 'session',
      targetLabel: row.full_name,
      details: `Rôle : ${row.role_label}`,
    });

    setSessionCookie(req, res, token, SESSION_TTL_SECONDS);

    res.json({
      token,
      user: parseUserRow(row),
      brand: getBrandSettings(),
      documentTypes: getDocumentTypes(),
    });
  });

  app.post('/api/auth/logout', requireAuth, (req: AuthedRequest, res) => {
    if (req.authToken) {
      db.prepare('DELETE FROM sessions WHERE token = ?').run(req.authToken);
    }
    setSessionCookie(req, res, '', 0);
    if (req.user) {
      recordAuditLog({
        userId: req.user.id,
        username: req.user.username,
        userFullName: req.user.fullName,
        action: 'auth.logout',
        actionLabel: 'Déconnexion',
        category: 'auth',
        targetType: 'session',
        targetLabel: req.user.fullName,
      });
    }
    res.json({ ok: true });
  });

  app.get('/api/auth/me', requireAuth, (req: AuthedRequest, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    res.json({
      user: req.user,
      brand: getBrandSettings(),
      documentTypes: getDocumentTypes(),
    });
  });

  app.post('/api/auth/ping', requireAuth, (_req: AuthedRequest, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    res.json({ ok: true });
  });

  app.put('/api/auth/palette', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const reset = req.body?.reset === true;

    if (reset) {
      db.prepare('UPDATE users SET preferred_primary_color = NULL, preferred_secondary_color = NULL WHERE id = ?').run(
        user.id
      );
      if (user.isSuperAdmin) {
        db.prepare('UPDATE brand_settings SET primary_color = ?, secondary_color = ? WHERE id = 1').run(
          '#16428B',
          '#101216'
        );
      }
    } else {
      const primaryColor = typeof req.body?.primaryColor === 'string' ? req.body.primaryColor.trim() : '';
      const secondaryColor = typeof req.body?.secondaryColor === 'string' ? req.body.secondaryColor.trim() : '';
      if (!isValidHexColor(primaryColor) || !isValidHexColor(secondaryColor)) {
        res.status(400).json({ error: 'Couleurs hexadécimales invalides (format #RRGGBB requis).' });
        return;
      }

      db.prepare('UPDATE users SET preferred_primary_color = ?, preferred_secondary_color = ? WHERE id = ?').run(
        primaryColor,
        secondaryColor,
        user.id
      );
      if (user.isSuperAdmin) {
        db.prepare('UPDATE brand_settings SET primary_color = ?, secondary_color = ? WHERE id = 1').run(
          primaryColor,
          secondaryColor
        );
      }
    }

    const updatedRow = db.prepare('SELECT * FROM users WHERE id = ?').get(user.id) as any;
    recordAuditLog({
      userId: user.id,
      username: user.username,
      userFullName: user.fullName,
      action: 'auth.palette_update',
      actionLabel: reset ? 'Réinitialisation palette de couleurs' : 'Personnalisation palette de couleurs',
      category: user.isSuperAdmin ? 'admin' : 'auth',
      targetType: 'user',
      targetId: user.id,
      targetLabel: user.fullName,
    });

    res.json({
      user: updatedRow ? parseUserRow(updatedRow) : user,
      brand: getBrandSettings(),
    });
  });

  function listAccessibleTrashItems(user: UserProfile): TrashItem[] {
    const items: TrashItem[] = [];

    // 1. Soft-deleted Sites
    const siteRows = db
      .prepare('SELECT * FROM ged_sites WHERE deleted_at IS NOT NULL ORDER BY deleted_at DESC')
      .all() as any[];
    for (const s of siteRows) {
      if (!canAccessSite(user, s.id)) continue;
      const clsCount =
        (
          db
            .prepare('SELECT COUNT(*) as c FROM ged_classifications WHERE site_id = ? AND deleted_at IS NULL')
            .get(s.id) as any
        )?.c ?? 0;
      const docCount =
        (
          db
            .prepare(
              `SELECT COUNT(*) as c
               FROM documents d
               JOIN sub_companies sc ON sc.id = d.sub_company_id
               JOIN companies c ON c.id = sc.company_id
               JOIN months m ON m.id = c.month_id
               JOIN years y ON y.id = m.year_id
               JOIN ged_classifications gc ON gc.id = y.classification_id
               WHERE gc.site_id = ?
                 AND d.deleted_at IS NULL
                 AND sc.deleted_at IS NULL
                 AND c.deleted_at IS NULL
                 AND m.deleted_at IS NULL
                 AND y.deleted_at IS NULL
                 AND gc.deleted_at IS NULL`
            )
            .get(s.id) as any
        )?.c ?? 0;
      items.push({
        key: `site:${s.id}`,
        kind: 'site',
        id: s.id,
        title: s.name,
        subtitle: 'Site',
        originPath: 'Racine',
        summary: `${clsCount} classeur${clsCount > 1 ? 's' : ''} · ${docCount} document${docCount > 1 ? 's' : ''}`,
        deletedAt: s.deleted_at,
        deletedByName: s.deleted_by_name || null,
      });
    }

    // 2. Soft-deleted Classifications (only when parent Site is active)
    const clsRows = db
      .prepare(
        `SELECT gc.*, gs.name as site_name
         FROM ged_classifications gc
         JOIN ged_sites gs ON gs.id = gc.site_id
         WHERE gc.deleted_at IS NOT NULL AND gs.deleted_at IS NULL
         ORDER BY gc.deleted_at DESC`
      )
      .all() as any[];
    for (const cls of clsRows) {
      if (!canAccessClassification(user, cls.site_id, cls.id)) continue;
      const yearCount =
        (db.prepare('SELECT COUNT(*) as c FROM years WHERE classification_id = ? AND deleted_at IS NULL').get(cls.id) as any)
          ?.c ?? 0;
      const docCount =
        (
          db
            .prepare(
              `SELECT COUNT(*) as c
               FROM documents d
               JOIN sub_companies sc ON sc.id = d.sub_company_id
               JOIN companies c ON c.id = sc.company_id
               JOIN months m ON m.id = c.month_id
               JOIN years y ON y.id = m.year_id
               WHERE y.classification_id = ?
                 AND d.deleted_at IS NULL
                 AND sc.deleted_at IS NULL
                 AND c.deleted_at IS NULL
                 AND m.deleted_at IS NULL
                 AND y.deleted_at IS NULL`
            )
            .get(cls.id) as any
        )?.c ?? 0;
      items.push({
        key: `classification:${cls.id}`,
        kind: 'classification',
        id: cls.id,
        title: cls.name,
        subtitle: cls.classification_type === 'centre' ? 'Classeur (Centre)' : 'Classeur (Assurance)',
        originPath: cls.site_name,
        summary: `${yearCount} année${yearCount > 1 ? 's' : ''} · ${docCount} document${docCount > 1 ? 's' : ''}`,
        deletedAt: cls.deleted_at,
        deletedByName: cls.deleted_by_name || null,
      });
    }

    // 3. Soft-deleted Years (when parent Classification & Site are active)
    const yearRows = db
      .prepare(
        `SELECT y.*, gc.site_id, gc.name as classification_name, gs.name as site_name
         FROM years y
         JOIN ged_classifications gc ON gc.id = y.classification_id
         JOIN ged_sites gs ON gs.id = gc.site_id
         WHERE y.deleted_at IS NOT NULL AND gc.deleted_at IS NULL AND gs.deleted_at IS NULL
         ORDER BY y.deleted_at DESC`
      )
      .all() as any[];
    for (const y of yearRows) {
      if (!canAccessClassification(user, y.site_id, y.classification_id)) continue;
      const monthCount =
        (db.prepare('SELECT COUNT(*) as c FROM months WHERE year_id = ? AND deleted_at IS NULL').get(y.id) as any)?.c ?? 0;
      const docCount =
        (
          db
            .prepare(
              `SELECT COUNT(*) as c
               FROM documents d
               JOIN sub_companies sc ON sc.id = d.sub_company_id
               JOIN companies c ON c.id = sc.company_id
               JOIN months m ON m.id = c.month_id
               WHERE m.year_id = ?
                 AND d.deleted_at IS NULL
                 AND sc.deleted_at IS NULL
                 AND c.deleted_at IS NULL
                 AND m.deleted_at IS NULL`
            )
            .get(y.id) as any
        )?.c ?? 0;
      items.push({
        key: `year:${y.id}`,
        kind: 'year',
        id: y.id,
        title: y.label,
        subtitle: 'Année',
        originPath: `${y.site_name} / ${y.classification_name}`,
        summary: `${monthCount} mois · ${docCount} document${docCount > 1 ? 's' : ''}`,
        deletedAt: y.deleted_at,
        deletedByName: y.deleted_by_name || null,
      });
    }

    // 4. Soft-deleted Months (when parent Year, Classification & Site are active)
    const monthRows = db
      .prepare(
        `SELECT m.*, y.label as year_label, y.classification_id, gc.site_id, gc.name as classification_name, gs.name as site_name
         FROM months m
         JOIN years y ON y.id = m.year_id
         JOIN ged_classifications gc ON gc.id = y.classification_id
         JOIN ged_sites gs ON gs.id = gc.site_id
         WHERE m.deleted_at IS NOT NULL AND y.deleted_at IS NULL AND gc.deleted_at IS NULL AND gs.deleted_at IS NULL
         ORDER BY m.deleted_at DESC`
      )
      .all() as any[];
    for (const m of monthRows) {
      if (!canAccessClassification(user, m.site_id, m.classification_id)) continue;
      const docCount =
        (
          db
            .prepare(
              `SELECT COUNT(*) as c
               FROM documents d
               JOIN sub_companies sc ON sc.id = d.sub_company_id
               JOIN companies c ON c.id = sc.company_id
               WHERE c.month_id = ?
                 AND d.deleted_at IS NULL
                 AND sc.deleted_at IS NULL
                 AND c.deleted_at IS NULL`
            )
            .get(m.id) as any
        )?.c ?? 0;
      items.push({
        key: `month:${m.id}`,
        kind: 'month',
        id: m.id,
        title: m.label,
        subtitle: 'Mois',
        originPath: `${m.site_name} / ${m.classification_name} / ${m.year_label}`,
        summary: `${docCount} document${docCount > 1 ? 's' : ''}`,
        deletedAt: m.deleted_at,
        deletedByName: m.deleted_by_name || null,
      });
    }

    // 5. Soft-deleted Companies (Assurances)
    const compRows = db
      .prepare(
        `SELECT c.*, m.label as month_label, y.label as year_label, y.classification_id,
                gc.site_id, gc.name as classification_name, gs.name as site_name
         FROM companies c
         JOIN months m ON m.id = c.month_id
         JOIN years y ON y.id = m.year_id
         JOIN ged_classifications gc ON gc.id = y.classification_id
         JOIN ged_sites gs ON gs.id = gc.site_id
         WHERE c.deleted_at IS NOT NULL
           AND m.deleted_at IS NULL
           AND y.deleted_at IS NULL
           AND gc.deleted_at IS NULL
           AND gs.deleted_at IS NULL
         ORDER BY c.deleted_at DESC`
      )
      .all() as any[];
    for (const c of compRows) {
      if (c.name === INTERNAL_COMPANY_NAME) continue;
      if (
        !canAccessHierarchy(user, {
          siteId: c.site_id,
          classificationId: c.classification_id,
          companyId: c.id,
        })
      ) {
        continue;
      }
      const subCount =
        (db.prepare('SELECT COUNT(*) as c FROM sub_companies WHERE company_id = ? AND deleted_at IS NULL').get(c.id) as any)
          ?.c ?? 0;
      const docCount =
        (
          db
            .prepare(
              `SELECT COUNT(*) as c
               FROM documents d
               JOIN sub_companies sc ON sc.id = d.sub_company_id
               WHERE sc.company_id = ? AND d.deleted_at IS NULL AND sc.deleted_at IS NULL`
            )
            .get(c.id) as any
        )?.c ?? 0;
      items.push({
        key: `company:${c.id}`,
        kind: 'company',
        id: c.id,
        title: c.name,
        subtitle: 'Assurance',
        originPath: `${c.site_name} / ${c.classification_name} / ${c.year_label} / ${c.month_label}`,
        summary: `${subCount} groupe${subCount > 1 ? 's' : ''} · ${docCount} document${docCount > 1 ? 's' : ''}`,
        deletedAt: c.deleted_at,
        deletedByName: c.deleted_by_name || null,
      });
    }

    // 6. Soft-deleted Sub-companies (Groupes / Centres)
    const subRows = db
      .prepare(
        `SELECT sc.*, c.name as company_name, m.label as month_label, y.label as year_label,
                y.classification_id, gc.site_id, gc.name as classification_name,
                gc.classification_type, gs.name as site_name
         FROM sub_companies sc
         JOIN companies c ON c.id = sc.company_id
         JOIN months m ON m.id = c.month_id
         JOIN years y ON y.id = m.year_id
         JOIN ged_classifications gc ON gc.id = y.classification_id
         JOIN ged_sites gs ON gs.id = gc.site_id
         WHERE sc.deleted_at IS NOT NULL
           AND c.deleted_at IS NULL
           AND m.deleted_at IS NULL
           AND y.deleted_at IS NULL
           AND gc.deleted_at IS NULL
           AND gs.deleted_at IS NULL
         ORDER BY sc.deleted_at DESC`
      )
      .all() as any[];
    for (const sc of subRows) {
      if (sc.name === CENTRE_LEAF_GROUP_NAME) continue;
      if (
        !canAccessHierarchy(user, {
          siteId: sc.site_id,
          classificationId: sc.classification_id,
          companyId: sc.company_id,
          subCompanyId: sc.id,
        })
      ) {
        continue;
      }
      const isCentreCls = sc.classification_type === 'centre' || sc.company_name === INTERNAL_COMPANY_NAME;
      const originParts = [sc.site_name, sc.classification_name, sc.year_label, sc.month_label];
      if (!isCentreCls) originParts.push(sc.company_name);
      const docCount =
        (db.prepare('SELECT COUNT(*) as c FROM documents WHERE sub_company_id = ? AND deleted_at IS NULL').get(sc.id) as any)
          ?.c ?? 0;
      items.push({
        key: `sub_company:${sc.id}`,
        kind: 'sub_company',
        id: sc.id,
        title: sc.name,
        subtitle: isCentreCls ? 'Centre' : 'Groupe',
        originPath: originParts.filter(Boolean).join(' / '),
        summary: `${docCount} document${docCount > 1 ? 's' : ''}`,
        deletedAt: sc.deleted_at,
        deletedByName: sc.deleted_by_name || null,
      });
    }

    // 7. Soft-deleted Documents (whose ancestors are active)
    const docParams: unknown[] = [];
    const docScopeClause = buildDocumentScopeClause(user, docParams);
    if (docScopeClause !== 'EMPTY') {
      const docConditions = ['d.deleted_at IS NOT NULL', ACTIVE_HIERARCHY_WHERE];
      if (docScopeClause) docConditions.push(docScopeClause);
      const docRows = db
        .prepare(`${DOC_SELECT_JOIN} WHERE ${docConditions.join(' AND ')} ORDER BY d.deleted_at DESC`)
        .all(...docParams) as any[];
      for (const r of docRows) {
        const doc = mapDocumentRow(r);
        const isCentreDoc = r.classification_type === 'centre' || r.company_name === INTERNAL_COMPANY_NAME;
        const originParts = [r.site_name, r.classification_name, r.year_label, r.month_label];
        if (!isCentreDoc) originParts.push(r.company_name);
        originParts.push(r.sub_company_name);
        items.push({
          key: `document:${doc.id}`,
          kind: 'document',
          id: doc.id,
          title: doc.title,
          subtitle: doc.documentTypeLabel,
          color: doc.documentTypeColor,
          originPath: originParts.filter(Boolean).join(' / '),
          deletedAt: doc.deletedAt || r.deleted_at,
          deletedByName: doc.deletedByName,
          document: doc,
        });
      }
    }

    // 8. Soft-deleted Users (strictly bounded by caller's role level & delegated scope)
    if (user.isSuperAdmin || user.isAdmin || hasSubPermission(user, 'manageAdmin', 'adminUsers')) {
      const userRows = db
        .prepare('SELECT * FROM users WHERE deleted_at IS NOT NULL ORDER BY deleted_at DESC')
        .all() as any[];
      for (const u of userRows) {
        const parsedTarget = parseUserRow(u);
        if (!canManageTargetUser(user, parsedTarget)) continue;
        items.push({
          key: `user:${u.id}`,
          kind: 'user',
          id: u.id,
          title: `${u.full_name} (@${u.username})`,
          subtitle: u.is_super_admin ? 'Super Administrateur' : u.role_label || 'Utilisateur',
          originPath: u.is_super_admin ? 'Super Administration / Super Admins' : 'Administration / Utilisateurs',
          deletedAt: u.deleted_at,
          deletedByName: u.deleted_by_name || null,
        });
      }
    }

    // 9. Soft-deleted Document Types
    if (user.isSuperAdmin || user.isAdmin || hasSubPermission(user, 'manageAdmin', 'adminDocumentTypes')) {
      const typeRows = db
        .prepare('SELECT * FROM document_types WHERE deleted_at IS NOT NULL ORDER BY deleted_at DESC')
        .all() as any[];
      for (const dt of typeRows) {
        const refCount =
          (db.prepare('SELECT COUNT(*) as c FROM documents WHERE document_type_id = ?').get(dt.id) as any)?.c ?? 0;
        items.push({
          key: `document_type:${dt.id}`,
          kind: 'document_type',
          id: dt.id,
          title: dt.label,
          subtitle: 'Catégorie de document',
          color: dt.color,
          originPath: 'Administration / Catégories',
          summary: refCount > 0 ? `${refCount} document${refCount > 1 ? 's' : ''} en corbeille` : undefined,
          deletedAt: dt.deleted_at,
          deletedByName: dt.deleted_by_name || null,
        });
      }
    }

    // 10. Soft-deleted Assurances & Centres catalog entries (requires explicit catalog permission or admin)
    if (
      user.isAdmin ||
      hasSubPermission(user, 'manageCatalog', 'catalogDelete') ||
      hasSubPermission(user, 'manageCatalog', 'catalogManage')
    ) {
      const catRows = db
        .prepare('SELECT * FROM entity_catalog WHERE deleted_at IS NOT NULL ORDER BY deleted_at DESC')
        .all() as any[];
      for (const ce of catRows) {
        items.push({
          key: `catalog_entity:${ce.id}`,
          kind: 'catalog_entity',
          id: ce.id,
          title: ce.name,
          subtitle: ce.entity_type === 'centre' ? 'Centre (Référentiel)' : 'Assurance (Référentiel)',
          originPath: ce.entity_type === 'centre' ? 'Référentiel / Centres' : 'Référentiel / Assurances',
          summary: ce.notes || undefined,
          deletedAt: ce.deleted_at,
          deletedByName: ce.deleted_by_name || null,
        });
      }

      const catGroupRows = db
        .prepare(
          `SELECT g.*, c.name as assurance_name
           FROM entity_catalog_groups g
           JOIN entity_catalog c ON c.id = g.catalog_entity_id
           WHERE g.deleted_at IS NOT NULL
           ORDER BY g.deleted_at DESC`
        )
        .all() as any[];
      for (const cg of catGroupRows) {
        items.push({
          key: `catalog_group:${cg.id}`,
          kind: 'catalog_group',
          id: cg.id,
          title: cg.name,
          subtitle: 'Groupe d’assurance (Référentiel)',
          originPath: `Référentiel / Assurances / ${cg.assurance_name}`,
          summary: cg.notes || undefined,
          deletedAt: cg.deleted_at,
          deletedByName: cg.deleted_by_name || null,
        });
      }
    }

    items.sort((a, b) => new Date(b.deletedAt).getTime() - new Date(a.deletedAt).getTime());
    return items;
  }

  // Dashboard statistics (scoped to user's permitted companies/sub-companies)
  app.get('/api/dashboard', requireAuth, (req: AuthedRequest, res) => {
    purgeExpiredTrashDocuments();
    const user = req.user!;
    const types = getDocumentTypes();
    const byTypeMap = new Map<string, { typeId: string; label: string; color: string; count: number; sizeBytes: number }>();
    for (const t of types) {
      byTypeMap.set(t.id, { typeId: t.id, label: t.label, color: t.color, count: 0, sizeBytes: 0 });
    }
    const formatCounts: Record<DocumentFormat, number> = { pdf: 0, image: 0, text: 0 };

    const classifications = getScopedClassifications(user);
    const scopedSites = getScopedSites(user, classifications);
    const bySiteMap = new Map<string, { siteId: string; name: string; count: number; sizeBytes: number }>();
    for (const s of scopedSites) {
      bySiteMap.set(s.id, { siteId: s.id, name: s.name, count: 0, sizeBytes: 0 });
    }
    const fallbackSiteId = scopedSites[0]?.id || 'site_default';

    const subCompanySet = new Set<string>();
    for (const cls of classifications) {
      for (const y of cls.years) {
        for (const m of y.months) {
          for (const c of m.companies) {
            for (const sc of c.subCompanies) {
              subCompanySet.add(sc.id);
            }
          }
        }
      }
    }

    const totalTrashCount = listAccessibleTrashItems(user).length;
    const scopeParams: unknown[] = [];
    const scopeClause = buildDocumentScopeClause(user, scopeParams);
    if (scopeClause === 'EMPTY') {
      res.json({
        totalDocuments: 0,
        totalSizeBytes: 0,
        totalCompanies: classifications.length,
        totalSubCompanies: subCompanySet.size,
        trashCount: totalTrashCount,
        byType: Array.from(byTypeMap.values()),
        byFormat: [
          { format: 'pdf', count: 0 },
          { format: 'image', count: 0 },
          { format: 'text', count: 0 },
        ],
        bySite: Array.from(bySiteMap.values()),
        recentDocuments: [],
      });
      return;
    }

    const baseJoin = `
      FROM documents d
      JOIN sub_companies sc ON sc.id = d.sub_company_id
      JOIN companies c ON c.id = sc.company_id
      JOIN months m ON m.id = c.month_id
      JOIN years y ON y.id = m.year_id
      JOIN ged_classifications gc ON gc.id = y.classification_id
      JOIN ged_sites gs ON gs.id = gc.site_id
    `;
    const activeWhere = scopeClause
      ? `WHERE d.deleted_at IS NULL AND ${ACTIVE_HIERARCHY_WHERE} AND ${scopeClause}`
      : `WHERE d.deleted_at IS NULL AND ${ACTIVE_HIERARCHY_WHERE}`;

    const totalsRow = db
      .prepare(`SELECT COUNT(*) as totalDocuments, COALESCE(SUM(d.size_bytes), 0) as totalSizeBytes ${baseJoin} ${activeWhere}`)
      .get(...scopeParams) as { totalDocuments: number; totalSizeBytes: number } | undefined;

    const typeRows = db
      .prepare(
        `SELECT d.document_type_id as typeId, COUNT(*) as count, COALESCE(SUM(d.size_bytes), 0) as sizeBytes
         ${baseJoin} ${activeWhere}
         GROUP BY d.document_type_id`
      )
      .all(...scopeParams) as Array<{ typeId: string; count: number; sizeBytes: number }>;

    for (const tr of typeRows) {
      const bucket = byTypeMap.get(tr.typeId);
      if (bucket) {
        bucket.count = Number(tr.count || 0);
        bucket.sizeBytes = Number(tr.sizeBytes || 0);
      }
    }

    const siteRows = db
      .prepare(
        `SELECT gc.site_id as siteId, COUNT(*) as count, COALESCE(SUM(d.size_bytes), 0) as sizeBytes
         ${baseJoin} ${activeWhere}
         GROUP BY gc.site_id`
      )
      .all(...scopeParams) as Array<{ siteId: string | null; count: number; sizeBytes: number }>;

    for (const sr of siteRows) {
      const targetId = sr.siteId && bySiteMap.has(sr.siteId) ? sr.siteId : fallbackSiteId;
      const bucket = bySiteMap.get(targetId);
      if (bucket) {
        bucket.count += Number(sr.count || 0);
        bucket.sizeBytes += Number(sr.sizeBytes || 0);
      }
    }

    const formatRows = db
      .prepare(`SELECT d.format as format, COUNT(*) as count ${baseJoin} ${activeWhere} GROUP BY d.format`)
      .all(...scopeParams) as Array<{ format: DocumentFormat; count: number }>;

    for (const fr of formatRows) {
      if (fr.format in formatCounts) {
        formatCounts[fr.format] = Number(fr.count || 0);
      }
    }

    const recentRows = db
      .prepare(`${DOC_SELECT_JOIN} ${activeWhere} ORDER BY d.created_at DESC LIMIT 8`)
      .all(...scopeParams) as any[];

    res.json({
      totalDocuments: Number(totalsRow?.totalDocuments || 0),
      totalSizeBytes: Number(totalsRow?.totalSizeBytes || 0),
      totalCompanies: classifications.length,
      totalSubCompanies: subCompanySet.size,
      trashCount: totalTrashCount,
      byType: Array.from(byTypeMap.values()),
      byFormat: [
        { format: 'pdf', count: formatCounts.pdf },
        { format: 'image', count: formatCounts.image },
        { format: 'text', count: formatCounts.text },
      ],
      bySite: Array.from(bySiteMap.values()),
      recentDocuments: recentRows.map(mapDocumentRow),
    });
  });

  // Strict Folder Tree, Sites & Classeurs
  app.get('/api/tree', requireAuth, (req: AuthedRequest, res) => {
    purgeExpiredTrashDocuments();
    const classifications = getScopedClassifications(req.user!);
    const sites = getScopedSites(req.user!, classifications);
    res.json({
      sites,
      classifications,
      tree: classifications.flatMap((c) => c.years),
    });
  });

  // Export complete accessible folder hierarchy and active documents as a streamed ZIP archive
  app.get('/api/export/zip', requireAuth, async (req: AuthedRequest, res) => {
    const user = req.user!;
    if (
      !user.isAdmin &&
      (!hasSubPermission(user, 'download', 'exportZip') || !hasSubPermission(user, 'read', 'readBrowse'))
    ) {
      res.status(403).json({ error: 'Vous n’avez pas l’autorisation d’exporter l’arborescence et les documents.' });
      return;
    }

    purgeExpiredTrashDocuments();
    const classifications = getScopedClassifications(user);

    const scopeParams: unknown[] = [];
    const scopeClause = buildDocumentScopeClause(user, scopeParams);
    const activeDocRows =
      scopeClause === 'EMPTY'
        ? []
        : (db
            .prepare(
              `SELECT d.id, d.sub_company_id, c.month_id AS month_id, d.title, d.original_filename, d.stored_filename
               FROM documents d
               JOIN sub_companies sc ON sc.id = d.sub_company_id
               JOIN companies c ON c.id = sc.company_id
               JOIN months m ON m.id = c.month_id
               JOIN years y ON y.id = m.year_id
               JOIN ged_classifications gc ON gc.id = y.classification_id
               JOIN ged_sites gs ON gs.id = gc.site_id
               WHERE d.deleted_at IS NULL AND ${ACTIVE_HIERARCHY_WHERE}${scopeClause ? ` AND ${scopeClause}` : ''}
               ORDER BY d.created_at ASC`
            )
            .all(...scopeParams) as Array<{
            id: string;
            sub_company_id: string;
            month_id: string;
            title: string;
            original_filename: string;
            stored_filename: string;
          }>);

    const docsBySubCompany = new Map<string, typeof activeDocRows>();
    for (const row of activeDocRows) {
      const list = docsBySubCompany.get(row.sub_company_id) || [];
      list.push(row);
      docsBySubCompany.set(row.sub_company_id, list);
    }

    const brand = getBrandSettings();
    const now = new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    const stamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}_${pad(now.getHours())}h${pad(now.getMinutes())}`;
    const appSlug = sanitizeFsSegment(brand.appName || 'Arch', 'Arch').replace(/\s+/g, '_');
    const zipFilename = sanitizeDownloadFilename(`arborescence_${appSlug}_${stamp}.zip`);

    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('Content-Disposition', `attachment; filename="${zipFilename}"`);

    const zipfile = new yazl.ZipFile();
    zipfile.outputStream.on('error', (err: Error) => {
      console.error('ZIP export stream error:', err);
      if (!res.headersSent) {
        res.status(500).json({ error: 'Erreur lors de la création de l’archive ZIP.' });
      } else {
        res.end();
      }
    });
    res.on('close', () => {
      if (!res.writableEnded) {
        zipfile.outputStream.unpipe(res);
        if (typeof (zipfile.outputStream as any).destroy === 'function') {
          (zipfile.outputStream as any).destroy();
        }
      }
    });

    zipfile.outputStream.pipe(res);

    const addedDirs = new Set<string>();
    const usedFileEntriesLower = new Set<string>();
    let folderCount = 0;
    let fileCount = 0;

    const ensureZipDir = (segments: string[]) => {
      const safeSegments = segments.map((s) => sanitizeFsSegment(s, 'Dossier'));
      const dirKey = safeSegments.join('/');
      if (!addedDirs.has(dirKey)) {
        addedDirs.add(dirKey);
        zipfile.addEmptyDirectory(dirKey);
        folderCount++;
      }
      return safeSegments;
    };

    const allocateUniqueZipEntry = (folderSegments: string[], preferredName: string, fallbackExt: string): string => {
      const cleanName = sanitizeUploadFilename(preferredName, fallbackExt);
      const ext = path.extname(cleanName);
      const base = ext ? cleanName.slice(0, -ext.length) : cleanName;

      let candidate = `${folderSegments.join('/')}/${cleanName}`;
      let counter = 2;
      while (usedFileEntriesLower.has(candidate.toLowerCase()) && counter < 1000) {
        candidate = `${folderSegments.join('/')}/${base} (${counter})${ext}`;
        counter++;
      }
      if (usedFileEntriesLower.has(candidate.toLowerCase())) {
        candidate = `${folderSegments.join('/')}/${base}_${crypto.randomUUID().slice(0, 6)}${ext}`;
      }
      usedFileEntriesLower.add(candidate.toLowerCase());
      return candidate;
    };

    const addDocsToZipFolder = (folderSegments: string[], docs: any[]) => {
      for (const doc of docs) {
        const fullPath = resolveConfinedUploadPath(doc.stored_filename);
        if (!fullPath || !fs.existsSync(fullPath)) continue;
        try {
          if (!fs.lstatSync(fullPath).isFile()) continue;
        } catch {
          continue;
        }
        const ext = path.extname(doc.original_filename || doc.stored_filename || '').toLowerCase();
        const preferred = doc.original_filename || `${doc.title || 'document'}${ext}`;
        const entryPath = allocateUniqueZipEntry(folderSegments, preferred, ext);
        zipfile.addFile(fullPath, entryPath);
        fileCount++;
      }
    };

    for (const cls of classifications) {
      const siteSeg = sanitizeFsSegment(cls.siteName || 'Site principal', 'Site');
      const clsSeg = sanitizeFsSegment(cls.name, 'Classeur');
      ensureZipDir([siteSeg]);
      ensureZipDir([siteSeg, clsSeg]);

      for (const year of cls.years) {
        const yearSeg = sanitizeFsSegment(year.label, 'Annee');
        ensureZipDir([siteSeg, clsSeg, yearSeg]);

        for (const month of year.months) {
          const monthSeg = sanitizeFsSegment(month.label, 'Mois');
          ensureZipDir([siteSeg, clsSeg, yearSeg, monthSeg]);

          if (cls.type === 'centre') {
            for (const company of month.companies) {
              for (const sub of company.subCompanies) {
                const subSeg = sanitizeFsSegment(sub.name, 'Centre');
                const folderSegments = ensureZipDir([siteSeg, clsSeg, yearSeg, monthSeg, subSeg]);
                addDocsToZipFolder(folderSegments, docsBySubCompany.get(sub.id) || []);
              }
            }
          } else {
            for (const company of month.companies) {
              const compSeg = sanitizeFsSegment(company.name, 'Assurance');
              ensureZipDir([siteSeg, clsSeg, yearSeg, monthSeg, compSeg]);
              for (const sub of company.subCompanies) {
                const subSeg = sanitizeFsSegment(sub.name, 'Groupe');
                const folderSegments = ensureZipDir([siteSeg, clsSeg, yearSeg, monthSeg, compSeg, subSeg]);
                addDocsToZipFolder(folderSegments, docsBySubCompany.get(sub.id) || []);
              }
            }
          }
        }
      }
    }

    recordAuditLog({
      userId: user.id,
      username: user.username,
      userFullName: user.fullName,
      action: 'structure.export_zip',
      actionLabel: 'Export ZIP de l’arborescence',
      category: 'structure',
      targetType: 'archive',
      targetLabel: zipFilename,
      details: `${folderCount} dossier(s) · ${fileCount} document(s)`,
    });

    zipfile.end();
  });

  app.get('/api/sites', requireAuth, (req: AuthedRequest, res) => {
    res.json({ sites: getScopedSites(req.user!) });
  });

  app.post('/api/sites', requireAuth, requireSubPermission('manageSites', 'siteCreate'), (req: AuthedRequest, res) => {
    if (!req.user!.isAdmin && req.user!.scopeMode === 'restricted') {
      res.status(403).json({ error: 'Les utilisateurs à périmètre restreint ne peuvent pas créer un nouveau site.' });
      return;
    }
    const name = normalizeUppercaseEntityName(req.body?.name);
    if (name.length < 2 || name.length > 80) {
      res.status(400).json({ error: 'Le nom du site doit contenir entre 2 et 80 caractères.' });
      return;
    }
    const dup = db.prepare('SELECT id FROM ged_sites WHERE lower(name) = lower(?) AND deleted_at IS NULL').get(name);
    if (dup) {
      res.status(409).json({ error: `Le site « ${name} » existe déjà.` });
      return;
    }
    const maxOrder = (db.prepare('SELECT MAX(sort_order) as m FROM ged_sites WHERE deleted_at IS NULL').get() as any)?.m ?? 0;
    const id = createId('site');
    const now = new Date().toISOString();
    db.prepare('INSERT INTO ged_sites (id, name, sort_order, created_at) VALUES (?, ?, ?, ?)').run(
      id,
      name,
      Number(maxOrder) + 1,
      now
    );
    syncUploadDirectoryTree();
    recordAuditLog({
      userId: req.user!.id,
      username: req.user!.username,
      userFullName: req.user!.fullName,
      action: 'structure.site_create',
      actionLabel: 'Création de site',
      category: 'structure',
      targetType: 'site',
      targetId: id,
      targetLabel: name,
    });
    res.status(201).json({
      site: { id, name, sortOrder: Number(maxOrder) + 1, createdAt: now, classifications: [] },
    });
  });

  app.patch('/api/sites/:id', requireAuth, requireSubPermission('manageSites', 'siteRename'), (req: AuthedRequest, res) => {
    if (!canAccessSite(req.user!, req.params.id)) {
      res.status(403).json({ error: 'Accès refusé pour modifier ce site.' });
      return;
    }
    const prev = db.prepare('SELECT name FROM ged_sites WHERE id = ? AND deleted_at IS NULL').get(req.params.id) as
      | { name: string }
      | undefined;
    if (!prev) {
      res.status(404).json({ error: 'Site introuvable.' });
      return;
    }
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    if (name.length < 2 || name.length > 80) {
      res.status(400).json({ error: 'Le nom du site doit contenir entre 2 et 80 caractères.' });
      return;
    }
    const dup = db
      .prepare('SELECT id FROM ged_sites WHERE lower(name) = lower(?) AND deleted_at IS NULL AND id != ?')
      .get(name, req.params.id);
    if (dup) {
      res.status(409).json({ error: `Le site « ${name} » existe déjà.` });
      return;
    }
    db.prepare('UPDATE ged_sites SET name = ? WHERE id = ?').run(name, req.params.id);
    syncUploadDirectoryTree();
    recordAuditLog({
      userId: req.user!.id,
      username: req.user!.username,
      userFullName: req.user!.fullName,
      action: 'structure.site_rename',
      actionLabel: 'Renommage de site',
      category: 'structure',
      targetType: 'site',
      targetId: req.params.id,
      targetLabel: name,
      details: `Ancien nom : ${prev.name}`,
    });
    res.json({ id: req.params.id, name });
  });

  app.delete('/api/sites/:id', requireAuth, requireSubPermission('manageSites', 'siteDelete'), (req: AuthedRequest, res) => {
    if (!canAccessSite(req.user!, req.params.id)) {
      res.status(403).json({ error: 'Accès refusé pour supprimer ce site.' });
      return;
    }
    const totalSites = (db.prepare('SELECT COUNT(*) as c FROM ged_sites WHERE deleted_at IS NULL').get() as any)?.c ?? 0;
    if (totalSites <= 1) {
      res.status(400).json({ error: 'Vous devez conserver au moins un site.' });
      return;
    }
    const existing = db.prepare('SELECT name FROM ged_sites WHERE id = ? AND deleted_at IS NULL').get(req.params.id) as
      | { name: string }
      | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Site introuvable.' });
      return;
    }
    const remainingClassifications =
      (
        db
          .prepare(
            `SELECT COUNT(*) as c
             FROM ged_classifications gc
             JOIN ged_sites gs ON gs.id = gc.site_id
             WHERE gc.site_id != ? AND gc.deleted_at IS NULL AND gs.deleted_at IS NULL`
          )
          .get(req.params.id) as any
      )?.c ?? 0;
    if (remainingClassifications < 1) {
      res.status(400).json({
        error: 'Impossible de supprimer ce site : au moins un classeur doit rester disponible dans un autre site.',
      });
      return;
    }
    const now = new Date().toISOString();
    db.prepare('UPDATE ged_sites SET deleted_at = ?, deleted_by_name = ? WHERE id = ?').run(
      now,
      req.user!.fullName,
      req.params.id
    );
    recordAuditLog({
      userId: req.user!.id,
      username: req.user!.username,
      userFullName: req.user!.fullName,
      action: 'structure.site_trash',
      actionLabel: 'Mise à la corbeille de site',
      category: 'structure',
      targetType: 'site',
      targetId: req.params.id,
      targetLabel: existing.name,
    });
    res.json({ ok: true, retentionDays: TRASH_RETENTION_DAYS });
  });

  app.get('/api/classifications', requireAuth, (req: AuthedRequest, res) => {
    res.json({ classifications: getScopedClassifications(req.user!) });
  });

  app.post('/api/classifications', requireAuth, requireSubPermission('manageClassifications', 'classificationCreate'), (req: AuthedRequest, res) => {
    const name = normalizeUppercaseEntityName(req.body?.name);
    const rawType = typeof req.body?.type === 'string' ? req.body.type.trim().toLowerCase() : 'assurance';
    const type: ClassificationType = rawType === 'centre' ? 'centre' : 'assurance';
    const requestedSiteId = typeof req.body?.siteId === 'string' ? req.body.siteId.trim() : '';
    if (name.length < 2 || name.length > 80) {
      res.status(400).json({ error: 'Le nom du classeur doit contenir entre 2 et 80 caractères.' });
      return;
    }

    const siteRow = requestedSiteId
      ? (db.prepare('SELECT id, name FROM ged_sites WHERE id = ? AND deleted_at IS NULL').get(requestedSiteId) as
          | { id: string; name: string }
          | undefined)
      : (db
          .prepare('SELECT id, name FROM ged_sites WHERE deleted_at IS NULL ORDER BY sort_order ASC, created_at ASC LIMIT 1')
          .get() as { id: string; name: string } | undefined);
    if (!siteRow) {
      res.status(404).json({ error: 'Site introuvable.' });
      return;
    }
    if (!canAccessSite(req.user!, siteRow.id)) {
      res.status(403).json({ error: 'Accès refusé pour créer un classeur dans ce site.' });
      return;
    }

    const dup = db
      .prepare('SELECT id FROM ged_classifications WHERE site_id = ? AND lower(name) = lower(?) AND deleted_at IS NULL')
      .get(siteRow.id, name);
    if (dup) {
      res.status(409).json({ error: `Le classeur « ${name} » existe déjà sur le site « ${siteRow.name} ».` });
      return;
    }
    const maxOrder =
      (db.prepare('SELECT MAX(sort_order) as m FROM ged_classifications WHERE deleted_at IS NULL').get() as any)?.m ?? 0;
    const id = createId('cls');
    const now = new Date().toISOString();
    db.prepare(
      'INSERT INTO ged_classifications (id, site_id, name, classification_type, sort_order, created_at) VALUES (?, ?, ?, ?, ?, ?)'
    ).run(id, siteRow.id, name, type, Number(maxOrder) + 1, now);
    syncUploadDirectoryTree();
    recordAuditLog({
      userId: req.user!.id,
      username: req.user!.username,
      userFullName: req.user!.fullName,
      action: 'structure.classification_create',
      actionLabel: 'Création de classeur',
      category: 'structure',
      targetType: 'classification',
      targetId: id,
      targetLabel: name,
      details: `Site : ${siteRow.name} · Type : ${type === 'centre' ? 'Centre' : 'Assurance'}`,
    });
    res.status(201).json({
      classification: {
        id,
        siteId: siteRow.id,
        siteName: siteRow.name,
        name,
        type,
        sortOrder: Number(maxOrder) + 1,
        createdAt: now,
        years: [],
      },
    });
  });

  app.patch('/api/classifications/:id', requireAuth, requireSubPermission('manageClassifications', 'classificationEdit'), (req: AuthedRequest, res) => {
    const prev = db
      .prepare(
        `SELECT gc.name, gc.classification_type, gc.site_id
         FROM ged_classifications gc
         JOIN ged_sites gs ON gs.id = gc.site_id
         WHERE gc.id = ? AND gc.deleted_at IS NULL AND gs.deleted_at IS NULL`
      )
      .get(req.params.id) as { name: string; classification_type: string; site_id: string } | undefined;
    if (!prev) {
      res.status(404).json({ error: 'Classeur introuvable.' });
      return;
    }
    if (!canAccessClassification(req.user!, prev.site_id, req.params.id)) {
      res.status(403).json({ error: 'Accès refusé pour modifier ce classeur.' });
      return;
    }

    const hasName = typeof req.body?.name === 'string';
    const nextName = hasName ? req.body.name.trim() : prev.name;
    if (nextName.length < 2 || nextName.length > 80) {
      res.status(400).json({ error: 'Le nom du classeur doit contenir entre 2 et 80 caractères.' });
      return;
    }

    const prevType: ClassificationType = prev.classification_type === 'centre' ? 'centre' : 'assurance';
    let nextType: ClassificationType = prevType;
    if (req.body?.type !== undefined) {
      if (req.body.type !== 'assurance' && req.body.type !== 'centre') {
        res.status(400).json({ error: 'Type de classeur invalide.' });
        return;
      }
      nextType = req.body.type;
    }

    let nextSiteId = prev.site_id;
    let nextSiteName: string | null = null;
    if (typeof req.body?.siteId === 'string' && req.body.siteId.trim()) {
      const candidateSite = db
        .prepare('SELECT id, name FROM ged_sites WHERE id = ? AND deleted_at IS NULL')
        .get(req.body.siteId.trim()) as { id: string; name: string } | undefined;
      if (!candidateSite) {
        res.status(404).json({ error: 'Site introuvable.' });
        return;
      }
      if (!canAccessSite(req.user!, candidateSite.id)) {
        res.status(403).json({ error: 'Accès refusé pour déplacer ce classeur vers ce site.' });
        return;
      }
      nextSiteId = candidateSite.id;
      nextSiteName = candidateSite.name;
    }

    if (hasName || nextSiteId !== prev.site_id) {
      const dup = db
        .prepare(
          'SELECT id FROM ged_classifications WHERE site_id = ? AND lower(name) = lower(?) AND deleted_at IS NULL AND id != ?'
        )
        .get(nextSiteId, nextName, req.params.id);
      if (dup) {
        const targetSiteLabel =
          nextSiteName ||
          (
            db.prepare('SELECT name FROM ged_sites WHERE id = ? AND deleted_at IS NULL').get(nextSiteId) as
              | { name: string }
              | undefined
          )?.name ||
          'ce site';
        res.status(409).json({
          error: `Le classeur « ${nextName} » existe déjà sur le site « ${targetSiteLabel} ».`,
        });
        return;
      }
    }

    db.prepare('UPDATE ged_classifications SET name = ?, classification_type = ?, site_id = ? WHERE id = ?').run(
      nextName,
      nextType,
      nextSiteId,
      req.params.id
    );

    if (prevType !== nextType && nextType === 'assurance') {
      const internalCompanies = db
        .prepare(
          `SELECT c.id, c.month_id FROM companies c
           JOIN months m ON m.id = c.month_id
           JOIN years y ON y.id = m.year_id
           WHERE y.classification_id = ? AND c.name = ? AND c.deleted_at IS NULL`
        )
        .all(req.params.id, INTERNAL_COMPANY_NAME) as Array<{ id: string; month_id: string }>;
      for (const comp of internalCompanies) {
        const subCount =
          (db.prepare('SELECT COUNT(*) as c FROM sub_companies WHERE company_id = ?').get(comp.id) as any)?.c ?? 0;
        if (subCount === 0) {
          db.prepare('DELETE FROM companies WHERE id = ?').run(comp.id);
        } else {
          let candidate = 'Assurance générale';
          let counter = 2;
          while (
            db
              .prepare(
                'SELECT id FROM companies WHERE month_id = ? AND lower(name) = lower(?) AND deleted_at IS NULL AND id != ?'
              )
              .get(comp.month_id, candidate, comp.id)
          ) {
            candidate = `Assurance générale (${counter})`;
            counter++;
          }
          db.prepare('UPDATE companies SET name = ? WHERE id = ?').run(candidate, comp.id);
        }
      }
    }

    syncUploadDirectoryTree();
    const detailsParts: string[] = [];
    if (prev.name !== nextName) detailsParts.push(`Ancien nom : ${prev.name}`);
    if (prevType !== nextType) {
      detailsParts.push(`Type : ${nextType === 'centre' ? 'Centre' : 'Assurance'}`);
    }
    if (prev.site_id !== nextSiteId && nextSiteName) {
      detailsParts.push(`Site : ${nextSiteName}`);
    }
    recordAuditLog({
      userId: req.user!.id,
      username: req.user!.username,
      userFullName: req.user!.fullName,
      action:
        prevType !== nextType && prev.name === nextName && prev.site_id === nextSiteId
          ? 'structure.classification_type'
          : 'structure.classification_rename',
      actionLabel:
        prevType !== nextType && prev.name === nextName && prev.site_id === nextSiteId
          ? 'Modification du type de classeur'
          : 'Modification de classeur',
      category: 'structure',
      targetType: 'classification',
      targetId: req.params.id,
      targetLabel: nextName,
      details: detailsParts.join(' · '),
    });
    res.json({ id: req.params.id, name: nextName, type: nextType, siteId: nextSiteId });
  });

  app.delete('/api/classifications/:id', requireAuth, requireSubPermission('manageClassifications', 'classificationDelete'), (req: AuthedRequest, res) => {
    const total =
      (
        db
          .prepare(
            `SELECT COUNT(*) as c
             FROM ged_classifications gc
             JOIN ged_sites gs ON gs.id = gc.site_id
             WHERE gc.deleted_at IS NULL AND gs.deleted_at IS NULL`
          )
          .get() as any
      )?.c ?? 0;
    if (total <= 1) {
      res.status(400).json({ error: 'Vous devez conserver au moins un classeur.' });
      return;
    }
    const existing = db
      .prepare(
        `SELECT gc.name, gc.site_id
         FROM ged_classifications gc
         JOIN ged_sites gs ON gs.id = gc.site_id
         WHERE gc.id = ? AND gc.deleted_at IS NULL AND gs.deleted_at IS NULL`
      )
      .get(req.params.id) as { name: string; site_id: string } | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Classeur introuvable.' });
      return;
    }
    if (!canAccessClassification(req.user!, existing.site_id, req.params.id)) {
      res.status(403).json({ error: 'Accès refusé pour supprimer ce classeur.' });
      return;
    }
    const now = new Date().toISOString();
    db.prepare('UPDATE ged_classifications SET deleted_at = ?, deleted_by_name = ? WHERE id = ?').run(
      now,
      req.user!.fullName,
      req.params.id
    );
    recordAuditLog({
      userId: req.user!.id,
      username: req.user!.username,
      userFullName: req.user!.fullName,
      action: 'structure.classification_trash',
      actionLabel: 'Mise à la corbeille de classeur',
      category: 'structure',
      targetType: 'classification',
      targetId: req.params.id,
      targetLabel: existing.name,
    });
    res.json({ ok: true, retentionDays: TRASH_RETENTION_DAYS });
  });

  // Structure CRUD (Assurance: Classeur -> Année -> Mois -> Assurance -> Groupe | Centre: Classeur -> Année -> Mois -> Centre)
  app.post('/api/structure/years', requireAuth, requireSubPermission('managePeriods', 'periodCreate'), (req: AuthedRequest, res) => {
    const label = typeof req.body?.label === 'string' ? req.body.label.trim() : '';
    if (!/^\d{4}$/.test(label)) {
      res.status(400).json({ error: 'Veuillez saisir une année valide sur 4 chiffres (ex. 2027).' });
      return;
    }
    let classificationId = typeof req.body?.classificationId === 'string' ? req.body.classificationId.trim() : '';
    let classificationName = 'Classeur principal';
    let siteId = '';
    if (classificationId) {
      const clsExists = db
        .prepare(
          `SELECT gc.id, gc.name, gc.site_id
           FROM ged_classifications gc
           JOIN ged_sites gs ON gs.id = gc.site_id
           WHERE gc.id = ? AND gc.deleted_at IS NULL AND gs.deleted_at IS NULL`
        )
        .get(classificationId) as { id: string; name: string; site_id: string } | undefined;
      if (!clsExists) {
        res.status(404).json({ error: 'Classeur introuvable.' });
        return;
      }
      classificationName = clsExists.name;
      siteId = clsExists.site_id;
    } else {
      const firstCls = db
        .prepare(
          `SELECT gc.id, gc.name, gc.site_id
           FROM ged_classifications gc
           JOIN ged_sites gs ON gs.id = gc.site_id
           WHERE gc.deleted_at IS NULL AND gs.deleted_at IS NULL
           ORDER BY gc.sort_order ASC, gc.created_at ASC
           LIMIT 1`
        )
        .get() as { id: string; name: string; site_id: string } | undefined;
      if (!firstCls) {
        res.status(400).json({ error: 'Aucun classeur disponible.' });
        return;
      }
      classificationId = firstCls.id;
      classificationName = firstCls.name;
      siteId = firstCls.site_id;
    }

    if (!canAccessClassification(req.user!, siteId, classificationId)) {
      res.status(403).json({ error: 'Accès refusé pour créer une année dans ce classeur.' });
      return;
    }

    const existing = db
      .prepare('SELECT id FROM years WHERE classification_id = ? AND label = ? AND deleted_at IS NULL')
      .get(classificationId, label);
    if (existing) {
      res.status(409).json({ error: `L’année ${label} existe déjà dans ce classeur.` });
      return;
    }
    const id = createId('yr');
    const nowIso = new Date().toISOString();
    const createdMonths: Array<{ id: string; yearId: string; monthNumber: number; label: string }> = [];

    const insertYearWithMonths = db.transaction(() => {
      db.prepare('INSERT INTO years (id, classification_id, label, created_at) VALUES (?, ?, ?, ?)').run(
        id,
        classificationId,
        label,
        nowIso
      );
      const insertMonthStmt = db.prepare(
        'INSERT INTO months (id, year_id, month_number, label, created_at) VALUES (?, ?, ?, ?, ?)'
      );
      for (const m of FRENCH_MONTHS_SERVER) {
        const monthId = createId('mo');
        insertMonthStmt.run(monthId, id, m.number, m.label, nowIso);
        createdMonths.push({ id: monthId, yearId: id, monthNumber: m.number, label: m.label });
      }
    });
    insertYearWithMonths();
    syncUploadDirectoryTree();

    recordAuditLog({
      userId: req.user!.id,
      username: req.user!.username,
      userFullName: req.user!.fullName,
      action: 'structure.year_create',
      actionLabel: 'Création d’année',
      category: 'structure',
      targetType: 'year',
      targetId: id,
      targetLabel: label,
      details: `Classeur : ${classificationName} · 12 mois créés automatiquement`,
    });
    res.status(201).json({ id, classificationId, label, months: createdMonths });
  });

  app.patch('/api/structure/years/:id', requireAuth, requireSubPermission('managePeriods', 'periodRename'), (req: AuthedRequest, res) => {
    const label = typeof req.body?.label === 'string' ? req.body.label.trim() : '';
    if (!/^\d{4}$/.test(label)) {
      res.status(400).json({ error: 'Veuillez saisir une année valide sur 4 chiffres.' });
      return;
    }
    const current = db
      .prepare(
        `SELECT y.classification_id, y.label, gc.site_id
         FROM years y
         JOIN ged_classifications gc ON gc.id = y.classification_id
         JOIN ged_sites gs ON gs.id = gc.site_id
         WHERE y.id = ? AND y.deleted_at IS NULL AND gc.deleted_at IS NULL AND gs.deleted_at IS NULL`
      )
      .get(req.params.id) as { classification_id: string; label: string; site_id: string } | undefined;
    if (!current) {
      res.status(404).json({ error: 'Année introuvable.' });
      return;
    }
    if (!canAccessClassification(req.user!, current.site_id, current.classification_id)) {
      res.status(403).json({ error: 'Accès refusé pour modifier cette année.' });
      return;
    }
    const dup = db
      .prepare('SELECT id FROM years WHERE classification_id = ? AND label = ? AND deleted_at IS NULL AND id != ?')
      .get(current.classification_id, label, req.params.id);
    if (dup) {
      res.status(409).json({ error: `L’année ${label} existe déjà dans ce classeur.` });
      return;
    }
    db.prepare('UPDATE years SET label = ? WHERE id = ?').run(label, req.params.id);
    syncUploadDirectoryTree();
    recordAuditLog({
      userId: req.user!.id,
      username: req.user!.username,
      userFullName: req.user!.fullName,
      action: 'structure.year_rename',
      actionLabel: 'Renommage d’année',
      category: 'structure',
      targetType: 'year',
      targetId: req.params.id,
      targetLabel: label,
      details: `Ancienne valeur : ${current.label}`,
    });
    res.json({ id: req.params.id, label });
  });

  app.delete('/api/structure/years/:id', requireAuth, requireSubPermission('managePeriods', 'periodDelete'), (req: AuthedRequest, res) => {
    const existing = db
      .prepare(
        `SELECT y.label, y.classification_id, gc.site_id
         FROM years y
         JOIN ged_classifications gc ON gc.id = y.classification_id
         JOIN ged_sites gs ON gs.id = gc.site_id
         WHERE y.id = ? AND y.deleted_at IS NULL AND gc.deleted_at IS NULL AND gs.deleted_at IS NULL`
      )
      .get(req.params.id) as { label: string; classification_id: string; site_id: string } | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Année introuvable.' });
      return;
    }
    if (!canAccessClassification(req.user!, existing.site_id, existing.classification_id)) {
      res.status(403).json({ error: 'Accès refusé pour supprimer cette année.' });
      return;
    }
    const now = new Date().toISOString();
    db.prepare('UPDATE years SET deleted_at = ?, deleted_by_name = ? WHERE id = ?').run(
      now,
      req.user!.fullName,
      req.params.id
    );
    recordAuditLog({
      userId: req.user!.id,
      username: req.user!.username,
      userFullName: req.user!.fullName,
      action: 'structure.year_trash',
      actionLabel: 'Mise à la corbeille d’année',
      category: 'structure',
      targetType: 'year',
      targetId: req.params.id,
      targetLabel: existing.label,
    });
    res.json({ ok: true, retentionDays: TRASH_RETENTION_DAYS });
  });

  app.post('/api/structure/months', requireAuth, requireSubPermission('managePeriods', 'periodCreate'), (req: AuthedRequest, res) => {
    const yearId = typeof req.body?.yearId === 'string' ? req.body.yearId : '';
    const monthNumber = Number(req.body?.monthNumber);
    const label = typeof req.body?.label === 'string' ? req.body.label.trim() : '';
    if (!yearId || !Number.isInteger(monthNumber) || monthNumber < 1 || monthNumber > 12 || !label) {
      res.status(400).json({ error: 'Année et mois valides requis.' });
      return;
    }
    const yearRow = db
      .prepare(
        `SELECT y.id, y.classification_id, gc.site_id
         FROM years y
         JOIN ged_classifications gc ON gc.id = y.classification_id
         JOIN ged_sites gs ON gs.id = gc.site_id
         WHERE y.id = ? AND y.deleted_at IS NULL AND gc.deleted_at IS NULL AND gs.deleted_at IS NULL`
      )
      .get(yearId) as { id: string; classification_id: string; site_id: string } | undefined;
    if (!yearRow) {
      res.status(404).json({ error: 'Année introuvable.' });
      return;
    }
    if (!canAccessClassification(req.user!, yearRow.site_id, yearRow.classification_id)) {
      res.status(403).json({ error: 'Accès refusé pour ajouter un mois dans cette année.' });
      return;
    }
    const dup = db
      .prepare('SELECT id FROM months WHERE year_id = ? AND month_number = ? AND deleted_at IS NULL')
      .get(yearId, monthNumber);
    if (dup) {
      res.status(409).json({ error: `Le mois ${label} existe déjà dans cette année.` });
      return;
    }
    const id = createId('mo');
    db.prepare('INSERT INTO months (id, year_id, month_number, label, created_at) VALUES (?, ?, ?, ?, ?)').run(
      id,
      yearId,
      monthNumber,
      label,
      new Date().toISOString()
    );
    syncUploadDirectoryTree();
    recordAuditLog({
      userId: req.user!.id,
      username: req.user!.username,
      userFullName: req.user!.fullName,
      action: 'structure.month_create',
      actionLabel: 'Ajout de mois',
      category: 'structure',
      targetType: 'month',
      targetId: id,
      targetLabel: label,
    });
    res.status(201).json({ id, yearId, monthNumber, label });
  });

  app.patch('/api/structure/months/:id', requireAuth, requireSubPermission('managePeriods', 'periodRename'), (req: AuthedRequest, res) => {
    const label = typeof req.body?.label === 'string' ? req.body.label.trim() : '';
    if (!label) {
      res.status(400).json({ error: 'Libellé de mois requis.' });
      return;
    }
    const existing = db
      .prepare(
        `SELECT m.id, y.classification_id, gc.site_id
         FROM months m
         JOIN years y ON y.id = m.year_id
         JOIN ged_classifications gc ON gc.id = y.classification_id
         JOIN ged_sites gs ON gs.id = gc.site_id
         WHERE m.id = ? AND m.deleted_at IS NULL AND y.deleted_at IS NULL AND gc.deleted_at IS NULL AND gs.deleted_at IS NULL`
      )
      .get(req.params.id) as { id: string; classification_id: string; site_id: string } | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Mois introuvable.' });
      return;
    }
    if (!canAccessClassification(req.user!, existing.site_id, existing.classification_id)) {
      res.status(403).json({ error: 'Accès refusé pour modifier ce mois.' });
      return;
    }
    db.prepare('UPDATE months SET label = ? WHERE id = ?').run(label, req.params.id);
    syncUploadDirectoryTree();
    recordAuditLog({
      userId: req.user!.id,
      username: req.user!.username,
      userFullName: req.user!.fullName,
      action: 'structure.month_rename',
      actionLabel: 'Renommage de mois',
      category: 'structure',
      targetType: 'month',
      targetId: req.params.id,
      targetLabel: label,
    });
    res.json({ id: req.params.id, label });
  });

  app.delete('/api/structure/months/:id', requireAuth, requireSubPermission('managePeriods', 'periodDelete'), (req: AuthedRequest, res) => {
    const existing = db
      .prepare(
        `SELECT m.label, y.classification_id, gc.site_id
         FROM months m
         JOIN years y ON y.id = m.year_id
         JOIN ged_classifications gc ON gc.id = y.classification_id
         JOIN ged_sites gs ON gs.id = gc.site_id
         WHERE m.id = ? AND m.deleted_at IS NULL AND y.deleted_at IS NULL AND gc.deleted_at IS NULL AND gs.deleted_at IS NULL`
      )
      .get(req.params.id) as { label: string; classification_id: string; site_id: string } | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Mois introuvable.' });
      return;
    }
    if (!canAccessClassification(req.user!, existing.site_id, existing.classification_id)) {
      res.status(403).json({ error: 'Accès refusé pour supprimer ce mois.' });
      return;
    }
    const now = new Date().toISOString();
    db.prepare('UPDATE months SET deleted_at = ?, deleted_by_name = ? WHERE id = ?').run(
      now,
      req.user!.fullName,
      req.params.id
    );
    recordAuditLog({
      userId: req.user!.id,
      username: req.user!.username,
      userFullName: req.user!.fullName,
      action: 'structure.month_trash',
      actionLabel: 'Mise à la corbeille de mois',
      category: 'structure',
      targetType: 'month',
      targetId: req.params.id,
      targetLabel: existing.label,
    });
    res.json({ ok: true, retentionDays: TRASH_RETENTION_DAYS });
  });

  app.post('/api/structure/companies', requireAuth, requireSubPermission('manageEntities', 'entityCreate'), (req: AuthedRequest, res) => {
    const monthId = typeof req.body?.monthId === 'string' ? req.body.monthId : '';
    const name = normalizeUppercaseEntityName(req.body?.name);
    if (!monthId || name.length < 2) {
      res.status(400).json({ error: 'Le nom de l’assurance doit contenir au moins 2 caractères.' });
      return;
    }
    if (isReservedEntityName(name)) {
      res.status(400).json({ error: 'Ce nom d’assurance est réservé.' });
      return;
    }
    const monthInfo = db
      .prepare(
        `SELECT m.id, gc.id as classification_id, gc.site_id, gc.classification_type
         FROM months m
         JOIN years y ON y.id = m.year_id
         JOIN ged_classifications gc ON gc.id = y.classification_id
         JOIN ged_sites gs ON gs.id = gc.site_id
         WHERE m.id = ? AND m.deleted_at IS NULL AND y.deleted_at IS NULL AND gc.deleted_at IS NULL AND gs.deleted_at IS NULL`
      )
      .get(monthId) as { id: string; classification_id: string; site_id: string; classification_type: string } | undefined;
    if (!monthInfo) {
      res.status(404).json({ error: 'Mois introuvable.' });
      return;
    }
    if (!canAccessClassification(req.user!, monthInfo.site_id, monthInfo.classification_id)) {
      res.status(403).json({ error: 'Accès refusé pour créer une assurance dans ce classeur.' });
      return;
    }
    if (monthInfo.classification_type === 'centre') {
      res.status(400).json({ error: 'Une assurance ne peut être créée que dans un classeur de type Assurance.' });
      return;
    }
    const dup = db
      .prepare('SELECT id FROM companies WHERE month_id = ? AND lower(name) = lower(?) AND deleted_at IS NULL')
      .get(monthId, name);
    if (dup) {
      res.status(409).json({ error: `L’assurance « ${name} » existe déjà dans ce mois.` });
      return;
    }
    const id = createId('co');
    db.prepare('INSERT INTO companies (id, month_id, name, created_at) VALUES (?, ?, ?, ?)').run(
      id,
      monthId,
      name,
      new Date().toISOString()
    );
    if (req.body?.saveToCatalog !== false) {
      ensureCatalogEntityExists('assurance', name);
    }
    syncUploadDirectoryTree();
    recordAuditLog({
      userId: req.user!.id,
      username: req.user!.username,
      userFullName: req.user!.fullName,
      action: 'structure.company_create',
      actionLabel: 'Création d’assurance',
      category: 'structure',
      targetType: 'company',
      targetId: id,
      targetLabel: name,
    });
    res.status(201).json({ id, monthId, name });
  });

  app.patch('/api/structure/companies/:id', requireAuth, requireSubPermission('manageEntities', 'entityRename'), (req: AuthedRequest, res) => {
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    if (name.length < 2) {
      res.status(400).json({ error: 'Le nom de l’assurance doit contenir au moins 2 caractères.' });
      return;
    }
    if (name === INTERNAL_COMPANY_NAME || name === CENTRE_LEAF_GROUP_NAME) {
      res.status(400).json({ error: 'Ce nom d’assurance est réservé.' });
      return;
    }
    const current = db
      .prepare(
        `SELECT c.id, c.month_id, gc.id as classification_id, gc.site_id
         FROM companies c
         JOIN months m ON m.id = c.month_id
         JOIN years y ON y.id = m.year_id
         JOIN ged_classifications gc ON gc.id = y.classification_id
         JOIN ged_sites gs ON gs.id = gc.site_id
         WHERE c.id = ? AND c.deleted_at IS NULL AND m.deleted_at IS NULL AND y.deleted_at IS NULL AND gc.deleted_at IS NULL AND gs.deleted_at IS NULL`
      )
      .get(req.params.id) as { id: string; month_id: string; classification_id: string; site_id: string } | undefined;
    if (!current) {
      res.status(404).json({ error: 'Assurance introuvable.' });
      return;
    }
    if (
      !canAccessHierarchy(req.user!, {
        siteId: current.site_id,
        classificationId: current.classification_id,
        companyId: current.id,
      })
    ) {
      res.status(403).json({ error: 'Accès refusé pour modifier cette assurance.' });
      return;
    }
    const dup = db
      .prepare('SELECT id FROM companies WHERE month_id = ? AND lower(name) = lower(?) AND deleted_at IS NULL AND id != ?')
      .get(current.month_id, name, req.params.id);
    if (dup) {
      res.status(409).json({ error: `L’assurance « ${name} » existe déjà dans ce mois.` });
      return;
    }
    db.prepare('UPDATE companies SET name = ? WHERE id = ?').run(name, req.params.id);
    syncUploadDirectoryTree();
    recordAuditLog({
      userId: req.user!.id,
      username: req.user!.username,
      userFullName: req.user!.fullName,
      action: 'structure.company_rename',
      actionLabel: 'Renommage d’assurance',
      category: 'structure',
      targetType: 'company',
      targetId: req.params.id,
      targetLabel: name,
    });
    res.json({ id: req.params.id, name });
  });

  app.delete('/api/structure/companies/:id', requireAuth, requireSubPermission('manageEntities', 'entityDelete'), (req: AuthedRequest, res) => {
    const existing = db
      .prepare(
        `SELECT c.id, c.name, gc.id as classification_id, gc.site_id
         FROM companies c
         JOIN months m ON m.id = c.month_id
         JOIN years y ON y.id = m.year_id
         JOIN ged_classifications gc ON gc.id = y.classification_id
         JOIN ged_sites gs ON gs.id = gc.site_id
         WHERE c.id = ? AND c.deleted_at IS NULL AND m.deleted_at IS NULL AND y.deleted_at IS NULL AND gc.deleted_at IS NULL AND gs.deleted_at IS NULL`
      )
      .get(req.params.id) as { id: string; name: string; classification_id: string; site_id: string } | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Assurance introuvable.' });
      return;
    }
    if (
      !canAccessHierarchy(req.user!, {
        siteId: existing.site_id,
        classificationId: existing.classification_id,
        companyId: existing.id,
      })
    ) {
      res.status(403).json({ error: 'Accès refusé pour supprimer cette assurance.' });
      return;
    }
    const now = new Date().toISOString();
    db.prepare('UPDATE companies SET deleted_at = ?, deleted_by_name = ? WHERE id = ?').run(
      now,
      req.user!.fullName,
      req.params.id
    );
    recordAuditLog({
      userId: req.user!.id,
      username: req.user!.username,
      userFullName: req.user!.fullName,
      action: 'structure.company_trash',
      actionLabel: 'Mise à la corbeille d’assurance',
      category: 'structure',
      targetType: 'company',
      targetId: req.params.id,
      targetLabel: existing.name,
    });
    res.json({ ok: true, retentionDays: TRASH_RETENTION_DAYS });
  });

  app.post('/api/structure/sub-companies', requireAuth, requireSubPermission('manageEntities', 'entityCreate'), (req: AuthedRequest, res) => {
    let companyId = typeof req.body?.companyId === 'string' ? req.body.companyId : '';
    const monthId = typeof req.body?.monthId === 'string' ? req.body.monthId : '';
    const rawName = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    if ((!companyId && !monthId) || rawName.length < 2) {
      res.status(400).json({ error: 'Le nom doit contenir au moins 2 caractères.' });
      return;
    }
    if (isReservedEntityName(rawName)) {
      res.status(400).json({ error: 'Ce nom est réservé.' });
      return;
    }

    let isCentre = false;
    let parentCompanyName = '';
    let name = rawName;
    if (monthId) {
      const monthRow = db
        .prepare(
          `SELECT m.id, gc.id as classification_id, gc.site_id, gc.classification_type
           FROM months m
           JOIN years y ON y.id = m.year_id
           JOIN ged_classifications gc ON gc.id = y.classification_id
           JOIN ged_sites gs ON gs.id = gc.site_id
           WHERE m.id = ? AND m.deleted_at IS NULL AND y.deleted_at IS NULL AND gc.deleted_at IS NULL AND gs.deleted_at IS NULL`
        )
        .get(monthId) as { id: string; classification_id: string; site_id: string; classification_type: string } | undefined;
      if (!monthRow) {
        res.status(404).json({ error: 'Mois introuvable.' });
        return;
      }
      if (!canAccessClassification(req.user!, monthRow.site_id, monthRow.classification_id)) {
        res.status(403).json({ error: 'Accès refusé pour créer un centre dans ce classeur.' });
        return;
      }
      if (monthRow.classification_type !== 'centre') {
        res.status(400).json({
          error: 'Dans un classeur de type Assurance, veuillez créer un groupe dans une assurance.',
        });
        return;
      }
      isCentre = true;
      name = normalizeUppercaseEntityName(rawName);
      const dupInMonth = db
        .prepare(
          `SELECT sc.id FROM sub_companies sc
           JOIN companies c ON c.id = sc.company_id
           WHERE c.month_id = ? AND lower(sc.name) = lower(?) AND sc.deleted_at IS NULL AND c.deleted_at IS NULL`
        )
        .get(monthId, name);
      if (dupInMonth) {
        res.status(409).json({ error: `Le centre « ${name} » existe déjà dans ce mois.` });
        return;
      }
      let container = db
        .prepare('SELECT id FROM companies WHERE month_id = ? AND name = ? AND deleted_at IS NULL LIMIT 1')
        .get(monthId, INTERNAL_COMPANY_NAME) as { id: string } | undefined;
      if (!container) {
        const newCoId = createId('co');
        db.prepare('INSERT INTO companies (id, month_id, name, created_at) VALUES (?, ?, ?, ?)').run(
          newCoId,
          monthId,
          INTERNAL_COMPANY_NAME,
          new Date().toISOString()
        );
        container = { id: newCoId };
      }
      companyId = container.id;
    } else {
      const compInfo = db
        .prepare(
          `SELECT c.id, c.name as company_name, gc.id as classification_id, gc.site_id, gc.classification_type
           FROM companies c
           JOIN months m ON m.id = c.month_id
           JOIN years y ON y.id = m.year_id
           JOIN ged_classifications gc ON gc.id = y.classification_id
           JOIN ged_sites gs ON gs.id = gc.site_id
           WHERE c.id = ? AND c.deleted_at IS NULL AND m.deleted_at IS NULL AND y.deleted_at IS NULL AND gc.deleted_at IS NULL AND gs.deleted_at IS NULL`
        )
        .get(companyId) as
        | { id: string; company_name: string; classification_id: string; site_id: string; classification_type: string }
        | undefined;
      if (!compInfo) {
        res.status(404).json({ error: 'Assurance introuvable.' });
        return;
      }
      if (
        !canAccessHierarchy(req.user!, {
          siteId: compInfo.site_id,
          classificationId: compInfo.classification_id,
          companyId: compInfo.id,
        })
      ) {
        res.status(403).json({ error: 'Accès refusé pour créer un dossier dans cette entité.' });
        return;
      }
      isCentre = compInfo.classification_type === 'centre';
      if (isCentre) {
        name = normalizeUppercaseEntityName(rawName);
      }
      parentCompanyName = compInfo.company_name;
      const dup = db
        .prepare('SELECT id FROM sub_companies WHERE company_id = ? AND lower(name) = lower(?) AND deleted_at IS NULL')
        .get(companyId, name);
      if (dup) {
        res.status(409).json({
          error: isCentre
            ? `Le centre « ${name} » existe déjà dans ce mois.`
            : `Le groupe « ${name} » existe déjà dans cette assurance.`,
        });
        return;
      }
    }

    const id = createId('sub');
    db.prepare('INSERT INTO sub_companies (id, company_id, name, created_at) VALUES (?, ?, ?, ?)').run(
      id,
      companyId,
      name,
      new Date().toISOString()
    );
    if (req.body?.saveToCatalog !== false) {
      if (isCentre) {
        ensureCatalogEntityExists('centre', name);
      } else if (parentCompanyName) {
        ensureCatalogGroupExists(parentCompanyName, name);
      }
    }
    syncUploadDirectoryTree();
    recordAuditLog({
      userId: req.user!.id,
      username: req.user!.username,
      userFullName: req.user!.fullName,
      action: 'structure.sub_company_create',
      actionLabel: isCentre ? 'Création de centre' : 'Création de groupe',
      category: 'structure',
      targetType: 'sub_company',
      targetId: id,
      targetLabel: name,
    });
    res.status(201).json({ id, companyId, name });
  });

  app.patch('/api/structure/sub-companies/:id', requireAuth, requireSubPermission('manageEntities', 'entityRename'), (req: AuthedRequest, res) => {
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    if (name.length < 2) {
      res.status(400).json({ error: 'Le nom doit contenir au moins 2 caractères.' });
      return;
    }
    if (name === CENTRE_LEAF_GROUP_NAME || name === INTERNAL_COMPANY_NAME) {
      res.status(400).json({ error: 'Ce nom est réservé.' });
      return;
    }
    const existing = db
      .prepare(
        `SELECT sc.id, sc.company_id, c.month_id, gc.id as classification_id, gc.site_id, gc.classification_type
         FROM sub_companies sc
         JOIN companies c ON c.id = sc.company_id
         JOIN months m ON m.id = c.month_id
         JOIN years y ON y.id = m.year_id
         JOIN ged_classifications gc ON gc.id = y.classification_id
         JOIN ged_sites gs ON gs.id = gc.site_id
         WHERE sc.id = ? AND ${ACTIVE_HIERARCHY_WHERE}`
      )
      .get(req.params.id) as
      | { id: string; company_id: string; month_id: string; classification_id: string; site_id: string; classification_type: string }
      | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Dossier introuvable.' });
      return;
    }
    if (
      !canAccessHierarchy(req.user!, {
        siteId: existing.site_id,
        classificationId: existing.classification_id,
        companyId: existing.company_id,
        subCompanyId: existing.id,
      })
    ) {
      res.status(403).json({ error: 'Accès refusé pour modifier ce dossier.' });
      return;
    }
    const isCentre = existing.classification_type === 'centre';
    const dup = isCentre
      ? db
          .prepare(
            `SELECT sc.id FROM sub_companies sc
             JOIN companies c ON c.id = sc.company_id
             WHERE c.month_id = ? AND lower(sc.name) = lower(?) AND sc.deleted_at IS NULL AND c.deleted_at IS NULL AND sc.id != ?`
          )
          .get(existing.month_id, name, req.params.id)
      : db
          .prepare('SELECT id FROM sub_companies WHERE company_id = ? AND lower(name) = lower(?) AND deleted_at IS NULL AND id != ?')
          .get(existing.company_id, name, req.params.id);
    if (dup) {
      res.status(409).json({
        error: isCentre
          ? `Le centre « ${name} » existe déjà dans ce mois.`
          : `Le groupe « ${name} » existe déjà dans cette assurance.`,
      });
      return;
    }
    db.prepare('UPDATE sub_companies SET name = ? WHERE id = ?').run(name, req.params.id);
    syncUploadDirectoryTree();
    recordAuditLog({
      userId: req.user!.id,
      username: req.user!.username,
      userFullName: req.user!.fullName,
      action: 'structure.sub_company_rename',
      actionLabel: isCentre ? 'Renommage de centre' : 'Renommage de groupe',
      category: 'structure',
      targetType: 'sub_company',
      targetId: req.params.id,
      targetLabel: name,
    });
    res.json({ id: req.params.id, name });
  });

  app.delete('/api/structure/sub-companies/:id', requireAuth, requireSubPermission('manageEntities', 'entityDelete'), (req: AuthedRequest, res) => {
    const existing = db
      .prepare(
        `SELECT sc.id, sc.company_id, sc.name, gc.id as classification_id, gc.site_id, gc.classification_type
         FROM sub_companies sc
         JOIN companies c ON c.id = sc.company_id
         JOIN months m ON m.id = c.month_id
         JOIN years y ON y.id = m.year_id
         JOIN ged_classifications gc ON gc.id = y.classification_id
         JOIN ged_sites gs ON gs.id = gc.site_id
         WHERE sc.id = ? AND ${ACTIVE_HIERARCHY_WHERE}`
      )
      .get(req.params.id) as
      | { id: string; company_id: string; name: string; classification_id: string; site_id: string; classification_type: string }
      | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Dossier introuvable.' });
      return;
    }
    if (
      !canAccessHierarchy(req.user!, {
        siteId: existing.site_id,
        classificationId: existing.classification_id,
        companyId: existing.company_id,
        subCompanyId: existing.id,
      })
    ) {
      res.status(403).json({ error: 'Accès refusé pour supprimer ce dossier.' });
      return;
    }
    const isCentre = existing.classification_type === 'centre';
    const now = new Date().toISOString();
    db.prepare('UPDATE sub_companies SET deleted_at = ?, deleted_by_name = ? WHERE id = ?').run(
      now,
      req.user!.fullName,
      req.params.id
    );
    recordAuditLog({
      userId: req.user!.id,
      username: req.user!.username,
      userFullName: req.user!.fullName,
      action: 'structure.sub_company_trash',
      actionLabel: isCentre ? 'Mise à la corbeille de centre' : 'Mise à la corbeille de groupe',
      category: 'structure',
      targetType: 'sub_company',
      targetId: req.params.id,
      targetLabel: existing.name,
    });
    res.json({ ok: true, retentionDays: TRASH_RETENTION_DAYS });
  });

  // Search & list documents with combinable filters + server-side pagination & sorting
  app.get('/api/documents', requireAuth, requireSubPermission('read', 'readBrowse'), (req: AuthedRequest, res) => {
    const user = req.user!;
    const conditions: string[] = ['d.deleted_at IS NULL', ACTIVE_HIERARCHY_WHERE];
    const params: any[] = [];

    const {
      q,
      siteId,
      classificationId,
      yearId,
      monthId,
      companyId,
      subCompanyId,
      documentTypeId,
      format,
      dateFrom,
      dateTo,
      sortBy,
      sortDir,
    } = req.query;

    if (typeof siteId === 'string' && siteId) {
      conditions.push('gc.site_id = ?');
      params.push(siteId);
    }
    if (typeof classificationId === 'string' && classificationId) {
      conditions.push('gc.id = ?');
      params.push(classificationId);
    }
    if (typeof yearId === 'string' && yearId) {
      conditions.push('y.id = ?');
      params.push(yearId);
    }
    if (typeof monthId === 'string' && monthId) {
      conditions.push('m.id = ?');
      params.push(monthId);
    }
    if (typeof companyId === 'string' && companyId) {
      conditions.push('c.id = ?');
      params.push(companyId);
    }
    if (typeof subCompanyId === 'string' && subCompanyId) {
      conditions.push('sc.id = ?');
      params.push(subCompanyId);
    }
    if (typeof documentTypeId === 'string' && documentTypeId) {
      conditions.push('d.document_type_id = ?');
      params.push(documentTypeId);
    }
    if (typeof format === 'string' && ['pdf', 'image', 'text'].includes(format)) {
      conditions.push('d.format = ?');
      params.push(format);
    }
    if (typeof dateFrom === 'string' && dateFrom) {
      conditions.push('substr(d.created_at, 1, 10) >= ?');
      params.push(dateFrom);
    }
    const tag = typeof req.query.tag === 'string' ? req.query.tag.trim() : '';
    if (tag) {
      conditions.push('lower(d.tags_json) LIKE ?');
      params.push(`%${tag.toLowerCase()}%`);
    }
    if (typeof dateTo === 'string' && dateTo) {
      conditions.push('substr(d.created_at, 1, 10) <= ?');
      params.push(dateTo);
    }
    if (typeof q === 'string' && q.trim()) {
      const like = `%${q.trim().toLowerCase()}%`;
      conditions.push(
        `(lower(d.title) LIKE ? OR lower(d.original_filename) LIKE ? OR lower(d.notes) LIKE ? OR lower(d.tags_json) LIKE ? OR (gc.classification_type = 'assurance' AND c.name != ? AND lower(c.name) LIKE ?) OR (sc.name != ? AND lower(sc.name) LIKE ?) OR lower(dt.label) LIKE ?)`
      );
      params.push(like, like, like, like, INTERNAL_COMPANY_NAME, like, CENTRE_LEAF_GROUP_NAME, like, like);
    }

    // Strict RBAC scope filtering directly in SQL so COUNT/LIMIT/OFFSET remain exact at 10-year scale
    const scopeClause = buildDocumentScopeClause(user, params);
    if (scopeClause === 'EMPTY') {
      res.json({
        documents: [],
        pagination: { page: 1, pageSize: 25, total: 0, totalPages: 1 },
      });
      return;
    }
    if (scopeClause) {
      conditions.push(scopeClause);
    }

    const whereClause = `WHERE ${conditions.join(' AND ')}`;
    const dir = sortDir === 'asc' ? 'ASC' : 'DESC';
    const orderExpr =
      sortBy === 'title'
        ? `lower(d.title) ${dir}, d.created_at DESC`
        : sortBy === 'type'
          ? `lower(dt.label) ${dir}, d.created_at DESC`
          : `d.created_at ${dir}`;

    const totalRow = db
      .prepare(
        `SELECT COUNT(*) AS total
         FROM documents d
         JOIN sub_companies sc ON sc.id = d.sub_company_id
         JOIN companies c ON c.id = sc.company_id
         JOIN months m ON m.id = c.month_id
         JOIN years y ON y.id = m.year_id
         JOIN ged_classifications gc ON gc.id = y.classification_id
         JOIN ged_sites gs ON gs.id = gc.site_id
         JOIN document_types dt ON dt.id = d.document_type_id
         ${whereClause}`
      )
      .get(...params) as { total: number };
    const total = totalRow?.total ?? 0;

    const rawPage = typeof req.query.page === 'string' ? Number.parseInt(req.query.page, 10) : 1;
    const rawPageSize = typeof req.query.pageSize === 'string' ? Number.parseInt(req.query.pageSize, 10) : 25;
    const pageSize = Math.min(100, Math.max(5, Number.isNaN(rawPageSize) ? 25 : rawPageSize));
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const page = Math.min(totalPages, Math.max(1, Number.isNaN(rawPage) ? 1 : rawPage));
    const offset = (page - 1) * pageSize;

    const sql = `${DOC_SELECT_JOIN} ${whereClause} ORDER BY ${orderExpr} LIMIT ? OFFSET ?`;
    const rows = db.prepare(sql).all(...params, pageSize, offset) as any[];
    const docs = rows.map(mapDocumentRow);

    res.json({
      documents: docs,
      pagination: { page, pageSize, total, totalPages },
    });
  });

  // Export filtered documents list as formula-safe CSV
  app.get(
    '/api/documents/export-csv',
    requireAuth,
    requireSubPermission('read', 'readBrowse'),
    requireSubPermission('download', 'exportCsv'),
    (req: AuthedRequest, res) => {
      const user = req.user!;
      const conditions: string[] = ['d.deleted_at IS NULL', ACTIVE_HIERARCHY_WHERE];
      const params: any[] = [];

      const {
        q,
        siteId,
        classificationId,
        yearId,
        monthId,
        companyId,
        subCompanyId,
        documentTypeId,
        format,
        dateFrom,
        dateTo,
        sortBy,
        sortDir,
      } = req.query;

      if (typeof siteId === 'string' && siteId) {
        conditions.push('gc.site_id = ?');
        params.push(siteId);
      }
      if (typeof classificationId === 'string' && classificationId) {
        conditions.push('gc.id = ?');
        params.push(classificationId);
      }
      if (typeof yearId === 'string' && yearId) {
        conditions.push('y.id = ?');
        params.push(yearId);
      }
      if (typeof monthId === 'string' && monthId) {
        conditions.push('m.id = ?');
        params.push(monthId);
      }
      if (typeof companyId === 'string' && companyId) {
        conditions.push('c.id = ?');
        params.push(companyId);
      }
      if (typeof subCompanyId === 'string' && subCompanyId) {
        conditions.push('sc.id = ?');
        params.push(subCompanyId);
      }
      if (typeof documentTypeId === 'string' && documentTypeId) {
        conditions.push('d.document_type_id = ?');
        params.push(documentTypeId);
      }
      if (typeof format === 'string' && ['pdf', 'image', 'text'].includes(format)) {
        conditions.push('d.format = ?');
        params.push(format);
      }
      if (typeof dateFrom === 'string' && dateFrom) {
        conditions.push('substr(d.created_at, 1, 10) >= ?');
        params.push(dateFrom);
      }
      const tag = typeof req.query.tag === 'string' ? req.query.tag.trim() : '';
      if (tag) {
        conditions.push('lower(d.tags_json) LIKE ?');
        params.push(`%${tag.toLowerCase()}%`);
      }
      if (typeof dateTo === 'string' && dateTo) {
        conditions.push('substr(d.created_at, 1, 10) <= ?');
        params.push(dateTo);
      }
      if (typeof q === 'string' && q.trim()) {
        const like = `%${q.trim().toLowerCase()}%`;
        conditions.push(
          `(lower(d.title) LIKE ? OR lower(d.original_filename) LIKE ? OR lower(d.notes) LIKE ? OR lower(d.tags_json) LIKE ? OR (gc.classification_type = 'assurance' AND c.name != ? AND lower(c.name) LIKE ?) OR (sc.name != ? AND lower(sc.name) LIKE ?) OR lower(dt.label) LIKE ?)`
        );
        params.push(like, like, like, like, INTERNAL_COMPANY_NAME, like, CENTRE_LEAF_GROUP_NAME, like, like);
      }

      const scopeClause = buildDocumentScopeClause(user, params);
      let rows: any[] = [];
      if (scopeClause !== 'EMPTY') {
        if (scopeClause) conditions.push(scopeClause);
        const whereClause = `WHERE ${conditions.join(' AND ')}`;
        const dir = sortDir === 'asc' ? 'ASC' : 'DESC';
        const orderExpr =
          sortBy === 'title'
            ? `lower(d.title) ${dir}, d.created_at DESC`
            : sortBy === 'type'
              ? `lower(dt.label) ${dir}, d.created_at DESC`
              : `d.created_at ${dir}`;
        rows = db.prepare(`${DOC_SELECT_JOIN} ${whereClause} ORDER BY ${orderExpr} LIMIT 5000`).all(...params) as any[];
      }

      const csvHeaders = [
        'Titre',
        'Fichier',
        'Type',
        'Format',
        'Site',
        'Classeur',
        'Année',
        'Mois',
        'Assurance',
        'Groupe / Centre',
        'Auteur',
        'Date d’ajout',
        'Tags',
        'Notes',
      ];
      const csvRows = rows.map((r) => {
        const doc = mapDocumentRow(r);
        const isCentreCls = doc.classificationType === 'centre' || doc.companyName === INTERNAL_COMPANY_NAME;
        return [
          doc.title,
          doc.originalFilename,
          doc.documentTypeLabel,
          doc.format.toUpperCase(),
          r.site_name || '',
          doc.classificationName || '',
          doc.yearLabel,
          doc.monthLabel,
          isCentreCls ? '' : doc.companyName,
          doc.subCompanyName,
          doc.authorName,
          doc.createdAt.slice(0, 19).replace('T', ' '),
          doc.tags.map((t) => t.name).join(', '),
          doc.notes,
        ];
      });

      const content = buildSafeCsvContent(csvHeaders, csvRows);
      const stamp = new Date().toISOString().slice(0, 10);
      recordAuditLog({
        userId: user.id,
        username: user.username,
        userFullName: user.fullName,
        action: 'document.export_csv',
        actionLabel: 'Export CSV des documents',
        category: 'document',
        targetType: 'document',
        targetLabel: `${csvRows.length} document(s)`,
      });
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="documents-arch-${stamp}.csv"`);
      res.setHeader('Cache-Control', 'private, no-store');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Content-Security-Policy', "sandbox; default-src 'none'");
      res.send(Buffer.from(content, 'utf8'));
    }
  );

  // Upload or save scanned documents (STRICTLY inside a sub-company)
  app.post('/api/documents/upload', requireAuth, requirePermission('uploadScan'), (req: AuthedRequest, res) => {
    documentUpload.array('files', 20)(req, res, (err) => {
      if (err) {
        res.status(400).json({ error: err.message || 'Erreur lors du téléversement.' });
        return;
      }

      const files = (req.files as Express.Multer.File[]) || [];
      const movedRelativePaths: string[] = [];
      const cleanupFiles = () => {
        for (const f of files) {
          const p = resolveConfinedPath(TMP_UPLOADS_DIR, f.filename);
          if (p && fs.existsSync(p)) {
            try {
              fs.unlinkSync(p);
            } catch {
              // ignore cleanup errors
            }
          }
        }
        for (const rel of movedRelativePaths) {
          deleteUploadFileSafely(rel);
        }
      };

      const uploadSource = req.body?.uploadSource === 'scan' ? 'scanDocuments' : 'uploadFiles';
      if (!hasSubPermission(req.user!, 'uploadScan', uploadSource)) {
        cleanupFiles();
        res.status(403).json({
          error:
            uploadSource === 'scanDocuments'
              ? 'Vous ne disposez pas du droit de numérisation.'
              : 'Vous ne disposez pas du droit de téléversement de fichiers.',
        });
        return;
      }

      const subCompanyId = typeof req.body?.subCompanyId === 'string' ? req.body.subCompanyId.trim() : '';
      const documentTypeId = typeof req.body?.documentTypeId === 'string' ? req.body.documentTypeId.trim() : '';

      if (!subCompanyId) {
        cleanupFiles();
        res.status(400).json({
          error: 'Règle métier : les documents ne peuvent être déposés qu’à l’intérieur d’un groupe.',
        });
        return;
      }

      const hierarchy = getSubCompanyHierarchy(subCompanyId);
      if (!hierarchy) {
        cleanupFiles();
        res.status(404).json({ error: 'Groupe cible introuvable.' });
        return;
      }
      if (
        !canAccessHierarchy(req.user!, {
          siteId: hierarchy.siteId,
          classificationId: hierarchy.classificationId,
          companyId: hierarchy.companyId,
          subCompanyId: hierarchy.subCompanyId,
        })
      ) {
        cleanupFiles();
        res.status(403).json({ error: 'Accès refusé pour ce dossier.' });
        return;
      }

      const docType = db.prepare('SELECT id FROM document_types WHERE id = ? AND deleted_at IS NULL').get(documentTypeId);
      if (!docType) {
        cleanupFiles();
        res.status(400).json({ error: 'Le type de document est obligatoire.' });
        return;
      }

      if (files.length === 0) {
        res.status(400).json({ error: 'Aucun fichier sélectionné.' });
        return;
      }

      // Parse optional client-supplied UTF-8 original filenames array for belt-and-suspenders encoding safety
      let clientOriginalNames: string[] = [];
      if (typeof req.body?.originalFileNames === 'string') {
        try {
          const parsed = JSON.parse(req.body.originalFileNames);
          if (Array.isArray(parsed)) {
            clientOriginalNames = parsed.map((v) => (typeof v === 'string' ? v : ''));
          }
        } catch {
          clientOriginalNames = [];
        }
      }

      // Validate all file formats & file signatures before moving into the hierarchical /data/uploads tree
      const preparedMeta: Array<{
        file: Express.Multer.File;
        originalFilename: string;
        ext: string;
        fmt: DocumentFormat;
      }> = [];
      for (let i = 0; i < files.length; i++) {
        const f = files[i];
        const decodedMulterName = normalizeUploadedFilename(f.originalname || f.filename);
        const multerExt = path.extname(decodedMulterName).toLowerCase();
        const clientCandidate = clientOriginalNames[i]
          ? normalizeUploadedFilename(clientOriginalNames[i])
          : '';
        const clientExt = clientCandidate ? path.extname(clientCandidate).toLowerCase() : '';
        const originalFilename =
          clientCandidate && clientExt === multerExt ? clientCandidate : decodedMulterName;
        const ext = path.extname(originalFilename).toLowerCase();
        const fmt = detectDocumentFormat(ext, f.mimetype);
        if (!fmt) {
          cleanupFiles();
          res.status(400).json({ error: `Format non pris en charge pour ${originalFilename}.` });
          return;
        }
        const stagedPath = resolveConfinedPath(TMP_UPLOADS_DIR, f.filename);
        if (!stagedPath || !validateFileMagicBytes(stagedPath, ext)) {
          cleanupFiles();
          res.status(400).json({
            error: `Le contenu du fichier « ${originalFilename} » ne correspond pas à son extension.`,
          });
          return;
        }
        preparedMeta.push({ file: f, originalFilename, ext, fmt });
      }

      const customTitle =
        typeof req.body?.title === 'string'
          ? fixUtf8Mojibake(req.body.title).trim().slice(0, MAX_DOC_TITLE_LENGTH)
          : '';
      const notes =
        typeof req.body?.notes === 'string' ? req.body.notes.trim().slice(0, MAX_DOC_NOTES_LENGTH) : '';
      const tags = sanitizeDocumentTags(req.body?.tags);
      const metadata = sanitizeDocumentMetadata(req.body?.metadata);

      const now = new Date().toISOString();
      const createdIds: string[] = [];

      const insertStmt = db.prepare(
        `INSERT INTO documents (
          id, sub_company_id, title, original_filename, stored_filename, format, mime_type,
          size_bytes, document_type_id, tags_json, metadata_json, notes, author_id, author_name, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );

      const stagedMoves: Array<{
        docId: string;
        finalTitle: string;
        originalFilename: string;
        storedRelativePath: string;
        fmt: DocumentFormat;
        contentType: string;
        size: number;
      }> = [];

      try {
        for (let i = 0; i < preparedMeta.length; i++) {
          const { file: f, originalFilename, ext, fmt } = preparedMeta[i];
          const stagedPath = resolveConfinedPath(TMP_UPLOADS_DIR, f.filename);
          const allocated = allocateUniqueUploadFilePath(subCompanyId, originalFilename || f.filename, ext);
          if (!stagedPath || !fs.existsSync(stagedPath) || !allocated) {
            throw new Error('Chemin de stockage invalide.');
          }
          moveFileSafely(stagedPath, allocated.fullPath);
          movedRelativePaths.push(allocated.storedRelativePath);

          const docId = createId('doc');
          const baseName = path.basename(originalFilename, ext).slice(0, MAX_DOC_TITLE_LENGTH);
          const finalTitle = (
            customTitle && preparedMeta.length === 1
              ? customTitle
              : customTitle && preparedMeta.length > 1
                ? `${customTitle} (${i + 1})`
                : baseName
          ).slice(0, MAX_DOC_TITLE_LENGTH);

          stagedMoves.push({
            docId,
            finalTitle,
            originalFilename,
            storedRelativePath: allocated.storedRelativePath,
            fmt,
            contentType: getSafeContentType(ext, f.mimetype),
            size: f.size,
          });
        }

        const insertTx = db.transaction(() => {
          const tagsJson = JSON.stringify(tags);
          const metadataJson = JSON.stringify(metadata);
          for (const item of stagedMoves) {
            insertStmt.run(
              item.docId,
              subCompanyId,
              item.finalTitle,
              item.originalFilename,
              item.storedRelativePath,
              item.fmt,
              item.contentType,
              item.size,
              documentTypeId,
              tagsJson,
              metadataJson,
              notes,
              req.user!.id,
              req.user!.fullName,
              now
            );
            createdIds.push(item.docId);
          }
        });
        insertTx();
      } catch (moveErr) {
        cleanupFiles();
        console.error('Upload move error:', moveErr);
        res.status(500).json({ error: 'Erreur lors de l’enregistrement du fichier sur le stockage.' });
        return;
      }

      const placeholders = createdIds.map(() => '?').join(',');
      const createdRows = db
        .prepare(`${DOC_SELECT_JOIN} WHERE d.id IN (${placeholders})`)
        .all(...createdIds) as any[];

      for (const created of createdRows) {
        recordAuditLog({
          userId: req.user!.id,
          username: req.user!.username,
          userFullName: req.user!.fullName,
          action: 'document.upload',
          actionLabel: 'Ajout de document',
          category: 'document',
          targetType: 'document',
          targetId: created.id,
          targetLabel: created.title,
          details: `${formatDocumentAuditLocation(created)} (${created.document_type_label})`,
        });
      }

      res.status(201).json({ documents: createdRows.map(mapDocumentRow) });
    });
  });

  // Physical scanner discovery & acquisition (SANE / local installed scanner)
  const runExecFileBuffer = (
    cmd: string,
    args: string[],
    options: { timeout: number; maxBuffer: number }
  ): Promise<Buffer> =>
    new Promise((resolve, reject) => {
      execFile(cmd, args, { ...options, encoding: 'buffer' }, (error, stdout) => {
        if (error) {
          reject(error);
          return;
        }
        resolve(Buffer.isBuffer(stdout) ? stdout : Buffer.from(stdout || ''));
      });
    });

  const parseScanimageOutput = (text: string): Array<{ id: string; label: string; source: 'sane' }> => {
    const devices: Array<{ id: string; label: string; source: 'sane' }> = [];
    const seen = new Set<string>();
    for (const rawLine of text.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line) continue;
      if (line.includes('\t')) {
        const [idPart, ...rest] = line.split('\t');
        const id = idPart.trim();
        const label = rest.join(' ').trim() || id;
        if (id && !seen.has(id)) {
          seen.add(id);
          devices.push({ id, label, source: 'sane' });
        }
        continue;
      }
      const match = line.match(/^device\s+`([^']+)'\s+is\s+a\s+(.+)$/i);
      if (match) {
        const id = match[1].trim();
        const label = match[2].trim();
        if (id && !seen.has(id)) {
          seen.add(id);
          devices.push({ id, label, source: 'sane' });
        }
      }
    }
    return devices;
  };

  app.get(
    '/api/scanner/devices',
    requireAuth,
    requireSubPermission('uploadScan', 'scanDocuments'),
    async (_req: AuthedRequest, res) => {
      try {
        const out = await runExecFileBuffer('scanimage', ['-f', '%d\t%v %m (%t)\n'], {
          timeout: 6000,
          maxBuffer: 1024 * 1024,
        });
        const devices = parseScanimageOutput(out.toString('utf8'));
        res.json({ available: true, devices });
      } catch (err: any) {
        if (err?.code === 'ENOENT') {
          res.json({
            available: false,
            devices: [],
            message: 'Aucun service SANE (scanimage) détecté sur le poste serveur.',
          });
          return;
        }
        try {
          const fallbackOut = await runExecFileBuffer('scanimage', ['-L'], {
            timeout: 6000,
            maxBuffer: 1024 * 1024,
          });
          const devices = parseScanimageOutput(fallbackOut.toString('utf8'));
          res.json({ available: true, devices });
        } catch (fallbackErr: any) {
          res.json({
            available: fallbackErr?.code !== 'ENOENT',
            devices: [],
            message:
              fallbackErr?.code === 'ENOENT'
                ? 'Aucun service SANE (scanimage) détecté sur le poste serveur.'
                : 'Impossible d’interroger les pilotes de scanner installés.',
          });
        }
      }
    }
  );

  app.post(
    '/api/scanner/scan',
    requireAuth,
    requireSubPermission('uploadScan', 'scanDocuments'),
    async (req: AuthedRequest, res) => {
      const deviceId = typeof req.body?.deviceId === 'string' ? req.body.deviceId.trim() : '';
      const rawResolution = Number(req.body?.resolution ?? 300);
      const rawColorMode = typeof req.body?.colorMode === 'string' ? req.body.colorMode.trim() : 'Color';

      if (
        !deviceId ||
        deviceId.length > 240 ||
        deviceId.startsWith('-') ||
        !/^[a-zA-Z0-9_.:/+@\- ]+$/.test(deviceId)
      ) {
        res.status(400).json({ error: 'Identifiant de scanner invalide.' });
        return;
      }

      const resolution = rawResolution === 150 || rawResolution === 300 || rawResolution === 600 ? rawResolution : 300;
      const colorMode =
        rawColorMode === 'Color' || rawColorMode === 'Gray' || rawColorMode === 'Lineart' ? rawColorMode : 'Color';

      try {
        const pngBuffer = await runExecFileBuffer(
          'scanimage',
          ['--device-name', deviceId, '--resolution', String(resolution), '--mode', colorMode, '--format=png'],
          {
            timeout: 45000,
            maxBuffer: 25 * 1024 * 1024,
          }
        );

        if (!pngBuffer || pngBuffer.length === 0) {
          res.status(502).json({ error: 'Le scanner n’a renvoyé aucune image.' });
          return;
        }

        res.json({
          mimeType: 'image/png',
          dataBase64: pngBuffer.toString('base64'),
        });
      } catch (err: any) {
        if (err?.code === 'ENOENT') {
          res.status(503).json({
            error: 'Pilote de numérisation SANE introuvable sur le poste serveur.',
          });
          return;
        }
        if (err?.killed || err?.signal === 'SIGTERM') {
          res.status(504).json({
            error: 'Le scanner n’a pas répondu dans le délai imparti.',
          });
          return;
        }
        res.status(502).json({
          error: 'Échec de l’ouverture ou de la numérisation depuis le scanner sélectionné.',
        });
      }
    }
  );

  app.get(
    '/api/scanner/extension.zip',
    requireAuth,
    requireSubPermission('uploadScan', 'scanDocuments'),
    (req: AuthedRequest, res) => {
      const host = String(req.headers['x-forwarded-host'] || req.headers.host || '')
        .split(',')[0]
        .trim();
      const proto = isSecureRequest(req) ? 'https' : 'http';
      const requestOrigin = host ? `${proto}://${host}` : undefined;

      const zipfile = new yazl.ZipFile();
      const files = getBrowserExtensionFiles(requestOrigin);
      for (const f of files) {
        zipfile.addBuffer(Buffer.from(f.content, 'utf8'), `arch-scan/${f.name}`);
      }
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'private, no-store');
      res.setHeader('Content-Security-Policy', "sandbox; default-src 'none'");
      res.setHeader('Content-Disposition', 'attachment; filename="Arch-Scan.zip"');
      zipfile.outputStream.pipe(res);
      zipfile.end();
    }
  );

  // Update document metadata
  app.patch('/api/documents/:id', requireAuth, requireSubPermission('uploadScan', 'editMetadata'), (req: AuthedRequest, res) => {
    const existing = db
      .prepare(`${DOC_SELECT_JOIN} WHERE d.id = ? AND d.deleted_at IS NULL AND ${ACTIVE_HIERARCHY_WHERE}`)
      .get(req.params.id) as any;
    if (!existing) {
      res.status(404).json({ error: 'Document introuvable.' });
      return;
    }
    if (
      !canAccessHierarchy(req.user!, {
        siteId: existing.site_id,
        classificationId: existing.classification_id,
        companyId: existing.company_id,
        subCompanyId: existing.sub_company_id,
      })
    ) {
      res.status(403).json({ error: 'Accès refusé pour ce document.' });
      return;
    }

    const title =
      typeof req.body?.title === 'string' && req.body.title.trim()
        ? req.body.title.trim().slice(0, MAX_DOC_TITLE_LENGTH)
        : existing.title;
    const documentTypeId =
      typeof req.body?.documentTypeId === 'string' && req.body.documentTypeId
        ? req.body.documentTypeId
        : existing.document_type_id;
    const notes =
      typeof req.body?.notes === 'string' ? req.body.notes.trim().slice(0, MAX_DOC_NOTES_LENGTH) : existing.notes;
    const tags = Array.isArray(req.body?.tags)
      ? sanitizeDocumentTags(req.body.tags)
      : parseDocumentTags(existing.tags_json);

    const metadata =
      req.body?.metadata && typeof req.body.metadata === 'object' && !Array.isArray(req.body.metadata)
        ? sanitizeDocumentMetadata(req.body.metadata)
        : parseDocumentMetadata(existing.metadata_json);

    const typeExists = db.prepare('SELECT id FROM document_types WHERE id = ? AND deleted_at IS NULL').get(documentTypeId);
    if (!typeExists) {
      res.status(400).json({ error: 'Type de document invalide.' });
      return;
    }

    db.prepare('UPDATE documents SET title = ?, document_type_id = ?, notes = ?, tags_json = ?, metadata_json = ? WHERE id = ?').run(
      title,
      documentTypeId,
      notes,
      JSON.stringify(tags),
      JSON.stringify(metadata),
      req.params.id
    );

    const updated = db.prepare(`${DOC_SELECT_JOIN} WHERE d.id = ?`).get(req.params.id) as any;
    recordAuditLog({
      userId: req.user!.id,
      username: req.user!.username,
      userFullName: req.user!.fullName,
      action: 'document.update',
      actionLabel: 'Modification de document',
      category: 'document',
      targetType: 'document',
      targetId: req.params.id,
      targetLabel: title,
      details: formatDocumentAuditLocation(updated),
    });
    res.json({ document: mapDocumentRow(updated) });
  });

  // Stream document binary safely for preview, print, or download
  app.get('/api/documents/:id/file', requireAuth, (req: AuthedRequest, res) => {
    const isDownload = req.query.download === '1';
    const user = req.user!;

    if (isDownload && !hasSubPermission(user, 'download', 'downloadFiles')) {
      res.status(403).json({ error: 'Vous n’avez pas l’autorisation de télécharger ce document.' });
      return;
    }
    if (!isDownload && !hasSubPermission(user, 'read', 'readPreview') && !user.permissions.print) {
      res.status(403).json({ error: 'Vous n’avez pas l’autorisation de consulter ce document.' });
      return;
    }

    const row = db
      .prepare(
        `SELECT d.*,
                dt.label as document_type_label,
                dt.color as document_type_color,
                sc.name as sub_company_name,
                c.id as company_id,
                c.name as company_name,
                m.id as month_id,
                m.label as month_label,
                y.id as year_id,
                y.label as year_label,
                gc.id as classification_id,
                gc.site_id as site_id,
                gs.name as site_name,
                gc.name as classification_name,
                gc.classification_type as classification_type,
                sc.deleted_at as sc_deleted_at,
                c.deleted_at as c_deleted_at,
                m.deleted_at as m_deleted_at,
                y.deleted_at as y_deleted_at,
                gc.deleted_at as gc_deleted_at,
                gs.deleted_at as gs_deleted_at
         FROM documents d
         JOIN document_types dt ON dt.id = d.document_type_id
         JOIN sub_companies sc ON sc.id = d.sub_company_id
         JOIN companies c ON c.id = sc.company_id
         JOIN months m ON m.id = c.month_id
         JOIN years y ON y.id = m.year_id
         JOIN ged_classifications gc ON gc.id = y.classification_id
         JOIN ged_sites gs ON gs.id = gc.site_id
         WHERE d.id = ?`
      )
      .get(req.params.id) as any;
    if (!row) {
      res.status(404).json({ error: 'Document introuvable.' });
      return;
    }
    const isInTrash = Boolean(
      row.deleted_at ||
        row.sc_deleted_at ||
        row.c_deleted_at ||
        row.m_deleted_at ||
        row.y_deleted_at ||
        row.gc_deleted_at ||
        row.gs_deleted_at
    );
    if (
      isInTrash &&
      !user.isAdmin &&
      !hasSubPermission(user, 'trashManage', 'trashRestore') &&
      !hasSubPermission(user, 'trashManage', 'trashPurge')
    ) {
      res.status(403).json({ error: 'Ce document ou son dossier parent est dans la corbeille.' });
      return;
    }
    if (
      !canAccessHierarchy(user, {
        siteId: row.site_id,
        classificationId: row.classification_id,
        companyId: row.company_id,
        subCompanyId: row.sub_company_id,
      })
    ) {
      res.status(403).json({ error: 'Accès refusé pour ce document.' });
      return;
    }

    const filePath = resolveConfinedUploadPath(row.stored_filename);
    if (!filePath || !fs.existsSync(filePath)) {
      res.status(404).json({ error: 'Fichier binaire introuvable sur le stockage.' });
      return;
    }

    if (isDownload) {
      recordAuditLog({
        userId: user.id,
        username: user.username,
        userFullName: user.fullName,
        action: 'document.download',
        actionLabel: 'Téléchargement',
        category: 'document',
        targetType: 'document',
        targetId: row.id,
        targetLabel: row.title,
        details: formatDocumentAuditLocation(row),
      });
    }

    const ext = path.extname(row.original_filename || row.stored_filename).toLowerCase();
    const contentType = getSafeContentType(ext, row.mime_type);

    res.setHeader('Content-Type', contentType);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('Content-Security-Policy', "sandbox; default-src 'none'");
    res.setHeader(
      'Content-Disposition',
      buildContentDispositionHeader(isDownload ? 'attachment' : 'inline', row.original_filename)
    );
    res.sendFile(filePath);
  });

  // Copy or Move documents across sub-companies (even across different years/months/companies)
  app.post('/api/documents/clipboard', requireAuth, requirePermission('moveCopy'), (req: AuthedRequest, res) => {
    const user = req.user!;
    const action = req.body?.action === 'copy' ? 'copy' : req.body?.action === 'move' ? 'move' : null;
    const documentIds = Array.isArray(req.body?.documentIds)
      ? Array.from(
          new Set(req.body.documentIds.filter((id: unknown): id is string => typeof id === 'string' && id.trim().length > 0))
        ).slice(0, MAX_BATCH_IDS)
      : [];
    const targetSubCompanyId = typeof req.body?.targetSubCompanyId === 'string' ? req.body.targetSubCompanyId : '';

    if (!action || documentIds.length === 0 || !targetSubCompanyId) {
      res.status(400).json({ error: 'Paramètres de copie/déplacement invalides.' });
      return;
    }

    const requiredMoveCopySub = action === 'copy' ? 'copyDocuments' : 'moveDocuments';
    if (!hasSubPermission(user, 'moveCopy', requiredMoveCopySub)) {
      res.status(403).json({
        error:
          action === 'copy'
            ? 'Vous ne disposez pas du droit de copier des documents.'
            : 'Vous ne disposez pas du droit de déplacer des documents.',
      });
      return;
    }

    const targetHierarchy = getSubCompanyHierarchy(targetSubCompanyId);
    if (!targetHierarchy) {
      res.status(404).json({ error: 'Groupe de destination introuvable.' });
      return;
    }
    if (
      !canAccessHierarchy(user, {
        siteId: targetHierarchy.siteId,
        classificationId: targetHierarchy.classificationId,
        companyId: targetHierarchy.companyId,
        subCompanyId: targetHierarchy.subCompanyId,
      })
    ) {
      res.status(403).json({ error: 'Accès refusé pour le dossier de destination.' });
      return;
    }

    const placeholders = documentIds.map(() => '?').join(',');
    const sourceRows = db
      .prepare(`${DOC_SELECT_JOIN} WHERE d.id IN (${placeholders}) AND d.deleted_at IS NULL AND ${ACTIVE_HIERARCHY_WHERE}`)
      .all(...documentIds) as any[];

    if (sourceRows.length === 0) {
      res.status(404).json({ error: 'Aucun document valide trouvé.' });
      return;
    }

    for (const row of sourceRows) {
      if (
        !canAccessHierarchy(user, {
          siteId: row.site_id,
          classificationId: row.classification_id,
          companyId: row.company_id,
          subCompanyId: row.sub_company_id,
        })
      ) {
        res.status(403).json({ error: `Accès refusé pour le document « ${row.title} ».` });
        return;
      }
    }

    const now = new Date().toISOString();
    let affected = 0;

    if (action === 'move') {
      const updateStmt = db.prepare('UPDATE documents SET sub_company_id = ?, stored_filename = ? WHERE id = ?');
      for (const row of sourceRows) {
        if (row.sub_company_id === targetSubCompanyId) {
          affected++;
          continue;
        }
        const srcPath = resolveConfinedUploadPath(row.stored_filename);
        const ext = path.extname(row.original_filename || row.stored_filename).toLowerCase();
        const desiredName = row.original_filename || path.posix.basename(row.stored_filename);
        const allocated = allocateUniqueUploadFilePath(targetSubCompanyId, desiredName, ext);
        if (!allocated) continue;

        if (srcPath && fs.existsSync(srcPath)) {
          moveFileSafely(srcPath, allocated.fullPath);
        }
        updateStmt.run(targetSubCompanyId, allocated.storedRelativePath, row.id);
        affected++;
      }
    } else {
      const insertStmt = db.prepare(
        `INSERT INTO documents (
          id, sub_company_id, title, original_filename, stored_filename, format, mime_type,
          size_bytes, document_type_id, tags_json, metadata_json, notes, author_id, author_name, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );
      for (const row of sourceRows) {
        const srcPath = resolveConfinedUploadPath(row.stored_filename);
        if (!srcPath || !fs.existsSync(srcPath)) continue;
        const ext = path.extname(row.original_filename || row.stored_filename).toLowerCase();
        const desiredName = row.original_filename || path.posix.basename(row.stored_filename);
        const allocated = allocateUniqueUploadFilePath(targetSubCompanyId, desiredName, ext);
        if (!allocated) continue;
        fs.copyFileSync(srcPath, allocated.fullPath);

        const sameFolder = row.sub_company_id === targetSubCompanyId;
        const copyTitle = sameFolder ? `${row.title} (Copie)` : row.title;

        insertStmt.run(
          createId('doc'),
          targetSubCompanyId,
          copyTitle,
          row.original_filename,
          allocated.storedRelativePath,
          row.format,
          row.mime_type,
          row.size_bytes,
          row.document_type_id,
          row.tags_json,
          row.metadata_json || '{}',
          row.notes,
          user.id,
          user.fullName,
          now
        );
        affected++;
      }
    }

    recordAuditLog({
      userId: user.id,
      username: user.username,
      userFullName: user.fullName,
      action: action === 'copy' ? 'document.copy' : 'document.move',
      actionLabel: action === 'copy' ? 'Copie de document' : 'Déplacement de document',
      category: 'document',
      targetType: 'document',
      targetId: sourceRows[0]?.id ?? null,
      targetLabel: sourceRows.length === 1 ? sourceRows[0].title : `${affected} documents`,
      details: `${affected} élément(s) ${action === 'copy' ? 'copié(s)' : 'déplacé(s)'}`,
    });

    res.json({ ok: true, action, affected });
  });

  // Soft delete documents -> Trash (Corbeille)
  app.post('/api/documents/trash', requireAuth, requireSubPermission('trashManage', 'trashPut'), (req: AuthedRequest, res) => {
    const user = req.user!;
    const documentIds = Array.isArray(req.body?.documentIds)
      ? Array.from(
          new Set(req.body.documentIds.filter((id: unknown): id is string => typeof id === 'string' && id.trim().length > 0))
        ).slice(0, MAX_BATCH_IDS)
      : [];
    if (documentIds.length === 0) {
      res.status(400).json({ error: 'Aucun document sélectionné.' });
      return;
    }

    const placeholders = documentIds.map(() => '?').join(',');
    const rows = db
      .prepare(`${DOC_SELECT_JOIN} WHERE d.id IN (${placeholders}) AND d.deleted_at IS NULL AND ${ACTIVE_HIERARCHY_WHERE}`)
      .all(...documentIds) as any[];

    const now = new Date().toISOString();
    const stmt = db.prepare('UPDATE documents SET deleted_at = ?, deleted_by_name = ? WHERE id = ?');
    let count = 0;

    for (const row of rows) {
      if (
        !canAccessHierarchy(user, {
          siteId: row.site_id,
          classificationId: row.classification_id,
          companyId: row.company_id,
          subCompanyId: row.sub_company_id,
        })
      ) {
        continue;
      }
      stmt.run(now, user.fullName, row.id);
      recordAuditLog({
        userId: user.id,
        username: user.username,
        userFullName: user.fullName,
        action: 'document.trash',
        actionLabel: 'Mise à la corbeille',
        category: 'document',
        targetType: 'document',
        targetId: row.id,
        targetLabel: row.title,
        details: formatDocumentAuditLocation(row),
      });
      count++;
    }

    res.json({ ok: true, count, retentionDays: TRASH_RETENTION_DAYS });
  });

  // List Unified Trash (documents, sites, classeurs, years, months, companies, groups/centres, users, document types)
  app.get('/api/trash', requireAuth, (req: AuthedRequest, res) => {
    purgeExpiredTrashDocuments();
    const user = req.user!;
    const allItems = listAccessibleTrashItems(user);
    const total = allItems.length;

    const rawPage = typeof req.query.page === 'string' ? Number.parseInt(req.query.page, 10) : 1;
    const rawPageSize = typeof req.query.pageSize === 'string' ? Number.parseInt(req.query.pageSize, 10) : 25;
    const pageSize = Math.min(100, Math.max(5, Number.isNaN(rawPageSize) ? 25 : rawPageSize));
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const page = Math.min(totalPages, Math.max(1, Number.isNaN(rawPage) ? 1 : rawPage));
    const offset = (page - 1) * pageSize;

    const items = allItems.slice(offset, offset + pageSize);
    const documents = items
      .filter((item): item is TrashItem & { document: DocumentRecord } => item.kind === 'document' && Boolean(item.document))
      .map((item) => item.document);

    res.json({
      items,
      documents,
      pagination: { page, pageSize, total, totalPages },
      retentionDays: TRASH_RETENTION_DAYS,
    });
  });

  const VALID_TRASH_KINDS = new Set<TrashItemKind>([
    'document',
    'site',
    'classification',
    'year',
    'month',
    'company',
    'sub_company',
    'user',
    'document_type',
    'catalog_entity',
    'catalog_group',
  ]);

  function parseRequestedTrashItems(body: any): Array<{ kind: TrashItemKind; id: string }> {
    const out: Array<{ kind: TrashItemKind; id: string }> = [];
    const seen = new Set<string>();
    const addEntry = (kind: unknown, id: unknown) => {
      if (out.length >= MAX_BATCH_IDS) return;
      if (typeof kind !== 'string' || typeof id !== 'string') return;
      const trimmedId = id.trim();
      if (!trimmedId || !VALID_TRASH_KINDS.has(kind as TrashItemKind)) return;
      const key = `${kind}:${trimmedId}`;
      if (seen.has(key)) return;
      seen.add(key);
      out.push({ kind: kind as TrashItemKind, id: trimmedId });
    };

    if (Array.isArray(body?.items)) {
      for (const entry of body.items) {
        addEntry(entry?.kind, entry?.id);
      }
    }
    if (Array.isArray(body?.documentIds)) {
      for (const id of body.documentIds) {
        addEntry('document', id);
      }
    }
    return out;
  }

  class TrashActionError extends Error {
    status: number;
    constructor(status: number, message: string) {
      super(message);
      this.status = status;
    }
  }

  // Restore from Trash
  app.post('/api/trash/restore', requireAuth, requireSubPermission('trashManage', 'trashRestore'), (req: AuthedRequest, res) => {
    const user = req.user!;
    const requested = parseRequestedTrashItems(req.body);
    if (requested.length === 0) {
      res.status(400).json({ error: 'Aucun élément sélectionné.' });
      return;
    }

    const restorePriority: Record<TrashItemKind, number> = {
      site: 1,
      classification: 2,
      year: 3,
      month: 4,
      company: 5,
      sub_company: 6,
      document_type: 7,
      document: 8,
      user: 9,
      catalog_entity: 10,
      catalog_group: 11,
    };
    const ordered = [...requested].sort((a, b) => restorePriority[a.kind] - restorePriority[b.kind]);

    let structureChanged = false;
    const auditEntries: Array<Parameters<typeof recordAuditLog>[0]> = [];
    let count = 0;

    try {
      const runRestore = db.transaction(() => {
        for (const item of ordered) {
          if (item.kind === 'site') {
            const row = db
              .prepare('SELECT id, name FROM ged_sites WHERE id = ? AND deleted_at IS NOT NULL')
              .get(item.id) as { id: string; name: string } | undefined;
            if (!row) continue;
            if (!canAccessSite(user, row.id)) {
              throw new TrashActionError(403, `Accès refusé pour restaurer le site « ${row.name} ».`);
            }
            const dup = db
              .prepare('SELECT id FROM ged_sites WHERE lower(name) = lower(?) AND deleted_at IS NULL AND id != ?')
              .get(row.name, row.id);
            if (dup) {
              throw new TrashActionError(409, `Un site actif nommé « ${row.name} » existe déjà.`);
            }
            db.prepare('UPDATE ged_sites SET deleted_at = NULL, deleted_by_name = NULL WHERE id = ?').run(row.id);
            structureChanged = true;
            auditEntries.push({
              userId: user.id,
              username: user.username,
              userFullName: user.fullName,
              action: 'structure.site_restore',
              actionLabel: 'Restauration de site',
              category: 'structure',
              targetType: 'site',
              targetId: row.id,
              targetLabel: row.name,
            });
            count++;
          } else if (item.kind === 'classification') {
            const row = db
              .prepare(
                `SELECT gc.id, gc.site_id, gc.name, gs.deleted_at as site_deleted_at
                 FROM ged_classifications gc
                 JOIN ged_sites gs ON gs.id = gc.site_id
                 WHERE gc.id = ? AND gc.deleted_at IS NOT NULL`
              )
              .get(item.id) as { id: string; site_id: string; name: string; site_deleted_at: string | null } | undefined;
            if (!row) continue;
            if (row.site_deleted_at) {
              throw new TrashActionError(
                409,
                `Impossible de restaurer le classeur « ${row.name} » tant que son site parent est dans la corbeille.`
              );
            }
            if (!canAccessClassification(user, row.site_id, row.id)) {
              throw new TrashActionError(403, `Accès refusé pour restaurer le classeur « ${row.name} ».`);
            }
            const dup = db
              .prepare(
                'SELECT id FROM ged_classifications WHERE site_id = ? AND lower(name) = lower(?) AND deleted_at IS NULL AND id != ?'
              )
              .get(row.site_id, row.name, row.id);
            if (dup) {
              throw new TrashActionError(409, `Un classeur actif nommé « ${row.name} » existe déjà sur ce site.`);
            }
            db.prepare('UPDATE ged_classifications SET deleted_at = NULL, deleted_by_name = NULL WHERE id = ?').run(row.id);
            structureChanged = true;
            auditEntries.push({
              userId: user.id,
              username: user.username,
              userFullName: user.fullName,
              action: 'structure.classification_restore',
              actionLabel: 'Restauration de classeur',
              category: 'structure',
              targetType: 'classification',
              targetId: row.id,
              targetLabel: row.name,
            });
            count++;
          } else if (item.kind === 'year') {
            const row = db
              .prepare(
                `SELECT y.id, y.classification_id, y.label, gc.site_id,
                        gc.deleted_at as cls_deleted_at, gs.deleted_at as site_deleted_at
                 FROM years y
                 JOIN ged_classifications gc ON gc.id = y.classification_id
                 JOIN ged_sites gs ON gs.id = gc.site_id
                 WHERE y.id = ? AND y.deleted_at IS NOT NULL`
              )
              .get(item.id) as any;
            if (!row) continue;
            if (row.cls_deleted_at || row.site_deleted_at) {
              throw new TrashActionError(
                409,
                `Impossible de restaurer l’année « ${row.label} » tant que son classeur parent est dans la corbeille.`
              );
            }
            if (!canAccessClassification(user, row.site_id, row.classification_id)) {
              throw new TrashActionError(403, `Accès refusé pour restaurer l’année « ${row.label} ».`);
            }
            const dup = db
              .prepare('SELECT id FROM years WHERE classification_id = ? AND label = ? AND deleted_at IS NULL AND id != ?')
              .get(row.classification_id, row.label, row.id);
            if (dup) {
              throw new TrashActionError(409, `L’année active « ${row.label} » existe déjà dans ce classeur.`);
            }
            db.prepare('UPDATE years SET deleted_at = NULL, deleted_by_name = NULL WHERE id = ?').run(row.id);
            structureChanged = true;
            auditEntries.push({
              userId: user.id,
              username: user.username,
              userFullName: user.fullName,
              action: 'structure.year_restore',
              actionLabel: 'Restauration d’année',
              category: 'structure',
              targetType: 'year',
              targetId: row.id,
              targetLabel: row.label,
            });
            count++;
          } else if (item.kind === 'month') {
            const row = db
              .prepare(
                `SELECT m.id, m.year_id, m.month_number, m.label, y.classification_id, gc.site_id,
                        y.deleted_at as year_deleted_at, gc.deleted_at as cls_deleted_at, gs.deleted_at as site_deleted_at
                 FROM months m
                 JOIN years y ON y.id = m.year_id
                 JOIN ged_classifications gc ON gc.id = y.classification_id
                 JOIN ged_sites gs ON gs.id = gc.site_id
                 WHERE m.id = ? AND m.deleted_at IS NOT NULL`
              )
              .get(item.id) as any;
            if (!row) continue;
            if (row.year_deleted_at || row.cls_deleted_at || row.site_deleted_at) {
              throw new TrashActionError(
                409,
                `Impossible de restaurer le mois « ${row.label} » tant qu’un dossier parent est dans la corbeille.`
              );
            }
            if (!canAccessClassification(user, row.site_id, row.classification_id)) {
              throw new TrashActionError(403, `Accès refusé pour restaurer le mois « ${row.label} ».`);
            }
            const dup = db
              .prepare(
                'SELECT id FROM months WHERE year_id = ? AND month_number = ? AND deleted_at IS NULL AND id != ?'
              )
              .get(row.year_id, row.month_number, row.id);
            if (dup) {
              throw new TrashActionError(409, `Le mois « ${row.label} » existe déjà dans cette année.`);
            }
            db.prepare('UPDATE months SET deleted_at = NULL, deleted_by_name = NULL WHERE id = ?').run(row.id);
            structureChanged = true;
            auditEntries.push({
              userId: user.id,
              username: user.username,
              userFullName: user.fullName,
              action: 'structure.month_restore',
              actionLabel: 'Restauration de mois',
              category: 'structure',
              targetType: 'month',
              targetId: row.id,
              targetLabel: row.label,
            });
            count++;
          } else if (item.kind === 'company') {
            const row = db
              .prepare(
                `SELECT c.id, c.month_id, c.name, y.classification_id, gc.site_id,
                        m.deleted_at as month_deleted_at, y.deleted_at as year_deleted_at,
                        gc.deleted_at as cls_deleted_at, gs.deleted_at as site_deleted_at
                 FROM companies c
                 JOIN months m ON m.id = c.month_id
                 JOIN years y ON y.id = m.year_id
                 JOIN ged_classifications gc ON gc.id = y.classification_id
                 JOIN ged_sites gs ON gs.id = gc.site_id
                 WHERE c.id = ? AND c.deleted_at IS NOT NULL`
              )
              .get(item.id) as any;
            if (!row) continue;
            if (row.month_deleted_at || row.year_deleted_at || row.cls_deleted_at || row.site_deleted_at) {
              throw new TrashActionError(
                409,
                `Impossible de restaurer l’assurance « ${row.name} » tant qu’un dossier parent est dans la corbeille.`
              );
            }
            if (
              !canAccessHierarchy(user, {
                siteId: row.site_id,
                classificationId: row.classification_id,
                companyId: row.id,
              })
            ) {
              throw new TrashActionError(403, `Accès refusé pour restaurer l’assurance « ${row.name} ».`);
            }
            const dup = db
              .prepare(
                'SELECT id FROM companies WHERE month_id = ? AND lower(name) = lower(?) AND deleted_at IS NULL AND id != ?'
              )
              .get(row.month_id, row.name, row.id);
            if (dup) {
              throw new TrashActionError(409, `L’assurance « ${row.name} » existe déjà dans ce mois.`);
            }
            db.prepare('UPDATE companies SET deleted_at = NULL, deleted_by_name = NULL WHERE id = ?').run(row.id);
            structureChanged = true;
            auditEntries.push({
              userId: user.id,
              username: user.username,
              userFullName: user.fullName,
              action: 'structure.company_restore',
              actionLabel: 'Restauration d’assurance',
              category: 'structure',
              targetType: 'company',
              targetId: row.id,
              targetLabel: row.name,
            });
            count++;
          } else if (item.kind === 'sub_company') {
            const row = db
              .prepare(
                `SELECT sc.id, sc.company_id, sc.name, c.month_id, y.classification_id, gc.site_id,
                        gc.classification_type,
                        c.deleted_at as company_deleted_at, m.deleted_at as month_deleted_at,
                        y.deleted_at as year_deleted_at, gc.deleted_at as cls_deleted_at,
                        gs.deleted_at as site_deleted_at
                 FROM sub_companies sc
                 JOIN companies c ON c.id = sc.company_id
                 JOIN months m ON m.id = c.month_id
                 JOIN years y ON y.id = m.year_id
                 JOIN ged_classifications gc ON gc.id = y.classification_id
                 JOIN ged_sites gs ON gs.id = gc.site_id
                 WHERE sc.id = ? AND sc.deleted_at IS NOT NULL`
              )
              .get(item.id) as any;
            if (!row) continue;
            if (
              row.company_deleted_at ||
              row.month_deleted_at ||
              row.year_deleted_at ||
              row.cls_deleted_at ||
              row.site_deleted_at
            ) {
              throw new TrashActionError(
                409,
                `Impossible de restaurer « ${row.name} » tant qu’un dossier parent est dans la corbeille.`
              );
            }
            if (
              !canAccessHierarchy(user, {
                siteId: row.site_id,
                classificationId: row.classification_id,
                companyId: row.company_id,
                subCompanyId: row.id,
              })
            ) {
              throw new TrashActionError(403, `Accès refusé pour restaurer « ${row.name} ».`);
            }
            const isCentre = row.classification_type === 'centre';
            const dup = isCentre
              ? db
                  .prepare(
                    `SELECT sc.id FROM sub_companies sc
                     JOIN companies c ON c.id = sc.company_id
                     WHERE c.month_id = ? AND lower(sc.name) = lower(?) AND sc.deleted_at IS NULL AND c.deleted_at IS NULL AND sc.id != ?`
                  )
                  .get(row.month_id, row.name, row.id)
              : db
                  .prepare(
                    'SELECT id FROM sub_companies WHERE company_id = ? AND lower(name) = lower(?) AND deleted_at IS NULL AND id != ?'
                  )
                  .get(row.company_id, row.name, row.id);
            if (dup) {
              throw new TrashActionError(
                409,
                isCentre
                  ? `Le centre « ${row.name} » existe déjà dans ce mois.`
                  : `Le groupe « ${row.name} » existe déjà dans cette assurance.`
              );
            }
            db.prepare('UPDATE sub_companies SET deleted_at = NULL, deleted_by_name = NULL WHERE id = ?').run(row.id);
            structureChanged = true;
            auditEntries.push({
              userId: user.id,
              username: user.username,
              userFullName: user.fullName,
              action: 'structure.sub_company_restore',
              actionLabel: isCentre ? 'Restauration de centre' : 'Restauration de groupe',
              category: 'structure',
              targetType: 'sub_company',
              targetId: row.id,
              targetLabel: row.name,
            });
            count++;
          } else if (item.kind === 'document_type') {
            if (!user.isAdmin && !user.isSuperAdmin && !hasSubPermission(user, 'manageAdmin', 'adminDocumentTypes')) {
              throw new TrashActionError(403, 'Vous n’avez pas le droit de restaurer une catégorie de document.');
            }
            const row = db
              .prepare('SELECT id, label FROM document_types WHERE id = ? AND deleted_at IS NOT NULL')
              .get(item.id) as { id: string; label: string } | undefined;
            if (!row) continue;
            const dup = db
              .prepare('SELECT id FROM document_types WHERE lower(label) = lower(?) AND deleted_at IS NULL AND id != ?')
              .get(row.label, row.id);
            if (dup) {
              throw new TrashActionError(409, `Une catégorie active nommée « ${row.label} » existe déjà.`);
            }
            db.prepare('UPDATE document_types SET deleted_at = NULL, deleted_by_name = NULL WHERE id = ?').run(row.id);
            auditEntries.push({
              userId: user.id,
              username: user.username,
              userFullName: user.fullName,
              action: 'admin.type_restore',
              actionLabel: 'Restauration de catégorie',
              category: 'admin',
              targetType: 'document_type',
              targetId: row.id,
              targetLabel: row.label,
            });
            count++;
          } else if (item.kind === 'catalog_entity') {
            if (
              !user.isAdmin &&
              !hasSubPermission(user, 'manageCatalog', 'catalogManage') &&
              !hasSubPermission(user, 'manageCatalog', 'catalogDelete')
            ) {
              throw new TrashActionError(403, 'Accès refusé pour restaurer un élément du référentiel.');
            }
            const row = db
              .prepare('SELECT id, entity_type, name FROM entity_catalog WHERE id = ? AND deleted_at IS NOT NULL')
              .get(item.id) as { id: string; entity_type: string; name: string } | undefined;
            if (!row) continue;
            const dup = db
              .prepare(
                'SELECT id FROM entity_catalog WHERE entity_type = ? AND lower(name) = lower(?) AND deleted_at IS NULL AND id != ?'
              )
              .get(row.entity_type, row.name, row.id);
            if (dup) {
              throw new TrashActionError(
                409,
                `${row.entity_type === 'centre' ? 'Un centre actif' : 'Une assurance active'} nommé(e) « ${row.name} » existe déjà.`
              );
            }
            db.prepare('UPDATE entity_catalog SET deleted_at = NULL, deleted_by_name = NULL WHERE id = ?').run(row.id);
            auditEntries.push({
              userId: user.id,
              username: user.username,
              userFullName: user.fullName,
              action: 'catalog.entity_restore',
              actionLabel:
                row.entity_type === 'centre'
                  ? 'Restauration de centre (référentiel)'
                  : 'Restauration d’assurance (référentiel)',
              category: 'structure',
              targetType: 'catalog_entity',
              targetId: row.id,
              targetLabel: row.name,
            });
            count++;
          } else if (item.kind === 'catalog_group') {
            if (
              !user.isAdmin &&
              !hasSubPermission(user, 'manageCatalog', 'catalogGroups') &&
              !hasSubPermission(user, 'manageCatalog', 'catalogDelete')
            ) {
              throw new TrashActionError(403, 'Accès refusé pour restaurer un groupe du référentiel.');
            }
            const row = db
              .prepare(
                `SELECT g.id, g.catalog_entity_id, g.name, c.deleted_at as parent_deleted_at
                 FROM entity_catalog_groups g
                 JOIN entity_catalog c ON c.id = g.catalog_entity_id
                 WHERE g.id = ? AND g.deleted_at IS NOT NULL`
              )
              .get(item.id) as
              | { id: string; catalog_entity_id: string; name: string; parent_deleted_at: string | null }
              | undefined;
            if (!row) continue;
            if (row.parent_deleted_at) {
              throw new TrashActionError(
                409,
                `Impossible de restaurer le groupe « ${row.name} » tant que son assurance parente est dans la corbeille.`
              );
            }
            const dup = db
              .prepare(
                'SELECT id FROM entity_catalog_groups WHERE catalog_entity_id = ? AND lower(name) = lower(?) AND deleted_at IS NULL AND id != ?'
              )
              .get(row.catalog_entity_id, row.name, row.id);
            if (dup) {
              throw new TrashActionError(409, `Un groupe actif nommé « ${row.name} » existe déjà pour cette assurance.`);
            }
            db.prepare('UPDATE entity_catalog_groups SET deleted_at = NULL, deleted_by_name = NULL WHERE id = ?').run(
              row.id
            );
            auditEntries.push({
              userId: user.id,
              username: user.username,
              userFullName: user.fullName,
              action: 'catalog.group_restore',
              actionLabel: 'Restauration de groupe d’assurance (référentiel)',
              category: 'structure',
              targetType: 'catalog_group',
              targetId: row.id,
              targetLabel: row.name,
            });
            count++;
          } else if (item.kind === 'document') {
            const row = db
              .prepare(
                `SELECT d.id, d.title, d.sub_company_id, c.id as company_id, gc.id as classification_id, gc.site_id,
                        sc.deleted_at as sc_deleted_at, c.deleted_at as c_deleted_at, m.deleted_at as m_deleted_at,
                        y.deleted_at as y_deleted_at, gc.deleted_at as gc_deleted_at, gs.deleted_at as gs_deleted_at,
                        dt.deleted_at as dt_deleted_at
                 FROM documents d
                 JOIN document_types dt ON dt.id = d.document_type_id
                 JOIN sub_companies sc ON sc.id = d.sub_company_id
                 JOIN companies c ON c.id = sc.company_id
                 JOIN months m ON m.id = c.month_id
                 JOIN years y ON y.id = m.year_id
                 JOIN ged_classifications gc ON gc.id = y.classification_id
                 JOIN ged_sites gs ON gs.id = gc.site_id
                 WHERE d.id = ? AND d.deleted_at IS NOT NULL`
              )
              .get(item.id) as any;
            if (!row) continue;
            if (
              row.sc_deleted_at ||
              row.c_deleted_at ||
              row.m_deleted_at ||
              row.y_deleted_at ||
              row.gc_deleted_at ||
              row.gs_deleted_at
            ) {
              throw new TrashActionError(
                409,
                `Impossible de restaurer le document « ${row.title} » tant que son dossier parent est dans la corbeille.`
              );
            }
            if (row.dt_deleted_at) {
              throw new TrashActionError(
                409,
                `Impossible de restaurer le document « ${row.title} » tant que sa catégorie est dans la corbeille.`
              );
            }
            if (
              !canAccessHierarchy(user, {
                siteId: row.site_id,
                classificationId: row.classification_id,
                companyId: row.company_id,
                subCompanyId: row.sub_company_id,
              })
            ) {
              throw new TrashActionError(403, `Accès refusé pour restaurer « ${row.title} ».`);
            }
            db.prepare('UPDATE documents SET deleted_at = NULL, deleted_by_name = NULL WHERE id = ?').run(row.id);
            auditEntries.push({
              userId: user.id,
              username: user.username,
              userFullName: user.fullName,
              action: 'document.restore',
              actionLabel: 'Restauration',
              category: 'document',
              targetType: 'document',
              targetId: row.id,
              targetLabel: row.title,
            });
            count++;
          } else if (item.kind === 'user') {
            if (!user.isSuperAdmin && !user.isAdmin && !hasSubPermission(user, 'manageAdmin', 'adminUsers')) {
              throw new TrashActionError(403, 'Vous n’avez pas le droit de restaurer un compte utilisateur.');
            }
            const row = db
              .prepare('SELECT * FROM users WHERE id = ? AND deleted_at IS NOT NULL')
              .get(item.id) as any;
            if (!row) continue;
            if (row.is_super_admin && !user.isSuperAdmin) {
              throw new TrashActionError(403, 'Seul un super administrateur peut restaurer un compte super administrateur.');
            }
            if (row.is_admin && !user.isAdmin && !user.isSuperAdmin) {
              throw new TrashActionError(403, 'Seul un administrateur peut restaurer un compte administrateur.');
            }
            if (!canManageTargetUser(user, parseUserRow(row))) {
              throw new TrashActionError(
                403,
                'Vous ne pouvez pas restaurer un utilisateur disposant de droits ou d’un périmètre supérieurs aux vôtres.'
              );
            }
            const dup = db
              .prepare('SELECT id FROM users WHERE lower(username) = lower(?) AND deleted_at IS NULL AND id != ?')
              .get(row.username, row.id);
            if (dup) {
              throw new TrashActionError(
                409,
                `Un compte actif utilise déjà l’identifiant « @${row.username} ».`
              );
            }
            db.prepare('UPDATE users SET deleted_at = NULL, deleted_by_name = NULL, is_active = 1 WHERE id = ?').run(
              row.id
            );
            auditEntries.push({
              userId: user.id,
              username: user.username,
              userFullName: user.fullName,
              action: 'admin.user_restore',
              actionLabel: 'Restauration d’utilisateur',
              category: 'admin',
              targetType: 'user',
              targetId: row.id,
              targetLabel: `${row.full_name} (@${row.username})`,
            });
            count++;
          }
        }
      });

      runRestore();
    } catch (err) {
      if (err instanceof TrashActionError) {
        res.status(err.status).json({ error: err.message });
        return;
      }
      throw err;
    }

    if (structureChanged) {
      syncUploadDirectoryTree();
    }
    for (const entry of auditEntries) {
      recordAuditLog(entry);
    }
    res.json({ ok: true, count });
  });

  // Permanent delete from Trash
  app.post('/api/trash/purge', requireAuth, requireSubPermission('trashManage', 'trashPurge'), (req: AuthedRequest, res) => {
    const user = req.user!;
    const requested = parseRequestedTrashItems(req.body);
    if (requested.length === 0) {
      res.status(400).json({ error: 'Aucun élément sélectionné.' });
      return;
    }

    const purgePriority: Record<TrashItemKind, number> = {
      document: 1,
      sub_company: 2,
      company: 3,
      month: 4,
      year: 5,
      classification: 6,
      site: 7,
      document_type: 8,
      user: 9,
      catalog_group: 10,
      catalog_entity: 11,
    };
    const ordered = [...requested].sort((a, b) => purgePriority[a.kind] - purgePriority[b.kind]);
    const purgingDocIds = new Set(ordered.filter((i) => i.kind === 'document').map((i) => i.id));

    // Pre-validate access & foreign-key safety before mutating files or DB rows
    for (const item of ordered) {
      if (item.kind === 'user') {
        if (!user.isSuperAdmin && !user.isAdmin && !hasSubPermission(user, 'manageAdmin', 'adminUsers')) {
          res.status(403).json({ error: 'Vous n’avez pas le droit de supprimer définitivement un compte utilisateur.' });
          return;
        }
        const targetRow = db
          .prepare('SELECT * FROM users WHERE id = ? AND deleted_at IS NOT NULL')
          .get(item.id) as any;
        if (targetRow?.is_super_admin && !user.isSuperAdmin) {
          res.status(403).json({
            error: 'Seul un super administrateur peut supprimer définitivement un compte super administrateur.',
          });
          return;
        }
        if (targetRow?.is_admin && !user.isAdmin && !user.isSuperAdmin) {
          res.status(403).json({
            error: 'Seul un administrateur peut supprimer définitivement un compte administrateur.',
          });
          return;
        }
        if (targetRow && !canManageTargetUser(user, parseUserRow(targetRow))) {
          res.status(403).json({
            error:
              'Vous ne pouvez pas supprimer définitivement un utilisateur disposant de droits ou d’un périmètre supérieurs aux vôtres.',
          });
          return;
        }
      } else if (item.kind === 'document_type') {
        if (!user.isSuperAdmin && !user.isAdmin && !hasSubPermission(user, 'manageAdmin', 'adminDocumentTypes')) {
          res.status(403).json({ error: 'Vous n’avez pas le droit de supprimer définitivement une catégorie.' });
          return;
        }
        const dtRow = db
          .prepare('SELECT id, label FROM document_types WHERE id = ? AND deleted_at IS NOT NULL')
          .get(item.id) as { id: string; label: string } | undefined;
        if (dtRow) {
          const refDocs = db
            .prepare('SELECT id FROM documents WHERE document_type_id = ?')
            .all(dtRow.id) as Array<{ id: string }>;
          const remainingRefs = refDocs.filter((d) => !purgingDocIds.has(d.id)).length;
          if (remainingRefs > 0) {
            res.status(409).json({
              error: `Impossible de supprimer définitivement la catégorie « ${dtRow.label} » : ${remainingRefs} document(s) en corbeille y sont encore rattachés.`,
            });
            return;
          }
        }
      } else if (item.kind === 'catalog_entity' || item.kind === 'catalog_group') {
        if (!user.isAdmin && !hasSubPermission(user, 'manageCatalog', 'catalogDelete')) {
          res.status(403).json({
            error: 'Vous ne disposez pas des droits nécessaires pour purger un élément du référentiel.',
          });
          return;
        }
      }
    }

    let structureChanged = false;
    let count = 0;

    for (const item of ordered) {
      if (item.kind === 'document') {
        const row = db
          .prepare(`${DOC_SELECT_JOIN} WHERE d.id = ? AND d.deleted_at IS NOT NULL`)
          .get(item.id) as any;
        if (!row) continue;
        if (
          !canAccessHierarchy(user, {
            siteId: row.site_id,
            classificationId: row.classification_id,
            companyId: row.company_id,
            subCompanyId: row.sub_company_id,
          })
        ) {
          continue;
        }
        deleteUploadFileSafely(row.stored_filename);
        db.prepare('DELETE FROM documents WHERE id = ?').run(row.id);
        recordAuditLog({
          userId: user.id,
          username: user.username,
          userFullName: user.fullName,
          action: 'document.purge',
          actionLabel: 'Suppression définitive',
          category: 'document',
          targetType: 'document',
          targetId: row.id,
          targetLabel: row.title,
        });
        count++;
      } else if (item.kind === 'sub_company') {
        const row = db
          .prepare(
            `SELECT sc.id, sc.company_id, sc.name, gc.id as classification_id, gc.site_id, gc.classification_type
             FROM sub_companies sc
             JOIN companies c ON c.id = sc.company_id
             JOIN months m ON m.id = c.month_id
             JOIN years y ON y.id = m.year_id
             JOIN ged_classifications gc ON gc.id = y.classification_id
             WHERE sc.id = ? AND sc.deleted_at IS NOT NULL`
          )
          .get(item.id) as any;
        if (!row) continue;
        if (
          !canAccessHierarchy(user, {
            siteId: row.site_id,
            classificationId: row.classification_id,
            companyId: row.company_id,
            subCompanyId: row.id,
          })
        ) {
          continue;
        }
        deleteDocumentsForSubtree('sub_company', row.id);
        db.prepare('DELETE FROM sub_companies WHERE id = ?').run(row.id);
        structureChanged = true;
        recordAuditLog({
          userId: user.id,
          username: user.username,
          userFullName: user.fullName,
          action: 'structure.sub_company_purge',
          actionLabel: row.classification_type === 'centre' ? 'Suppression définitive de centre' : 'Suppression définitive de groupe',
          category: 'structure',
          targetType: 'sub_company',
          targetId: row.id,
          targetLabel: row.name,
        });
        count++;
      } else if (item.kind === 'company') {
        const row = db
          .prepare(
            `SELECT c.id, c.name, gc.id as classification_id, gc.site_id
             FROM companies c
             JOIN months m ON m.id = c.month_id
             JOIN years y ON y.id = m.year_id
             JOIN ged_classifications gc ON gc.id = y.classification_id
             WHERE c.id = ? AND c.deleted_at IS NOT NULL`
          )
          .get(item.id) as any;
        if (!row) continue;
        if (
          !canAccessHierarchy(user, {
            siteId: row.site_id,
            classificationId: row.classification_id,
            companyId: row.id,
          })
        ) {
          continue;
        }
        deleteDocumentsForSubtree('company', row.id);
        db.prepare('DELETE FROM companies WHERE id = ?').run(row.id);
        structureChanged = true;
        recordAuditLog({
          userId: user.id,
          username: user.username,
          userFullName: user.fullName,
          action: 'structure.company_purge',
          actionLabel: 'Suppression définitive d’assurance',
          category: 'structure',
          targetType: 'company',
          targetId: row.id,
          targetLabel: row.name,
        });
        count++;
      } else if (item.kind === 'month') {
        const row = db
          .prepare(
            `SELECT m.id, m.label, y.classification_id, gc.site_id
             FROM months m
             JOIN years y ON y.id = m.year_id
             JOIN ged_classifications gc ON gc.id = y.classification_id
             WHERE m.id = ? AND m.deleted_at IS NOT NULL`
          )
          .get(item.id) as any;
        if (!row) continue;
        if (!canAccessClassification(user, row.site_id, row.classification_id)) continue;
        deleteDocumentsForSubtree('month', row.id);
        db.prepare('DELETE FROM months WHERE id = ?').run(row.id);
        structureChanged = true;
        recordAuditLog({
          userId: user.id,
          username: user.username,
          userFullName: user.fullName,
          action: 'structure.month_purge',
          actionLabel: 'Suppression définitive de mois',
          category: 'structure',
          targetType: 'month',
          targetId: row.id,
          targetLabel: row.label,
        });
        count++;
      } else if (item.kind === 'year') {
        const row = db
          .prepare(
            `SELECT y.id, y.label, y.classification_id, gc.site_id
             FROM years y
             JOIN ged_classifications gc ON gc.id = y.classification_id
             WHERE y.id = ? AND y.deleted_at IS NOT NULL`
          )
          .get(item.id) as any;
        if (!row) continue;
        if (!canAccessClassification(user, row.site_id, row.classification_id)) continue;
        deleteDocumentsForSubtree('year', row.id);
        db.prepare('DELETE FROM years WHERE id = ?').run(row.id);
        structureChanged = true;
        recordAuditLog({
          userId: user.id,
          username: user.username,
          userFullName: user.fullName,
          action: 'structure.year_purge',
          actionLabel: 'Suppression définitive d’année',
          category: 'structure',
          targetType: 'year',
          targetId: row.id,
          targetLabel: row.label,
        });
        count++;
      } else if (item.kind === 'classification') {
        const row = db
          .prepare('SELECT id, name, site_id FROM ged_classifications WHERE id = ? AND deleted_at IS NOT NULL')
          .get(item.id) as { id: string; name: string; site_id: string } | undefined;
        if (!row) continue;
        if (!canAccessClassification(user, row.site_id, row.id)) continue;
        deleteDocumentsForSubtree('classification', row.id);
        db.prepare('DELETE FROM ged_classifications WHERE id = ?').run(row.id);
        structureChanged = true;
        recordAuditLog({
          userId: user.id,
          username: user.username,
          userFullName: user.fullName,
          action: 'structure.classification_purge',
          actionLabel: 'Suppression définitive de classeur',
          category: 'structure',
          targetType: 'classification',
          targetId: row.id,
          targetLabel: row.name,
        });
        count++;
      } else if (item.kind === 'site') {
        const row = db
          .prepare('SELECT id, name FROM ged_sites WHERE id = ? AND deleted_at IS NOT NULL')
          .get(item.id) as { id: string; name: string } | undefined;
        if (!row) continue;
        if (!canAccessSite(user, row.id)) continue;
        deleteDocumentsForSubtree('site', row.id);
        db.prepare('DELETE FROM ged_sites WHERE id = ?').run(row.id);
        structureChanged = true;
        recordAuditLog({
          userId: user.id,
          username: user.username,
          userFullName: user.fullName,
          action: 'structure.site_purge',
          actionLabel: 'Suppression définitive de site',
          category: 'structure',
          targetType: 'site',
          targetId: row.id,
          targetLabel: row.name,
        });
        count++;
      } else if (item.kind === 'document_type') {
        const row = db
          .prepare('SELECT id, label FROM document_types WHERE id = ? AND deleted_at IS NOT NULL')
          .get(item.id) as { id: string; label: string } | undefined;
        if (!row) continue;
        db.prepare('DELETE FROM document_types WHERE id = ?').run(row.id);
        recordAuditLog({
          userId: user.id,
          username: user.username,
          userFullName: user.fullName,
          action: 'admin.type_purge',
          actionLabel: 'Suppression définitive de catégorie',
          category: 'admin',
          targetType: 'document_type',
          targetId: row.id,
          targetLabel: row.label,
        });
        count++;
      } else if (item.kind === 'catalog_entity') {
        if (!user.isAdmin && !hasSubPermission(user, 'manageCatalog', 'catalogDelete')) {
          res.status(403).json({
            error: 'Vous ne disposez pas des droits nécessaires pour purger un élément du référentiel.',
          });
          return;
        }
        const row = db
          .prepare('SELECT id, entity_type, name FROM entity_catalog WHERE id = ? AND deleted_at IS NOT NULL')
          .get(item.id) as { id: string; entity_type: string; name: string } | undefined;
        if (!row) continue;
        db.prepare('DELETE FROM entity_catalog WHERE id = ?').run(row.id);
        recordAuditLog({
          userId: user.id,
          username: user.username,
          userFullName: user.fullName,
          action: 'catalog.entity_purge',
          actionLabel:
            row.entity_type === 'centre'
              ? 'Suppression définitive de centre (référentiel)'
              : 'Suppression définitive d’assurance (référentiel)',
          category: 'structure',
          targetType: 'catalog_entity',
          targetId: row.id,
          targetLabel: row.name,
        });
        count++;
      } else if (item.kind === 'catalog_group') {
        if (!user.isAdmin && !hasSubPermission(user, 'manageCatalog', 'catalogDelete')) {
          res.status(403).json({
            error: 'Vous ne disposez pas des droits nécessaires pour purger un groupe du référentiel.',
          });
          return;
        }
        const row = db
          .prepare('SELECT id, name FROM entity_catalog_groups WHERE id = ? AND deleted_at IS NOT NULL')
          .get(item.id) as { id: string; name: string } | undefined;
        if (!row) continue;
        db.prepare('DELETE FROM entity_catalog_groups WHERE id = ?').run(row.id);
        recordAuditLog({
          userId: user.id,
          username: user.username,
          userFullName: user.fullName,
          action: 'catalog.group_purge',
          actionLabel: 'Suppression définitive de groupe d’assurance (référentiel)',
          category: 'structure',
          targetType: 'catalog_group',
          targetId: row.id,
          targetLabel: row.name,
        });
        count++;
      } else if (item.kind === 'user') {
        const row = db
          .prepare('SELECT id, username, full_name FROM users WHERE id = ? AND deleted_at IS NOT NULL')
          .get(item.id) as { id: string; username: string; full_name: string } | undefined;
        if (!row) continue;
        db.prepare('DELETE FROM sessions WHERE user_id = ?').run(row.id);
        db.prepare('DELETE FROM users WHERE id = ?').run(row.id);
        recordAuditLog({
          userId: user.id,
          username: user.username,
          userFullName: user.fullName,
          action: 'admin.user_purge',
          actionLabel: 'Suppression définitive d’utilisateur',
          category: 'admin',
          targetType: 'user',
          targetId: row.id,
          targetLabel: `${row.full_name} (@${row.username})`,
        });
        count++;
      }
    }

    if (structureChanged) {
      syncUploadDirectoryTree();
    }

    res.json({ ok: true, count });
  });

  // Document Sharing (temporary expirable links)
  app.get('/api/documents/:id/shares', requireAuth, requirePermission('share'), (req: AuthedRequest, res) => {
    const row = db
      .prepare(`${DOC_SELECT_JOIN} WHERE d.id = ? AND d.deleted_at IS NULL AND ${ACTIVE_HIERARCHY_WHERE}`)
      .get(req.params.id) as any;
    if (
      !row ||
      !canAccessHierarchy(req.user!, {
        siteId: row.site_id,
        classificationId: row.classification_id,
        companyId: row.company_id,
        subCompanyId: row.sub_company_id,
      })
    ) {
      res.status(404).json({ error: 'Document introuvable.' });
      return;
    }

    const links = db
      .prepare(
        `SELECT * FROM share_links WHERE document_id = ? AND revoked_at IS NULL ORDER BY created_at DESC`
      )
      .all(req.params.id) as any[];

    res.json({
      links: links.map((l) => ({
        id: l.id,
        token: l.token,
        documentId: l.document_id,
        createdByName: l.created_by_name,
        expiresAt: l.expires_at,
        revokedAt: l.revoked_at,
        createdAt: l.created_at,
      })),
    });
  });

  app.post('/api/documents/:id/shares', requireAuth, requireSubPermission('share', 'shareCreate'), (req: AuthedRequest, res) => {
    const row = db
      .prepare(`${DOC_SELECT_JOIN} WHERE d.id = ? AND d.deleted_at IS NULL AND ${ACTIVE_HIERARCHY_WHERE}`)
      .get(req.params.id) as any;
    if (
      !row ||
      !canAccessHierarchy(req.user!, {
        siteId: row.site_id,
        classificationId: row.classification_id,
        companyId: row.company_id,
        subCompanyId: row.sub_company_id,
      })
    ) {
      res.status(404).json({ error: 'Document introuvable.' });
      return;
    }

    const expiresInHours = Number(req.body?.expiresInHours);
    let expiresAt: string | null = null;
    if (Number.isFinite(expiresInHours) && expiresInHours > 0) {
      const clampedHours = Math.min(87600, expiresInHours);
      expiresAt = new Date(Date.now() + clampedHours * 3600 * 1000).toISOString();
    }

    const id = createId('shr');
    const token = crypto.randomBytes(24).toString('base64url');
    const now = new Date().toISOString();

    db.prepare(
      `INSERT INTO share_links (id, token, document_id, created_by_id, created_by_name, expires_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(id, token, row.id, req.user!.id, req.user!.fullName, expiresAt, now);

    recordAuditLog({
      userId: req.user!.id,
      username: req.user!.username,
      userFullName: req.user!.fullName,
      action: 'share.create',
      actionLabel: 'Création lien de partage',
      category: 'share',
      targetType: 'document',
      targetId: row.id,
      targetLabel: row.title,
      details: expiresAt ? `Expire le ${expiresAt.slice(0, 10)}` : 'Sans expiration',
    });

    res.status(201).json({
      link: {
        id,
        token,
        documentId: row.id,
        createdByName: req.user!.fullName,
        expiresAt,
        revokedAt: null,
        createdAt: now,
      },
    });
  });

  app.delete('/api/shares/:shareId', requireAuth, requireSubPermission('share', 'shareRevoke'), (req: AuthedRequest, res) => {
    const shareRow = db
      .prepare(
        `SELECT sl.id, d.id as doc_id, d.title as doc_title, c.id as company_id, sc.id as sub_company_id,
                gc.id as classification_id, gc.site_id as site_id
         FROM share_links sl
         JOIN documents d ON d.id = sl.document_id
         JOIN sub_companies sc ON sc.id = d.sub_company_id
         JOIN companies c ON c.id = sc.company_id
         JOIN months m ON m.id = c.month_id
         JOIN years y ON y.id = m.year_id
         JOIN ged_classifications gc ON gc.id = y.classification_id
         WHERE sl.id = ?`
      )
      .get(req.params.shareId) as any;
    if (!shareRow) {
      res.status(404).json({ error: 'Lien de partage introuvable.' });
      return;
    }
    if (
      !canAccessHierarchy(req.user!, {
        siteId: shareRow.site_id,
        classificationId: shareRow.classification_id,
        companyId: shareRow.company_id,
        subCompanyId: shareRow.sub_company_id,
      })
    ) {
      res.status(403).json({ error: 'Accès refusé pour révoquer ce lien.' });
      return;
    }
    db.prepare('UPDATE share_links SET revoked_at = ? WHERE id = ?').run(
      new Date().toISOString(),
      req.params.shareId
    );
    recordAuditLog({
      userId: req.user!.id,
      username: req.user!.username,
      userFullName: req.user!.fullName,
      action: 'share.revoke',
      actionLabel: 'Révocation lien de partage',
      category: 'share',
      targetType: 'document',
      targetId: shareRow.doc_id,
      targetLabel: shareRow.doc_title,
    });
    res.json({ ok: true });
  });

  // Public Share View (no auth required; rate-limited + unguessable token + expiry + revocation + minimized DTO)
  app.get('/api/share/public/:token', (req, res) => {
    if (!checkPublicShareRateLimit(req, res)) return;
    if (!isValidShareToken(req.params.token)) {
      res.status(404).json({ error: 'Ce lien de partage est invalide ou a été révoqué.' });
      return;
    }
    const share = db
      .prepare('SELECT * FROM share_links WHERE token = ? AND revoked_at IS NULL')
      .get(req.params.token) as any;
    if (!share) {
      res.status(404).json({ error: 'Ce lien de partage est invalide ou a été révoqué.' });
      return;
    }
    if (share.expires_at && new Date(share.expires_at).getTime() < Date.now()) {
      res.status(410).json({ error: 'Ce lien de partage a expiré.' });
      return;
    }

    const docRow = db
      .prepare(`${DOC_SELECT_JOIN} WHERE d.id = ? AND d.deleted_at IS NULL AND ${ACTIVE_HIERARCHY_WHERE}`)
      .get(share.document_id) as any;
    if (!docRow) {
      res.status(404).json({ error: 'Le document partagé n’est plus disponible.' });
      return;
    }

    const mapped = mapDocumentRow(docRow);
    // Strip internal-only staff notes, tags, metadata, and author IDs from public unauthenticated payload
    const publicDocument = {
      id: mapped.id,
      subCompanyId: '',
      title: mapped.title,
      originalFilename: mapped.originalFilename,
      format: mapped.format,
      mimeType: mapped.mimeType,
      sizeBytes: mapped.sizeBytes,
      documentTypeId: '',
      documentTypeLabel: mapped.documentTypeLabel,
      documentTypeColor: mapped.documentTypeColor,
      tags: [],
      metadata: {},
      notes: '',
      authorId: '',
      authorName: '',
      createdAt: mapped.createdAt,
      deletedAt: null,
      deletedByName: null,
      classificationId: '',
      classificationName: mapped.classificationName,
      classificationType: mapped.classificationType,
      yearId: '',
      yearLabel: mapped.yearLabel,
      monthId: '',
      monthLabel: mapped.monthLabel,
      companyId: '',
      companyName: mapped.companyName,
      subCompanyName: mapped.subCompanyName,
    };

    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.json({
      document: publicDocument,
      expiresAt: share.expires_at,
      sharedBy: share.created_by_name,
      brand: getBrandSettings(),
    });
  });

  app.get('/api/share/public/:token/file', (req, res) => {
    if (!checkPublicShareRateLimit(req, res)) return;
    if (!isValidShareToken(req.params.token)) {
      res.status(404).json({ error: 'Lien invalide ou expiré.' });
      return;
    }
    const share = db
      .prepare('SELECT * FROM share_links WHERE token = ? AND revoked_at IS NULL')
      .get(req.params.token) as any;
    if (!share || (share.expires_at && new Date(share.expires_at).getTime() < Date.now())) {
      res.status(404).json({ error: 'Lien invalide ou expiré.' });
      return;
    }
    const docRow = db
      .prepare(
        `SELECT d.*
         FROM documents d
         JOIN sub_companies sc ON sc.id = d.sub_company_id
         JOIN companies c ON c.id = sc.company_id
         JOIN months m ON m.id = c.month_id
         JOIN years y ON y.id = m.year_id
         JOIN ged_classifications gc ON gc.id = y.classification_id
         JOIN ged_sites gs ON gs.id = gc.site_id
         WHERE d.id = ? AND d.deleted_at IS NULL AND ${ACTIVE_HIERARCHY_WHERE}`
      )
      .get(share.document_id) as any;
    if (!docRow) {
      res.status(404).json({ error: 'Document introuvable.' });
      return;
    }

    const filePath = resolveConfinedUploadPath(docRow.stored_filename);
    if (!filePath || !fs.existsSync(filePath)) {
      res.status(404).json({ error: 'Fichier introuvable.' });
      return;
    }
    const isDownload = req.query.download === '1';
    const ext = path.extname(docRow.original_filename || docRow.stored_filename).toLowerCase();
    const contentType = getSafeContentType(ext, docRow.mime_type);
    res.setHeader('Content-Type', contentType);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Content-Security-Policy', "sandbox; default-src 'none'");
    res.setHeader(
      'Content-Disposition',
      buildContentDispositionHeader(isDownload ? 'attachment' : 'inline', docRow.original_filename)
    );
    res.sendFile(filePath);
  });

  // SUPER ADMIN: Dedicated Super Administrator account management
  app.get('/api/super-admin/users', requireAuth, requireSuperAdmin, (_req, res) => {
    const rows = db
      .prepare('SELECT * FROM users WHERE is_super_admin = 1 AND deleted_at IS NULL ORDER BY created_at ASC')
      .all() as any[];
    res.json({ users: rows.map(parseUserRow) });
  });

  app.post('/api/super-admin/users', requireAuth, requireSuperAdmin, (req: AuthedRequest, res) => {
    const username = typeof req.body?.username === 'string' ? req.body.username.trim().slice(0, 60) : '';
    const fullName = typeof req.body?.fullName === 'string' ? req.body.fullName.trim().slice(0, 120) : '';
    const roleLabel =
      typeof req.body?.roleLabel === 'string' && req.body.roleLabel.trim()
        ? req.body.roleLabel.trim().slice(0, 80)
        : 'Super Administrateur';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const isActive = req.body?.isActive !== false;

    if (username.length < 3 || username.length > 60 || !/^[a-zA-Z0-9._-]+$/.test(username)) {
      res.status(400).json({ error: 'Identifiant invalide (3 à 60 caractères alphanumériques).' });
      return;
    }
    if (!fullName) {
      res.status(400).json({ error: 'Le nom complet est requis.' });
      return;
    }
    if (password.length < 4 || password.length > MAX_PASSWORD_LENGTH) {
      res.status(400).json({
        error: `Le mot de passe doit contenir entre 4 et ${MAX_PASSWORD_LENGTH} caractères.`,
      });
      return;
    }

    const dup = db
      .prepare('SELECT id FROM users WHERE lower(username) = lower(?) AND deleted_at IS NULL')
      .get(username);
    if (dup) {
      res.status(409).json({ error: `L’identifiant « ${username} » est déjà utilisé.` });
      return;
    }

    const id = createId('usr_sa');
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO users (
        id, username, full_name, role_label, password_hash, is_admin, is_super_admin, is_active,
        permissions_json, scope_mode, allowed_site_ids_json, allowed_classification_ids_json,
        allowed_company_ids_json, allowed_sub_company_ids_json, created_at
      ) VALUES (?, ?, ?, ?, ?, 1, 1, ?, ?, 'all', '[]', '[]', '[]', '[]', ?)`
    ).run(id, username, fullName, roleLabel, hashPassword(password), isActive ? 1 : 0, JSON.stringify(ALL_PERMISSIONS), now);

    const created = db.prepare('SELECT * FROM users WHERE id = ?').get(id) as any;
    recordAuditLog({
      userId: req.user!.id,
      username: req.user!.username,
      userFullName: req.user!.fullName,
      action: 'super_admin.user_create',
      actionLabel: 'Création de Super Administrateur',
      category: 'admin',
      targetType: 'user',
      targetId: id,
      targetLabel: `${fullName} (@${username})`,
      details: `Rôle : ${roleLabel}`,
    });
    res.status(201).json({ user: parseUserRow(created) });
  });

  app.patch('/api/super-admin/users/:id', requireAuth, requireSuperAdmin, (req: AuthedRequest, res) => {
    const existing = db
      .prepare('SELECT * FROM users WHERE id = ? AND is_super_admin = 1 AND deleted_at IS NULL')
      .get(req.params.id) as any;
    if (!existing) {
      res.status(404).json({ error: 'Compte Super Administrateur introuvable.' });
      return;
    }

    const isActive = req.body?.isActive !== undefined ? Boolean(req.body.isActive) : Boolean(existing.is_active);
    if (!isActive) {
      if (req.user!.id === req.params.id) {
        res.status(400).json({ error: 'Vous ne pouvez pas désactiver votre propre compte Super Administrateur.' });
        return;
      }
      const otherSupers = (
        db
          .prepare(
            'SELECT COUNT(*) as c FROM users WHERE is_super_admin = 1 AND is_active = 1 AND deleted_at IS NULL AND id != ?'
          )
          .get(req.params.id) as any
      ).c;
      if (otherSupers === 0) {
        res.status(400).json({ error: 'Impossible de désactiver le dernier Super Administrateur actif.' });
        return;
      }
    }

    const nextUsername =
      typeof req.body?.username === 'string' && req.body.username.trim()
        ? req.body.username.trim().slice(0, 60)
        : existing.username;
    if (nextUsername.length < 3 || nextUsername.length > 60 || !/^[a-zA-Z0-9._-]+$/.test(nextUsername)) {
      res.status(400).json({ error: 'Identifiant invalide (3 à 60 caractères alphanumériques).' });
      return;
    }
    if (nextUsername.toLowerCase() !== String(existing.username).toLowerCase()) {
      const dup = db
        .prepare('SELECT id FROM users WHERE lower(username) = lower(?) AND deleted_at IS NULL AND id != ?')
        .get(nextUsername, req.params.id);
      if (dup) {
        res.status(409).json({ error: `L’identifiant « ${nextUsername} » est déjà utilisé.` });
        return;
      }
    }

    const fullName =
      typeof req.body?.fullName === 'string' && req.body.fullName.trim()
        ? req.body.fullName.trim().slice(0, 120)
        : existing.full_name;
    const roleLabel =
      typeof req.body?.roleLabel === 'string' && req.body.roleLabel.trim()
        ? req.body.roleLabel.trim().slice(0, 80)
        : existing.role_label;

    const newPassword = typeof req.body?.password === 'string' ? req.body.password : '';
    if (newPassword.length > 0 && (newPassword.length < 4 || newPassword.length > MAX_PASSWORD_LENGTH)) {
      res.status(400).json({
        error: `Le mot de passe doit contenir entre 4 et ${MAX_PASSWORD_LENGTH} caractères.`,
      });
      return;
    }
    const passwordHash = newPassword.length >= 4 ? hashPassword(newPassword) : existing.password_hash;

    db.prepare(
      `UPDATE users SET
        username = ?, full_name = ?, role_label = ?, password_hash = ?, is_admin = 1, is_super_admin = 1,
        is_active = ?, permissions_json = ?, scope_mode = 'all'
       WHERE id = ?`
    ).run(nextUsername, fullName, roleLabel, passwordHash, isActive ? 1 : 0, JSON.stringify(ALL_PERMISSIONS), req.params.id);

    if (!isActive) {
      db.prepare('DELETE FROM sessions WHERE user_id = ?').run(req.params.id);
    } else if (newPassword.length >= 4) {
      if (req.user?.id === req.params.id && req.authToken) {
        db.prepare('DELETE FROM sessions WHERE user_id = ? AND token != ?').run(req.params.id, req.authToken);
      } else {
        db.prepare('DELETE FROM sessions WHERE user_id = ?').run(req.params.id);
      }
    }

    const updated = db.prepare('SELECT * FROM users WHERE id = ?').get(req.params.id) as any;
    recordAuditLog({
      userId: req.user!.id,
      username: req.user!.username,
      userFullName: req.user!.fullName,
      action: 'super_admin.user_update',
      actionLabel: 'Modification de Super Administrateur',
      category: 'admin',
      targetType: 'user',
      targetId: req.params.id,
      targetLabel: `${fullName} (@${nextUsername})`,
      details: `Statut : ${isActive ? 'Actif' : 'Désactivé'} · Rôle : ${roleLabel}`,
    });
    res.json({ user: parseUserRow(updated) });
  });

  app.delete('/api/super-admin/users/:id', requireAuth, requireSuperAdmin, (req: AuthedRequest, res) => {
    if (req.user!.id === req.params.id) {
      res.status(400).json({ error: 'Vous ne pouvez pas supprimer votre propre compte connecté.' });
      return;
    }
    const target = db
      .prepare('SELECT * FROM users WHERE id = ? AND is_super_admin = 1 AND deleted_at IS NULL')
      .get(req.params.id) as any;
    if (!target) {
      res.status(404).json({ error: 'Compte Super Administrateur introuvable.' });
      return;
    }
    const otherSupers = (
      db
        .prepare(
          'SELECT COUNT(*) as c FROM users WHERE is_super_admin = 1 AND is_active = 1 AND deleted_at IS NULL AND id != ?'
        )
        .get(req.params.id) as any
    ).c;
    if (otherSupers === 0) {
      res.status(400).json({ error: 'Impossible de supprimer le dernier Super Administrateur actif.' });
      return;
    }
    const now = new Date().toISOString();
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(req.params.id);
    db.prepare('UPDATE users SET deleted_at = ?, deleted_by_name = ?, is_active = 0 WHERE id = ?').run(
      now,
      req.user!.fullName,
      req.params.id
    );
    recordAuditLog({
      userId: req.user!.id,
      username: req.user!.username,
      userFullName: req.user!.fullName,
      action: 'super_admin.user_trash',
      actionLabel: 'Mise à la corbeille de Super Administrateur',
      category: 'admin',
      targetType: 'user',
      targetId: req.params.id,
      targetLabel: `${target.full_name} (@${target.username})`,
    });
    res.json({ ok: true, retentionDays: TRASH_RETENTION_DAYS });
  });

  // ADMIN: Users & RBAC management (non-Super-Admin accounts; strictly bounded for delegated managers)
  app.get('/api/admin/users', requireAuth, requireAdminOrSub('adminUsers'), (req: AuthedRequest, res) => {
    const actor = req.user!;
    const rows = db
      .prepare(
        'SELECT * FROM users WHERE is_super_admin = 0 AND deleted_at IS NULL ORDER BY is_admin DESC, created_at ASC'
      )
      .all() as any[];
    const users = rows.map(parseUserRow).filter((u) => canManageTargetUser(actor, u));
    res.json({ users });
  });

  app.post('/api/admin/users', requireAuth, requireAdminOrSub('adminUsers'), (req: AuthedRequest, res) => {
    const actor = req.user!;
    const username = typeof req.body?.username === 'string' ? req.body.username.trim().slice(0, 60) : '';
    const fullName = typeof req.body?.fullName === 'string' ? req.body.fullName.trim().slice(0, 120) : '';
    const roleLabel =
      typeof req.body?.roleLabel === 'string' && req.body.roleLabel.trim()
        ? req.body.roleLabel.trim().slice(0, 80)
        : 'Collaborateur';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const requestedIsAdmin = Boolean(req.body?.isAdmin);
    if (requestedIsAdmin && !actor.isAdmin && !actor.isSuperAdmin) {
      res.status(403).json({ error: 'Seul un administrateur peut créer un compte administrateur.' });
      return;
    }
    const isAdmin = requestedIsAdmin && (actor.isAdmin || actor.isSuperAdmin);
    const isActive = req.body?.isActive !== false;
    let scopeMode: 'all' | 'restricted' = !isAdmin && req.body?.scopeMode === 'restricted' ? 'restricted' : 'all';
    let allowedSiteIds = Array.isArray(req.body?.allowedSiteIds)
      ? req.body.allowedSiteIds.filter((v: unknown): v is string => typeof v === 'string').slice(0, MAX_BATCH_IDS)
      : [];
    let allowedClassificationIds = Array.isArray(req.body?.allowedClassificationIds)
      ? req.body.allowedClassificationIds.filter((v: unknown): v is string => typeof v === 'string').slice(0, MAX_BATCH_IDS)
      : [];
    let allowedCompanyIds = Array.isArray(req.body?.allowedCompanyIds)
      ? req.body.allowedCompanyIds.filter((v: unknown): v is string => typeof v === 'string').slice(0, MAX_BATCH_IDS)
      : [];
    let allowedSubCompanyIds = Array.isArray(req.body?.allowedSubCompanyIds)
      ? req.body.allowedSubCompanyIds.filter((v: unknown): v is string => typeof v === 'string').slice(0, MAX_BATCH_IDS)
      : [];

    if (!actor.isAdmin && !actor.isSuperAdmin && actor.scopeMode === 'restricted') {
      scopeMode = 'restricted';
      const clampedScope = clampScopeForDelegatedAdmin(actor, {
        allowedSiteIds,
        allowedClassificationIds,
        allowedCompanyIds,
        allowedSubCompanyIds,
      });
      allowedSiteIds = clampedScope.allowedSiteIds;
      allowedClassificationIds = clampedScope.allowedClassificationIds;
      allowedCompanyIds = clampedScope.allowedCompanyIds;
      allowedSubCompanyIds = clampedScope.allowedSubCompanyIds;
    }

    if (username.length < 3 || username.length > 60 || !/^[a-zA-Z0-9._-]+$/.test(username)) {
      res.status(400).json({ error: 'Identifiant invalide (3 à 60 caractères alphanumériques).' });
      return;
    }
    if (!fullName) {
      res.status(400).json({ error: 'Le nom complet est requis.' });
      return;
    }
    if (password.length < 4 || password.length > MAX_PASSWORD_LENGTH) {
      res.status(400).json({
        error: `Le mot de passe doit contenir entre 4 et ${MAX_PASSWORD_LENGTH} caractères.`,
      });
      return;
    }

    const dup = db.prepare('SELECT id FROM users WHERE lower(username) = lower(?) AND deleted_at IS NULL').get(username);
    if (dup) {
      res.status(409).json({ error: `L’identifiant « ${username} » est déjà utilisé.` });
      return;
    }

    const rawNormalized = isAdmin ? { ...ALL_PERMISSIONS } : normalizeUserPermissions(req.body?.permissions || {});
    const permissions: UserPermissions = isAdmin
      ? { ...ALL_PERMISSIONS }
      : clampPermissionsForDelegatedAdmin(actor, rawNormalized);

    const id = createId('usr');
    const now = new Date().toISOString();

    db.prepare(
      `INSERT INTO users (
        id, username, full_name, role_label, password_hash, is_admin, is_super_admin, is_active,
        permissions_json, scope_mode, allowed_site_ids_json, allowed_classification_ids_json,
        allowed_company_ids_json, allowed_sub_company_ids_json, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      username,
      fullName,
      roleLabel,
      hashPassword(password),
      isAdmin ? 1 : 0,
      isActive ? 1 : 0,
      JSON.stringify(permissions),
      scopeMode,
      JSON.stringify(allowedSiteIds),
      JSON.stringify(allowedClassificationIds),
      JSON.stringify(allowedCompanyIds),
      JSON.stringify(allowedSubCompanyIds),
      now
    );

    const created = db.prepare('SELECT * FROM users WHERE id = ?').get(id) as any;
    recordAuditLog({
      userId: actor.id,
      username: actor.username,
      userFullName: actor.fullName,
      action: 'admin.user_create',
      actionLabel: 'Création d’utilisateur',
      category: 'admin',
      targetType: 'user',
      targetId: id,
      targetLabel: `${fullName} (@${username})`,
      details: `Rôle : ${roleLabel}`,
    });
    res.status(201).json({ user: parseUserRow(created) });
  });

  app.patch('/api/admin/users/:id', requireAuth, requireAdminOrSub('adminUsers'), (req: AuthedRequest, res) => {
    const actor = req.user!;
    const existing = db.prepare('SELECT * FROM users WHERE id = ? AND deleted_at IS NULL').get(req.params.id) as any;
    if (!existing) {
      res.status(404).json({ error: 'Utilisateur introuvable.' });
      return;
    }
    if (existing.is_super_admin) {
      res.status(403).json({
        error: 'Les comptes Super Administrateur doivent être gérés depuis le menu Super Administration.',
      });
      return;
    }
    if (existing.is_admin && !actor.isAdmin && !actor.isSuperAdmin) {
      res.status(403).json({ error: 'Seul un administrateur peut modifier un compte administrateur.' });
      return;
    }
    const existingParsed = parseUserRow(existing);
    if (!canManageTargetUser(actor, existingParsed)) {
      res.status(403).json({
        error: 'Vous ne pouvez pas modifier un utilisateur disposant de droits ou d’un périmètre supérieurs aux vôtres.',
      });
      return;
    }

    const requestedIsAdmin =
      req.body?.isAdmin !== undefined ? Boolean(req.body.isAdmin) : Boolean(existing.is_admin);
    if (requestedIsAdmin && !actor.isAdmin && !actor.isSuperAdmin) {
      res.status(403).json({ error: 'Seul un administrateur peut attribuer le rôle administrateur.' });
      return;
    }
    const isAdmin = requestedIsAdmin && (actor.isAdmin || actor.isSuperAdmin);
    const isActive = req.body?.isActive !== undefined ? Boolean(req.body.isActive) : Boolean(existing.is_active);

    // Prevent removing admin/active status from the last active administrator (including super admins)
    if (Boolean(existing.is_admin) && (!isAdmin || !isActive)) {
      const otherAdmins = (
        db
          .prepare('SELECT COUNT(*) as c FROM users WHERE is_admin = 1 AND is_active = 1 AND deleted_at IS NULL AND id != ?')
          .get(req.params.id) as any
      ).c;
      if (otherAdmins === 0) {
        res.status(400).json({ error: 'Impossible de désactiver ou rétrograder le dernier administrateur actif.' });
        return;
      }
    }

    const nextUsername =
      typeof req.body?.username === 'string' && req.body.username.trim()
        ? req.body.username.trim().slice(0, 60)
        : existing.username;
    if (nextUsername.length < 3 || nextUsername.length > 60 || !/^[a-zA-Z0-9._-]+$/.test(nextUsername)) {
      res.status(400).json({ error: 'Identifiant invalide (3 à 60 caractères alphanumériques).' });
      return;
    }
    if (nextUsername.toLowerCase() !== String(existing.username).toLowerCase()) {
      const dup = db
        .prepare('SELECT id FROM users WHERE lower(username) = lower(?) AND deleted_at IS NULL AND id != ?')
        .get(nextUsername, req.params.id);
      if (dup) {
        res.status(409).json({ error: `L’identifiant « ${nextUsername} » est déjà utilisé.` });
        return;
      }
    }

    const fullName =
      typeof req.body?.fullName === 'string' && req.body.fullName.trim()
        ? req.body.fullName.trim().slice(0, 120)
        : existing.full_name;
    const roleLabel =
      typeof req.body?.roleLabel === 'string' && req.body.roleLabel.trim()
        ? req.body.roleLabel.trim().slice(0, 80)
        : existing.role_label;
    let scopeMode: 'all' | 'restricted' = !isAdmin && req.body?.scopeMode === 'restricted' ? 'restricted' : 'all';
    let allowedSiteIds = Array.isArray(req.body?.allowedSiteIds)
      ? req.body.allowedSiteIds.filter((v: unknown): v is string => typeof v === 'string').slice(0, MAX_BATCH_IDS)
      : safeJsonArray(existing.allowed_site_ids_json);
    let allowedClassificationIds = Array.isArray(req.body?.allowedClassificationIds)
      ? req.body.allowedClassificationIds.filter((v: unknown): v is string => typeof v === 'string').slice(0, MAX_BATCH_IDS)
      : safeJsonArray(existing.allowed_classification_ids_json);
    let allowedCompanyIds = Array.isArray(req.body?.allowedCompanyIds)
      ? req.body.allowedCompanyIds.filter((v: unknown): v is string => typeof v === 'string').slice(0, MAX_BATCH_IDS)
      : safeJsonArray(existing.allowed_company_ids_json);
    let allowedSubCompanyIds = Array.isArray(req.body?.allowedSubCompanyIds)
      ? req.body.allowedSubCompanyIds.filter((v: unknown): v is string => typeof v === 'string').slice(0, MAX_BATCH_IDS)
      : safeJsonArray(existing.allowed_sub_company_ids_json);

    if (!actor.isAdmin && !actor.isSuperAdmin && actor.scopeMode === 'restricted') {
      scopeMode = 'restricted';
      const clampedScope = clampScopeForDelegatedAdmin(actor, {
        allowedSiteIds,
        allowedClassificationIds,
        allowedCompanyIds,
        allowedSubCompanyIds,
      });
      allowedSiteIds = clampedScope.allowedSiteIds;
      allowedClassificationIds = clampedScope.allowedClassificationIds;
      allowedCompanyIds = clampedScope.allowedCompanyIds;
      allowedSubCompanyIds = clampedScope.allowedSubCompanyIds;
    }

    const rawNormalized = isAdmin
      ? { ...ALL_PERMISSIONS }
      : normalizeUserPermissions(req.body?.permissions || parseUserRow(existing).permissions);
    const permissions: UserPermissions = isAdmin
      ? { ...ALL_PERMISSIONS }
      : clampPermissionsForDelegatedAdmin(actor, rawNormalized);

    const newPassword = typeof req.body?.password === 'string' ? req.body.password : '';
    if (newPassword.length > 0 && (newPassword.length < 4 || newPassword.length > MAX_PASSWORD_LENGTH)) {
      res.status(400).json({
        error: `Le mot de passe doit contenir entre 4 et ${MAX_PASSWORD_LENGTH} caractères.`,
      });
      return;
    }
    const passwordHash = newPassword.length >= 4 ? hashPassword(newPassword) : existing.password_hash;

    db.prepare(
      `UPDATE users SET
        username = ?, full_name = ?, role_label = ?, password_hash = ?, is_admin = ?, is_active = ?,
        permissions_json = ?, scope_mode = ?, allowed_site_ids_json = ?, allowed_classification_ids_json = ?,
        allowed_company_ids_json = ?, allowed_sub_company_ids_json = ?
       WHERE id = ?`
    ).run(
      nextUsername,
      fullName,
      roleLabel,
      passwordHash,
      isAdmin ? 1 : 0,
      isActive ? 1 : 0,
      JSON.stringify(permissions),
      scopeMode,
      JSON.stringify(allowedSiteIds),
      JSON.stringify(allowedClassificationIds),
      JSON.stringify(allowedCompanyIds),
      JSON.stringify(allowedSubCompanyIds),
      req.params.id
    );

    if (!isActive) {
      db.prepare('DELETE FROM sessions WHERE user_id = ?').run(req.params.id);
    } else if (newPassword.length >= 4) {
      if (actor.id === req.params.id && req.authToken) {
        db.prepare('DELETE FROM sessions WHERE user_id = ? AND token != ?').run(req.params.id, req.authToken);
      } else {
        db.prepare('DELETE FROM sessions WHERE user_id = ?').run(req.params.id);
      }
    }

    const updated = db.prepare('SELECT * FROM users WHERE id = ?').get(req.params.id) as any;
    recordAuditLog({
      userId: actor.id,
      username: actor.username,
      userFullName: actor.fullName,
      action: 'admin.user_update',
      actionLabel: 'Modification d’utilisateur',
      category: 'admin',
      targetType: 'user',
      targetId: req.params.id,
      targetLabel: `${fullName} (@${nextUsername})`,
      details: `Statut : ${isActive ? 'Actif' : 'Désactivé'} · Rôle : ${roleLabel}`,
    });
    res.json({ user: parseUserRow(updated) });
  });

  app.delete('/api/admin/users/:id', requireAuth, requireAdminOrSub('adminUsers'), (req: AuthedRequest, res) => {
    const actor = req.user!;
    if (actor.id === req.params.id) {
      res.status(400).json({ error: 'Vous ne pouvez pas supprimer votre propre compte connecté.' });
      return;
    }
    const target = db.prepare('SELECT * FROM users WHERE id = ? AND deleted_at IS NULL').get(req.params.id) as any;
    if (!target) {
      res.status(404).json({ error: 'Utilisateur introuvable.' });
      return;
    }
    if (target.is_super_admin) {
      res.status(403).json({
        error: 'Les comptes Super Administrateur doivent être gérés depuis le menu Super Administration.',
      });
      return;
    }
    if (target.is_admin && !actor.isAdmin && !actor.isSuperAdmin) {
      res.status(403).json({ error: 'Seul un administrateur peut supprimer un compte administrateur.' });
      return;
    }
    if (!canManageTargetUser(actor, parseUserRow(target))) {
      res.status(403).json({
        error: 'Vous ne pouvez pas supprimer un utilisateur disposant de droits ou d’un périmètre supérieurs aux vôtres.',
      });
      return;
    }
    if (target.is_admin) {
      const otherAdmins = (
        db
          .prepare('SELECT COUNT(*) as c FROM users WHERE is_admin = 1 AND is_active = 1 AND deleted_at IS NULL AND id != ?')
          .get(req.params.id) as any
      ).c;
      if (otherAdmins === 0) {
        res.status(400).json({ error: 'Impossible de supprimer le dernier administrateur.' });
        return;
      }
    }
    const now = new Date().toISOString();
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(req.params.id);
    db.prepare('UPDATE users SET deleted_at = ?, deleted_by_name = ?, is_active = 0 WHERE id = ?').run(
      now,
      actor.fullName,
      req.params.id
    );
    recordAuditLog({
      userId: actor.id,
      username: actor.username,
      userFullName: actor.fullName,
      action: 'admin.user_trash',
      actionLabel: 'Mise à la corbeille d’utilisateur',
      category: 'admin',
      targetType: 'user',
      targetId: req.params.id,
      targetLabel: `${target.full_name} (@${target.username})`,
    });
    res.json({ ok: true, retentionDays: TRASH_RETENTION_DAYS });
  });

  // ADMIN: Full data reset with server-issued 10-character alphanumeric confirmation code
  // Persisted in SQLite app_meta so active challenges survive server restarts or session refreshes
  const RESET_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const RESET_CHALLENGE_PREFIX = 'reset_challenge:';
  const RESET_CHALLENGE_TTL_MS = 15 * 60 * 1000;

  interface StoredResetChallenge {
    code: string;
    expiresAt: number;
    attempts: number;
  }

  function getResetChallengeMetaKey(userId: string): string {
    return `${RESET_CHALLENGE_PREFIX}${userId}`;
  }

  function pruneExpiredResetChallenges(now: number): void {
    const rows = db
      .prepare('SELECT key, value FROM app_meta WHERE key LIKE ?')
      .all(`${RESET_CHALLENGE_PREFIX}%`) as Array<{ key: string; value: string }>;
    const delStmt = db.prepare('DELETE FROM app_meta WHERE key = ?');
    for (const row of rows) {
      try {
        const parsed = JSON.parse(row.value) as Partial<StoredResetChallenge>;
        if (!parsed || typeof parsed.expiresAt !== 'number' || parsed.expiresAt <= now) {
          delStmt.run(row.key);
        }
      } catch {
        delStmt.run(row.key);
      }
    }
  }

  function readResetChallenge(userId: string): StoredResetChallenge | null {
    const row = db
      .prepare('SELECT value FROM app_meta WHERE key = ?')
      .get(getResetChallengeMetaKey(userId)) as { value: string } | undefined;
    if (!row) return null;
    try {
      const parsed = JSON.parse(row.value) as Partial<StoredResetChallenge>;
      if (
        typeof parsed.code === 'string' &&
        typeof parsed.expiresAt === 'number' &&
        typeof parsed.attempts === 'number'
      ) {
        return { code: parsed.code, expiresAt: parsed.expiresAt, attempts: parsed.attempts };
      }
    } catch {
      // malformed entry
    }
    db.prepare('DELETE FROM app_meta WHERE key = ?').run(getResetChallengeMetaKey(userId));
    return null;
  }

  function writeResetChallenge(userId: string, challenge: StoredResetChallenge): void {
    db.prepare('INSERT OR REPLACE INTO app_meta (key, value) VALUES (?, ?)').run(
      getResetChallengeMetaKey(userId),
      JSON.stringify(challenge)
    );
  }

  function deleteResetChallenge(userId: string): void {
    db.prepare('DELETE FROM app_meta WHERE key = ?').run(getResetChallengeMetaKey(userId));
  }

  function generateResetCode(): string {
    const bytes = crypto.randomBytes(10);
    let out = '';
    for (let i = 0; i < 10; i++) {
      out += RESET_ALPHABET[bytes[i] % RESET_ALPHABET.length];
    }
    return out;
  }

  app.post('/api/admin/reset/challenge', requireAuth, requireSuperAdmin, (req: AuthedRequest, res) => {
    const now = Date.now();
    pruneExpiredResetChallenges(now);
    const code = generateResetCode();
    const expiresAt = now + RESET_CHALLENGE_TTL_MS;
    writeResetChallenge(req.user!.id, { code, expiresAt, attempts: 0 });
    res.json({ code, expiresAt: new Date(expiresAt).toISOString() });
  });

  app.post('/api/admin/reset/cancel', requireAuth, requireSuperAdmin, (req: AuthedRequest, res) => {
    deleteResetChallenge(req.user!.id);
    res.json({ ok: true });
  });

  app.post('/api/admin/reset', requireAuth, requireSuperAdmin, (req: AuthedRequest, res) => {
    const userId = req.user!.id;
    const challenge = readResetChallenge(userId);
    const submitted = typeof req.body?.code === 'string' ? req.body.code.trim().toUpperCase() : '';

    if (!/^[A-Z0-9]{10}$/.test(submitted)) {
      res.status(400).json({ error: 'Veuillez saisir un code alphanumérique valide de 10 caractères.' });
      return;
    }
    if (!challenge || challenge.expiresAt < Date.now()) {
      deleteResetChallenge(userId);
      res.status(400).json({ error: 'Le code de confirmation a expiré. Veuillez relancer la procédure.' });
      return;
    }

    const expectedBuf = Buffer.from(challenge.code, 'utf8');
    const submittedBuf = Buffer.from(submitted, 'utf8');
    const matches =
      expectedBuf.length === submittedBuf.length && crypto.timingSafeEqual(expectedBuf, submittedBuf);

    if (!matches) {
      const nextAttempts = challenge.attempts + 1;
      if (nextAttempts >= 5) {
        deleteResetChallenge(userId);
        res.status(400).json({ error: 'Trop de tentatives invalides. Veuillez relancer la réinitialisation.' });
        return;
      }
      writeResetChallenge(userId, { ...challenge, attempts: nextAttempts });
      res.status(400).json({ error: 'Code de confirmation incorrect.' });
      return;
    }

    deleteResetChallenge(userId);
    try {
      resetAllApplicationData(
        { id: req.user!.id, username: req.user!.username, fullName: req.user!.fullName },
        req.authToken
      );
    } catch (err) {
      console.error('Failed to execute system reset:', err);
      res.status(500).json({ error: 'Erreur serveur lors de la réinitialisation des données.' });
      return;
    }

    res.json({
      ok: true,
      brand: getBrandSettings(),
      documentTypes: getDocumentTypes(),
    });
  });

  // SUPER ADMIN: White-label identity & appearance customization
  app.put('/api/admin/brand', requireAuth, requireSuperAdmin, (req: AuthedRequest, res) => {
    const current = getBrandSettings();
    const appName =
      typeof req.body?.appName === 'string' && req.body.appName.trim() ? req.body.appName.trim().slice(0, 60) : current.appName;
    const primaryColor = isValidHexColor(req.body?.primaryColor) ? req.body.primaryColor : current.primaryColor;
    const secondaryColor = isValidHexColor(req.body?.secondaryColor) ? req.body.secondaryColor : current.secondaryColor;
    const themeMode = req.body?.themeMode === 'dark' ? 'dark' : 'light';
    const portalSubtitle =
      typeof req.body?.portalSubtitle === 'string'
        ? req.body.portalSubtitle.trim().slice(0, 120)
        : current.portalSubtitle;
    const welcomeMessage =
      typeof req.body?.welcomeMessage === 'string' ? req.body.welcomeMessage.trim().slice(0, 400) : current.welcomeMessage;
    const footerLegalText =
      typeof req.body?.footerLegalText === 'string' ? req.body.footerLegalText.trim().slice(0, 300) : current.footerLegalText;

    db.prepare(
      `UPDATE brand_settings SET
        app_name = ?, primary_color = ?, secondary_color = ?, theme_mode = ?,
        portal_subtitle = ?, welcome_message = ?, footer_legal_text = ?
       WHERE id = 1`
    ).run(appName, primaryColor, secondaryColor, themeMode, portalSubtitle, welcomeMessage, footerLegalText);

    recordAuditLog({
      userId: req.user!.id,
      username: req.user!.username,
      userFullName: req.user!.fullName,
      action: 'admin.brand_update',
      actionLabel: 'Mise à jour marque blanche',
      category: 'admin',
      targetType: 'brand',
      targetLabel: appName,
      details: `Thème : ${themeMode === 'dark' ? 'Sombre' : 'Clair'}`,
    });

    res.json({ brand: getBrandSettings() });
  });

  app.post('/api/admin/brand/upload', requireAuth, requireSuperAdmin, (req: AuthedRequest, res) => {
    brandUpload.single('file')(req, res, (err) => {
      if (err) {
        res.status(400).json({ error: err.message || 'Erreur lors du téléversement du média.' });
        return;
      }
      const file = req.file;
      const rawKind = req.body?.kind;
      if (rawKind !== 'logo' && rawKind !== 'favicon') {
        if (file) {
          const tmpPath = resolveConfinedPath(BRAND_DIR, file.filename);
          if (tmpPath && fs.existsSync(tmpPath)) {
            try {
              fs.unlinkSync(tmpPath);
            } catch {
              // ignore cleanup errors
            }
          }
        }
        res.status(400).json({ error: 'Type de média invalide (logo ou favicon requis).' });
        return;
      }
      const kind = rawKind;
      if (!file) {
        res.status(400).json({ error: 'Aucun fichier image fourni.' });
        return;
      }

      const uploadedPath = resolveConfinedPath(BRAND_DIR, file.filename);
      const ext = path.extname(file.originalname || file.filename).toLowerCase();
      if (!uploadedPath || !validateFileMagicBytes(uploadedPath, ext)) {
        if (uploadedPath && fs.existsSync(uploadedPath)) {
          try {
            fs.unlinkSync(uploadedPath);
          } catch {
            // ignore cleanup errors
          }
        }
        res.status(400).json({ error: 'Le contenu du fichier image ne correspond pas à son extension.' });
        return;
      }

      const row = db.prepare('SELECT logo_filename, favicon_filename FROM brand_settings WHERE id = 1').get() as any;
      const oldFilename = kind === 'favicon' ? row?.favicon_filename : row?.logo_filename;
      if (oldFilename) {
        const oldPath = resolveConfinedPath(BRAND_DIR, oldFilename);
        if (oldPath && fs.existsSync(oldPath)) {
          try {
            fs.unlinkSync(oldPath);
          } catch {
            // ignore stale file deletion errors
          }
        }
      }

      const col = kind === 'favicon' ? 'favicon_filename' : 'logo_filename';
      db.prepare(`UPDATE brand_settings SET ${col} = ? WHERE id = 1`).run(file.filename);
      recordAuditLog({
        userId: req.user!.id,
        username: req.user!.username,
        userFullName: req.user!.fullName,
        action: 'admin.brand_asset_upload',
        actionLabel: kind === 'favicon' ? 'Mise à jour favicon' : 'Mise à jour logo',
        category: 'admin',
        targetType: 'brand',
        targetLabel: kind === 'favicon' ? 'Favicon' : 'Logo',
      });
      res.json({ brand: getBrandSettings() });
    });
  });

  app.delete('/api/admin/brand/asset/:kind', requireAuth, requireSuperAdmin, (req: AuthedRequest, res) => {
    const rawKind = req.params.kind;
    if (rawKind !== 'logo' && rawKind !== 'favicon') {
      res.status(400).json({ error: 'Type de média invalide (logo ou favicon requis).' });
      return;
    }
    const kind = rawKind;
    const row = db.prepare('SELECT logo_filename, favicon_filename FROM brand_settings WHERE id = 1').get() as any;
    const oldFilename = kind === 'favicon' ? row?.favicon_filename : row?.logo_filename;
    if (oldFilename) {
      const oldPath = resolveConfinedPath(BRAND_DIR, oldFilename);
      if (oldPath && fs.existsSync(oldPath)) {
        try {
          fs.unlinkSync(oldPath);
        } catch {
          // ignore stale file deletion errors
        }
      }
    }
    const col = kind === 'favicon' ? 'favicon_filename' : 'logo_filename';
    db.prepare(`UPDATE brand_settings SET ${col} = NULL WHERE id = 1`).run();
    recordAuditLog({
      userId: req.user!.id,
      username: req.user!.username,
      userFullName: req.user!.fullName,
      action: 'admin.brand_asset_delete',
      actionLabel: kind === 'favicon' ? 'Réinitialisation favicon' : 'Réinitialisation logo',
      category: 'admin',
      targetType: 'brand',
      targetLabel: kind === 'favicon' ? 'Favicon' : 'Logo',
    });
    res.json({ brand: getBrandSettings() });
  });

  // SUPER ADMIN: Application versioning module
  const isValidSemVer = (value: unknown): value is string =>
    typeof value === 'string' &&
    value.trim().length > 0 &&
    value.trim().length <= 32 &&
    /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(value.trim());

  app.get('/api/admin/versions', requireAuth, requireSuperAdmin, (_req: AuthedRequest, res) => {
    const brand = getBrandSettings();
    res.json({ currentVersion: brand.appVersion, versions: getAppVersions() });
  });

  app.post('/api/admin/versions', requireAuth, requireSuperAdmin, (req: AuthedRequest, res) => {
    const rawVersion = typeof req.body?.version === 'string' ? req.body.version.trim().replace(/^v/i, '') : '';
    if (!isValidSemVer(rawVersion)) {
      res.status(400).json({
        error: 'Format de version invalide. Utilisez le format sémantique (ex : 1.0.1, 1.2.0 ou 2.0.0-beta.1).',
      });
      return;
    }

    const releaseType =
      req.body?.releaseType === 'major' || req.body?.releaseType === 'patch' ? req.body.releaseType : 'minor';
    const title = typeof req.body?.title === 'string' ? req.body.title.trim().slice(0, 120) : '';
    const notes = typeof req.body?.notes === 'string' ? req.body.notes.trim().slice(0, 1000) : '';
    const setAsCurrent = req.body?.setAsCurrent !== false;

    const existing = db.prepare('SELECT id FROM app_versions WHERE lower(version) = lower(?)').get(rawVersion);
    if (existing) {
      res.status(409).json({ error: `La version ${rawVersion} existe déjà dans l’historique.` });
      return;
    }

    const id = createId('ver');
    const releasedAt = new Date().toISOString();

    const publishTx = db.transaction(() => {
      if (setAsCurrent) {
        db.prepare('UPDATE app_versions SET is_current = 0').run();
      }
      db.prepare(
        `INSERT INTO app_versions (
          id, version, release_type, title, notes, is_current, created_by_name, released_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(id, rawVersion, releaseType, title, notes, setAsCurrent ? 1 : 0, req.user!.fullName, releasedAt);

      if (setAsCurrent) {
        db.prepare('UPDATE brand_settings SET app_version = ? WHERE id = 1').run(rawVersion);
      }
    });

    publishTx();

    recordAuditLog({
      userId: req.user!.id,
      username: req.user!.username,
      userFullName: req.user!.fullName,
      action: 'admin.version_publish',
      actionLabel: 'Publication de version',
      category: 'admin',
      targetType: 'version',
      targetId: id,
      targetLabel: `Version ${rawVersion}`,
      details: title || `Type : ${releaseType}`,
    });

    res.status(201).json({ brand: getBrandSettings(), versions: getAppVersions() });
  });

  app.patch('/api/admin/versions/:id', requireAuth, requireSuperAdmin, (req: AuthedRequest, res) => {
    const id = String(req.params.id || '');
    const existing = db
      .prepare('SELECT id, version, release_type, title, notes, is_current FROM app_versions WHERE id = ?')
      .get(id) as any;
    if (!existing) {
      res.status(404).json({ error: 'Version introuvable.' });
      return;
    }

    const nextVersion =
      typeof req.body?.version === 'string' ? req.body.version.trim().replace(/^v/i, '') : existing.version;
    if (!isValidSemVer(nextVersion)) {
      res.status(400).json({
        error: 'Format de version invalide. Utilisez le format sémantique (ex : 1.0.1, 1.2.0 ou 2.0.0-beta.1).',
      });
      return;
    }

    const duplicate = db
      .prepare('SELECT id FROM app_versions WHERE lower(version) = lower(?) AND id != ?')
      .get(nextVersion, id);
    if (duplicate) {
      res.status(409).json({ error: `La version ${nextVersion} existe déjà.` });
      return;
    }

    const releaseType =
      req.body?.releaseType === 'major' || req.body?.releaseType === 'minor' || req.body?.releaseType === 'patch'
        ? req.body.releaseType
        : existing.release_type;
    const title =
      typeof req.body?.title === 'string' ? req.body.title.trim().slice(0, 120) : existing.title || '';
    const notes =
      typeof req.body?.notes === 'string' ? req.body.notes.trim().slice(0, 1000) : existing.notes || '';

    const updateTx = db.transaction(() => {
      db.prepare('UPDATE app_versions SET version = ?, release_type = ?, title = ?, notes = ? WHERE id = ?').run(
        nextVersion,
        releaseType,
        title,
        notes,
        id
      );
      if (existing.is_current) {
        db.prepare('UPDATE brand_settings SET app_version = ? WHERE id = 1').run(nextVersion);
      }
    });

    updateTx();

    recordAuditLog({
      userId: req.user!.id,
      username: req.user!.username,
      userFullName: req.user!.fullName,
      action: 'admin.version_update',
      actionLabel: 'Modification de version',
      category: 'admin',
      targetType: 'version',
      targetId: id,
      targetLabel: `Version ${nextVersion}`,
      details: title || undefined,
    });

    res.json({ brand: getBrandSettings(), versions: getAppVersions() });
  });

  app.post('/api/admin/versions/:id/activate', requireAuth, requireSuperAdmin, (req: AuthedRequest, res) => {
    const id = String(req.params.id || '');
    const target = db.prepare('SELECT id, version, title FROM app_versions WHERE id = ?').get(id) as any;
    if (!target) {
      res.status(404).json({ error: 'Version introuvable.' });
      return;
    }

    const activateTx = db.transaction(() => {
      db.prepare('UPDATE app_versions SET is_current = 0').run();
      db.prepare('UPDATE app_versions SET is_current = 1 WHERE id = ?').run(id);
      db.prepare('UPDATE brand_settings SET app_version = ? WHERE id = 1').run(target.version);
    });

    activateTx();

    recordAuditLog({
      userId: req.user!.id,
      username: req.user!.username,
      userFullName: req.user!.fullName,
      action: 'admin.version_activate',
      actionLabel: 'Activation de version',
      category: 'admin',
      targetType: 'version',
      targetId: id,
      targetLabel: `Version ${target.version}`,
      details: target.title || undefined,
    });

    res.json({ brand: getBrandSettings(), versions: getAppVersions() });
  });

  app.delete('/api/admin/versions/:id', requireAuth, requireSuperAdmin, (req: AuthedRequest, res) => {
    const id = String(req.params.id || '');
    const target = db.prepare('SELECT id, version, is_current FROM app_versions WHERE id = ?').get(id) as any;
    if (!target) {
      res.status(404).json({ error: 'Version introuvable.' });
      return;
    }
    if (target.is_current) {
      res.status(400).json({ error: 'Impossible de supprimer la version actuellement active.' });
      return;
    }

    db.prepare('DELETE FROM app_versions WHERE id = ?').run(id);

    recordAuditLog({
      userId: req.user!.id,
      username: req.user!.username,
      userFullName: req.user!.fullName,
      action: 'admin.version_delete',
      actionLabel: 'Suppression de version',
      category: 'admin',
      targetType: 'version',
      targetId: id,
      targetLabel: `Version ${target.version}`,
    });

    res.json({ versions: getAppVersions() });
  });

  // ADMIN: Customizable document types
  app.post('/api/admin/document-types', requireAuth, requireAdminOrSub('adminDocumentTypes'), (req: AuthedRequest, res) => {
    const label = typeof req.body?.label === 'string' ? req.body.label.trim().slice(0, 80) : '';
    const color = isValidHexColor(req.body?.color) ? req.body.color : '#1D4ED8';
    if (label.length < 2 || label.length > 80) {
      res.status(400).json({ error: 'Le nom du type de document doit contenir entre 2 et 80 caractères.' });
      return;
    }
    const dup = db
      .prepare('SELECT id FROM document_types WHERE lower(label) = lower(?) AND deleted_at IS NULL')
      .get(label);
    if (dup) {
      res.status(409).json({ error: `Le type « ${label} » existe déjà.` });
      return;
    }
    const maxOrder =
      (db.prepare('SELECT COALESCE(MAX(sort_order), 0) as m FROM document_types WHERE deleted_at IS NULL').get() as any).m;
    const id = createId('type');
    db.prepare('INSERT INTO document_types (id, label, color, is_system, sort_order) VALUES (?, ?, ?, 0, ?)').run(
      id,
      label,
      color,
      Number(maxOrder) + 1
    );
    recordAuditLog({
      userId: req.user!.id,
      username: req.user!.username,
      userFullName: req.user!.fullName,
      action: 'admin.type_create',
      actionLabel: 'Création type de document',
      category: 'admin',
      targetType: 'document_type',
      targetId: id,
      targetLabel: label,
    });
    res.status(201).json({ documentTypes: getDocumentTypes() });
  });

  app.patch('/api/admin/document-types/:id', requireAuth, requireAdminOrSub('adminDocumentTypes'), (req: AuthedRequest, res) => {
    const existing = db
      .prepare('SELECT id FROM document_types WHERE id = ? AND deleted_at IS NULL')
      .get(req.params.id);
    if (!existing) {
      res.status(404).json({ error: 'Type de document introuvable.' });
      return;
    }
    const label = typeof req.body?.label === 'string' ? req.body.label.trim().slice(0, 80) : '';
    const color = isValidHexColor(req.body?.color) ? req.body.color : null;
    if (label.length < 2 || label.length > 80) {
      res.status(400).json({ error: 'Libellé invalide (entre 2 et 80 caractères).' });
      return;
    }
    const dup = db
      .prepare('SELECT id FROM document_types WHERE lower(label) = lower(?) AND deleted_at IS NULL AND id != ?')
      .get(label, req.params.id);
    if (dup) {
      res.status(409).json({ error: `Le type « ${label} » existe déjà.` });
      return;
    }
    if (color) {
      db.prepare('UPDATE document_types SET label = ?, color = ? WHERE id = ?').run(label, color, req.params.id);
    } else {
      db.prepare('UPDATE document_types SET label = ? WHERE id = ?').run(label, req.params.id);
    }
    recordAuditLog({
      userId: req.user!.id,
      username: req.user!.username,
      userFullName: req.user!.fullName,
      action: 'admin.type_update',
      actionLabel: 'Modification type de document',
      category: 'admin',
      targetType: 'document_type',
      targetId: req.params.id,
      targetLabel: label,
    });
    res.json({ documentTypes: getDocumentTypes() });
  });

  app.delete('/api/admin/document-types/:id', requireAuth, requireAdminOrSub('adminDocumentTypes'), (req: AuthedRequest, res) => {
    const existing = db
      .prepare('SELECT label FROM document_types WHERE id = ? AND deleted_at IS NULL')
      .get(req.params.id) as { label: string } | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Type de document introuvable.' });
      return;
    }
    const usage = (
      db
        .prepare(
          `SELECT COUNT(*) as c
           FROM documents d
           JOIN sub_companies sc ON sc.id = d.sub_company_id
           JOIN companies c ON c.id = sc.company_id
           JOIN months m ON m.id = c.month_id
           JOIN years y ON y.id = m.year_id
           JOIN ged_classifications gc ON gc.id = y.classification_id
           JOIN ged_sites gs ON gs.id = gc.site_id
           WHERE d.document_type_id = ? AND d.deleted_at IS NULL AND ${ACTIVE_HIERARCHY_WHERE}`
        )
        .get(req.params.id) as any
    ).c;
    if (usage > 0) {
      res.status(409).json({
        error: `Ce type est utilisé par ${usage} document(s) actif(s). Renommez-le ou réaffectez les documents avant suppression.`,
      });
      return;
    }
    const total = (db.prepare('SELECT COUNT(*) as c FROM document_types WHERE deleted_at IS NULL').get() as any).c;
    if (total <= 1) {
      res.status(400).json({ error: 'Au moins un type de document doit être conservé.' });
      return;
    }
    const now = new Date().toISOString();
    db.prepare('UPDATE document_types SET deleted_at = ?, deleted_by_name = ? WHERE id = ?').run(
      now,
      req.user!.fullName,
      req.params.id
    );
    recordAuditLog({
      userId: req.user!.id,
      username: req.user!.username,
      userFullName: req.user!.fullName,
      action: 'admin.type_trash',
      actionLabel: 'Mise à la corbeille type de document',
      category: 'admin',
      targetType: 'document_type',
      targetId: req.params.id,
      targetLabel: existing.label,
    });
    res.json({ documentTypes: getDocumentTypes(), retentionDays: TRASH_RETENTION_DAYS });
  });

  // ADMIN: User activity audit trail (Traçabilité) with role-tier isolation & server-side pagination
  app.get('/api/admin/audit-logs', requireAuth, requireAdminOrSub('adminAudit'), (req: AuthedRequest, res) => {
    const actor = req.user!;
    const conditions: string[] = [];
    const params: any[] = [];

    if (!actor.isSuperAdmin) {
      conditions.push("action NOT LIKE 'super_admin.%'");
      conditions.push("action NOT IN ('admin.brand_update', 'admin.brand_asset_upload', 'admin.brand_asset_delete', 'admin.reset')");
      conditions.push('(user_id IS NULL OR user_id NOT IN (SELECT id FROM users WHERE is_super_admin = 1))');
    }
    if (!actor.isSuperAdmin && !actor.isAdmin) {
      conditions.push('(user_id IS NULL OR user_id NOT IN (SELECT id FROM users WHERE is_admin = 1))');
    }

    const { q, category, userId, dateFrom, dateTo } = req.query;

    if (typeof category === 'string' && ['auth', 'document', 'structure', 'share', 'admin'].includes(category)) {
      conditions.push('category = ?');
      params.push(category);
    }
    if (typeof userId === 'string' && userId.trim()) {
      conditions.push('user_id = ?');
      params.push(userId.trim());
    }
    if (typeof dateFrom === 'string' && dateFrom) {
      conditions.push('substr(created_at, 1, 10) >= ?');
      params.push(dateFrom);
    }
    if (typeof dateTo === 'string' && dateTo) {
      conditions.push('substr(created_at, 1, 10) <= ?');
      params.push(dateTo);
    }
    if (typeof q === 'string' && q.trim()) {
      const like = `%${q.trim().slice(0, 120).toLowerCase()}%`;
      conditions.push(
        '(lower(user_full_name) LIKE ? OR lower(username) LIKE ? OR lower(action_label) LIKE ? OR lower(target_label) LIKE ? OR lower(details) LIKE ?)'
      );
      params.push(like, like, like, like, like);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const totalRow = db
      .prepare(`SELECT COUNT(*) AS total FROM audit_logs ${whereClause}`)
      .get(...params) as { total: number };
    const total = totalRow?.total ?? 0;

    const rawPage = typeof req.query.page === 'string' ? Number.parseInt(req.query.page, 10) : 1;
    const rawPageSize = typeof req.query.pageSize === 'string' ? Number.parseInt(req.query.pageSize, 10) : 25;
    const pageSize = Math.min(100, Math.max(5, Number.isNaN(rawPageSize) ? 25 : rawPageSize));
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const page = Math.min(totalPages, Math.max(1, Number.isNaN(rawPage) ? 1 : rawPage));
    const offset = (page - 1) * pageSize;

    const rows = db
      .prepare(`SELECT * FROM audit_logs ${whereClause} ORDER BY created_at DESC LIMIT ? OFFSET ?`)
      .all(...params, pageSize, offset) as any[];

    const userFilterWhere = actor.isSuperAdmin
      ? ''
      : actor.isAdmin
        ? 'WHERE is_super_admin = 0'
        : 'WHERE is_super_admin = 0 AND is_admin = 0';
    const userRows = db
      .prepare(`SELECT id, username, full_name FROM users ${userFilterWhere} ORDER BY full_name ASC`)
      .all() as Array<{ id: string; username: string; full_name: string }>;

    res.json({
      logs: rows.map((r) => ({
        id: r.id,
        userId: r.user_id || null,
        username: r.username,
        userFullName: r.user_full_name,
        action: r.action,
        actionLabel: r.action_label,
        category: r.category,
        targetType: r.target_type,
        targetId: r.target_id || null,
        targetLabel: r.target_label || '',
        details: r.details || '',
        createdAt: r.created_at,
      })),
      users: userRows.map((u) => ({ id: u.id, username: u.username, fullName: u.full_name })),
      pagination: { page, pageSize, total, totalPages },
    });
  });

  // ADMIN: Export audit logs as formula-safe CSV
  app.get(
    '/api/admin/audit-logs/export-csv',
    requireAuth,
    requireAdminOrSub('adminAudit'),
    requireSubPermission('download', 'exportCsv'),
    (req: AuthedRequest, res) => {
      const actor = req.user!;
      const conditions: string[] = [];
      const params: any[] = [];
      if (!actor.isSuperAdmin) {
        conditions.push("action NOT LIKE 'super_admin.%'");
        conditions.push("action NOT IN ('admin.brand_update', 'admin.brand_asset_upload', 'admin.brand_asset_delete', 'admin.reset')");
        conditions.push('(user_id IS NULL OR user_id NOT IN (SELECT id FROM users WHERE is_super_admin = 1))');
      }
      if (!actor.isSuperAdmin && !actor.isAdmin) {
        conditions.push('(user_id IS NULL OR user_id NOT IN (SELECT id FROM users WHERE is_admin = 1))');
      }

      const { q, category, userId, dateFrom, dateTo } = req.query;

      if (typeof category === 'string' && ['auth', 'document', 'structure', 'share', 'admin'].includes(category)) {
        conditions.push('category = ?');
        params.push(category);
      }
      if (typeof userId === 'string' && userId.trim()) {
        conditions.push('user_id = ?');
        params.push(userId.trim());
      }
      if (typeof dateFrom === 'string' && dateFrom) {
        conditions.push('substr(created_at, 1, 10) >= ?');
        params.push(dateFrom);
      }
      if (typeof dateTo === 'string' && dateTo) {
        conditions.push('substr(created_at, 1, 10) <= ?');
        params.push(dateTo);
      }
      if (typeof q === 'string' && q.trim()) {
        const like = `%${q.trim().slice(0, 120).toLowerCase()}%`;
        conditions.push(
          '(lower(user_full_name) LIKE ? OR lower(username) LIKE ? OR lower(action_label) LIKE ? OR lower(target_label) LIKE ? OR lower(details) LIKE ?)'
        );
        params.push(like, like, like, like, like);
      }

      const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
      const rows = db
        .prepare(`SELECT * FROM audit_logs ${whereClause} ORDER BY created_at DESC LIMIT 5000`)
        .all(...params) as any[];

      const csvHeaders = ['Date et heure', 'Utilisateur', 'Identifiant', 'Catégorie', 'Action', 'Cible', 'Détails'];
      const csvRows = rows.map((r) => [
        String(r.created_at || '').slice(0, 19).replace('T', ' '),
        r.user_full_name || '',
        r.username || '',
        r.category || '',
        r.action_label || '',
        r.target_label || '',
        r.details || '',
      ]);

      const content = buildSafeCsvContent(csvHeaders, csvRows);
      const stamp = new Date().toISOString().slice(0, 10);
      recordAuditLog({
        userId: req.user!.id,
        username: req.user!.username,
        userFullName: req.user!.fullName,
        action: 'admin.audit_export_csv',
        actionLabel: 'Export CSV de la traçabilité',
        category: 'admin',
        targetType: 'audit_logs',
        targetLabel: `${csvRows.length} événement(s)`,
      });
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="tracabilite-arch-${stamp}.csv"`);
      res.setHeader('Cache-Control', 'private, no-store');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Content-Security-Policy', "sandbox; default-src 'none'");
      res.send(Buffer.from(content, 'utf8'));
    }
  );

  // Catalog: Assurances & Centres master directory + Assurance groups + multi-month linking
  app.get('/api/catalog-entities', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    if (
      !user.isAdmin &&
      !hasSubPermission(user, 'manageCatalog', 'catalogView') &&
      !hasSubPermission(user, 'manageEntities', 'entityCreate') &&
      !user.permissions.manageEntities
    ) {
      res.status(403).json({ error: 'Vous ne disposez pas des droits nécessaires pour consulter ce référentiel.' });
      return;
    }
    const rawType = typeof req.query.type === 'string' ? req.query.type.trim() : '';
    if (rawType && rawType !== 'assurance' && rawType !== 'centre') {
      res.status(400).json({ error: 'Type de référentiel invalide.' });
      return;
    }

    const classifications = getScopedClassifications(req.user!);
    const assuranceMonthsByName = new Map<string, Set<string>>();
    const centreMonthsByName = new Map<string, Set<string>>();
    const assuranceGroupCompaniesByKey = new Map<string, Set<string>>();

    for (const cls of classifications) {
      for (const year of cls.years) {
        for (const month of year.months) {
          if (cls.type === 'centre') {
            for (const co of month.companies) {
              for (const sc of co.subCompanies) {
                if (sc.name === CENTRE_LEAF_GROUP_NAME) continue;
                const key = sc.name.trim().toLowerCase();
                if (!centreMonthsByName.has(key)) centreMonthsByName.set(key, new Set());
                centreMonthsByName.get(key)!.add(month.id);
              }
            }
          } else {
            for (const co of month.companies) {
              if (co.name === INTERNAL_COMPANY_NAME) continue;
              const coKey = co.name.trim().toLowerCase();
              if (!assuranceMonthsByName.has(coKey)) assuranceMonthsByName.set(coKey, new Set());
              assuranceMonthsByName.get(coKey)!.add(month.id);
              for (const sc of co.subCompanies) {
                if (sc.name === CENTRE_LEAF_GROUP_NAME) continue;
                const grpKey = `${coKey}::${sc.name.trim().toLowerCase()}`;
                if (!assuranceGroupCompaniesByKey.has(grpKey)) assuranceGroupCompaniesByKey.set(grpKey, new Set());
                assuranceGroupCompaniesByKey.get(grpKey)!.add(co.id);
              }
            }
          }
        }
      }
    }

    const rows = (
      rawType
        ? db
            .prepare(
              'SELECT id, entity_type, name, notes, created_at FROM entity_catalog WHERE deleted_at IS NULL AND entity_type = ? ORDER BY lower(name) ASC'
            )
            .all(rawType)
        : db
            .prepare(
              'SELECT id, entity_type, name, notes, created_at FROM entity_catalog WHERE deleted_at IS NULL ORDER BY entity_type ASC, lower(name) ASC'
            )
            .all()
    ) as Array<{
      id: string;
      entity_type: CatalogEntityType;
      name: string;
      notes: string;
      created_at: string;
    }>;

    const groupRows = db
      .prepare(
        'SELECT id, catalog_entity_id, name, notes, created_at FROM entity_catalog_groups WHERE deleted_at IS NULL ORDER BY lower(name) ASC'
      )
      .all() as Array<{
      id: string;
      catalog_entity_id: string;
      name: string;
      notes: string;
      created_at: string;
    }>;

    const groupsByAssuranceId = new Map<string, typeof groupRows>();
    for (const g of groupRows) {
      if (!groupsByAssuranceId.has(g.catalog_entity_id)) groupsByAssuranceId.set(g.catalog_entity_id, []);
      groupsByAssuranceId.get(g.catalog_entity_id)!.push(g);
    }

    const entities: CatalogEntity[] = rows.map((row) => {
      const key = row.name.trim().toLowerCase();
      const linkedSet =
        row.entity_type === 'centre' ? centreMonthsByName.get(key) : assuranceMonthsByName.get(key);
      const rawGroups = groupsByAssuranceId.get(row.id) || [];
      const groups: CatalogAssuranceGroup[] | undefined =
        row.entity_type === 'assurance'
          ? rawGroups.map((g) => {
              const grpKey = `${key}::${g.name.trim().toLowerCase()}`;
              return {
                id: g.id,
                catalogEntityId: g.catalog_entity_id,
                name: g.name,
                notes: g.notes || '',
                linkedCompanyCount: assuranceGroupCompaniesByKey.get(grpKey)?.size ?? 0,
                createdAt: g.created_at,
              };
            })
          : undefined;

      return {
        id: row.id,
        entityType: row.entity_type,
        name: row.name,
        notes: row.notes || '',
        linkedMonthCount: linkedSet ? linkedSet.size : 0,
        ...(groups ? { groups } : {}),
        createdAt: row.created_at,
      };
    });

    res.json({ entities });
  });

  app.post(
    '/api/catalog-entities',
    requireAuth,
    requireSubPermission('manageCatalog', 'catalogManage'),
    (req: AuthedRequest, res) => {
      const entityType: CatalogEntityType | null =
        req.body?.entityType === 'assurance' || req.body?.entityType === 'centre' ? req.body.entityType : null;
      const name = normalizeUppercaseEntityName(req.body?.name).slice(0, 100);
      const notes = typeof req.body?.notes === 'string' ? req.body.notes.trim().slice(0, 240) : '';

      if (!entityType) {
        res.status(400).json({ error: 'Type d’entité invalide (assurance ou centre).' });
        return;
      }
      if (name.length < 2 || name.length > 100) {
        res.status(400).json({ error: 'Le nom doit contenir entre 2 et 100 caractères.' });
        return;
      }
      if (isReservedEntityName(name)) {
        res.status(400).json({ error: 'Ce nom est réservé par le système.' });
        return;
      }

      const dup = db
        .prepare(
          'SELECT id FROM entity_catalog WHERE entity_type = ? AND lower(name) = lower(?) AND deleted_at IS NULL'
        )
        .get(entityType, name);
      if (dup) {
        res.status(409).json({
          error:
            entityType === 'centre'
              ? `Le centre « ${name} » existe déjà dans la liste.`
              : `L’assurance « ${name} » existe déjà dans la liste.`,
        });
        return;
      }

      const id = createId(entityType === 'centre' ? 'cat_ctr' : 'cat_ass');
      const createdAt = new Date().toISOString();
      db.prepare(
        'INSERT INTO entity_catalog (id, entity_type, name, notes, created_at) VALUES (?, ?, ?, ?, ?)'
      ).run(id, entityType, name, notes, createdAt);

      recordAuditLog({
        userId: req.user!.id,
        username: req.user!.username,
        userFullName: req.user!.fullName,
        action: 'catalog.entity_create',
        actionLabel:
          entityType === 'centre' ? 'Ajout de centre au référentiel' : 'Ajout d’assurance au référentiel',
        category: 'structure',
        targetType: 'catalog_entity',
        targetId: id,
        targetLabel: name,
      });

      res.status(201).json({
        entity: {
          id,
          entityType,
          name,
          notes,
          linkedMonthCount: 0,
          createdAt,
        } satisfies CatalogEntity,
      });
    }
  );

  // Download hardened CSV template for Assurances & Groupes or Centres & Cliniques
  app.get(
    '/api/catalog-entities/csv-template',
    requireAuth,
    requireSubPermission('manageCatalog', 'catalogImportCsv'),
    (req: AuthedRequest, res) => {
      const entityType: CatalogEntityType = req.query.type === 'centre' ? 'centre' : 'assurance';
      const template = buildCatalogCsvTemplate(entityType);
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${template.filename}"`);
      res.setHeader('Cache-Control', 'private, no-store');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Content-Security-Policy', "sandbox; default-src 'none'");
      res.send(Buffer.from(template.content, 'utf8'));
    }
  );

  // Export Assurances & Groupes or Centres & Cliniques as formula-safe CSV
  app.get(
    '/api/catalog-entities/export-csv',
    requireAuth,
    requireSubPermission('manageCatalog', 'catalogExportCsv'),
    (req: AuthedRequest, res) => {
      const entityType: CatalogEntityType = req.query.type === 'centre' ? 'centre' : 'assurance';
      const stamp = new Date().toISOString().slice(0, 10);

      if (entityType === 'centre') {
        const rows = db
          .prepare("SELECT name, notes FROM entity_catalog WHERE entity_type = 'centre' AND deleted_at IS NULL ORDER BY lower(name) ASC")
          .all() as Array<{ name: string; notes: string }>;
        const content = buildSafeCsvContent(
          ['centre', 'notes'],
          rows.map((r) => [r.name, r.notes || ''])
        );
        recordAuditLog({
          userId: req.user!.id,
          username: req.user!.username,
          userFullName: req.user!.fullName,
          action: 'catalog.csv_export',
          actionLabel: 'Export CSV des centres',
          category: 'structure',
          targetType: 'catalog_entity',
          targetLabel: `${rows.length} centre(s)`,
        });
        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="centres-cliniques-${stamp}.csv"`);
        res.setHeader('Cache-Control', 'private, no-store');
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('Content-Security-Policy', "sandbox; default-src 'none'");
        res.send(Buffer.from(content, 'utf8'));
        return;
      }

      const assurances = db
        .prepare("SELECT id, name, notes FROM entity_catalog WHERE entity_type = 'assurance' AND deleted_at IS NULL ORDER BY lower(name) ASC")
        .all() as Array<{ id: string; name: string; notes: string }>;
      const groupRows = db
        .prepare('SELECT catalog_entity_id, name, notes FROM entity_catalog_groups WHERE deleted_at IS NULL ORDER BY lower(name) ASC')
        .all() as Array<{ catalog_entity_id: string; name: string; notes: string }>;
      const groupsByAssurance = new Map<string, Array<{ name: string; notes: string }>>();
      for (const g of groupRows) {
        const list = groupsByAssurance.get(g.catalog_entity_id) || [];
        list.push({ name: g.name, notes: g.notes || '' });
        groupsByAssurance.set(g.catalog_entity_id, list);
      }

      const csvRows: Array<Array<string>> = [];
      for (const ass of assurances) {
        const groups = groupsByAssurance.get(ass.id) || [];
        if (groups.length === 0) {
          csvRows.push([ass.name, ass.notes || '', '', '']);
        } else {
          for (const g of groups) {
            csvRows.push([ass.name, ass.notes || '', g.name, g.notes]);
          }
        }
      }
      const content = buildSafeCsvContent(['assurance', 'notes_assurance', 'groupe', 'notes_groupe'], csvRows);
      recordAuditLog({
        userId: req.user!.id,
        username: req.user!.username,
        userFullName: req.user!.fullName,
        action: 'catalog.csv_export',
        actionLabel: 'Export CSV des assurances & groupes',
        category: 'structure',
        targetType: 'catalog_entity',
        targetLabel: `${assurances.length} assurance(s)`,
      });
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="assurances-groupes-${stamp}.csv"`);
      res.setHeader('Cache-Control', 'private, no-store');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Content-Security-Policy', "sandbox; default-src 'none'");
      res.send(Buffer.from(content, 'utf8'));
    }
  );

  // Hardened CSV import for Assurances & Groupes and Centres & Cliniques
  app.post(
    '/api/catalog-entities/import-csv',
    requireAuth,
    requireSubPermission('manageCatalog', 'catalogImportCsv'),
    (req: AuthedRequest, res) => {
      csvUpload.single('file')(req, res, (uploadErr) => {
        if (uploadErr) {
          let msg = 'Impossible de lire le fichier CSV.';
          if (uploadErr instanceof multer.MulterError) {
            if (uploadErr.code === 'LIMIT_FILE_SIZE') {
              msg = 'Le fichier CSV dépasse la taille maximale autorisée (1 Mo).';
            } else {
              msg = 'Requête d’envoi de fichier CSV invalide.';
            }
          } else if (uploadErr instanceof Error) {
            msg = uploadErr.message;
          }
          res.status(400).json({ error: msg });
          return;
        }

        const entityType: CatalogEntityType | null =
          req.body?.entityType === 'assurance' || req.body?.entityType === 'centre' ? req.body.entityType : null;
        if (!entityType) {
          res.status(400).json({ error: 'Type de référentiel invalide (assurance ou centre).' });
          return;
        }
        const file = req.file;
        if (!file || !file.buffer || file.buffer.length === 0) {
          res.status(400).json({ error: 'Aucun fichier CSV n’a été fourni.' });
          return;
        }

        const nowIso = new Date().toISOString();
        const canImportGroups = hasSubPermission(req.user!, 'manageCatalog', 'catalogGroups');

        if (entityType === 'centre') {
          const parsed = parseCentresCsv(file.buffer);
          if (parsed.error) {
            res.status(400).json({ error: parsed.error });
            return;
          }

          const rejected: CsvRowRejection[] = [...parsed.rejected];
          let createdEntities = 0;
          let skippedDuplicates = 0;

          const existingCentresRows = db
            .prepare("SELECT id, name FROM entity_catalog WHERE entity_type = 'centre' AND deleted_at IS NULL")
            .all() as Array<{ id: string; name: string }>;
          const existingCentresMap = new Map<string, string>(
            existingCentresRows.map((r) => [r.name.trim().toLocaleLowerCase('fr-FR'), r.id])
          );
          const insertCentreStmt = db.prepare(
            "INSERT INTO entity_catalog (id, entity_type, name, notes, created_at) VALUES (?, 'centre', ?, ?, ?)"
          );

          const runImport = db.transaction(() => {
            for (const row of parsed.rows) {
              if (isReservedEntityName(row.centreName)) {
                rejected.push({ lineNumber: row.lineNumber, reason: 'Nom réservé par le système.' });
                continue;
              }
              const key = row.centreName.toLocaleLowerCase('fr-FR');
              if (existingCentresMap.has(key)) {
                skippedDuplicates++;
                continue;
              }
              const newId = createId('cat_ctr');
              insertCentreStmt.run(newId, row.centreName, row.centreNotes, nowIso);
              existingCentresMap.set(key, newId);
              createdEntities++;
            }
          });

          try {
            runImport();
          } catch (err) {
            console.error('CSV centre import transaction failed:', err);
            res.status(500).json({ error: 'Erreur serveur lors de l’importation CSV des centres.' });
            return;
          }

          recordAuditLog({
            userId: req.user!.id,
            username: req.user!.username,
            userFullName: req.user!.fullName,
            action: 'catalog.csv_import',
            actionLabel: 'Import CSV des centres',
            category: 'structure',
            targetType: 'catalog_entity',
            targetLabel: `${createdEntities} centre(s) importé(s)`,
            details: `Lignes analysées : ${parsed.totalDataRows} · Créés : ${createdEntities} · Doublons ignorés : ${skippedDuplicates} · Rejetées : ${rejected.length}`,
          });

          res.json({
            ok: true,
            entityType,
            totalRows: parsed.totalDataRows,
            createdEntities,
            createdGroups: 0,
            skippedDuplicates,
            skippedGroupsNoPermission: 0,
            rejected: rejected.slice(0, 50),
            totalRejected: rejected.length,
          });
          return;
        }

        // Assurances & Groupes import
        const parsed = parseAssurancesCsv(file.buffer);
        if (parsed.error) {
          res.status(400).json({ error: parsed.error });
          return;
        }

        const rejected: CsvRowRejection[] = [...parsed.rejected];
        let createdEntities = 0;
        let createdGroups = 0;
        let skippedDuplicates = 0;
        let skippedGroupsNoPermission = 0;

        const existingAssurancesRows = db
          .prepare("SELECT id, name FROM entity_catalog WHERE entity_type = 'assurance' AND deleted_at IS NULL")
          .all() as Array<{ id: string; name: string }>;
        const existingAssurancesMap = new Map<string, string>(
          existingAssurancesRows.map((r) => [r.name.trim().toLocaleLowerCase('fr-FR'), r.id])
        );
        const existingGroupsRows = db
          .prepare('SELECT id, catalog_entity_id, name FROM entity_catalog_groups WHERE deleted_at IS NULL')
          .all() as Array<{ id: string; catalog_entity_id: string; name: string }>;
        const existingGroupsSet = new Set<string>(
          existingGroupsRows.map((g) => `${g.catalog_entity_id}::${g.name.trim().toLocaleLowerCase('fr-FR')}`)
        );
        const insertAssuranceStmt = db.prepare(
          "INSERT INTO entity_catalog (id, entity_type, name, notes, created_at) VALUES (?, 'assurance', ?, ?, ?)"
        );
        const insertGroupStmt = db.prepare(
          'INSERT INTO entity_catalog_groups (id, catalog_entity_id, name, notes, created_at) VALUES (?, ?, ?, ?, ?)'
        );

        const runImport = db.transaction(() => {
          for (const row of parsed.rows) {
            if (isReservedEntityName(row.assuranceName)) {
              rejected.push({ lineNumber: row.lineNumber, reason: 'Nom d’assurance réservé par le système.' });
              continue;
            }
            if (row.groupName && isReservedEntityName(row.groupName)) {
              rejected.push({ lineNumber: row.lineNumber, reason: 'Nom de groupe réservé par le système.' });
              continue;
            }

            const assKey = row.assuranceName.toLocaleLowerCase('fr-FR');
            let assuranceId = existingAssurancesMap.get(assKey);
            let createdThisAssurance = false;
            if (!assuranceId) {
              assuranceId = createId('cat_ass');
              insertAssuranceStmt.run(assuranceId, row.assuranceName, row.assuranceNotes, nowIso);
              existingAssurancesMap.set(assKey, assuranceId);
              createdEntities++;
              createdThisAssurance = true;
            }

            if (row.groupName) {
              if (!canImportGroups) {
                skippedGroupsNoPermission++;
              } else {
                const grpKey = `${assuranceId}::${row.groupName.toLocaleLowerCase('fr-FR')}`;
                if (existingGroupsSet.has(grpKey)) {
                  if (!createdThisAssurance) skippedDuplicates++;
                } else {
                  insertGroupStmt.run(createId('cat_grp'), assuranceId, row.groupName, row.groupNotes, nowIso);
                  existingGroupsSet.add(grpKey);
                  createdGroups++;
                }
              }
            } else if (!createdThisAssurance) {
              skippedDuplicates++;
            }
          }
        });

        try {
          runImport();
        } catch (err) {
          console.error('CSV assurance import transaction failed:', err);
          res.status(500).json({ error: 'Erreur serveur lors de l’importation CSV des assurances.' });
          return;
        }

        recordAuditLog({
          userId: req.user!.id,
          username: req.user!.username,
          userFullName: req.user!.fullName,
          action: 'catalog.csv_import',
          actionLabel: 'Import CSV des assurances & groupes',
          category: 'structure',
          targetType: 'catalog_entity',
          targetLabel: `${createdEntities} assurance(s), ${createdGroups} groupe(s)`,
          details: `Lignes analysées : ${parsed.totalDataRows} · Assurances créées : ${createdEntities} · Groupes créés : ${createdGroups} · Doublons ignorés : ${skippedDuplicates} · Rejetées : ${rejected.length}`,
        });

        res.json({
          ok: true,
          entityType,
          totalRows: parsed.totalDataRows,
          createdEntities,
          createdGroups,
          skippedDuplicates,
          skippedGroupsNoPermission,
          rejected: rejected.slice(0, 50),
          totalRejected: rejected.length,
        });
      });
    }
  );

  app.patch(
    '/api/catalog-entities/:id',
    requireAuth,
    requireSubPermission('manageCatalog', 'catalogManage'),
    (req: AuthedRequest, res) => {
      const existing = db
        .prepare('SELECT id, entity_type, name, notes, created_at FROM entity_catalog WHERE id = ? AND deleted_at IS NULL')
        .get(req.params.id) as
        | { id: string; entity_type: CatalogEntityType; name: string; notes: string; created_at: string }
        | undefined;
      if (!existing) {
        res.status(404).json({ error: 'Élément introuvable dans la liste.' });
        return;
      }

      const name = typeof req.body?.name === 'string' ? req.body.name.trim().slice(0, 100) : existing.name;
      const notes = typeof req.body?.notes === 'string' ? req.body.notes.trim().slice(0, 240) : existing.notes;
      if (name.length < 2 || name.length > 100) {
        res.status(400).json({ error: 'Le nom doit contenir entre 2 et 100 caractères.' });
        return;
      }
      if (name === INTERNAL_COMPANY_NAME || name === CENTRE_LEAF_GROUP_NAME) {
        res.status(400).json({ error: 'Ce nom est réservé par le système.' });
        return;
      }

      const dup = db
        .prepare(
          'SELECT id FROM entity_catalog WHERE entity_type = ? AND lower(name) = lower(?) AND deleted_at IS NULL AND id != ?'
        )
        .get(existing.entity_type, name, existing.id);
      if (dup) {
        res.status(409).json({
          error:
            existing.entity_type === 'centre'
              ? `Un centre nommé « ${name} » existe déjà.`
              : `Une assurance nommée « ${name} » existe déjà.`,
        });
        return;
      }

      db.prepare('UPDATE entity_catalog SET name = ?, notes = ? WHERE id = ?').run(name, notes, existing.id);

      recordAuditLog({
        userId: req.user!.id,
        username: req.user!.username,
        userFullName: req.user!.fullName,
        action: 'catalog.entity_update',
        actionLabel:
          existing.entity_type === 'centre'
            ? 'Modification de centre (référentiel)'
            : 'Modification d’assurance (référentiel)',
        category: 'structure',
        targetType: 'catalog_entity',
        targetId: existing.id,
        targetLabel: name,
      });

      res.json({
        entity: {
          id: existing.id,
          entityType: existing.entity_type,
          name,
          notes,
          linkedMonthCount: 0,
          createdAt: existing.created_at,
        } satisfies CatalogEntity,
      });
    }
  );

  app.delete(
    '/api/catalog-entities/:id',
    requireAuth,
    requireSubPermission('manageCatalog', 'catalogDelete'),
    (req: AuthedRequest, res) => {
      const existing = db
        .prepare('SELECT id, entity_type, name FROM entity_catalog WHERE id = ? AND deleted_at IS NULL')
        .get(req.params.id) as { id: string; entity_type: CatalogEntityType; name: string } | undefined;
      if (!existing) {
        res.status(404).json({ error: 'Élément introuvable dans la liste.' });
        return;
      }

      db.prepare('UPDATE entity_catalog SET deleted_at = ?, deleted_by_name = ? WHERE id = ?').run(
        new Date().toISOString(),
        req.user!.fullName,
        existing.id
      );

      recordAuditLog({
        userId: req.user!.id,
        username: req.user!.username,
        userFullName: req.user!.fullName,
        action: 'catalog.entity_trash',
        actionLabel:
          existing.entity_type === 'centre'
            ? 'Mise à la corbeille de centre (référentiel)'
            : 'Mise à la corbeille d’assurance (référentiel)',
        category: 'structure',
        targetType: 'catalog_entity',
        targetId: existing.id,
        targetLabel: existing.name,
      });

      res.json({ ok: true, retentionDays: TRASH_RETENTION_DAYS });
    }
  );

  app.post(
    '/api/catalog-entities/link-months',
    requireAuth,
    (req: AuthedRequest, res) => {
      if (
        !hasSubPermission(req.user!, 'manageCatalog', 'catalogLink') &&
        !hasSubPermission(req.user!, 'manageEntities', 'entityCreate')
      ) {
        res.status(403).json({ error: 'Vous n’avez pas l’autorisation de lier des assurances ou centres aux mois.' });
        return;
      }
      const entityType: CatalogEntityType | null =
        req.body?.entityType === 'assurance' || req.body?.entityType === 'centre' ? req.body.entityType : null;
      if (!entityType) {
        res.status(400).json({ error: 'Type d’entité invalide.' });
        return;
      }

      const rawEntityIds: string[] = Array.isArray(req.body?.entityIds)
        ? req.body.entityIds.filter((v: unknown): v is string => typeof v === 'string' && v.trim().length > 0)
        : [];
      const rawMonthIds: string[] = Array.isArray(req.body?.monthIds)
        ? req.body.monthIds.filter((v: unknown): v is string => typeof v === 'string' && v.trim().length > 0)
        : [];

      const uniqueMonthIds = Array.from(new Set(rawMonthIds.map((m) => m.trim()))).slice(0, MAX_BATCH_IDS);
      if (uniqueMonthIds.length === 0) {
        res.status(400).json({ error: 'Sélectionnez au moins un mois cible.' });
        return;
      }

      const uniqueEntityIds = Array.from(new Set(rawEntityIds.map((e) => e.trim()))).slice(0, MAX_BATCH_IDS);
      if (uniqueEntityIds.length === 0) {
        res.status(400).json({ error: 'Sélectionnez au moins un élément à lier.' });
        return;
      }

      const catalogStmt = db.prepare(
        'SELECT id, name FROM entity_catalog WHERE id = ? AND entity_type = ? AND deleted_at IS NULL'
      );
      const selectedEntities: Array<{ id: string; name: string }> = [];
      for (const eid of uniqueEntityIds) {
        const row = catalogStmt.get(eid, entityType) as { id: string; name: string } | undefined;
        if (row) selectedEntities.push(row);
      }
      if (selectedEntities.length === 0) {
        res.status(404).json({ error: 'Aucun élément valide trouvé dans la liste.' });
        return;
      }

      const monthLookupStmt = db.prepare(
        `SELECT m.id, m.label as month_label, y.label as year_label, gc.id as classification_id,
                gc.name as classification_name, gc.site_id, gc.classification_type
         FROM months m
         JOIN years y ON y.id = m.year_id
         JOIN ged_classifications gc ON gc.id = y.classification_id
         JOIN ged_sites gs ON gs.id = gc.site_id
         WHERE m.id = ? AND m.deleted_at IS NULL AND y.deleted_at IS NULL AND gc.deleted_at IS NULL AND gs.deleted_at IS NULL`
      );

      const validatedMonths: Array<{
        id: string;
        month_label: string;
        year_label: string;
        classification_name: string;
      }> = [];

      for (const monthId of uniqueMonthIds) {
        const row = monthLookupStmt.get(monthId) as
          | {
              id: string;
              month_label: string;
              year_label: string;
              classification_id: string;
              classification_name: string;
              site_id: string;
              classification_type: string;
            }
          | undefined;
        if (!row) {
          res.status(404).json({ error: 'Un des mois sélectionnés est introuvable.' });
          return;
        }
        if (!canAccessClassification(req.user!, row.site_id, row.classification_id)) {
          res.status(403).json({
            error: `Accès refusé pour lier vers le classeur « ${row.classification_name} ».`,
          });
          return;
        }
        if (row.classification_type !== entityType) {
          res.status(400).json({
            error:
              entityType === 'centre'
                ? `Le classeur « ${row.classification_name} » est de type Assurance, pas Centre.`
                : `Le classeur « ${row.classification_name} » est de type Centre, pas Assurance.`,
          });
          return;
        }
        validatedMonths.push(row);
      }

      const includeGroups = req.body?.includeGroups !== false;

      let linkedCount = 0;
      let groupsLinkedCount = 0;
      let skippedCount = 0;
      const nowIso = new Date().toISOString();

      const runLinkTx = db.transaction(() => {
        if (entityType === 'assurance') {
          const checkCompanyStmt = db.prepare(
            'SELECT id FROM companies WHERE month_id = ? AND lower(name) = lower(?) AND deleted_at IS NULL'
          );
          const insertCompanyStmt = db.prepare(
            'INSERT INTO companies (id, month_id, name, created_at) VALUES (?, ?, ?, ?)'
          );
          const getCatalogGroupsStmt = db.prepare(
            'SELECT name FROM entity_catalog_groups WHERE catalog_entity_id = ? AND deleted_at IS NULL ORDER BY lower(name) ASC'
          );
          const checkSubCompanyStmt = db.prepare(
            'SELECT id FROM sub_companies WHERE company_id = ? AND lower(name) = lower(?) AND deleted_at IS NULL'
          );
          const insertSubCompanyStmt = db.prepare(
            'INSERT INTO sub_companies (id, company_id, name, created_at) VALUES (?, ?, ?, ?)'
          );

          const groupsCache = new Map<string, string[]>();
          if (includeGroups) {
            for (const ent of selectedEntities) {
              const rows = getCatalogGroupsStmt.all(ent.id) as Array<{ name: string }>;
              groupsCache.set(ent.id, rows.map((r) => r.name));
            }
          }

          for (const month of validatedMonths) {
            for (const ent of selectedEntities) {
              const existingCo = checkCompanyStmt.get(month.id, ent.name) as { id: string } | undefined;
              let companyId = existingCo?.id;
              if (companyId) {
                skippedCount++;
              } else {
                companyId = createId('co');
                insertCompanyStmt.run(companyId, month.id, ent.name, nowIso);
                linkedCount++;
              }

              if (includeGroups && companyId) {
                const grpNames = groupsCache.get(ent.id) || [];
                for (const grpName of grpNames) {
                  if (checkSubCompanyStmt.get(companyId, grpName)) continue;
                  insertSubCompanyStmt.run(createId('sub'), companyId, grpName, nowIso);
                  groupsLinkedCount++;
                }
              }
            }
          }
        } else {
          const checkContainerStmt = db.prepare(
            'SELECT id FROM companies WHERE month_id = ? AND name = ? AND deleted_at IS NULL LIMIT 1'
          );
          const insertContainerStmt = db.prepare(
            'INSERT INTO companies (id, month_id, name, created_at) VALUES (?, ?, ?, ?)'
          );
          const checkCentreStmt = db.prepare(
            `SELECT sc.id FROM sub_companies sc
             JOIN companies c ON c.id = sc.company_id
             WHERE c.month_id = ? AND lower(sc.name) = lower(?) AND sc.deleted_at IS NULL AND c.deleted_at IS NULL`
          );
          const insertCentreStmt = db.prepare(
            'INSERT INTO sub_companies (id, company_id, name, created_at) VALUES (?, ?, ?, ?)'
          );

          for (const month of validatedMonths) {
            let container = checkContainerStmt.get(month.id, INTERNAL_COMPANY_NAME) as { id: string } | undefined;
            for (const ent of selectedEntities) {
              if (checkCentreStmt.get(month.id, ent.name)) {
                skippedCount++;
                continue;
              }
              if (!container) {
                const newCoId = createId('co');
                insertContainerStmt.run(newCoId, month.id, INTERNAL_COMPANY_NAME, nowIso);
                container = { id: newCoId };
              }
              insertCentreStmt.run(createId('sub'), container.id, ent.name, nowIso);
              linkedCount++;
            }
          }
        }
      });

      runLinkTx();

      if (linkedCount > 0 || groupsLinkedCount > 0) {
        syncUploadDirectoryTree();
      }

      recordAuditLog({
        userId: req.user!.id,
        username: req.user!.username,
        userFullName: req.user!.fullName,
        action: 'catalog.link_months',
        actionLabel:
          entityType === 'centre'
            ? 'Liaison de centres aux mois'
            : 'Liaison d’assurances aux mois',
        category: 'structure',
        targetType: 'catalog_entity',
        targetLabel: selectedEntities.map((e) => e.name).join(', '),
        details: `${linkedCount} liaison(s) créée(s) et ${groupsLinkedCount} groupe(s) propagé(s) sur ${validatedMonths.length} mois (${skippedCount} déjà présente(s))`,
      });

      res.json({ ok: true, linkedCount, groupsLinkedCount, skippedCount });
    }
  );

  // Catalog Groups inside each Assurance
  app.post(
    '/api/catalog-entities/:id/groups',
    requireAuth,
    requireSubPermission('manageCatalog', 'catalogGroups'),
    (req: AuthedRequest, res) => {
      const assurance = db
        .prepare("SELECT id, name FROM entity_catalog WHERE id = ? AND entity_type = 'assurance' AND deleted_at IS NULL")
        .get(req.params.id) as { id: string; name: string } | undefined;
      if (!assurance) {
        res.status(404).json({ error: 'Assurance introuvable dans la liste.' });
        return;
      }

      const name = typeof req.body?.name === 'string' ? req.body.name.trim().slice(0, 100) : '';
      const notes = typeof req.body?.notes === 'string' ? req.body.notes.trim().slice(0, 240) : '';
      if (name.length < 2 || name.length > 100) {
        res.status(400).json({ error: 'Le nom du groupe doit contenir entre 2 et 100 caractères.' });
        return;
      }
      if (name === INTERNAL_COMPANY_NAME || name === CENTRE_LEAF_GROUP_NAME) {
        res.status(400).json({ error: 'Ce nom est réservé par le système.' });
        return;
      }

      const dup = db
        .prepare(
          'SELECT id FROM entity_catalog_groups WHERE catalog_entity_id = ? AND lower(name) = lower(?) AND deleted_at IS NULL'
        )
        .get(assurance.id, name);
      if (dup) {
        res.status(409).json({
          error: `Le groupe « ${name} » existe déjà pour « ${assurance.name} ».`,
        });
        return;
      }

      const id = createId('cat_grp');
      const createdAt = new Date().toISOString();
      db.prepare(
        'INSERT INTO entity_catalog_groups (id, catalog_entity_id, name, notes, created_at) VALUES (?, ?, ?, ?, ?)'
      ).run(id, assurance.id, name, notes, createdAt);

      recordAuditLog({
        userId: req.user!.id,
        username: req.user!.username,
        userFullName: req.user!.fullName,
        action: 'catalog.group_create',
        actionLabel: 'Ajout de groupe à une assurance (référentiel)',
        category: 'structure',
        targetType: 'catalog_group',
        targetId: id,
        targetLabel: name,
        details: `Assurance : ${assurance.name}`,
      });

      res.status(201).json({
        group: {
          id,
          catalogEntityId: assurance.id,
          name,
          notes,
          linkedCompanyCount: 0,
          createdAt,
        } satisfies CatalogAssuranceGroup,
      });
    }
  );

  app.patch(
    '/api/catalog-entities/groups/:groupId',
    requireAuth,
    requireSubPermission('manageCatalog', 'catalogGroups'),
    (req: AuthedRequest, res) => {
      const existing = db
        .prepare(
          `SELECT g.id, g.catalog_entity_id, g.name, g.notes, g.created_at, c.name as assurance_name
           FROM entity_catalog_groups g
           JOIN entity_catalog c ON c.id = g.catalog_entity_id
           WHERE g.id = ? AND g.deleted_at IS NULL AND c.deleted_at IS NULL`
        )
        .get(req.params.groupId) as
        | {
            id: string;
            catalog_entity_id: string;
            name: string;
            notes: string;
            created_at: string;
            assurance_name: string;
          }
        | undefined;
      if (!existing) {
        res.status(404).json({ error: 'Groupe introuvable.' });
        return;
      }

      const name = typeof req.body?.name === 'string' ? req.body.name.trim().slice(0, 100) : existing.name;
      const notes = typeof req.body?.notes === 'string' ? req.body.notes.trim().slice(0, 240) : existing.notes;
      if (name.length < 2 || name.length > 100) {
        res.status(400).json({ error: 'Le nom du groupe doit contenir entre 2 et 100 caractères.' });
        return;
      }
      if (name === INTERNAL_COMPANY_NAME || name === CENTRE_LEAF_GROUP_NAME) {
        res.status(400).json({ error: 'Ce nom est réservé par le système.' });
        return;
      }

      const dup = db
        .prepare(
          'SELECT id FROM entity_catalog_groups WHERE catalog_entity_id = ? AND lower(name) = lower(?) AND deleted_at IS NULL AND id != ?'
        )
        .get(existing.catalog_entity_id, name, existing.id);
      if (dup) {
        res.status(409).json({
          error: `Un groupe nommé « ${name} » existe déjà dans « ${existing.assurance_name} ».`,
        });
        return;
      }

      db.prepare('UPDATE entity_catalog_groups SET name = ?, notes = ? WHERE id = ?').run(name, notes, existing.id);

      recordAuditLog({
        userId: req.user!.id,
        username: req.user!.username,
        userFullName: req.user!.fullName,
        action: 'catalog.group_update',
        actionLabel: 'Modification de groupe d’assurance (référentiel)',
        category: 'structure',
        targetType: 'catalog_group',
        targetId: existing.id,
        targetLabel: name,
        details: `Assurance : ${existing.assurance_name}`,
      });

      res.json({
        group: {
          id: existing.id,
          catalogEntityId: existing.catalog_entity_id,
          name,
          notes,
          linkedCompanyCount: 0,
          createdAt: existing.created_at,
        } satisfies CatalogAssuranceGroup,
      });
    }
  );

  app.delete(
    '/api/catalog-entities/groups/:groupId',
    requireAuth,
    (req: AuthedRequest, res) => {
      if (
        !hasSubPermission(req.user!, 'manageCatalog', 'catalogGroups') &&
        !hasSubPermission(req.user!, 'manageCatalog', 'catalogDelete')
      ) {
        res.status(403).json({ error: 'Vous n’avez pas l’autorisation de supprimer ce groupe.' });
        return;
      }
      if (!hasSubPermission(req.user!, 'manageCatalog', 'catalogDelete')) {
        res.status(403).json({ error: 'Action refusée : vous ne pouvez pas mettre les éléments du référentiel à la corbeille.' });
        return;
      }
      const existing = db
        .prepare(
          `SELECT g.id, g.name, c.name as assurance_name
           FROM entity_catalog_groups g
           JOIN entity_catalog c ON c.id = g.catalog_entity_id
           WHERE g.id = ? AND g.deleted_at IS NULL`
        )
        .get(req.params.groupId) as { id: string; name: string; assurance_name: string } | undefined;
      if (!existing) {
        res.status(404).json({ error: 'Groupe introuvable.' });
        return;
      }

      db.prepare('UPDATE entity_catalog_groups SET deleted_at = ?, deleted_by_name = ? WHERE id = ?').run(
        new Date().toISOString(),
        req.user!.fullName,
        existing.id
      );

      recordAuditLog({
        userId: req.user!.id,
        username: req.user!.username,
        userFullName: req.user!.fullName,
        action: 'catalog.group_trash',
        actionLabel: 'Mise à la corbeille de groupe d’assurance (référentiel)',
        category: 'structure',
        targetType: 'catalog_group',
        targetId: existing.id,
        targetLabel: existing.name,
        details: `Assurance : ${existing.assurance_name}`,
      });

      res.json({ ok: true, retentionDays: TRASH_RETENTION_DAYS });
    }
  );

  app.post(
    '/api/catalog-entities/:id/groups/link-companies',
    requireAuth,
    (req: AuthedRequest, res) => {
      if (
        !hasSubPermission(req.user!, 'manageCatalog', 'catalogLink') &&
        !hasSubPermission(req.user!, 'manageEntities', 'entityCreate')
      ) {
        res.status(403).json({ error: 'Vous n’avez pas l’autorisation de lier ces groupes aux assurances.' });
        return;
      }
      const assurance = db
        .prepare("SELECT id, name FROM entity_catalog WHERE id = ? AND entity_type = 'assurance' AND deleted_at IS NULL")
        .get(req.params.id) as { id: string; name: string } | undefined;
      if (!assurance) {
        res.status(404).json({ error: 'Assurance introuvable dans la liste.' });
        return;
      }

      const rawGroupIds: string[] = Array.isArray(req.body?.groupIds)
        ? req.body.groupIds.filter((v: unknown): v is string => typeof v === 'string' && v.trim().length > 0)
        : [];
      const rawCompanyIds: string[] = Array.isArray(req.body?.companyIds)
        ? req.body.companyIds.filter((v: unknown): v is string => typeof v === 'string' && v.trim().length > 0)
        : [];

      const uniqueGroupIds = Array.from(new Set(rawGroupIds.map((g) => g.trim()))).slice(0, MAX_BATCH_IDS);
      const uniqueCompanyIds = Array.from(new Set(rawCompanyIds.map((c) => c.trim()))).slice(0, MAX_BATCH_IDS);

      if (uniqueGroupIds.length === 0) {
        res.status(400).json({ error: 'Sélectionnez au moins un groupe à lier.' });
        return;
      }
      if (uniqueCompanyIds.length === 0) {
        res.status(400).json({ error: 'Sélectionnez au moins un mois cible.' });
        return;
      }

      const groupLookupStmt = db.prepare(
        'SELECT id, name FROM entity_catalog_groups WHERE id = ? AND catalog_entity_id = ? AND deleted_at IS NULL'
      );
      const selectedGroups: Array<{ id: string; name: string }> = [];
      for (const gid of uniqueGroupIds) {
        const row = groupLookupStmt.get(gid, assurance.id) as { id: string; name: string } | undefined;
        if (row) selectedGroups.push(row);
      }
      if (selectedGroups.length === 0) {
        res.status(404).json({ error: 'Aucun groupe valide trouvé pour cette assurance.' });
        return;
      }

      const companyLookupStmt = db.prepare(
        `SELECT c.id, c.name as company_name, gc.id as classification_id, gc.site_id, gc.classification_type
         FROM companies c
         JOIN months m ON m.id = c.month_id
         JOIN years y ON y.id = m.year_id
         JOIN ged_classifications gc ON gc.id = y.classification_id
         JOIN ged_sites gs ON gs.id = gc.site_id
         WHERE c.id = ? AND c.deleted_at IS NULL AND m.deleted_at IS NULL AND y.deleted_at IS NULL AND gc.deleted_at IS NULL AND gs.deleted_at IS NULL`
      );

      const validatedCompanyIds: string[] = [];
      for (const cid of uniqueCompanyIds) {
        const row = companyLookupStmt.get(cid) as
          | { id: string; company_name: string; classification_id: string; site_id: string; classification_type: string }
          | undefined;
        if (!row) {
          res.status(404).json({ error: 'Un dossier d’assurance cible est introuvable.' });
          return;
        }
        if (
          !canAccessHierarchy(req.user!, {
            siteId: row.site_id,
            classificationId: row.classification_id,
            companyId: row.id,
          })
        ) {
          res.status(403).json({ error: `Accès refusé pour l’assurance « ${row.company_name} ».` });
          return;
        }
        if (row.classification_type === 'centre') {
          res.status(400).json({ error: 'Impossible de lier un groupe d’assurance à un classeur de type Centre.' });
          return;
        }
        validatedCompanyIds.push(row.id);
      }

      let linkedCount = 0;
      let skippedCount = 0;
      const nowIso = new Date().toISOString();

      const runTx = db.transaction(() => {
        const checkSubStmt = db.prepare(
          'SELECT id FROM sub_companies WHERE company_id = ? AND lower(name) = lower(?) AND deleted_at IS NULL'
        );
        const insertSubStmt = db.prepare(
          'INSERT INTO sub_companies (id, company_id, name, created_at) VALUES (?, ?, ?, ?)'
        );
        for (const compId of validatedCompanyIds) {
          for (const grp of selectedGroups) {
            if (checkSubStmt.get(compId, grp.name)) {
              skippedCount++;
              continue;
            }
            insertSubStmt.run(createId('sub'), compId, grp.name, nowIso);
            linkedCount++;
          }
        }
      });
      runTx();

      if (linkedCount > 0) {
        syncUploadDirectoryTree();
      }

      recordAuditLog({
        userId: req.user!.id,
        username: req.user!.username,
        userFullName: req.user!.fullName,
        action: 'catalog.link_groups',
        actionLabel: 'Liaison de groupes aux dossiers d’assurance',
        category: 'structure',
        targetType: 'catalog_group',
        targetLabel: selectedGroups.map((g) => g.name).join(', '),
        details: `${assurance.name} : ${linkedCount} groupe(s) lié(s) (${skippedCount} déjà présent(s))`,
      });

      res.json({ ok: true, linkedCount, skippedCount });
    }
  );

  // Serve PDF.js v5 decoder assets (WASM for CCITT/JBIG2/JPEG2000/QCMS, CMaps, standard fonts, ICCs)
  const pdfjsSubdirs = ['wasm', 'cmaps', 'standard_fonts', 'iccs'] as const;
  for (const subdir of pdfjsSubdirs) {
    const nodeModDir = path.resolve(process.cwd(), 'node_modules/pdfjs-dist', subdir);
    const distPdfDir = path.resolve(process.cwd(), 'dist/pdfjs', subdir);
    const targetDir = fs.existsSync(nodeModDir) ? nodeModDir : distPdfDir;
    if (fs.existsSync(targetDir)) {
      app.use(
        `/pdfjs/${subdir}`,
        express.static(targetDir, {
          maxAge: '1d',
          setHeaders: (res, filePath) => {
            res.setHeader('X-Content-Type-Options', 'nosniff');
            if (filePath.endsWith('.wasm')) {
              res.setHeader('Content-Type', 'application/wasm');
            }
          },
        })
      );
    }
  }

  // Mount Vite middleware in dev or serve built SPA in prod
  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  // Centralized error handler to prevent stack trace disclosure
  app.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
    console.error('Unhandled request error:', err);
    if (res.headersSent) return;
    if (err?.type === 'entity.parse.failed') {
      res.status(400).json({ error: 'Corps JSON invalide.' });
      return;
    }
    res.status(500).json({ error: 'Une erreur interne est survenue.' });
  });

  const PORT = 3000;
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Arch server listening on http://0.0.0.0:${PORT}`);
    console.log(`Storage paths -> DATA_DIR: ${DATA_DIR} | UPLOADS_DIR: ${UPLOADS_DIR}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start Arch server:', err);
  process.exit(1);
});
