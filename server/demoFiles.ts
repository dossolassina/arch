import zlib from 'node:zlib';

function escapePdfText(input: string): string {
  // Strip diacritics to WinAnsi-safe ASCII for built-in Helvetica PDF demo docs
  const normalized = input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\x20-\x7E]/g, ' ');
  return normalized.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
}

/**
 * Generates a valid, clean single-page PDF 1.4 binary with crisp French business typography.
 */
export function buildDemoPdfBuffer(options: {
  company: string;
  subCompany: string;
  docType: string;
  title: string;
  reference: string;
  date: string;
  lines: string[];
}): Buffer {
  const commands: string[] = [];

  // Header band
  commands.push('0.11 0.30 0.85 rg');
  commands.push('48 748 499 42 re f');

  // Header text
  commands.push('1 1 1 rg');
  commands.push('BT /F2 14 Tf 62 764 Td (' + escapePdfText(options.company + ' - ' + options.subCompany) + ') Tj ET');
  commands.push('BT /F1 9 Tf 410 765 Td (' + escapePdfText('REF: ' + options.reference) + ') Tj ET');

  // Metadata strip
  commands.push('0.95 0.96 0.98 rg');
  commands.push('48 700 499 36 re f');
  commands.push('0.20 0.25 0.33 rg');
  commands.push('BT /F2 10 Tf 62 720 Td (' + escapePdfText('Categorie : ' + options.docType) + ') Tj ET');
  commands.push('BT /F1 10 Tf 360 720 Td (' + escapePdfText('Date : ' + options.date) + ') Tj ET');

  // Document title
  commands.push('0.06 0.09 0.16 rg');
  commands.push('BT /F2 16 Tf 48 656 Td (' + escapePdfText(options.title) + ') Tj ET');

  // Divider
  commands.push('0.85 0.88 0.92 RG 1 w 48 642 m 547 642 l S');

  // Body paragraphs
  let y = 612;
  for (const line of options.lines) {
    if (line === '') {
      y -= 14;
      continue;
    }
    commands.push('BT /F1 11 Tf 48 ' + y + ' Td (' + escapePdfText(line) + ') Tj ET');
    y -= 20;
  }

  // Footer
  commands.push('0.85 0.88 0.92 RG 0.5 w 48 76 m 547 76 l S');
  commands.push('0.45 0.50 0.58 rg');
  commands.push(
    'BT /F1 8.5 Tf 48 58 Td (' +
      escapePdfText('Document archive electroniquement via Arch - Exemplaire de demonstration') +
      ') Tj ET'
  );

  const streamContent = commands.join('\n') + '\n';
  const streamBytes = Buffer.from(streamContent, 'utf8');

  const objects: string[] = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R /F2 6 0 R >> >> >>\nendobj\n',
    `4 0 obj\n<< /Length ${streamBytes.length} >>\nstream\n${streamContent}endstream\nendobj\n`,
    '5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n',
    '6 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>\nendobj\n',
  ];

  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [0];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(pdf, 'utf8'));
    pdf += obj;
  }

  const xrefOffset = Buffer.byteLength(pdf, 'utf8');
  pdf += `xref\n0 ${objects.length + 1}\n`;
  pdf += '0000000000 65535 f \n';
  for (let i = 1; i < offsets.length; i++) {
    pdf += String(offsets[i]).padStart(10, '0') + ' 00000 n \n';
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return Buffer.from(pdf, 'utf8');
}

// CRC32 table for pure-Node PNG encoding
const crcTable = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) {
    c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  crcTable[n] = c >>> 0;
}

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makePngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  const combined = Buffer.concat([typeBuf, data]);
  crcBuf.writeUInt32BE(crc32(combined), 0);
  return Buffer.concat([len, combined, crcBuf]);
}

/**
 * Generates a crisp valid PNG image representing a scanned bank cheque or formal document page.
 */
