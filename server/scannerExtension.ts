export function getBrowserExtensionFiles(): Array<{ name: string; content: string }> {
  const manifest = {
    manifest_version: 3,
    name: 'Connecteur Scanner GED (HP / eSCL)',
    version: '1.0.0',
    description:
      'Permet de numériser directement depuis un scanner réseau HP (eSCL / AirScan) dans votre navigateur.',
    host_permissions: ['http://*/*', 'https://*/*'],
    background: {
      service_worker: 'background.js',
    },
    content_scripts: [
      {
        matches: ['https://*/*', 'http://localhost/*', 'http://127.0.0.1/*'],
        js: ['content.js'],
        run_at: 'document_start',
      },
    ],
  };

  const contentJs = `(() => {
  const VERSION = '1.0.0';
  const markReady = () => {
    if (document.documentElement) {
      document.documentElement.dataset.gedScannerExtension = VERSION;
    }
    window.dispatchEvent(new CustomEvent('ged-scanner-ext-ready', { detail: { version: VERSION } }));
  };

  markReady();
  window.addEventListener('DOMContentLoaded', markReady);

  window.addEventListener('message', (event) => {
    if (event.source !== window || event.origin !== window.location.origin) return;
    const data = event.data;
    if (!data || data.channel !== 'ged-scanner-ext-req' || !data.requestId || !data.type) return;

    try {
      chrome.runtime.sendMessage({ type: data.type, payload: data.payload || {} }, (response) => {
        const lastError = chrome.runtime.lastError;
        const result = lastError
          ? { ok: false, error: lastError.message || 'Extension indisponible.' }
          : response || { ok: false, error: 'Aucune réponse du connecteur.' };
        window.postMessage(
          {
            channel: 'ged-scanner-ext-res',
            requestId: data.requestId,
            ...result,
          },
          event.origin
        );
      });
    } catch (err) {
      window.postMessage(
        {
          channel: 'ged-scanner-ext-res',
          requestId: data.requestId,
          ok: false,
          error: err && err.message ? err.message : 'Erreur de communication avec le connecteur.',
        },
        event.origin
      );
    }
  });
})();
`;

  const backgroundJs = `const MAX_XML_BYTES = 512 * 1024;
const MAX_SCAN_BYTES = 25 * 1024 * 1024;

function isValidOctet(part) {
  if (!/^\\d{1,3}$/.test(part)) return false;
  const n = Number(part);
  return n >= 0 && n <= 255;
}

function isAllowedLanHost(hostname) {
  const h = String(hostname || '').trim().toLowerCase().replace(/^\\[|\\]$/g, '');
  if (!h) return false;
  if (h === '0.0.0.0' || h === 'metadata.google.internal' || h === 'metadata') return false;
  if (h === '169.254.169.254' || h.startsWith('169.254.') || h.startsWith('0.')) return false;
  if (h === 'localhost' || h === '127.0.0.1') return true;
  if (h.endsWith('.local') && /^[a-z0-9.-]+$/i.test(h)) return true;
  const parts = h.split('.');
  if (parts.length === 4 && parts.every(isValidOctet)) {
    const a = Number(parts[0]);
    const b = Number(parts[1]);
    if (a === 192 && b === 168) return true;
    if (a === 10) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    return false;
  }
  if (/^[a-z0-9][a-z0-9-]{0,62}$/i.test(h) && !/^\\d+$/.test(h)) return true;
  return false;
}

function isAllowedLanUrl(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    return isAllowedLanHost(parsed.hostname);
  } catch {
    return false;
  }
}

function isAllowedScanMime(contentType) {
  const ct = String(contentType || '').toLowerCase();
  return ct.startsWith('image/') || ct === 'application/pdf';
}

function arrayBufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  const chunks = [];
  for (let i = 0; i < bytes.length; i += 8192) {
    chunks.push(String.fromCharCode.apply(null, bytes.subarray(i, i + 8192)));
  }
  return btoa(chunks.join(''));
}

function parseCapabilitiesXml(xmlText, origin) {
  const modelMatch = xmlText.match(
    /<(?:[a-zA-Z0-9_-]+:)?MakeAndModel>([^<]+)<\\/(?:[a-zA-Z0-9_-]+:)?MakeAndModel>/i
  );
  const labelBase = modelMatch ? modelMatch[1].trim() : 'Scanner réseau (' + origin + ')';
  const hasAdf = /<(?:[a-zA-Z0-9_-]+:)?Adf\\b/i.test(xmlText);
  return {
    endpoint: origin,
    label: labelBase + ' (HP / eSCL navigateur)',
    hasAdf,
  };
}

async function probeSingleOrigin(origin, timeoutMs) {
  if (!isAllowedLanUrl(origin)) return null;
  try {
    const res = await fetch(origin + '/eSCL/ScannerCapabilities', {
      method: 'GET',
      redirect: 'error',
      signal: AbortSignal.timeout(timeoutMs || 1800),
    });
    if (!res.ok) return null;
    const lenHeader = Number(res.headers.get('Content-Length') || '0');
    if (Number.isFinite(lenHeader) && lenHeader > MAX_XML_BYTES) return null;
    const xml = await res.text();
    if (!xml || xml.length > MAX_XML_BYTES || !/ScannerCapabilities/i.test(xml)) return null;
    return parseCapabilitiesXml(xml, origin);
  } catch {
    return null;
  }
}

async function handleProbeLan(hostInput) {
  const clean = String(hostInput || '').trim();
  if (!clean) return { ok: true, found: false };

  let candidates = [];
  if (/^https?:\\/\\//i.test(clean)) {
    try {
      const u = new URL(clean);
      candidates = [u.origin];
    } catch {
      return { ok: false, error: 'Adresse scanner invalide.' };
    }
  } else {
    candidates = ['http://' + clean, 'http://' + clean + ':8080', 'https://' + clean];
  }

  for (const origin of candidates) {
    if (!isAllowedLanUrl(origin)) {
      return {
        ok: false,
        error: 'Seules les adresses locales ou réseau LAN (192.168.x.x, 10.x.x.x, .local) sont autorisées.',
      };
    }
  }

  const results = await Promise.all(candidates.map((c) => probeSingleOrigin(c, 2200)));
  const hit = results.find(Boolean);
  if (hit) {
    return { ok: true, found: true, ...hit };
  }
  return { ok: true, found: false };
}

async function handleDiscoverSubnet(subnetPrefix) {
  const clean = String(subnetPrefix || '').trim();
  if (!/^(192\\.168\\.\\d{1,3}|10\\.\\d{1,3}\\.\\d{1,3}|172\\.(1[6-9]|2\\d|3[01])\\.\\d{1,3})$/.test(clean)) {
    return { ok: false, error: 'Préfixe réseau invalide (ex : 192.168.1).' };
  }

  const found = [];
  const batchSize = 32;
  for (let start = 1; start <= 254; start += batchSize) {
    const batch = [];
    for (let i = start; i < Math.min(255, start + batchSize); i++) {
      const origin = 'http://' + clean + '.' + i;
      batch.push(probeSingleOrigin(origin, 750));
    }
    const res = await Promise.all(batch);
    for (const item of res) {
      if (item) found.push(item);
    }
  }
  return { ok: true, devices: found };
}

function buildScanSettingsXml(resolution, colorMode, inputSource, includeInputSource) {
  const esclColor =
    colorMode === 'Gray' ? 'Grayscale8' : colorMode === 'Lineart' ? 'BlackAndWhite1' : 'RGB24';
  const resVal = resolution === 150 || resolution === 600 ? resolution : 300;
  const sourceLine = includeInputSource
    ? '<scan:InputSource>' + (inputSource === 'Feeder' ? 'Feeder' : 'Platen') + '</scan:InputSource>'
    : '';
  return (
    '<?xml version="1.0" encoding="UTF-8"?>' +
    '<scan:ScanSettings xmlns:scan="http://schemas.hp.com/imaging/escl/2011/05/03" xmlns:pwg="http://www.pwg.org/schemas/2010/12/pwg">' +
    '<pwg:Version>2.0</pwg:Version>' +
    sourceLine +
    '<scan:Intent>Document</scan:Intent>' +
    '<pwg:DocumentFormat>image/jpeg</pwg:DocumentFormat>' +
    '<scan:ColorMode>' +
    esclColor +
    '</scan:ColorMode>' +
    '<scan:XResolution>' +
    resVal +
    '</scan:XResolution>' +
    '<scan:YResolution>' +
    resVal +
    '</scan:YResolution>' +
    '</scan:ScanSettings>'
  );
}

async function handleScanEscl(payload) {
  const endpoint = String(payload.endpoint || '').replace(/\\/+$/, '');
  if (!isAllowedLanUrl(endpoint)) {
    return { ok: false, error: 'Adresse de scanner non autorisée.' };
  }

  const resolution = Number(payload.resolution || 300);
  const colorMode = String(payload.colorMode || 'Color');
  const inputSource = payload.inputSource === 'Feeder' ? 'Feeder' : 'Platen';

  let jobRes = await fetch(endpoint + '/eSCL/ScanJobs', {
    method: 'POST',
    redirect: 'error',
    headers: { 'Content-Type': 'application/xml' },
    body: buildScanSettingsXml(resolution, colorMode, inputSource, true),
    signal: AbortSignal.timeout(15000),
  });

  if (!jobRes.ok && (jobRes.status === 400 || jobRes.status === 409)) {
    jobRes = await fetch(endpoint + '/eSCL/ScanJobs', {
      method: 'POST',
      redirect: 'error',
      headers: { 'Content-Type': 'application/xml' },
      body: buildScanSettingsXml(resolution, colorMode, inputSource, false),
      signal: AbortSignal.timeout(15000),
    });
  }

  if (!jobRes.ok) {
    return {
      ok: false,
      error:
        'Le scanner HP a refusé la numérisation (code ' +
        jobRes.status +
        '). Vérifiez qu’une feuille est bien placée.',
    };
  }

  const locationHeader = jobRes.headers.get('Location');
  if (!locationHeader) {
    return { ok: false, error: 'En-tête Location manquant dans la réponse du scanner.' };
  }

  const resolvedJobUrl = new URL(locationHeader, endpoint);
  const expectedOrigin = new URL(endpoint).origin;
  if (resolvedJobUrl.origin !== expectedOrigin) {
    return { ok: false, error: 'Origine de tâche scanner invalide.' };
  }

  const baseJobUrl = resolvedJobUrl.toString().replace(/\\/+$/, '');
  const pages = [];
  const maxPages = inputSource === 'Feeder' ? 30 : 1;

  for (let i = 0; i < maxPages; i++) {
    const docRes = await fetch(baseJobUrl + '/NextDocument', {
      method: 'GET',
      redirect: 'error',
      signal: AbortSignal.timeout(45000),
    });
    if (docRes.status === 404 || docRes.status === 204) {
      break;
    }
    if (!docRes.ok) {
      if (pages.length > 0) break;
      return {
        ok: false,
        error: 'Impossible de récupérer l’image numérisée (code ' + docRes.status + ').',
      };
    }
    const contentType = (docRes.headers.get('Content-Type') || 'image/jpeg').split(';')[0].trim();
    if (!isAllowedScanMime(contentType)) {
      return { ok: false, error: 'Type de fichier inattendu renvoyé par le scanner.' };
    }
    const lenHeader = Number(docRes.headers.get('Content-Length') || '0');
    if (Number.isFinite(lenHeader) && lenHeader > MAX_SCAN_BYTES) {
      return { ok: false, error: 'Image numérisée trop volumineuse (> 25 Mo).' };
    }
    const buf = await docRes.arrayBuffer();
    if (buf.byteLength > MAX_SCAN_BYTES) {
      return { ok: false, error: 'Image numérisée trop volumineuse (> 25 Mo).' };
    }
    if (buf.byteLength > 0) {
      pages.push({
        mimeType: contentType,
        dataBase64: arrayBufferToBase64(buf),
      });
    }
  }

  if (pages.length === 0) {
    return { ok: false, error: 'Aucune page n’a été renvoyée par le scanner.' };
  }

  return { ok: true, pages };
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!sender || !sender.tab) return false;
  (async () => {
    switch (message && message.type) {
      case 'PING':
        return { ok: true, version: '1.0.0' };
      case 'PROBE_LAN':
        return await handleProbeLan(message.payload && message.payload.host);
      case 'DISCOVER_SUBNET':
        return await handleDiscoverSubnet(message.payload && message.payload.subnetPrefix);
      case 'SCAN_ESCL':
        return await handleScanEscl(message.payload || {});
      default:
        return { ok: false, error: 'Action inconnue.' };
    }
  })()
    .then(sendResponse)
    .catch((err) => {
      sendResponse({ ok: false, error: err && err.message ? err.message : 'Erreur interne du connecteur.' });
    });
  return true;
});
`;

  return [
    { name: 'manifest.json', content: JSON.stringify(manifest, null, 2) },
    { name: 'content.js', content: contentJs },
    { name: 'background.js', content: backgroundJs },
  ];
}
