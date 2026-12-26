import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  Check,
  Download,
  FileText,
  Globe,
  Loader2,
  Printer,
  Radar,
  RefreshCw,
  Trash2,
  Usb,
  Wifi,
  X,
} from 'lucide-react';
import type { DocumentTypeItem } from '../types/ged.ts';
import { api } from '../lib/api.ts';
import {
  buildUnixScannerBridgeScript,
  buildWindowsScannerBridgeScript,
  UNIX_SCANNER_BRIDGE_FILENAME,
  WINDOWS_SCANNER_BRIDGE_FILENAME,
} from '../lib/scannerBridgeScripts.ts';

interface ScannerModalProps {
  subCompanyId: string;
  destinationPath: string;
  documentTypes: DocumentTypeItem[];
  onClose: () => void;
  onSaved: () => void;
}

interface DetectedScanner {
  id: string;
  label: string;
  source: 'ext-escl' | 'bridge-wia' | 'bridge-sane' | 'bridge-escl' | 'sane' | 'escl' | 'usb';
  endpoint?: string;
  hasAdf?: boolean;
  usbDevice?: any;
}

interface AcquiredPage {
  id: string;
  file: File;
  previewUrl: string | null;
  isPdf: boolean;
}

const LOCAL_BRIDGE_URL = 'http://127.0.0.1:8787';
const SAVED_LAN_HOST_KEY = 'ged_scanner_lan_host';
const DEFAULT_LOCAL_ESCL_ORIGINS = ['http://127.0.0.1:8080', 'http://localhost:8080'];

function isBrowserExtensionDetected(): boolean {
  return typeof document !== 'undefined' && Boolean(document.documentElement?.dataset?.gedScannerExtension);
}

function callBrowserExtension<T extends { ok?: boolean; error?: string }>(
  type: 'PING' | 'PROBE_LAN' | 'DISCOVER_SUBNET' | 'SCAN_ESCL',
  payload: Record<string, unknown> = {},
  timeoutMs = 15000
): Promise<T> {
  return new Promise((resolve, reject) => {
    if (typeof window === 'undefined') {
      reject(new Error('Navigateur indisponible.'));
      return;
    }
    const requestId = `ged_ext_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
    const timer = window.setTimeout(() => {
      window.removeEventListener('message', onMessage);
      reject(new Error('Délai dépassé lors de la communication avec l’extension navigateur.'));
    }, timeoutMs);

    const onMessage = (event: MessageEvent) => {
      if (event.source !== window || event.origin !== window.location.origin) return;
      const data = event.data;
      if (!data || data.channel !== 'ged-scanner-ext-res' || data.requestId !== requestId) return;
      window.clearTimeout(timer);
      window.removeEventListener('message', onMessage);
      resolve(data as T);
    };

    window.addEventListener('message', onMessage);
    window.postMessage(
      {
        channel: 'ged-scanner-ext-req',
        requestId,
        type,
        payload,
      },
      window.location.origin
    );
  });
}

function buildDirectEsclCandidates(rawInput: string): string[] {
  const trimmed = rawInput.trim();
  if (!trimmed) return [];
  if (!/^[a-zA-Z0-9.:/\-_]+$/.test(trimmed)) return [];
  try {
    if (/^https?:\/\//i.test(trimmed)) {
      const parsed = new URL(trimmed);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return [];
      return [parsed.origin];
    }
    const candidates: string[] = [];
    candidates.push(new URL(`https://${trimmed}`).origin);
    candidates.push(new URL(`http://${trimmed}`).origin);
    if (!trimmed.includes(':')) {
      candidates.push(`http://${trimmed}:8080`);
    }
    return Array.from(new Set(candidates));
  } catch {
    return [];
  }
}

function inferSubnetPrefix(hostInput: string): string {
  const match = hostInput.trim().match(/^(192\.168\.\d{1,3}|10\.\d{1,3}\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01])\.\d{1,3})(?:\.\d{1,3})?$/);
  return match ? match[1] : '192.168.1';
}

function base64ToBlob(base64: string, mimeType: string): Blob {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mimeType });
}

async function probeDirectEsclOrigin(origin: string): Promise<DetectedScanner | null> {
  try {
    const response = await fetch(`${origin}/eSCL/ScannerCapabilities`, {
      method: 'GET',
      signal: AbortSignal.timeout(1400),
    });
    if (!response.ok) return null;
    const xmlText = await response.text();
    const doc = new DOMParser().parseFromString(xmlText, 'application/xml');
    const makeAndModel =
      doc.getElementsByTagNameNS('*', 'MakeAndModel')[0]?.textContent?.trim() ||
      doc.getElementsByTagName('pwg:MakeAndModel')[0]?.textContent?.trim() ||
      doc.getElementsByTagName('MakeAndModel')[0]?.textContent?.trim();
    const hasAdf = /<(?:[a-zA-Z0-9_-]+:)?Adf\b/i.test(xmlText);
    const label = makeAndModel ? `${makeAndModel} (eSCL direct)` : `Scanner réseau (${origin})`;
    return {
      id: `escl:${origin}`,
      label,
      source: 'escl',
      endpoint: origin,
      hasAdf,
    };
  } catch {
    return null;
  }
}

