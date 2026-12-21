import { Star } from 'lucide-react';
import { RATING_LABELS } from '../data/rundown.ts';

interface StarRatingProps {
  value: number;
  onChange: (value: number) => void;
  size?: 'sm' | 'md';
  showLabel?: boolean;
  ariaLabel?: string;
}

export function StarRating({
  value,
  onChange,
  size = 'md',
  showLabel = true,
  ariaLabel = 'Penilaian bintang 1 sampai 5',
}: StarRatingProps) {
  const iconSize = size === 'sm' ? 'w-4 h-4' : 'w-5 h-5';
  const btnSize = size === 'sm' ? 'w-8 h-8' : 'w-10 h-10';

  return (
    <div className="flex flex-wrap items-center gap-2">
      <div
        role="radiogroup"
        aria-label={ariaLabel}
        className="inline-flex items-center gap-1"
      >
        {[1, 2, 3, 4, 5].map((star) => {
          const active = star <= value;
          return (
            <button
              key={star}
              type="button"
              role="radio"
              aria-checked={value === star}
              aria-label={`${star} dari 5 - ${RATING_LABELS[star]}`}
              onClick={() => onChange(star)}
              className={`${btnSize} inline-flex items-center justify-center rounded-md border transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#102380] ${
                active
                  ? 'bg-[#102380] border-[#102380] text-[#FDD000]'
                  : 'bg-white border-[#DDD5C1] text-[#A2A8BC] hover:border-[#102380] hover:text-[#102380]'
              }`}
            >
              <Star
                className={iconSize}
                fill={active ? 'currentColor' : 'none'}
                strokeWidth={1.75}
              />
            </button>
          );
        })}
      </div>
      {showLabel && (
        <span className="text-xs text-[#4E587A] tabular-nums min-w-[116px]">
          {value > 0 ? `${value}/5 · ${RATING_LABELS[value]}` : 'Pilih nilai 1–5'}
        </span>
      )}
    </div>
  );
}

interface NpsScaleProps {
  value: number;
  onChange: (value: number) => void;
}

export function NpsScale({ value, onChange }: NpsScaleProps) {
  return (
    <div className="space-y-2">
      <div
        role="radiogroup"
        aria-label="Skala rekomendasi 0 sampai 10"
        className="grid grid-cols-6 sm:grid-cols-11 gap-1.5"
      >
        {Array.from({ length: 11 }, (_, idx) => {
          const active = value === idx;
          return (
            <button
              key={idx}
              type="button"
              role="radio"
              aria-checked={active}
              onClick={() => onChange(idx)}
              className={`h-10 rounded-md border text-sm font-semibold font-mono tabular-nums transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#102380] ${
                active
                  ? 'bg-[#102380] border-[#102380] text-[#FDD000]'
                  : 'bg-white border-[#DDD5C1] text-[#101942] hover:border-[#102380]'
              }`}
            >
              {idx}
            </button>
          );
        })}
      </div>
      <div className="flex items-center justify-between text-xs text-[#5E6786]">
        <span>0 · Sangat tidak merekomendasikan</span>
        <span>10 · Sangat merekomendasikan</span>
      </div>
    </div>
  );
}
