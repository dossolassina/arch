import { useState } from 'react';
import type { BrandSettings } from '../types/ged.ts';

interface BrandMarkProps {
  brand: BrandSettings;
  size?: 'sm' | 'md' | 'lg';
  showName?: boolean;
}

export function BrandMark({ brand, size = 'md', showName = true }: BrandMarkProps) {
  const [imgFailed, setImgFailed] = useState(false);

  const boxSize = size === 'lg' ? 'h-11 w-11 rounded-lg' : size === 'sm' ? 'h-7 w-7 rounded-md' : 'h-8 w-8 rounded-lg';
  const textSize = size === 'lg' ? 'text-xl' : size === 'sm' ? 'text-sm' : 'text-base';

  return (
    <div className="flex items-center gap-2.5 min-w-0">
      {brand.logoUrl && !imgFailed ? (
        <img
          src={brand.logoUrl}
          alt={brand.appName}
          referrerPolicy="no-referrer"
          onError={() => setImgFailed(true)}
          className={`${boxSize} object-contain shrink-0 bg-white dark:bg-zinc-900 border border-zinc-300 dark:border-zinc-700 p-0.5`}
        />
      ) : (
        <div
          className={`${boxSize} shrink-0 flex items-center justify-center text-white font-display font-bold`}
          style={{ backgroundColor: brand.primaryColor }}
          aria-hidden="true"
        >
          <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="2">
            <path d="M4 6a2 2 0 0 1 2-2h5l2 2h5a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6Z" />
            <path d="M8 12h8M8 16h5" strokeLinecap="round" />
          </svg>
        </div>
      )}
      {showName && (
        <span
          className={`font-display font-bold tracking-tight text-zinc-950 dark:text-zinc-50 truncate whitespace-nowrap ${textSize}`}
        >
          {brand.appName}
        </span>
      )}
    </div>
  );
}
