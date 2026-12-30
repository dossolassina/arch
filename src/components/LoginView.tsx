import { useState, type FormEvent } from 'react';
import { Eye, EyeOff, Lock, User } from 'lucide-react';
import type { BrandSettings } from '../types/ged.ts';
import { formatFooterLegalText } from '../lib/format.ts';
import { BrandMark } from './BrandMark.tsx';

interface LoginViewProps {
  brand: BrandSettings;
  onLogin: (username: string, password: string) => Promise<void>;
}

export function LoginView({ brand, onLogin }: LoginViewProps) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await onLogin(username.trim(), password);
    } catch (err: any) {
      setError(err?.message || 'Connexion impossible.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#F2F3F5] dark:bg-[#101216] text-zinc-950 dark:text-zinc-50">
      {/* Clean institutional top bar */}
      <header className="h-16 px-6 bg-white dark:bg-[#161920] border-b border-zinc-300 dark:border-zinc-800 flex items-center justify-between">
        <BrandMark brand={brand} size="md" />
        <span className="text-[13px] font-medium text-zinc-700 dark:text-zinc-300 hidden sm:inline">
          {brand.portalSubtitle}
        </span>
      </header>

      {/* Centered authoritative sign-in sheet */}
      <main className="flex-1 flex items-center justify-center p-4 sm:p-8">
        <div className="w-full max-w-[440px] bg-white dark:bg-[#161920] border border-zinc-300 dark:border-zinc-700 rounded-lg shadow-xs overflow-hidden">
          <div className="h-1.5 w-full" style={{ backgroundColor: brand.primaryColor }} />

          <div className="p-7 sm:p-8 space-y-6">
            <div className="space-y-2">
              <h1 className="font-display text-2xl font-bold tracking-tight text-zinc-950 dark:text-zinc-50">
                Connexion
              </h1>
              <p className="text-sm text-zinc-700 dark:text-zinc-300 leading-relaxed">
                {brand.welcomeMessage}
              </p>
            </div>

            <form onSubmit={handleSubmit} className="space-y-4">
              {error && (
                <div
                  role="alert"
                  className="p-3.5 rounded-md border border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950/50 text-sm font-medium text-red-800 dark:text-red-200"
                >
                  {error}
                </div>
              )}

              <div className="space-y-1.5">
                <label
                  htmlFor="login-username"
                  className="block text-sm font-semibold text-zinc-900 dark:text-zinc-100"
                >
                  Identifiant
                </label>
                <div className="relative">
                  <User className="w-4 h-4 text-zinc-600 dark:text-zinc-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="login-username"
                    type="text"
                    autoComplete="username"
                    required
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder="ex. dosso.lassina"
                    className="w-full pl-10 pr-3.5 py-2.5 rounded-md border border-zinc-400 dark:border-zinc-600 bg-white dark:bg-zinc-950 text-zinc-950 dark:text-zinc-50 text-sm font-medium focus:outline-none focus:border-zinc-950 dark:focus:border-zinc-200 transition-colors"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="login-password"
                  className="block text-sm font-semibold text-zinc-900 dark:text-zinc-100"
                >
                  Mot de passe
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-zinc-600 dark:text-zinc-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="login-password"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="current-password"
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Votre mot de passe"
                    className="w-full pl-10 pr-11 py-2.5 rounded-md border border-zinc-400 dark:border-zinc-600 bg-white dark:bg-zinc-950 text-zinc-950 dark:text-zinc-50 text-sm font-medium focus:outline-none focus:border-zinc-950 dark:focus:border-zinc-200 transition-colors"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    aria-label={showPassword ? 'Masquer le mot de passe' : 'Afficher le mot de passe'}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-zinc-600 dark:text-zinc-300 hover:text-zinc-950 dark:hover:text-white p-1.5 cursor-pointer"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="w-full py-2.5 px-4 rounded-md text-sm font-semibold text-white bg-brand transition-colors disabled:opacity-60 cursor-pointer"
              >
                {submitting ? 'Vérification en cours...' : 'Se connecter'}
              </button>
            </form>
          </div>
        </div>
      </main>

      <footer className="sticky bottom-0 z-20 min-h-14 sm:h-14 px-4 sm:px-6 py-2 sm:py-0 border-t border-zinc-300 dark:border-zinc-800 bg-white dark:bg-[#161920] text-xs font-medium text-zinc-700 dark:text-zinc-300 flex flex-col sm:flex-row items-center justify-between gap-1 sm:gap-2 shrink-0">
        <span className="font-mono-tabular text-center sm:text-left">
          {formatFooterLegalText(brand.footerLegalText)}
        </span>
        <span className="font-semibold font-mono-tabular text-zinc-900 dark:text-zinc-100">
          {brand.appName} v{brand.appVersion}
        </span>
      </footer>
    </div>
  );
}
