'use client';

import { Pill } from 'lucide-react';
import { useState } from 'react';
import { mediaSrc } from '@/lib/media';

/** A fixed-ratio picture box (no layout shift) with the pill placeholder when there is no image. */
export function ProductThumb({
  src,
  name,
  className = 'size-14 rounded-2xl',
}: {
  src: string | null | undefined;
  name: string;
  className?: string;
}) {
  const url = mediaSrc(src);
  return (
    <span
      className={`flex aspect-square shrink-0 items-center justify-center overflow-hidden bg-brand-50 text-brand-600 ${className}`}
    >
      {url ? (
        <img src={url} alt={name} loading="lazy" className="size-full object-cover" />
      ) : (
        <Pill className="size-1/2" aria-hidden />
      )}
    </span>
  );
}

/** The product page gallery: a main picture and, for several, a row of thumbnails to pick from. */
export function ProductGallery({
  images,
  name,
  label,
}: {
  images: string[];
  name: string;
  label: (n: number, total: number) => string;
}) {
  const [index, setIndex] = useState(0);
  const current = images[Math.min(index, Math.max(images.length - 1, 0))];
  return (
    <div className="space-y-2">
      <ProductThumb src={current} name={name} className="w-full max-w-sm rounded-3xl" />
      {images.length > 1 && (
        <ul className="flex gap-2 overflow-x-auto">
          {images.map((src, i) => (
            <li key={src + i}>
              <button
                type="button"
                aria-label={label(i + 1, images.length)}
                aria-pressed={i === index}
                onClick={() => setIndex(i)}
                className={`flex min-h-tap min-w-11 items-center justify-center rounded-2xl p-0.5 ${
                  i === index ? 'ring-2 ring-brand-600' : ''
                }`}
              >
                <ProductThumb src={src} name="" className="size-12 rounded-xl" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
