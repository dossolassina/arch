import type { DocumentFormat, DocumentRecord } from '../types/ged.ts';

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 o';
  const units = ['o', 'Ko', 'Mo', 'Go'];
  let value = bytes;
  let idx = 0;
  while (value >= 1024 && idx < units.length - 1) {
    value /= 1024;
    idx++;
  }
  return `${value < 10 && idx > 0 ? value.toFixed(1).replace('.', ',') : Math.round(value)} ${units[idx]}`;
}

export function formatDateFr(iso: string): string {
  try {
    return new Intl.DateTimeFormat('fr-FR', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

export function formatDateTimeFr(iso: string): string {
  try {
    return new Intl.DateTimeFormat('fr-FR', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

export function formatLabel(format: DocumentFormat): string {
  switch (format) {
    case 'pdf':
      return 'PDF';
    case 'image':
      return 'Image';
    case 'text':
      return 'Texte';
  }
}

export function formatBreadcrumbPath(
  doc: Pick<DocumentRecord, 'yearLabel' | 'monthLabel' | 'companyName' | 'subCompanyName' | 'classificationType'>
): string {
  if (doc.classificationType === 'centre') {
    return `${doc.yearLabel} / ${doc.monthLabel} / ${doc.subCompanyName}`;
  }
  return `${doc.yearLabel} / ${doc.monthLabel} / ${doc.companyName} / ${doc.subCompanyName}`;
}

export const TRASH_RETENTION_DAYS = 30;

export function getTrashDaysRemaining(deletedAt: string, retentionDays = TRASH_RETENTION_DAYS): number {
  const deletedMs = Date.parse(deletedAt);
  if (Number.isNaN(deletedMs)) return retentionDays;
  const expiresMs = deletedMs + retentionDays * 86_400_000;
  return Math.max(0, Math.ceil((expiresMs - Date.now()) / 86_400_000));
}

export function getSuggestedNextYear(years: Array<{ label: string }>): string {
  const numericYears = years
    .map((y) => {
      const trimmed = y.label.trim();
      if (/^\d{4}$/.test(trimmed)) {
        return Number.parseInt(trimmed, 10);
      }
      const match = trimmed.match(/\b(19|20|21)\d{2}\b/);
      return match ? Number.parseInt(match[0], 10) : Number.NaN;
    })
    .filter((n) => !Number.isNaN(n));

  if (numericYears.length > 0) {
    return String(Math.max(...numericYears) + 1);
  }
  return String(new Date().getFullYear());
}

export function formatFooterLegalText(text: string): string {
  const currentYear = String(new Date().getFullYear());
  return text.replace(/(©|copyright)\s*\d{4}/gi, (_match, prefix: string) => `${prefix} ${currentYear}`);
}
