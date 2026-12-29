import type { CatalogEntityType } from '../src/types/ged.ts';

export const CSV_MAX_FILE_BYTES = 1024 * 1024; // 1 MB
export const CSV_MAX_ROWS = 1000;
export const CSV_MAX_COLUMNS = 10;
export const CSV_MAX_FIELD_LENGTH = 240;
export const CSV_MAX_NAME_LENGTH = 100;

// Reject spreadsheet formula triggers (=, +, -, @, tab, CR) and dangerous pipe/DDE prefixes (including after zero-width chars)
const FORMULA_PREFIX_REGEX = /^[\s\u0000-\u001F\u200B-\u200F\u2060\uFEFF]*[=+\-@\t\r|]/;
// Reject HTML/script tags, script URI schemes, inline event handlers, NUL, zero-width spoofing, and bidi overrides
const DANGEROUS_CONTENT_REGEX =
  /(<\s*\/?\s*[a-zA-Z!/?]|javascript\s*:|vbscript\s*:|data\s*:\s*text\/html|on[a-z]{2,16}\s*=|\u0000|[\u200B-\u200F\u202A-\u202E\u2060\u2066-\u2069])/i;
// Reject binary/control bytes other than standard whitespace (\t, \n, \r)
const DISALLOWED_CONTROL_CHARS_REGEX = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;

export interface ParsedAssuranceCsvRow {
  lineNumber: number;
  assuranceName: string;
  assuranceNotes: string;
  groupName: string;
  groupNotes: string;
}

export interface ParsedCentreCsvRow {
  lineNumber: number;
  centreName: string;
  centreNotes: string;
}

export interface CsvRowRejection {
  lineNumber: number;
  reason: string;
}

export interface CsvParseResult<T> {
  rows: T[];
  rejected: CsvRowRejection[];
  totalDataRows: number;
  error?: string;
}

export function buildCatalogCsvTemplate(entityType: CatalogEntityType): {
  filename: string;
  content: string;
} {
  if (entityType === 'centre') {
    const lines = [
      'centre;notes',
      'PISAM COCODY;Polyclinique Internationale Sainte Anne-Marie - Cocody, Abidjan',
      'POLYCLINIQUE FARAH;Polyclinique Farah - Marcory, Abidjan',
      'HÔPITAL MÈRE-ENFANT DE BINGERVILLE;Centre hospitalier spécialisé - Bingerville',
    ];
    return {
      filename: 'modele-centres-cliniques.csv',
      content: `\uFEFF${lines.join('\r\n')}\r\n`,
    };
  }

  const lines = [
    'assurance;notes_assurance;groupe;notes_groupe',
    'NSIA ASSURANCES;Assurance santé et prévoyance - Abidjan Plateau;Agence Plateau;Siège social et entreprises du Plateau',
    'NSIA ASSURANCES;Assurance santé et prévoyance - Abidjan Plateau;Entreprises Zone Industrielle;Contrats collectifs Vridi et Yopougon',
    'ALLIANZ CÔTE D’IVOIRE;Assurance santé et dommages - Abidjan Plateau;Agence Cocody;Assurés particuliers et familles Cocody',
    'SUNU ASSURANCES;Assurance santé et prévoyance - Marcory;Grands Comptes;Polices santé sociétés et institutions',
  ];
  return {
    filename: 'modele-assurances-groupes.csv',
    content: `\uFEFF${lines.join('\r\n')}\r\n`,
  };
}

