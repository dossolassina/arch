import type { BrandSettings } from '../types/ged.ts';

function darkenHex(hex: string, amount = 0.14): string {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return hex;
  const r = Math.max(0, Math.round(parseInt(clean.slice(0, 2), 16) * (1 - amount)));
  const g = Math.max(0, Math.round(parseInt(clean.slice(2, 4), 16) * (1 - amount)));
  const b = Math.max(0, Math.round(parseInt(clean.slice(4, 6), 16) * (1 - amount)));
  return `#${[r, g, b].map((n) => n.toString(16).padStart(2, '0')).join('')}`;
}

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return `rgba(29, 78, 216, ${alpha})`;
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export function applyWhiteLabelTheme(brand: BrandSettings, localThemeOverride?: 'light' | 'dark' | null): void {
  const root = document.documentElement;
  root.style.setProperty('--brand-primary', brand.primaryColor);
  root.style.setProperty('--brand-primary-hover', darkenHex(brand.primaryColor, 0.15));
  root.style.setProperty('--brand-primary-soft', hexToRgba(brand.primaryColor, 0.12));
  root.style.setProperty('--brand-secondary', brand.secondaryColor);

  const effectiveMode = localThemeOverride ?? brand.themeMode;
  if (effectiveMode === 'dark') {
    root.classList.add('dark');
  } else {
    root.classList.remove('dark');
  }

  document.title = `${brand.appName} — Gestion Électronique de Documents`;

  // Dynamically update favicon if configured
  let link = document.querySelector("link[rel~='icon']") as HTMLLinkElement | null;
  if (brand.faviconUrl) {
    if (!link) {
      link = document.createElement('link');
      link.rel = 'icon';
      document.head.appendChild(link);
    }
    link.href = brand.faviconUrl;
  } else if (link) {
    link.remove();
  }
}
