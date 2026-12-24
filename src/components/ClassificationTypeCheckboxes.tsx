import type { ClassificationType } from '../types/ged.ts';

interface ClassificationTypeCheckboxesProps {
  value: ClassificationType;
  onChange: (nextType: ClassificationType) => void;
  disabled?: boolean;
  compact?: boolean;
  label?: string;
}

export function ClassificationTypeCheckboxes({
  value,
  onChange,
  disabled = false,
  compact = false,
  label,
}: ClassificationTypeCheckboxesProps) {
  return (
    <div className={compact ? 'inline-flex flex-wrap items-center gap-2' : 'space-y-1.5'}>
      {label && (
        <span className="block text-xs font-semibold text-zinc-700 dark:text-zinc-300">
          {label}
        </span>
      )}
      <div className="inline-flex flex-wrap items-center gap-2">
        <label
          className={`inline-flex items-center gap-2 rounded-md border transition-colors select-none ${
            compact ? 'px-2.5 py-1 text-xs' : 'px-3 py-2 text-sm'
          } ${
            value === 'assurance'
              ? 'border-brand bg-brand/10 text-zinc-950 dark:text-zinc-50 font-semibold'
              : 'border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-50 dark:hover:bg-zinc-800/70'
          } ${disabled ? 'opacity-60 cursor-not-allowed' : 'cursor-pointer'}`}
        >
          <input
            type="checkbox"
            checked={value === 'assurance'}
            disabled={disabled}
            onChange={(e) => {
              if (e.target.checked) {
                onChange('assurance');
              } else {
                onChange('centre');
              }
            }}
            className="w-4 h-4 rounded-xs border-zinc-400 accent-[var(--brand-primary,#16428B)] cursor-pointer disabled:cursor-not-allowed"
          />
          <span>Assurance</span>
        </label>

        <label
          className={`inline-flex items-center gap-2 rounded-md border transition-colors select-none ${
            compact ? 'px-2.5 py-1 text-xs' : 'px-3 py-2 text-sm'
          } ${
            value === 'centre'
              ? 'border-brand bg-brand/10 text-zinc-950 dark:text-zinc-50 font-semibold'
              : 'border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-50 dark:hover:bg-zinc-800/70'
          } ${disabled ? 'opacity-60 cursor-not-allowed' : 'cursor-pointer'}`}
        >
          <input
            type="checkbox"
            checked={value === 'centre'}
            disabled={disabled}
            onChange={(e) => {
              if (e.target.checked) {
                onChange('centre');
              } else {
                onChange('assurance');
              }
            }}
            className="w-4 h-4 rounded-xs border-zinc-400 accent-[var(--brand-primary,#16428B)] cursor-pointer disabled:cursor-not-allowed"
          />
          <span>Centre</span>
        </label>
      </div>
    </div>
  );
}