export function escapeSafeCsvCell(value: unknown): string {
  let text = String(value ?? '')
    .replace(DISALLOWED_CONTROL_CHARS_REGEX, '')
    .replace(/\r\n|\r|\n/g, ' ')
    .trim();
  if (text && FORMULA_PREFIX_REGEX.test(text)) {
    text = `'${text}`;
  }
  if (/[;"\r\n,]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

export function buildSafeCsvContent(headers: string[], rows: Array<Array<unknown>>): string {
  const headerLine = headers.map((h) => escapeSafeCsvCell(h)).join(';');
  const dataLines = rows.map((row) => row.map((cell) => escapeSafeCsvCell(cell)).join(';'));
  return `\uFEFF${[headerLine, ...dataLines].join('\r\n')}\r\n`;
}

function hasBinaryMagicSignature(buf: Buffer): boolean {
  if (buf.length >= 2) {
    // ZIP/XLSX/DOCX (PK), Windows PE (MZ), GZIP, JPEG
    if (
      (buf[0] === 0x50 && buf[1] === 0x4b) ||
      (buf[0] === 0x4d && buf[1] === 0x5a) ||
      (buf[0] === 0x1f && buf[1] === 0x8b) ||
      (buf[0] === 0xff && buf[1] === 0xd8)
    ) {
      return true;
    }
  }
  if (buf.length >= 4) {
    // PDF (%PDF), PNG, ELF, OLE2/XLS
    if (
      (buf[0] === 0x25 && buf[1] === 0x50 && buf[2] === 0x44 && buf[3] === 0x46) ||
      (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) ||
      (buf[0] === 0x7f && buf[1] === 0x45 && buf[2] === 0x4c && buf[3] === 0x46) ||
      (buf[0] === 0xd0 && buf[1] === 0xcf && buf[2] === 0x11 && buf[3] === 0xe0)
    ) {
      return true;
    }
  }
  return false;
}

export function decodeSafeCsvBuffer(buf: Buffer): { text?: string; error?: string } {
  if (!buf || buf.length === 0) {
    return { error: 'Le fichier CSV est vide.' };
  }
  if (buf.length > CSV_MAX_FILE_BYTES) {
    return { error: 'Le fichier CSV dépasse la taille maximale autorisée (1 Mo).' };
  }
  if (hasBinaryMagicSignature(buf)) {
    return { error: 'Format binaire détecté. Seuls les fichiers texte CSV authentiques sont autorisés.' };
  }
  // Reject NUL bytes (binary payloads or UTF-16/injection tricks)
  if (buf.includes(0x00)) {
    return { error: 'Le fichier contient des octets nuls non autorisés. Enregistrez le CSV en UTF-8.' };
  }

  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(buf);
  } catch {
    // Fallback for French Excel Windows-1252 / Latin-1 CSVs only after confirming no binary control bytes
    text = buf.toString('latin1');
  }

  if (DISALLOWED_CONTROL_CHARS_REGEX.test(text)) {
    return { error: 'Le fichier CSV contient des caractères de contrôle non autorisés.' };
  }

  // Strip UTF-8 BOM if present
  if (text.charCodeAt(0) === 0xfeff) {
    text = text.slice(1);
  }
  return { text };
}

function detectDelimiter(headerLine: string): ';' | ',' {
  let semicolons = 0;
  let commas = 0;
  let inQuotes = false;
  for (let i = 0; i < headerLine.length; i++) {
    const ch = headerLine[i];
    if (ch === '"') {
      inQuotes = !inQuotes;
    } else if (!inQuotes) {
      if (ch === ';') semicolons++;
      else if (ch === ',') commas++;
    }
  }
  return semicolons >= commas ? ';' : ',';
}

function parseCsvRecords(text: string, delimiter: ';' | ','): { records?: Array<{ lineNumber: number; fields: string[] }>; error?: string } {
  const records: Array<{ lineNumber: number; fields: string[] }> = [];
  let fields: string[] = [];
  let field = '';
  let inQuotes = false;
  let currentLineNumber = 1;
  let recordStartLine = 1;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];

    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        if (ch === '\n') currentLineNumber++;
        field += ch;
      }
      if (field.length > CSV_MAX_FIELD_LENGTH * 2) {
        return { error: `Ligne ${recordStartLine} : une cellule dépasse la longueur maximale autorisée.` };
      }
      continue;
    }

    if (ch === '"') {
      if (field.length > 0) {
        return { error: `Ligne ${recordStartLine} : guillemet mal placé dans une cellule CSV.` };
      }
      inQuotes = true;
    } else if (ch === delimiter) {
      fields.push(field);
      field = '';
      if (fields.length > CSV_MAX_COLUMNS) {
        return { error: `Ligne ${recordStartLine} : trop de colonnes (maximum ${CSV_MAX_COLUMNS}).` };
      }
    } else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && text[i + 1] === '\n') {
        i++;
      }
      fields.push(field);
      const isBlank = fields.every((cell) => cell.trim() === '');
      if (!isBlank) {
        records.push({ lineNumber: recordStartLine, fields });
        if (records.length > CSV_MAX_ROWS + 1) {
          return { error: `Le fichier CSV dépasse la limite maximale de ${CSV_MAX_ROWS} lignes.` };
        }
      }
      fields = [];
      field = '';
      currentLineNumber++;
      recordStartLine = currentLineNumber;
    } else {
      field += ch;
      if (field.length > CSV_MAX_FIELD_LENGTH * 2) {
        return { error: `Ligne ${recordStartLine} : une cellule dépasse la longueur maximale autorisée.` };
      }
    }
  }

  if (inQuotes) {
    return { error: `Ligne ${recordStartLine} : guillemet non fermé dans le fichier CSV.` };
  }

  if (field.length > 0 || fields.length > 0) {
    fields.push(field);
    const isBlank = fields.every((cell) => cell.trim() === '');
    if (!isBlank) {
      records.push({ lineNumber: recordStartLine, fields });
      if (records.length > CSV_MAX_ROWS + 1) {
        return { error: `Le fichier CSV dépasse la limite maximale de ${CSV_MAX_ROWS} lignes.` };
      }
    }
  }

  return { records };
}