export function buildDemoScanPngBuffer(variant: 'cheque' | 'scan_letter'): Buffer {
  const width = variant === 'cheque' ? 840 : 620;
  const height = variant === 'cheque' ? 400 : 820;
  const raw = Buffer.alloc(height * (1 + width * 3));

  const setPixel = (x: number, y: number, r: number, g: number, b: number) => {
    if (x < 0 || x >= width || y < 0 || y >= height) return;
    const rowOffset = y * (1 + width * 3) + 1 + x * 3;
    raw[rowOffset] = r;
    raw[rowOffset + 1] = g;
    raw[rowOffset + 2] = b;
  };

  const fillRect = (x0: number, y0: number, w: number, h: number, r: number, g: number, b: number) => {
    for (let y = y0; y < y0 + h; y++) {
      for (let x = x0; x < x0 + w; x++) {
        setPixel(x, y, r, g, b);
      }
    }
  };

  const strokeRect = (x0: number, y0: number, w: number, h: number, t: number, r: number, g: number, b: number) => {
    fillRect(x0, y0, w, t, r, g, b);
    fillRect(x0, y0 + h - t, w, t, r, g, b);
    fillRect(x0, y0, t, h, r, g, b);
    fillRect(x0 + w - t, y0, t, h, r, g, b);
  };

  // Filter byte 0 per row
  for (let y = 0; y < height; y++) {
    raw[y * (1 + width * 3)] = 0;
  }

  if (variant === 'cheque') {
    // Paper desk matte border
    fillRect(0, 0, width, height, 232, 237, 244);
    // Cheque paper with subtle security micro-grid
    fillRect(24, 24, width - 48, height - 48, 249, 251, 254);
    for (let y = 40; y < height - 40; y += 10) {
      fillRect(36, y, width - 72, 1, 237, 243, 250);
    }
    // Outer frame
    strokeRect(24, 24, width - 48, height - 48, 2, 30, 64, 175);
    strokeRect(32, 32, width - 64, height - 64, 1, 148, 163, 184);

    // Top bank bar
    fillRect(36, 36, width - 72, 54, 23, 55, 138);
    // Bank emblem block
    fillRect(54, 48, 30, 30, 255, 255, 255);
    fillRect(60, 54, 18, 18, 29, 78, 216);
    // Simulated bank title bars
    fillRect(98, 54, 180, 9, 241, 245, 249);
    fillRect(98, 69, 120, 6, 191, 219, 254);
    // Cheque number top right
    fillRect(width - 190, 54, 125, 10, 226, 232, 240);

    // Amount box on the right
    fillRect(width - 245, 126, 185, 44, 239, 246, 255);
    strokeRect(width - 245, 126, 185, 44, 2, 29, 78, 216);
    fillRect(width - 220, 142, 132, 12, 15, 23, 42);

    // Payee & amount in letters lines
    fillRect(56, 134, 490, 2, 148, 163, 184);
    fillRect(66, 118, 260, 10, 30, 41, 59);
    fillRect(56, 176, 490, 2, 148, 163, 184);
    fillRect(66, 160, 340, 10, 30, 41, 59);

    // Date & place block
    fillRect(56, 224, 190, 8, 71, 85, 105);
    fillRect(56, 242, 140, 8, 100, 116, 139);

    // Signature box
    strokeRect(width - 255, 214, 195, 72, 1, 148, 163, 184);
    // Stylized signature stroke
    for (let i = 0; i < 130; i++) {
      const sx = width - 230 + i;
      const sy = 250 + Math.round(Math.sin(i * 0.14) * 14 + Math.cos(i * 0.05) * 6);
      fillRect(sx, sy, 3, 3, 29, 78, 216);
    }

    // MICR magnetic ink line at bottom
    fillRect(36, height - 74, width - 72, 34, 241, 245, 249);
    for (let x = 60; x < width - 70; x += 18) {
      const barW = (x % 36 === 0) ? 10 : 6;
      fillRect(x, height - 62, barW, 11, 15, 23, 42);
    }
  } else {
    // Scanned official document page
    fillRect(0, 0, width, height, 226, 232, 240);
    fillRect(28, 24, width - 56, height - 48, 255, 255, 255);
    strokeRect(28, 24, width - 56, height - 48, 1, 203, 213, 225);

    // Letterhead
    fillRect(56, 56, 48, 48, 29, 78, 216);
    fillRect(68, 68, 24, 24, 255, 255, 255);
    fillRect(120, 64, 220, 12, 15, 23, 42);
    fillRect(120, 84, 150, 8, 100, 116, 139);
    fillRect(56, 124, width - 112, 2, 226, 232, 240);

    // Date & reference block
    fillRect(width - 210, 146, 150, 9, 71, 85, 105);
    fillRect(56, 174, 290, 14, 15, 23, 42);

    // Body text lines
    const lineLengths = [460, 490, 440, 475, 320, 0, 485, 460, 495, 410, 0, 470, 445, 380, 0, 460, 430, 260];
    let ly = 224;
    for (const len of lineLengths) {
      if (len > 0) {
        fillRect(56, ly, Math.min(len, width - 112), 8, 51, 65, 85);
      }
      ly += 22;
    }

    // Official stamp (blue circle/box) + signature
    strokeRect(width - 220, 635, 148, 72, 2, 29, 78, 216);
    fillRect(width - 204, 653, 116, 8, 29, 78, 216);
    fillRect(width - 196, 671, 96, 7, 59, 130, 246);
    fillRect(width - 188, 688, 80, 6, 100, 116, 139);
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB color type
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const idat = zlib.deflateSync(raw);
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

  return Buffer.concat([
    signature,
    makePngChunk('IHDR', ihdr),
    makePngChunk('IDAT', idat),
    makePngChunk('IEND', Buffer.alloc(0)),
  ]);
}
