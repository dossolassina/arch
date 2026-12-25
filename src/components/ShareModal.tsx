import { useEffect, useState } from 'react';
import { Check, Copy, Link2, Share2, Trash2, X } from 'lucide-react';
import type { DocumentRecord, ShareLinkRecord, UserProfile } from '../types/ged.ts';
import { api } from '../lib/api.ts';
import { formatDateTimeFr } from '../lib/format.ts';
import { hasSubPermission } from '../lib/permissions.ts';

interface ShareModalProps {
  doc: DocumentRecord;
  user?: UserProfile;
  onClose: () => void;
  onToast: (type: 'success' | 'error' | 'info', message: string) => void;
}

export function ShareModal({ doc, user, onClose, onToast }: ShareModalProps) {
  const canCreateShare = !user || hasSubPermission(user, 'share', 'shareCreate');
  const canRevokeShare = !user || hasSubPermission(user, 'share', 'shareRevoke');
  const [links, setLinks] = useState<ShareLinkRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [expiryHours, setExpiryHours] = useState<string>('168'); // 7 days default
  const [creating, setCreating] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const loadLinks = () => {
    setLoading(true);
    api
      .getDocumentShares(doc.id)
      .then((res) => setLinks(res.links))
      .catch((err: any) => onToast('error', err?.message || 'Erreur de chargement des liens.'))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    loadLinks();
  }, [doc.id]);

  const buildUrl = (token: string) => `${window.location.origin}/share/${token}`;

  const handleCreate = async () => {
    setCreating(true);
    try {
      const hours = expiryHours === 'never' ? null : Number(expiryHours);
      const res = await api.createShareLink(doc.id, hours);
      setLinks((prev) => [res.link, ...prev]);
      onToast('success', 'Lien de partage généré.');
    } catch (err: any) {
      onToast('error', err?.message || 'Impossible de générer le lien.');
    } finally {
      setCreating(false);
    }
  };

  const handleCopy = async (link: ShareLinkRecord) => {
    const url = buildUrl(link.token);
    try {
      await navigator.clipboard.writeText(url);
      setCopiedId(link.id);
      setTimeout(() => setCopiedId(null), 2000);
      onToast('success', 'Lien copié dans le presse-papiers.');
    } catch {
      onToast('error', 'Copie automatique impossible sur ce navigateur.');
    }
  };

  const handleNativeShare = async (link: ShareLinkRecord) => {
    const url = buildUrl(link.token);
    if (navigator.share) {
      try {
        await navigator.share({ title: doc.title, text: `Document partagé : ${doc.title}`, url });
      } catch {
        // user cancelled
      }
    } else {
      handleCopy(link);
    }
  };

  const handleRevoke = async (shareId: string) => {
    try {
      await api.revokeShareLink(shareId);
      setLinks((prev) => prev.filter((l) => l.id !== shareId));
      onToast('info', 'Lien de partage révoqué.');
    } catch (err: any) {
      onToast('error', err?.message || 'Erreur lors de la révocation.');
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-zinc-950/65"
      role="dialog"
      aria-modal="true"
      aria-label="Partager le document"
    >
      <div className="w-full max-w-lg rounded-lg bg-white dark:bg-[#161920] border border-zinc-300 dark:border-zinc-700 shadow-lg overflow-hidden">
        <div className="px-6 py-4 border-b border-zinc-300 dark:border-zinc-700 flex items-center justify-between">
          <div className="min-w-0">
            <h2 className="font-display text-base font-bold text-zinc-950 dark:text-zinc-50">
              Partager le document
            </h2>
            <p className="text-xs text-zinc-600 dark:text-zinc-400 truncate mt-0.5">{doc.title}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-md text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-6 space-y-5">
          {canCreateShare && (
            <div className="flex flex-col sm:flex-row items-stretch sm:items-end gap-3">
              <div className="flex-1 space-y-1">
                <label className="text-xs font-medium text-slate-600 dark:text-slate-400">
                  Durée de validité du lien
                </label>
                <select
                  value={expiryHours}
                  onChange={(e) => setExpiryHours(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100"
                >
                  <option value="24">24 heures</option>
                  <option value="168">7 jours</option>
                  <option value="720">30 jours</option>
                  <option value="never">Sans expiration</option>
                </select>
              </div>
              <button
                type="button"
                disabled={creating}
                onClick={handleCreate}
                className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg text-sm font-semibold text-white bg-brand disabled:opacity-60 cursor-pointer whitespace-nowrap"
              >
                <Link2 className="w-4 h-4" />
                <span>{creating ? 'Création...' : 'Générer un lien'}</span>
              </button>
            </div>
          )}

          <div className="space-y-2">
            <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">Liens actifs</p>
            {loading ? (
              <p className="text-xs text-slate-500 py-4">Chargement...</p>
            ) : links.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400 py-4 text-center border border-dashed border-slate-200 dark:border-slate-800 rounded-lg">
                Aucun lien de partage actif pour ce document.
              </p>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg max-h-56 overflow-y-auto">
                {links.map((link) => {
                  const url = buildUrl(link.token);
                  return (
                    <div key={link.id} className="p-3 space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-mono-tabular text-slate-700 dark:text-slate-300 truncate">
                          {url}
                        </span>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => handleCopy(link)}
                            title="Copier le lien"
                            className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                          >
                            {copiedId === link.id ? (
                              <Check className="w-3.5 h-3.5 text-emerald-600" />
                            ) : (
                              <Copy className="w-3.5 h-3.5" />
                            )}
                          </button>
                          {'share' in navigator && (
                            <button
                              type="button"
                              onClick={() => handleNativeShare(link)}
                              title="Partage natif"
                              className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                            >
                              <Share2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                          {canRevokeShare && (
                            <button
                              type="button"
                              onClick={() => handleRevoke(link.id)}
                              title="Révoquer ce lien"
                              className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-red-600 dark:text-red-400 hover:text-red-700 hover:border-red-200 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </div>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        {link.expiresAt
                          ? `Expire le ${formatDateTimeFr(link.expiresAt)}`
                          : 'Lien permanent'}{' '}
                        · Créé par {link.createdByName}
                      </p>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