function normalizeHeaderName(raw: string): string {
  return raw
    .trim()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

function validateAndSanitizeCell(
  raw: string | undefined,
  opts: { label: string; required?: boolean; maxLength: number; uppercase?: boolean; forbidBrackets?: boolean }
): { value: string; error?: string } {
  const original = typeof raw === 'string' ? raw : '';
  if (FORMULA_PREFIX_REGEX.test(original)) {
    return {
      value: '',
      error: `${opts.label} : valeur bloquée (préfixe de formule ou commande non autorisé).`,
    };
  }
  const trimmed = original.replace(/\s+/g, ' ').trim();
  if (!trimmed) {
    if (opts.required) {
      return { value: '', error: `${opts.label} obligatoire manquant.` };
    }
    return { value: '' };
  }
  if (DISALLOWED_CONTROL_CHARS_REGEX.test(trimmed)) {
    return { value: '', error: `${opts.label} : caractères de contrôle interdits.` };
  }
  if (DANGEROUS_CONTENT_REGEX.test(trimmed) || trimmed.includes('<') || trimmed.includes('>')) {
    return {
      value: '',
      error: `${opts.label} : contenu HTML ou script interdit détecté.`,
    };
  }
  if (opts.forbidBrackets && /[`${}\\]/.test(trimmed)) {
    return {
      value: '',
      error: `${opts.label} : caractères spéciaux non autorisés.`,
    };
  }
  if (trimmed.length > opts.maxLength) {
    return {
      value: '',
      error: `${opts.label} dépasse ${opts.maxLength} caractères.`,
    };
  }
  if (opts.required && trimmed.length < 2) {
    return {
      value: '',
      error: `${opts.label} doit contenir au moins 2 caractères.`,
    };
  }
  return {
    value: opts.uppercase ? trimmed.toLocaleUpperCase('fr-FR') : trimmed,
  };
}

export function parseAssurancesCsv(buf: Buffer): CsvParseResult<ParsedAssuranceCsvRow> {
  const decoded = decodeSafeCsvBuffer(buf);
  if (!decoded.text) {
    return { rows: [], rejected: [], totalDataRows: 0, error: decoded.error || 'Fichier CSV invalide.' };
  }

  const firstNewline = decoded.text.search(/\r?\n/);
  const firstLine = firstNewline === -1 ? decoded.text : decoded.text.slice(0, firstNewline);
  const delimiter = detectDelimiter(firstLine);

  const parsed = parseCsvRecords(decoded.text, delimiter);
  if (parsed.error || !parsed.records) {
    return { rows: [], rejected: [], totalDataRows: 0, error: parsed.error || 'Erreur de lecture du CSV.' };
  }
  if (parsed.records.length < 2) {
    return {
      rows: [],
      rejected: [],
      totalDataRows: 0,
      error: 'Le fichier CSV doit contenir une ligne d’en-tête et au moins une ligne de données.',
    };
  }

  const headers = parsed.records[0].fields.map(normalizeHeaderName);
  const assuranceIdx = headers.findIndex((h) =>
    ['assurance', 'nom_assurance', 'compagnie', 'compagnie_assurance', 'nom', 'name'].includes(h)
  );
  if (assuranceIdx === -1) {
    return {
      rows: [],
      rejected: [],
      totalDataRows: 0,
      error:
        'Colonne « assurance » introuvable dans l’en-tête CSV. Téléchargez le modèle CSV pour utiliser la structure attendue.',
    };
  }
  const assuranceNotesIdx = headers.findIndex((h) =>
    ['notes_assurance', 'note_assurance', 'adresse_assurance', 'precisions_assurance', 'notes', 'note', 'adresse'].includes(h)
  );
  const groupIdx = headers.findIndex((h) =>
    ['groupe', 'nom_groupe', 'group', 'sous_compagnie', 'groupes'].includes(h)
  );
  const groupNotesIdx = headers.findIndex((h) =>
    ['notes_groupe', 'note_groupe', 'precisions_groupe', 'adresse_groupe'].includes(h)
  );

  const rows: ParsedAssuranceCsvRow[] = [];
  const rejected: CsvRowRejection[] = [];
  const dataRecords = parsed.records.slice(1);

  for (const rec of dataRecords) {
    const assRes = validateAndSanitizeCell(rec.fields[assuranceIdx], {
      label: 'Nom d’assurance',
      required: true,
      maxLength: CSV_MAX_NAME_LENGTH,
      uppercase: true,
      forbidBrackets: true,
    });
    if (assRes.error) {
      rejected.push({ lineNumber: rec.lineNumber, reason: assRes.error });
      continue;
    }

    const assNotesRes =
      assuranceNotesIdx >= 0
        ? validateAndSanitizeCell(rec.fields[assuranceNotesIdx], {
            label: 'Notes assurance',
            maxLength: CSV_MAX_FIELD_LENGTH,
          })
        : { value: '' };
    if (assNotesRes.error) {
      rejected.push({ lineNumber: rec.lineNumber, reason: assNotesRes.error });
      continue;
    }

    const grpRes =
      groupIdx >= 0
        ? validateAndSanitizeCell(rec.fields[groupIdx], {
            label: 'Nom de groupe',
            maxLength: CSV_MAX_NAME_LENGTH,
            forbidBrackets: true,
          })
        : { value: '' };
    if (grpRes.error) {
      rejected.push({ lineNumber: rec.lineNumber, reason: grpRes.error });
      continue;
    }
    if (grpRes.value && grpRes.value.length < 2) {
      rejected.push({ lineNumber: rec.lineNumber, reason: 'Nom de groupe : au moins 2 caractères requis.' });
      continue;
    }

    const grpNotesRes =
      groupNotesIdx >= 0
        ? validateAndSanitizeCell(rec.fields[groupNotesIdx], {
            label: 'Notes groupe',
            maxLength: CSV_MAX_FIELD_LENGTH,
          })
        : { value: '' };
    if (grpNotesRes.error) {
      rejected.push({ lineNumber: rec.lineNumber, reason: grpNotesRes.error });
      continue;
    }

    rows.push({
      lineNumber: rec.lineNumber,
      assuranceName: assRes.value,
      assuranceNotes: assNotesRes.value,
      groupName: grpRes.value,
      groupNotes: grpNotesRes.value,
    });
  }

  return { rows, rejected, totalDataRows: dataRecords.length };
}

export function parseCentresCsv(buf: Buffer): CsvParseResult<ParsedCentreCsvRow> {
  const decoded = decodeSafeCsvBuffer(buf);
  if (!decoded.text) {
    return { rows: [], rejected: [], totalDataRows: 0, error: decoded.error || 'Fichier CSV invalide.' };
  }

  const firstNewline = decoded.text.search(/\r?\n/);
  const firstLine = firstNewline === -1 ? decoded.text : decoded.text.slice(0, firstNewline);
  const delimiter = detectDelimiter(firstLine);

  const parsed = parseCsvRecords(decoded.text, delimiter);
  if (parsed.error || !parsed.records) {
    return { rows: [], rejected: [], totalDataRows: 0, error: parsed.error || 'Erreur de lecture du CSV.' };
  }
  if (parsed.records.length < 2) {
    return {
      rows: [],
      rejected: [],
      totalDataRows: 0,
      error: 'Le fichier CSV doit contenir une ligne d’en-tête et au moins une ligne de données.',
    };
  }

  const headers = parsed.records[0].fields.map(normalizeHeaderName);
  const centreIdx = headers.findIndex((h) =>
    ['centre', 'nom_centre', 'clinique', 'centre_clinique', 'etablissement', 'nom', 'name'].includes(h)
  );
  if (centreIdx === -1) {
    return {
      rows: [],
      rejected: [],
      totalDataRows: 0,
      error:
        'Colonne « centre » introuvable dans l’en-tête CSV. Téléchargez le modèle CSV pour utiliser la structure attendue.',
    };
  }
  const notesIdx = headers.findIndex((h) =>
    ['notes', 'note', 'notes_centre', 'adresse', 'precisions', 'precisions_centre'].includes(h)
  );

  const rows: ParsedCentreCsvRow[] = [];
  const rejected: CsvRowRejection[] = [];
  const dataRecords = parsed.records.slice(1);

  for (const rec of dataRecords) {
    const centreRes = validateAndSanitizeCell(rec.fields[centreIdx], {
      label: 'Nom de centre',
      required: true,
      maxLength: CSV_MAX_NAME_LENGTH,
      uppercase: true,
      forbidBrackets: true,
    });
    if (centreRes.error) {
      rejected.push({ lineNumber: rec.lineNumber, reason: centreRes.error });
      continue;
    }

    const notesRes =
      notesIdx >= 0
        ? validateAndSanitizeCell(rec.fields[notesIdx], {
            label: 'Notes',
            maxLength: CSV_MAX_FIELD_LENGTH,
          })
        : { value: '' };
    if (notesRes.error) {
      rejected.push({ lineNumber: rec.lineNumber, reason: notesRes.error });
      continue;
    }

    rows.push({
      lineNumber: rec.lineNumber,
      centreName: centreRes.value,
      centreNotes: notesRes.value,
    });
  }

  return { rows, rejected, totalDataRows: dataRecords.length };
}