function triggerBlobDownload(filename: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function ScannerModal({
  subCompanyId,
  destinationPath,
  documentTypes,
  onClose,
  onSaved,
}: ScannerModalProps) {
  const [scanners, setScanners] = useState<DetectedScanner[]>([]);
  const [selectedScannerId, setSelectedScannerId] = useState('');
  const [extAvailable, setExtAvailable] = useState(() => isBrowserExtensionDetected());
  const [bridgeAvailable, setBridgeAvailable] = useState(false);
  const [detecting, setDetecting] = useState(true);
  const [discoveringSubnet, setDiscoveringSubnet] = useState(false);
  const [downloadingExt, setDownloadingExt] = useState(false);
  const [showPcBridgePanel, setShowPcBridgePanel] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const [resolution, setResolution] = useState<150 | 300 | 600>(300);
  const [colorMode, setColorMode] = useState<'Color' | 'Gray' | 'Lineart'>('Color');
  const [inputSource, setInputSource] = useState<'Platen' | 'Feeder'>('Platen');

  const [lanHostInput, setLanHostInput] = useState(() => {
    try {
      return localStorage.getItem(SAVED_LAN_HOST_KEY) || '';
    } catch {
      return '';
    }
  });
  const [subnetPrefix, setSubnetPrefix] = useState(() => inferSubnetPrefix(lanHostInput));
  const [diagnosticNote, setDiagnosticNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [acquiredPages, setAcquiredPages] = useState<AcquiredPage[]>([]);
  const [documentTypeId, setDocumentTypeId] = useState(documentTypes[0]?.id || '');
  const [title, setTitle] = useState(`Scan_${new Date().toISOString().slice(0, 10)}`);
  const [notes, setNotes] = useState('Numérisé depuis le scanner installé');

  const supportsWebUsb = typeof navigator !== 'undefined' && 'usb' in navigator;

  useEffect(() => {
    return () => {
      setAcquiredPages((prev) => {
        prev.forEach((p) => {
          if (p.previewUrl) URL.revokeObjectURL(p.previewUrl);
        });
        return prev;
      });
    };
  }, []);

  const detectInstalledScanners = useCallback(async (hostToProbe?: string) => {
    setDetecting(true);
    setError(null);
    setDiagnosticNote(null);

    const found: DetectedScanner[] = [];
    const seenIds = new Set<string>();
    const pushDevice = (d: DetectedScanner) => {
      if (!seenIds.has(d.id)) {
        seenIds.add(d.id);
        found.push(d);
      }
    };

    const trimmedHost = (hostToProbe ?? '').trim();
    if (trimmedHost) {
      try {
        localStorage.setItem(SAVED_LAN_HOST_KEY, trimmedHost);
      } catch {
        // ignore storage errors
      }
    }

    // 1. Browser Extension (Chrome / Edge MV3 — works directly inside browser)
    let isExtUp = isBrowserExtensionDetected();
    if (isExtUp) {
      try {
        const pingRes = await callBrowserExtension<{ ok?: boolean }>('PING', {}, 1500);
        isExtUp = Boolean(pingRes?.ok);
      } catch {
        isExtUp = false;
      }
    }
    setExtAvailable(isExtUp);

    if (isExtUp && trimmedHost) {
      try {
        const probeRes = await callBrowserExtension<{
          ok?: boolean;
          found?: boolean;
          endpoint?: string;
          label?: string;
          hasAdf?: boolean;
          error?: string;
        }>('PROBE_LAN', { host: trimmedHost }, 5000);
        if (probeRes.found && probeRes.endpoint) {
          pushDevice({
            id: `ext-escl:${probeRes.endpoint}`,
            label: probeRes.label || `Scanner HP (${probeRes.endpoint})`,
            source: 'ext-escl',
            endpoint: probeRes.endpoint,
            hasAdf: Boolean(probeRes.hasAdf),
          });
        } else if (probeRes.error) {
          setError(probeRes.error);
        }
      } catch {
        // continue checking other channels
      }
    }

    // 2. Local PC Bridge (http://127.0.0.1:8787)
    let isBridgeUp = false;
    try {
      const healthRes = await fetch(`${LOCAL_BRIDGE_URL}/health`, {
        method: 'GET',
        signal: AbortSignal.timeout(1200),
      });
      if (healthRes.ok) {
        isBridgeUp = true;
        const devRes = await fetch(`${LOCAL_BRIDGE_URL}/devices`, {
          method: 'GET',
          signal: AbortSignal.timeout(4000),
        });
        if (devRes.ok) {
          const data = (await devRes.json()) as {
            devices?: Array<{ id: string; label: string; source: string }>;
          };
          for (const d of data.devices || []) {
            pushDevice({
              id: `bridge:${d.source}:${d.id}`,
              label: d.label,
              source: d.source === 'sane' ? 'bridge-sane' : 'bridge-wia',
              endpoint: d.id,
            });
          }
        }

        if (trimmedHost) {
          const probeRes = await fetch(
            `${LOCAL_BRIDGE_URL}/escl-probe?host=${encodeURIComponent(trimmedHost)}`,
            { method: 'GET', signal: AbortSignal.timeout(5000) }
          );
          if (probeRes.ok) {
            const probeData = (await probeRes.json()) as {
              found?: boolean;
              endpoint?: string;
              label?: string;
            };
            if (probeData.found && probeData.endpoint) {
              pushDevice({
                id: `bridge-escl:${probeData.endpoint}`,
                label: probeData.label || `Scanner HP (${probeData.endpoint})`,
                source: 'bridge-escl',
                endpoint: probeData.endpoint,
              });
            }
          }
        }
      }
    } catch {
      isBridgeUp = false;
    }
    setBridgeAvailable(isBridgeUp);

    // 3. Direct browser eSCL probe (works when app runs on HTTP intranet or scanner allows CORS)
    const directCandidates = [...DEFAULT_LOCAL_ESCL_ORIGINS, ...buildDirectEsclCandidates(trimmedHost)];
    const directResults = await Promise.all(directCandidates.map((origin) => probeDirectEsclOrigin(origin)));
    for (const item of directResults) {
      if (item) pushDevice(item);
    }

    // 4. Server SANE scanners
    try {
      const serverRes = await api.getScannerDevices();
      for (const d of serverRes.devices) {
        pushDevice({ id: d.id, label: `${d.label} (Serveur SANE)`, source: 'sane' });
      }
    } catch {
      // ignore if SANE unavailable
    }

    // 5. Previously paired WebUSB devices
    if (typeof navigator !== 'undefined' && 'usb' in navigator) {
      try {
        const usbDevices = await (navigator as any).usb.getDevices();
        for (const dev of usbDevices) {
          const devName =
            [dev.manufacturerName, dev.productName].filter(Boolean).join(' ').trim() ||
            `Scanner USB (${dev.vendorId?.toString(16)}:${dev.productId?.toString(16)})`;
          pushDevice({
            id: `usb:${dev.vendorId}:${dev.productId}:${dev.serialNumber || '0'}`,
            label: `${devName} (USB)`,
            source: 'usb',
            usbDevice: dev,
          });
        }
      } catch {
        // ignore
      }
    }

    setScanners(found);
    if (found.length > 0) {
      setSelectedScannerId((prev) => (prev && found.some((d) => d.id === prev) ? prev : found[0].id));
    } else {
      setSelectedScannerId('');
      if (isExtUp) {
        setDiagnosticNote(
          trimmedHost
            ? `Aucun scanner HP n’a répondu à l’adresse "${trimmedHost}". Vérifiez l’IP ou lancez la recherche automatique sur le sous-réseau.`
            : 'Extension prête : saisissez l’IP de votre scanner HP (ex : 192.168.1.50) ou cliquez sur « Découvrir sur le réseau ».'
        );
      } else if (!isBridgeUp) {
        setDiagnosticNote(
          'Les navigateurs bloquent l’accès direct aux imprimantes locales (CORS / HTTPS). Ajoutez l’extension Chrome/Edge ci-dessous pour scanner directement depuis votre navigateur.'
        );
      } else {
        setDiagnosticNote(
          trimmedHost
            ? `Aucun scanner trouvé via Windows ni à l’adresse "${trimmedHost}".`
            : 'Passerelle PC active : saisissez l’IP de votre scanner réseau HP ci-dessous (ex : 192.168.1.50).'
        );
      }
    }
    setDetecting(false);
  }, []);

  useEffect(() => {
    void detectInstalledScanners(lanHostInput);
    const onExtReady = () => {
      void detectInstalledScanners(lanHostInput);
    };
    window.addEventListener('ged-scanner-ext-ready', onExtReady);
    return () => window.removeEventListener('ged-scanner-ext-ready', onExtReady);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleSearchLanScanner = () => {
    const trimmed = lanHostInput.trim();
    if (!trimmed) {
      setError('Veuillez saisir l’adresse IP ou le nom réseau de votre scanner HP (ex : 192.168.1.50).');
      return;
    }
    if (!/^[a-zA-Z0-9.:/\-_]+$/.test(trimmed)) {
      setError('Adresse réseau invalide. Exemple attendu : 192.168.1.50 ou HP-LaserJet.local.');
      return;
    }
    setSubnetPrefix(inferSubnetPrefix(trimmed));
    void detectInstalledScanners(trimmed);
  };

  const handleAutoDiscoverSubnet = async () => {
    if (!extAvailable) {
      setError('Installez et activez l’extension navigateur ci-dessous pour détecter automatiquement votre scanner HP sur le réseau.');
      return;
    }
    setDiscoveringSubnet(true);
    setError(null);
    setDiagnosticNote(null);
    try {
      const prefixesToCheck = Array.from(new Set([subnetPrefix.trim() || '192.168.1', '192.168.1', '192.168.0']));
      const discovered: DetectedScanner[] = [];
      for (const prefix of prefixesToCheck) {
        const res = await callBrowserExtension<{
          ok?: boolean;
          devices?: Array<{ endpoint: string; label: string; hasAdf?: boolean }>;
          error?: string;
        }>('DISCOVER_SUBNET', { subnetPrefix: prefix }, 25000);
        if (res.ok && res.devices && res.devices.length > 0) {
          for (const d of res.devices) {
            discovered.push({
              id: `ext-escl:${d.endpoint}`,
              label: d.label,
              source: 'ext-escl',
              endpoint: d.endpoint,
              hasAdf: Boolean(d.hasAdf),
            });
          }
          break;
        }
      }

      if (discovered.length > 0) {
        setScanners((prev) => {
          const map = new Map(prev.map((item) => [item.id, item]));
          for (const d of discovered) map.set(d.id, d);
          return Array.from(map.values());
        });
        setSelectedScannerId(discovered[0].id);
        const firstHost = new URL(discovered[0].endpoint!).hostname;
        setLanHostInput(firstHost);
        try {
          localStorage.setItem(SAVED_LAN_HOST_KEY, firstHost);
        } catch {
          // ignore
        }
        setDiagnosticNote(null);
      } else {
        setDiagnosticNote(
          `Aucun scanner HP AirScan/eSCL détecté sur ${prefixesToCheck.join('.x / ')}.x. Vérifiez que le scanner est allumé et sur le même réseau Wi-Fi/Ethernet, ou saisissez son adresse IP.`
        );
      }
    } catch (err: any) {
      setError(err?.message || 'Erreur lors de la recherche réseau.');
    } finally {
      setDiscoveringSubnet(false);
    }
  };

  const handleDownloadExtension = async () => {
    setDownloadingExt(true);
    setError(null);
    try {
      const { blob } = await api.downloadScannerExtension();
      triggerBlobDownload('GED-Scanner-Extension.zip', blob);
    } catch (err: any) {
      setError(err?.message || 'Impossible de télécharger l’extension navigateur.');
    } finally {
      setDownloadingExt(false);
    }
  };

  const handleRequestUsbScanner = async () => {
    if (!supportsWebUsb) {
      setError('La détection USB directe (WebUSB) n’est pas prise en charge par ce navigateur.');
      return;
    }
    setError(null);
    try {
      const dev = await (navigator as any).usb.requestDevice({
        filters: [{ classCode: 6 }, { classCode: 7 }],
      });
      if (!dev) return;
      const devName =
        [dev.manufacturerName, dev.productName].filter(Boolean).join(' ').trim() ||
        `Scanner USB (${dev.vendorId?.toString(16)}:${dev.productId?.toString(16)})`;
      const usbScanner: DetectedScanner = {
        id: `usb:${dev.vendorId}:${dev.productId}:${dev.serialNumber || '0'}`,
        label: `${devName} (USB)`,
        source: 'usb',
        usbDevice: dev,
      };
      setScanners((prev) => (prev.some((p) => p.id === usbScanner.id) ? prev : [...prev, usbScanner]));
      setSelectedScannerId(usbScanner.id);
      setDiagnosticNote(null);
    } catch (err: any) {
      if (err?.name !== 'NotFoundError') {
        setError('Impossible d’ouvrir le sélecteur de scanner USB.');
      }
    }
  };

  const appendAcquiredBlob = (blob: Blob, pageNumber: number) => {
    const isPdf = blob.type === 'application/pdf';
    const ext = isPdf ? 'pdf' : blob.type === 'image/jpeg' ? 'jpg' : 'png';
    const filename = `scan_page_${pageNumber}_${Date.now()}.${ext}`;
    const file = new File([blob], filename, { type: blob.type || 'image/png' });
    const previewUrl = isPdf ? null : URL.createObjectURL(file);
    setAcquiredPages((prev) => [
      ...prev,
      {
        id: `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
        file,
        previewUrl,
        isPdf,
      },
    ]);
  };

  const handleAcquireFromScanner = async () => {
    const selected = scanners.find((s) => s.id === selectedScannerId);
    if (!selected) {
      setError('Aucun scanner sélectionné. Connectez votre scanner HP puis cliquez sur Actualiser.');
      return;
    }

    setScanning(true);
    setError(null);

    try {
      if (selected.source === 'ext-escl' && selected.endpoint) {
        const res = await callBrowserExtension<{
          ok?: boolean;
          pages?: Array<{ mimeType: string; dataBase64: string }>;
          error?: string;
        }>(
          'SCAN_ESCL',
          {
            endpoint: selected.endpoint,
            resolution,
            colorMode,
            inputSource: selected.hasAdf ? inputSource : 'Platen',
          },
          65000
        );
        if (!res.ok || !res.pages || res.pages.length === 0) {
          throw new Error(res.error || 'Le scanner HP n’a renvoyé aucune page.');
        }
        res.pages.forEach((p, idx) => {
          appendAcquiredBlob(
            base64ToBlob(p.dataBase64, p.mimeType || 'image/jpeg'),
            acquiredPages.length + idx + 1
          );
        });
      } else if (selected.source === 'bridge-wia' || selected.source === 'bridge-sane') {
        const res = await fetch(`${LOCAL_BRIDGE_URL}/scan`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            deviceId: selected.endpoint,
            resolution,
            colorMode,
          }),
          signal: AbortSignal.timeout(60000),
        });
        const data = (await res.json()) as { mimeType?: string; dataBase64?: string; error?: string };
        if (!res.ok || !data.dataBase64) {
          throw new Error(data.error || 'Le scanner n’a renvoyé aucune image.');
        }
        appendAcquiredBlob(
          base64ToBlob(data.dataBase64, data.mimeType || 'image/png'),
          acquiredPages.length + 1
        );
      } else if (selected.source === 'bridge-escl' && selected.endpoint) {
        const res = await fetch(`${LOCAL_BRIDGE_URL}/escl-scan`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            endpoint: selected.endpoint,
            resolution,
            colorMode,
          }),
          signal: AbortSignal.timeout(60000),
        });
        const data = (await res.json()) as { mimeType?: string; dataBase64?: string; error?: string };
        if (!res.ok || !data.dataBase64) {
          throw new Error(data.error || 'Échec de numérisation via le scanner réseau HP.');
        }
        appendAcquiredBlob(
          base64ToBlob(data.dataBase64, data.mimeType || 'image/jpeg'),
          acquiredPages.length + 1
        );
      } else if (selected.source === 'sane') {
        const result = await api.scanFromDevice({
          deviceId: selected.id,
          resolution,
          colorMode,
        });
        appendAcquiredBlob(
          base64ToBlob(result.dataBase64, result.mimeType || 'image/png'),
          acquiredPages.length + 1
        );
      } else if (selected.source === 'escl' && selected.endpoint) {
        const esclColor =
          colorMode === 'Color' ? 'RGB24' : colorMode === 'Gray' ? 'Grayscale8' : 'BlackAndWhite1';
        const scanSettingsXml = `<?xml version="1.0" encoding="UTF-8"?>
<scan:ScanSettings xmlns:scan="http://schemas.hp.com/imaging/escl/2011/05/03" xmlns:pwg="http://www.pwg.org/schemas/2010/12/pwg">
  <pwg:Version>2.0</pwg:Version>
  <scan:Intent>Document</scan:Intent>
  <pwg:DocumentFormat>image/jpeg</pwg:DocumentFormat>
  <scan:ColorMode>${esclColor}</scan:ColorMode>
  <scan:XResolution>${resolution}</scan:XResolution>
  <scan:YResolution>${resolution}</scan:YResolution>
</scan:ScanSettings>`;

        const jobRes = await fetch(`${selected.endpoint}/eSCL/ScanJobs`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/xml' },
          body: scanSettingsXml,
          signal: AbortSignal.timeout(15000),
        });
        if (!jobRes.ok) {
          throw new Error('Le scanner eSCL a refusé la commande de numérisation.');
        }

        const locationHeader = jobRes.headers.get('Location');
        if (!locationHeader) {
          throw new Error('Réponse incomplète du scanner (en-tête Location manquant).');
        }
        const resolvedJobUrl = new URL(locationHeader, selected.endpoint);
        const expectedOrigin = new URL(selected.endpoint).origin;
        if (resolvedJobUrl.origin !== expectedOrigin) {
          throw new Error('Origine de tâche eSCL non autorisée.');
        }

        const docRes = await fetch(`${resolvedJobUrl.toString().replace(/\/$/, '')}/NextDocument`, {
          method: 'GET',
          signal: AbortSignal.timeout(45000),
        });
        if (!docRes.ok) {
          throw new Error('Impossible de récupérer la page numérisée depuis le scanner.');
        }
        const docBlob = await docRes.blob();
        appendAcquiredBlob(docBlob, acquiredPages.length + 1);
      } else if (selected.source === 'usb' && selected.usbDevice) {
        try {
          if (!selected.usbDevice.opened) {
            await selected.usbDevice.open();
          }
          setError(
            `Périphérique USB "${selected.label}" ouvert. Utilisez l’extension navigateur (réseau HP) ou le connecteur Windows WIA ci-dessous pour transférer l’image.`
          );
        } catch {
          setError(
            'Ce périphérique USB est géré par le pilote système. Utilisez le connecteur Windows (.bat) ou l’adresse réseau HP.'
          );
        }
      }
    } catch (err: any) {
      setError(err?.message || 'Erreur lors de la communication avec le scanner.');
    } finally {
      setScanning(false);
    }
  };

  const handleRemovePage = (pageId: string) => {
    setAcquiredPages((prev) => {
      const target = prev.find((p) => p.id === pageId);
      if (target?.previewUrl) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((p) => p.id !== pageId);
    });
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (acquiredPages.length === 0) {
      setError('Veuillez d’abord lancer une numérisation depuis le scanner.');
      return;
    }
    if (!documentTypeId) {
      setError('Veuillez choisir une catégorie de document.');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      await api.uploadDocuments({
        subCompanyId,
        documentTypeId,
        uploadSource: 'scan',
        title: title.trim() || undefined,
        tags: 'scanner, physique',
        notes: notes.trim() || undefined,
        files: acquiredPages.map((p) => p.file),
      });
      onSaved();
    } catch (err: any) {
      setError(err?.message || 'Erreur lors de l’enregistrement du document numérisé.');
    } finally {
      setSubmitting(false);
    }
  };

  const selectedScanner = scanners.find((s) => s.id === selectedScannerId);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-zinc-950/65"
      role="dialog"
      aria-modal="true"
      aria-label="Ouvrir le scanner"
    >
      <div className="w-full max-w-2xl max-h-[92vh] rounded-lg bg-white dark:bg-[#161920] border border-zinc-300 dark:border-zinc-700 shadow-lg overflow-hidden flex flex-col">
        {/* Header */}
        <div className="px-6 py-4 border-b border-zinc-300 dark:border-zinc-700 flex items-center justify-between shrink-0">
          <div>
            <h2 className="font-display text-base font-bold text-zinc-950 dark:text-zinc-50">
              Scanner un document
            </h2>
            <p className="text-xs text-zinc-600 dark:text-zinc-400 mt-0.5">Destination : {destinationPath}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fermer"
            className="p-1.5 rounded-md text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <form onSubmit={handleSubmit} className="p-6 space-y-5 overflow-y-auto">
          {error && (
            <div
              role="alert"
              className="p-3 rounded-lg border border-red-300 dark:border-red-900 bg-red-50 dark:bg-red-950/50 text-xs font-semibold text-red-800 dark:text-red-200 flex items-start gap-2"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {/* Scanner hardware & browser direct connection card */}
          <div className="p-4 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-950/60 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-md bg-brand-soft text-brand flex items-center justify-center shrink-0">
                  <Printer className="w-5 h-5" />
                </div>
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="text-sm font-bold text-zinc-950 dark:text-zinc-50">
                      Scanner HP / Réseau local
                    </p>
                    <span
                      className={`px-2 py-0.5 rounded text-[11px] font-semibold border ${
                        extAvailable || bridgeAvailable || scanners.length > 0
                          ? 'border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300'
                          : 'border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300'
                      }`}
                    >
                      {extAvailable
                        ? 'Connecteur navigateur actif'
                        : bridgeAvailable
                          ? 'Passerelle PC active'
                          : scanners.length > 0
                            ? 'Scanner prêt'
                            : 'Connecteur requis'}
                    </span>
                  </div>
                  <p className="text-xs text-zinc-600 dark:text-zinc-400">
                    Numérisation directe depuis votre navigateur sur le scanner HP de votre réseau
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2">
                {supportsWebUsb && (
                  <button
                    type="button"
                    onClick={handleRequestUsbScanner}
                    disabled={detecting || scanning}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-800 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 disabled:opacity-50 cursor-pointer"
                  >
                    <Usb className="w-3.5 h-3.5" />
                    <span>USB</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void detectInstalledScanners(lanHostInput)}
                  disabled={detecting || scanning || discoveringSubnet}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-800 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 disabled:opacity-50 cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${detecting ? 'animate-spin' : ''}`} />
                  <span>Actualiser</span>
                </button>
              </div>
            </div>

            {/* HP / Network scanner IP input + auto-discover */}
            <div className="flex flex-col sm:flex-row sm:items-end gap-2">
              <div className="flex-1 space-y-1">
                <label
                  htmlFor="scanner-lan-host"
                  className="block text-xs font-semibold text-zinc-800 dark:text-zinc-200"
                >
                  Adresse IP ou nom réseau du scanner HP
                </label>
                <div className="relative">
                  <Wifi className="w-4 h-4 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="scanner-lan-host"
                    type="text"
                    value={lanHostInput}
                    onChange={(e) => setLanHostInput(e.target.value)}
                    placeholder="Ex : 192.168.1.50 ou HP-LaserJet.local"
                    className="w-full pl-9 pr-3 py-2 rounded-md border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-xs font-medium text-zinc-900 dark:text-zinc-100"
                  />
                </div>
              </div>
              <button
                type="button"
                onClick={handleSearchLanScanner}
                disabled={detecting || scanning || discoveringSubnet}
                className="px-3.5 py-2 rounded-md text-xs font-semibold border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100 hover:bg-zinc-100 dark:hover:bg-zinc-800 disabled:opacity-50 cursor-pointer whitespace-nowrap"
              >
                Connecter IP
              </button>
              {extAvailable && (
                <button
                  type="button"
                  onClick={() => void handleAutoDiscoverSubnet()}
                  disabled={detecting || scanning || discoveringSubnet}
                  className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-md text-xs font-semibold text-white bg-brand hover:opacity-90 disabled:opacity-50 cursor-pointer whitespace-nowrap"
                >
                  {discoveringSubnet ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>Recherche LAN...</span>
                    </>
                  ) : (
                    <>
                      <Radar className="w-3.5 h-3.5" />
                      <span>Découvrir sur le réseau</span>
                    </>
                  )}
                </button>
              )}
            </div>

            {/* Detected scanner dropdown */}
            <div className="space-y-1.5">
              <label
                htmlFor="scanner-device-select"
                className="block text-xs font-semibold text-zinc-800 dark:text-zinc-200"
              >
                Scanner sélectionné
              </label>
              <select
                id="scanner-device-select"
                value={selectedScannerId}
                onChange={(e) => setSelectedScannerId(e.target.value)}
                disabled={detecting || scanning || scanners.length === 0}
                className="w-full px-3.5 py-2 rounded-md border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-sm font-medium text-zinc-900 dark:text-zinc-100 disabled:opacity-60"
              >
                {detecting ? (
                  <option value="">Recherche des scanners...</option>
                ) : scanners.length === 0 ? (
                  <option value="">Aucun scanner actif détecté</option>
                ) : (
                  scanners.map((device) => (
                    <option key={device.id} value={device.id}>
                      {device.label}
                    </option>
                  ))
                )}
              </select>
            </div>

            {diagnosticNote && !detecting && scanners.length === 0 && (
              <div className="p-3 rounded-md border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 text-xs text-amber-900 dark:text-amber-200">
                {diagnosticNote}
              </div>
            )}

            {/* Direct Browser Extension Setup Card (shown when extension is not installed yet) */}
            {!extAvailable && (
              <div className="p-4 rounded-md border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 space-y-3">
                <div className="flex items-start gap-2.5">
                  <Globe className="w-4 h-4 text-brand shrink-0 mt-0.5" />
                  <div className="space-y-1">
                    <p className="text-xs font-bold text-zinc-900 dark:text-zinc-100">
                      Scanner directement depuis le navigateur (Chrome / Edge — 1 seule fois)
                    </p>
                    <p className="text-xs text-zinc-600 dark:text-zinc-400 leading-relaxed">
                      Ajoutez le connecteur navigateur pour contourner le blocage réseau du navigateur et scanner directement votre imprimante HP sans lancer de fenêtre externe :
                    </p>
                  </div>
                </div>

                <ol className="text-xs text-zinc-700 dark:text-zinc-300 space-y-1 list-decimal list-inside pl-1">
                  <li>
                    Téléchargez et décompressez <span className="font-semibold">GED-Scanner-Extension.zip</span>.
                  </li>
                  <li>
                    Dans Chrome ou Edge, ouvrez <span className="font-mono font-semibold">chrome://extensions</span> (ou{' '}
                    <span className="font-mono font-semibold">edge://extensions</span>) et activez le{' '}
                    <span className="font-semibold">Mode développeur</span>.
                  </li>
                  <li>
                    Cliquez sur <span className="font-semibold">Charger l’extension non empaquetée</span> sur le dossier décompressé, puis actualisez cette page.
                  </li>
                </ol>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => void handleDownloadExtension()}
                    disabled={downloadingExt}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md text-xs font-semibold text-white bg-brand hover:opacity-90 disabled:opacity-50 cursor-pointer"
                  >
                    {downloadingExt ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Download className="w-3.5 h-3.5" />
                    )}
                    <span>Télécharger l’extension Chrome / Edge (.zip)</span>
                  </button>

                  {!bridgeAvailable && (
                    <button
                      type="button"
                      onClick={() => setShowPcBridgePanel((v) => !v)}
                      className="text-xs font-semibold text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 underline cursor-pointer"
                    >
                      {showPcBridgePanel
                        ? 'Masquer la passerelle Windows / Mac'
                        : 'Alternative : passerelle Windows WIA (.bat)'}
                    </button>
                  )}
                </div>

                {showPcBridgePanel && !bridgeAvailable && (
                  <div className="pt-2 border-t border-zinc-200 dark:border-zinc-800 flex flex-wrap items-center gap-2">
                    <span className="text-[11px] text-zinc-500 dark:text-zinc-400 w-full">
                      Utile uniquement si votre scanner HP est ancien (USB ou pilote Windows WIA sans AirScan/eSCL) :
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        triggerBlobDownload(
                          WINDOWS_SCANNER_BRIDGE_FILENAME,
                          new Blob([buildWindowsScannerBridgeScript()], { type: 'text/plain;charset=utf-8' })
                        )
                      }
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold border border-zinc-300 dark:border-zinc-700 text-zinc-800 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>Connecteur Windows (.bat)</span>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        triggerBlobDownload(
                          UNIX_SCANNER_BRIDGE_FILENAME,
                          new Blob([buildUnixScannerBridgeScript()], { type: 'text/plain;charset=utf-8' })
                        )
                      }
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold border border-zinc-300 dark:border-zinc-700 text-zinc-800 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>Mac / Linux (.py)</span>
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* Scan parameters + Trigger button */}
            <div
              className={`grid grid-cols-1 gap-3 items-end pt-1 ${
                selectedScanner?.hasAdf ? 'sm:grid-cols-4' : 'sm:grid-cols-3'
              }`}
            >
              {selectedScanner?.hasAdf && (
                <div className="space-y-1">
                  <label
                    htmlFor="scanner-input-source"
                    className="block text-xs font-semibold text-zinc-800 dark:text-zinc-200"
                  >
                    Source
                  </label>
                  <select
                    id="scanner-input-source"
                    value={inputSource}
                    onChange={(e) => setInputSource(e.target.value as 'Platen' | 'Feeder')}
                    disabled={scanning}
                    className="w-full px-3 py-2 rounded-md border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-xs font-medium text-zinc-900 dark:text-zinc-100"
                  >
                    <option value="Platen">Vitre (1 page)</option>
                    <option value="Feeder">Chargeur ADF (multi-pages)</option>
                  </select>
                </div>
              )}

              <div className="space-y-1">
                <label
                  htmlFor="scanner-resolution"
                  className="block text-xs font-semibold text-zinc-800 dark:text-zinc-200"
                >
                  Résolution
                </label>
                <select
                  id="scanner-resolution"
                  value={resolution}
                  onChange={(e) => setResolution(Number(e.target.value) as 150 | 300 | 600)}
                  disabled={scanning}
                  className="w-full px-3 py-2 rounded-md border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-xs font-medium text-zinc-900 dark:text-zinc-100"
                >
                  <option value={150}>150 DPI (Rapide)</option>
                  <option value={300}>300 DPI (Standard)</option>
                  <option value={600}>600 DPI (Haute qualité)</option>
                </select>
              </div>

              <div className="space-y-1">
                <label
                  htmlFor="scanner-color-mode"
                  className="block text-xs font-semibold text-zinc-800 dark:text-zinc-200"
                >
                  Mode couleur
                </label>
                <select
                  id="scanner-color-mode"
                  value={colorMode}
                  onChange={(e) => setColorMode(e.target.value as 'Color' | 'Gray' | 'Lineart')}
                  disabled={scanning}
                  className="w-full px-3 py-2 rounded-md border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-xs font-medium text-zinc-900 dark:text-zinc-100"
                >
                  <option value="Color">Couleur</option>
                  <option value="Gray">Niveaux de gris</option>
                  <option value="Lineart">Noir et blanc</option>
                </select>
              </div>

              <button
                type="button"
                onClick={() => void handleAcquireFromScanner()}
                disabled={detecting || scanning || discoveringSubnet || !selectedScannerId}
                className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-md text-xs font-semibold text-white bg-brand hover:opacity-90 disabled:opacity-50 cursor-pointer"
              >
                {scanning ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Numérisation...</span>
                  </>
                ) : (
                  <>
                    <Printer className="w-4 h-4" />
                    <span>
                      {acquiredPages.length > 0 ? 'Ajouter une page' : 'Lancer la numérisation'}
                    </span>
                  </>
                )}
              </button>
            </div>
          </div>

          {/* Acquired pages preview */}
          {acquiredPages.length > 0 && (
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-emerald-700 dark:text-emerald-400 inline-flex items-center gap-1.5">
                  <Check className="w-4 h-4" />
                  {acquiredPages.length} page{acquiredPages.length > 1 ? 's' : ''} numérisée
                  {acquiredPages.length > 1 ? 's' : ''}
                </span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                {acquiredPages.map((page, idx) => (
                  <div
                    key={page.id}
                    className="relative rounded-md border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-950 overflow-hidden"
                  >
                    {page.previewUrl ? (
                      <img
                        src={page.previewUrl}
                        alt={`Page numérisée ${idx + 1}`}
                        className="w-full h-28 object-cover"
                      />
                    ) : (
                      <div className="w-full h-28 flex flex-col items-center justify-center gap-1 text-zinc-600 dark:text-zinc-400">
                        <FileText className="w-6 h-6" />
                        <span className="text-[11px] font-semibold">PDF numérisé</span>
                      </div>
                    )}
                    <div className="px-2 py-1.5 flex items-center justify-between border-t border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900">
                      <span className="text-[11px] font-semibold text-zinc-700 dark:text-zinc-300">
                        Page {idx + 1}
                      </span>
                      <button
                        type="button"
                        onClick={() => handleRemovePage(page.id)}
                        aria-label={`Supprimer la page ${idx + 1}`}
                        className="p-1 rounded text-zinc-500 hover:text-red-600 dark:hover:text-red-400 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Document classification & metadata */}
          <div className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <label className="block text-xs font-semibold text-zinc-800 dark:text-zinc-200">
                  Titre du document *
                </label>
                <input
                  type="text"
                  required
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  className="w-full px-3.5 py-2 rounded-md border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-sm font-medium text-zinc-900 dark:text-zinc-100"
                />
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-semibold text-zinc-800 dark:text-zinc-200">
                  Catégorie *
                </label>
                <select
                  value={documentTypeId}
                  onChange={(e) => setDocumentTypeId(e.target.value)}
                  className="w-full px-3.5 py-2 rounded-md border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-sm font-medium text-zinc-900 dark:text-zinc-100"
                >
                  {documentTypes.map((dt) => (
                    <option key={dt.id} value={dt.id}>
                      {dt.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-semibold text-zinc-800 dark:text-zinc-200">
                Notes (optionnel)
              </label>
              <textarea
                rows={2}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                className="w-full px-3.5 py-2 rounded-md border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-sm font-medium text-zinc-900 dark:text-zinc-100"
              />
            </div>
          </div>

          <div className="pt-2 flex items-center justify-end gap-2.5">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-md text-xs font-semibold border border-zinc-300 dark:border-zinc-700 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
            >
              Annuler
            </button>
            <button
              type="submit"
              disabled={submitting || acquiredPages.length === 0}
              className="inline-flex items-center gap-2 px-5 py-2 rounded-md text-xs font-semibold text-white bg-brand disabled:opacity-50 cursor-pointer"
            >
              <Printer className="w-4 h-4" />
              <span>{submitting ? 'Enregistrement...' : 'Enregistrer la numérisation'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
