export const SCANNER_EXTENSION_VERSION = '1.2.0';

function sanitizePinnedOrigin(rawOrigin?: string): string | null {
  if (!rawOrigin || typeof rawOrigin !== 'string') return null;
  try {
    const parsed = new URL(rawOrigin.trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

export function getBrowserExtensionFiles(allowedOrigin?: string): Array<{ name: string; content: string }> {
  const pinnedOrigin = sanitizePinnedOrigin(allowedOrigin);
  const contentScriptMatches = Array.from(
    new Set([
      ...(pinnedOrigin ? [`${pinnedOrigin}/*`] : []),
      'http://localhost:*/*',
      'http://127.0.0.1:*/*',
    ])
  );
  // Fallback if origin could not be determined (e.g. direct local script call)
  if (contentScriptMatches.length === 0) {
    contentScriptMatches.push('http://localhost:*/*', 'http://127.0.0.1:*/*');
  }

  const manifest = {
    manifest_version: 3,
    name: 'Arch Scan',
    version: SCANNER_EXTENSION_VERSION,
    description:
      'Permet de détecter et numériser directement depuis un scanner réseau (HP, Canon, Epson, Brother — eSCL / AirScan) dans votre navigateur.',
    permissions: ['scripting'],
    host_permissions: [
      ...(pinnedOrigin ? [`${pinnedOrigin}/*`] : []),
      'http://localhost:*/*',
      'http://127.0.0.1:*/*',
      'http://192.168.*/*',
      'https://192.168.*/*',
      'http://10.*/*',
      'https://10.*/*',
      'http://172.*/*',
      'https://172.*/*',
      'http://*.local/*',
      'https://*.local/*',
    ],
    action: {
      default_title: 'Arch Scan',
      default_popup: 'popup.html',
    },
    background: {
      service_worker: 'background.js',
    },
    content_scripts: [
      {
        matches: contentScriptMatches,
        js: ['content.js'],
        run_at: 'document_start',
        all_frames: true,
      },
    ],
  };

  const contentJs = `(() => {
  const VERSION = '${SCANNER_EXTENSION_VERSION}';
  if (window.__gedScannerExtVersion === VERSION) {
    if (document.documentElement) {
      document.documentElement.dataset.gedScannerExtension = VERSION;
    }
    window.dispatchEvent(new CustomEvent('ged-scanner-ext-ready', { detail: { version: VERSION } }));
    return;
  }
  window.__gedScannerExtVersion = VERSION;

  const markReady = () => {
    if (document.documentElement) {
      document.documentElement.dataset.gedScannerExtension = VERSION;
    }
    window.dispatchEvent(new CustomEvent('ged-scanner-ext-ready', { detail: { version: VERSION } }));
  };

  markReady();
  if (document.readyState === 'loading') {
    window.addEventListener('DOMContentLoaded', markReady, { once: true });
  }

  window.addEventListener('message', (event) => {
    if (event.source !== window || event.origin !== window.location.origin) return;
    const data = event.data;
    if (!data || data.channel !== 'ged-scanner-ext-req' || !data.requestId || !data.type) return;

    try {
      chrome.runtime.sendMessage({ type: data.type, payload: data.payload || {} }, (response) => {
        const lastError = chrome.runtime.lastError;
        const result = lastError
          ? { ok: false, error: lastError.message || 'Extension Arch Scan indisponible. Actualisez la page.' }
          : response || { ok: false, error: 'Aucune réponse d’Arch Scan.' };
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
          error: err && err.message ? err.message : 'Erreur de communication avec Arch Scan.',
        },
        event.origin
      );
    }
  });
})();
`;

  const backgroundJs = `const VERSION = '${SCANNER_EXTENSION_VERSION}';
const MAX_XML_BYTES = 512 * 1024;
const MAX_SCAN_BYTES = 25 * 1024 * 1024;
const BRIDGE_ORIGIN = 'http://127.0.0.1:8787';
const PINNED_APP_ORIGIN = ${JSON.stringify(pinnedOrigin || '')};
const ALLOWED_TAB_MATCHES = ${JSON.stringify(contentScriptMatches)};

function isAllowedAppSender(sender) {
  if (!sender) return false;
  // Allow extension popup / internal pages
  if (!sender.tab && sender.id === chrome.runtime.id) return true;
  const rawUrl = (sender.url || (sender.tab && sender.tab.url) || '').trim();
  if (!rawUrl) return false;
  try {
    const parsed = new URL(rawUrl);
    if (PINNED_APP_ORIGIN && parsed.origin.toLowerCase() === PINNED_APP_ORIGIN.toLowerCase()) {
      return true;
    }
    if (
      parsed.protocol === 'http:' &&
      (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1')
    ) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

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

async function fetchLan(url, options, maxRedirects) {
  const limit = typeof maxRedirects === 'number' ? maxRedirects : 2;
  let currentUrl = url;
  let redirectedToHttps = null;

  for (let hop = 0; hop <= limit; hop++) {
    if (!isAllowedLanUrl(currentUrl)) {
      throw new Error('Adresse réseau non autorisée.');
    }

    let res;
    try {
      res = await fetch(currentUrl, {
        ...options,
        redirect: 'manual',
      });
    } catch (err) {
      const targetUrl = redirectedToHttps || (currentUrl.startsWith('https://') ? currentUrl : null);
      const wrapped = new Error(err && err.message ? err.message : 'Échec de connexion au scanner.');
      if (targetUrl) {
        wrapped.possibleCertError = true;
        wrapped.httpsUrl = targetUrl;
      }
      throw wrapped;
    }

    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get('Location');
      if (!loc || hop === limit) {
        return { res, finalUrl: currentUrl };
      }
      const nextUrl = new URL(loc, currentUrl).toString();
      if (!isAllowedLanUrl(nextUrl)) {
        throw new Error('Redirection hors réseau local bloquée.');
      }
      if (nextUrl.startsWith('https://')) {
        redirectedToHttps = nextUrl;
      }
      currentUrl = nextUrl;
      continue;
    }

    return { res, finalUrl: currentUrl };
  }

  throw new Error('Trop de redirections depuis le scanner.');
}

function parseCapabilitiesXml(xmlText, origin) {
  const modelMatch = xmlText.match(
    /<(?:[a-zA-Z0-9_-]+:)?MakeAndModel>([^<]+)<\\/(?:[a-zA-Z0-9_-]+:)?MakeAndModel>/i
  );
  const labelBase = modelMatch ? modelMatch[1].trim() : 'Scanner réseau (' + origin + ')';
  const hasAdf = /<(?:[a-zA-Z0-9_-]+:)?Adf\\b/i.test(xmlText);
  const supportsPdf = /application\\/pdf/i.test(xmlText);
  const supportsJpeg = /image\\/jpeg/i.test(xmlText) || !supportsPdf;
  return {
    endpoint: origin,
    label: labelBase + ' (eSCL navigateur)',
    hasAdf,
    supportsPdf,
    supportsJpeg,
  };
}

async function probeSingleOrigin(origin, timeoutMs) {
  if (!isAllowedLanUrl(origin)) return { device: null, certUrl: null };
  let certUrl = null;

  for (const path of ['/eSCL/ScannerCapabilities', '/eSCL/ScannerStatus']) {
    try {
      const { res, finalUrl } = await fetchLan(
        origin + path,
        {
          method: 'GET',
          signal: AbortSignal.timeout(timeoutMs || 2000),
        },
        2
      );
      if (!res.ok) continue;
      const lenHeader = Number(res.headers.get('Content-Length') || '0');
      if (Number.isFinite(lenHeader) && lenHeader > MAX_XML_BYTES) continue;
      const xml = await res.text();
      if (!xml || xml.length > MAX_XML_BYTES) continue;
      if (!/(ScannerCapabilities|ScannerStatus|eSCL)/i.test(xml)) continue;
      const finalOrigin = new URL(finalUrl).origin;
      return { device: parseCapabilitiesXml(xml, finalOrigin), certUrl: null };
    } catch (err) {
      if (err && err.possibleCertError && err.httpsUrl) {
        certUrl = err.httpsUrl;
      }
    }
  }

  return { device: null, certUrl };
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
  } else if (clean.includes(':')) {
    candidates = ['http://' + clean, 'https://' + clean];
  } else {
    candidates = [
      'http://' + clean,
      'http://' + clean + ':8080',
      'https://' + clean,
      'http://' + clean + ':8081',
      'http://' + clean + ':9095',
      'http://' + clean + ':631',
    ];
  }

  for (const origin of candidates) {
    if (!isAllowedLanUrl(origin)) {
      return {
        ok: false,
        error: 'Seules les adresses locales ou réseau LAN (192.168.x.x, 10.x.x.x, 172.16-31.x.x, .local) sont autorisées.',
      };
    }
  }

  const results = await Promise.all(candidates.map((c) => probeSingleOrigin(c, 2400)));
  const hit = results.find((r) => r && r.device);
  if (hit && hit.device) {
    return { ok: true, found: true, ...hit.device };
  }
  const certHit = results.find((r) => r && r.certUrl);
  if (certHit && certHit.certUrl) {
    return {
      ok: true,
      found: false,
      needsCertTrust: true,
      certUrl: certHit.certUrl,
    };
  }
  return { ok: true, found: false };
}

async function handleDiscoverSubnet(subnetPrefix) {
  const clean = String(subnetPrefix || '').trim();
  if (!/^(192\\.168\\.\\d{1,3}|10\\.\\d{1,3}\\.\\d{1,3}|172\\.(1[6-9]|2\\d|3[01])\\.\\d{1,3})$/.test(clean)) {
    return { ok: false, error: 'Préfixe réseau invalide (ex : 192.168.1).' };
  }

  const found = [];
  const seen = new Set();
  const batchSize = 32;
  for (let start = 1; start <= 254; start += batchSize) {
    const batch = [];
    for (let i = start; i < Math.min(255, start + batchSize); i++) {
      const origin = 'http://' + clean + '.' + i;
      batch.push(probeSingleOrigin(origin, 750));
    }
    const res = await Promise.all(batch);
    for (const item of res) {
      if (item && item.device && !seen.has(item.device.endpoint)) {
        seen.add(item.device.endpoint);
        found.push(item.device);
      }
    }
  }
  return { ok: true, devices: found };
}

function buildScanSettingsXml(opts) {
  const esclColor =
    opts.colorMode === 'Gray' ? 'Grayscale8' : opts.colorMode === 'Lineart' ? 'BlackAndWhite1' : 'RGB24';
  const resVal = opts.resolution === 150 || opts.resolution === 600 ? opts.resolution : 300;
  const format = opts.format || 'image/jpeg';
  const sourceLine = opts.includeInputSource
    ? '<scan:InputSource>' + (opts.inputSource === 'Feeder' ? 'Feeder' : 'Platen') + '</scan:InputSource>'
    : '';
  const intentLine = opts.includeIntent ? '<scan:Intent>Document</scan:Intent>' : '';
  return (
    '<?xml version="1.0" encoding="UTF-8"?>' +
    '<scan:ScanSettings xmlns:scan="http://schemas.hp.com/imaging/escl/2011/05/03" xmlns:pwg="http://www.pwg.org/schemas/2010/12/pwg">' +
    '<pwg:Version>2.0</pwg:Version>' +
    sourceLine +
    intentLine +
    '<pwg:DocumentFormat>' +
    format +
    '</pwg:DocumentFormat>' +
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

  const attempts = [
    { resolution, colorMode, inputSource, includeInputSource: true, includeIntent: true, format: 'image/jpeg' },
    { resolution, colorMode, inputSource, includeInputSource: false, includeIntent: true, format: 'image/jpeg' },
    { resolution, colorMode, inputSource, includeInputSource: false, includeIntent: false, format: 'image/jpeg' },
    { resolution, colorMode, inputSource, includeInputSource: false, includeIntent: false, format: 'application/pdf' },
    { resolution: 300, colorMode: 'Color', inputSource: 'Platen', includeInputSource: false, includeIntent: false, format: 'image/jpeg' },
  ];

  let jobRes = null;
  let finalJobPostUrl = endpoint + '/eSCL/ScanJobs';
  let lastError = null;

  for (const cfg of attempts) {
    try {
      const result = await fetchLan(
        endpoint + '/eSCL/ScanJobs',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/xml' },
          body: buildScanSettingsXml(cfg),
          signal: AbortSignal.timeout(15000),
        },
        2
      );
      jobRes = result.res;
      finalJobPostUrl = result.finalUrl;
      if (jobRes.ok) break;
      if (![400, 409, 415, 500].includes(jobRes.status)) break;
    } catch (err) {
      lastError = err;
      break;
    }
  }

  if (lastError) {
    if (lastError.possibleCertError && lastError.httpsUrl) {
      return {
        ok: false,
        needsCertTrust: true,
        certUrl: lastError.httpsUrl,
        error: 'Certificat HTTPS local du scanner non approuvé par le navigateur.',
      };
    }
    return {
      ok: false,
      error: lastError.message || 'Impossible de joindre le scanner réseau.',
    };
  }

  if (!jobRes || !jobRes.ok) {
    const code = jobRes ? jobRes.status : 0;
    const hint =
      code === 503
        ? 'Le scanner est occupé ou en veille. Réessayez dans quelques secondes.'
        : 'Vérifiez qu’une feuille est bien placée et que le scanner est prêt.';
    return {
      ok: false,
      error: 'Le scanner a refusé la numérisation (code ' + code + '). ' + hint,
    };
  }

  const locationHeader = jobRes.headers.get('Location');
  if (!locationHeader) {
    return { ok: false, error: 'En-tête Location manquant dans la réponse du scanner.' };
  }

  const resolvedJobUrl = new URL(locationHeader, finalJobPostUrl);
  const expectedUrl = new URL(endpoint);
  if (
    !isAllowedLanUrl(resolvedJobUrl.toString()) ||
    resolvedJobUrl.hostname.toLowerCase() !== expectedUrl.hostname.toLowerCase()
  ) {
    return { ok: false, error: 'Origine de tâche scanner invalide.' };
  }

  const baseJobUrl = resolvedJobUrl.toString().replace(/\\/+$/, '');
  const pages = [];
  const maxPages = inputSource === 'Feeder' ? 30 : 1;

  for (let i = 0; i < maxPages; i++) {
    let docRes = null;
    for (let retry = 0; retry < 12; retry++) {
      const fetchResult = await fetchLan(
        baseJobUrl + '/NextDocument',
        {
          method: 'GET',
          signal: AbortSignal.timeout(45000),
        },
        2
      );
      docRes = fetchResult.res;
      if (docRes.status === 503 && retry < 11) {
        await sleep(800);
        continue;
      }
      break;
    }

    if (!docRes || docRes.status === 404 || docRes.status === 204) {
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
      return { ok: false, error: 'Type de fichier inattendu renvoyé par le scanner (' + contentType + ').' };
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

async function handleBridgeRequest(payload) {
  const path = String((payload && payload.path) || '');
  const method = payload && payload.method === 'POST' ? 'POST' : 'GET';
  const allowedPaths = ['/health', '/devices', '/escl-probe', '/scan', '/escl-scan'];
  const basePath = path.split('?')[0];
  if (!allowedPaths.includes(basePath)) {
    return { ok: false, error: 'Route passerelle locale non autorisée.' };
  }

  const timeoutMs = basePath === '/scan' || basePath === '/escl-scan' ? 60000 : 5000;
  try {
    const res = await fetch(BRIDGE_ORIGIN + path, {
      method,
      headers: method === 'POST' ? { 'Content-Type': 'application/json' } : undefined,
      body: method === 'POST' && payload && payload.body ? JSON.stringify(payload.body) : undefined,
      signal: AbortSignal.timeout(timeoutMs),
    });
    const text = await res.text();
    let data = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = null;
    }
    return { ok: res.ok, status: res.status, data, error: !res.ok ? (data && data.error) || 'Erreur passerelle locale.' : undefined };
  } catch {
    return { ok: false, unreachable: true, error: 'Passerelle PC locale non démarrée.' };
  }
}

async function injectIntoOpenTabs() {
  if (!chrome.scripting || !chrome.tabs) return;
  try {
    const tabs = await chrome.tabs.query({ url: ALLOWED_TAB_MATCHES });
    for (const tab of tabs) {
      if (!tab.id) continue;
      chrome.scripting
        .executeScript({
          target: { tabId: tab.id, allFrames: true },
          files: ['content.js'],
        })
        .catch(() => {});
    }
  } catch {
    // ignore permission errors on restricted tabs
  }
}

chrome.runtime.onInstalled.addListener(() => {
  void injectIntoOpenTabs();
});

chrome.runtime.onStartup.addListener(() => {
  void injectIntoOpenTabs();
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!isAllowedAppSender(sender)) {
    sendResponse({ ok: false, error: 'Origine non autorisée par Arch Scan.' });
    return false;
  }
  (async () => {
    switch (message && message.type) {
      case 'PING':
        return { ok: true, version: VERSION };
      case 'PROBE_LAN':
        return await handleProbeLan(message.payload && message.payload.host);
      case 'DISCOVER_SUBNET':
        return await handleDiscoverSubnet(message.payload && message.payload.subnetPrefix);
      case 'SCAN_ESCL':
        return await handleScanEscl(message.payload || {});
      case 'BRIDGE_REQUEST':
        return await handleBridgeRequest(message.payload || {});
      default:
        return { ok: false, error: 'Action inconnue.' };
    }
  })()
    .then(sendResponse)
    .catch((err) => {
      sendResponse({ ok: false, error: err && err.message ? err.message : 'Erreur interne Arch Scan.' });
    });
  return true;
});
`;

  const popupHtml = `<!doctype html>
<html lang="fr">
  <head>
    <meta charset="utf-8" />
    <title>Arch Scan</title>
    <style>
      body { font-family: system-ui, -apple-system, sans-serif; width: 290px; margin: 0; padding: 14px; color: #18181b; background: #fff; }
      .header { display: flex; align-items: center; justify-content: space-between; margin-bottom: 10px; }
      .title { font-size: 13px; font-weight: 700; }
      .badge { font-size: 11px; font-weight: 600; padding: 2px 7px; border-radius: 4px; background: #ecfdf5; color: #047857; border: 1px solid #a7f3d0; }
      p { font-size: 12px; color: #52525b; margin: 0 0 10px; line-height: 1.45; }
      .row { display: flex; gap: 6px; margin-bottom: 8px; }
      input { flex: 1; padding: 6px 8px; font-size: 12px; border: 1px solid #d4d4d8; border-radius: 5px; }
      button { padding: 6px 10px; font-size: 12px; font-weight: 600; border: 0; border-radius: 5px; background: #0f766e; color: #fff; cursor: pointer; }
      button:disabled { opacity: 0.6; cursor: wait; }
      #status { font-size: 11px; line-height: 1.4; padding: 7px 8px; border-radius: 5px; display: none; }
      #status.ok { display: block; background: #ecfdf5; color: #065f46; border: 1px solid #a7f3d0; }
      #status.err { display: block; background: #fef2f2; color: #991b1b; border: 1px solid #fecaca; }
    </style>
  </head>
  <body>
    <div class="header">
      <span class="title">Arch Scan</span>
      <span class="badge">v${SCANNER_EXTENSION_VERSION} actif</span>
    </div>
    <p>Relie votre navigateur aux scanners réseau (HP, Canon, Epson, Brother — eSCL / AirScan).</p>
    <div class="row">
      <input id="ip" type="text" placeholder="IP du scanner (ex: 192.168.1.50)" />
      <button id="testBtn" type="button">Tester</button>
    </div>
    <div id="status"></div>
    <script src="popup.js"></script>
  </body>
</html>
`;

  const popupJs = `const ipInput = document.getElementById('ip');
const testBtn = document.getElementById('testBtn');
const statusEl = document.getElementById('status');

function showStatus(ok, text) {
  statusEl.className = ok ? 'ok' : 'err';
  statusEl.textContent = text;
}

testBtn.addEventListener('click', () => {
  const host = (ipInput.value || '').trim();
  if (!host) {
    showStatus(false, 'Saisissez une adresse IP locale (ex : 192.168.1.50).');
    return;
  }
  testBtn.disabled = true;
  showStatus(true, 'Test de connexion au scanner...');
  chrome.runtime.sendMessage({ type: 'PROBE_LAN', payload: { host } }, (res) => {
    testBtn.disabled = false;
    if (chrome.runtime.lastError) {
      showStatus(false, chrome.runtime.lastError.message || 'Erreur interne.');
      return;
    }
    if (res && res.found) {
      showStatus(true, 'Scanner détecté : ' + res.label + ' (' + res.endpoint + ')');
    } else if (res && res.needsCertTrust) {
      showStatus(false, 'Le scanner impose HTTPS avec certificat local. Ouvrez ' + res.certUrl + ' puis acceptez le certificat.');
    } else {
      showStatus(false, (res && res.error) || 'Aucun scanner eSCL détecté à cette adresse.');
    }
  });
});
`;

  const readmeTxt = `Arch Scan v${SCANNER_EXTENSION_VERSION}
========================================

Installation (Chrome / Microsoft Edge / Brave) :
1. Décompressez ce fichier ZIP dans un dossier permanent (ex: Documents\\arch-scan).
2. Ouvrez chrome://extensions (ou edge://extensions).
3. Activez le "Mode développeur" (en haut à droite).
4. Cliquez sur "Charger l'extension non empaquetée" et sélectionnez le dossier contenant manifest.json.
   (Si vous aviez déjà installé une ancienne version, remplacez les fichiers du dossier puis cliquez sur l'icône Actualiser de l'extension.)
5. Revenez sur l'application GED et cliquez sur "Actualiser" dans la fenêtre Scanner.

Note sur les scanners réseau HTTPS :
Si votre imprimante HP/Canon/Brother force HTTPS avec un certificat auto-signé,
l'application affichera un lien direct pour accepter le certificat une seule fois dans le navigateur.
`;

  return [
    { name: 'manifest.json', content: JSON.stringify(manifest, null, 2) },
    { name: 'content.js', content: contentJs },
    { name: 'background.js', content: backgroundJs },
    { name: 'popup.html', content: popupHtml },
    { name: 'popup.js', content: popupJs },
    { name: 'LISEZ-MOI.txt', content: readmeTxt },
  ];
}
