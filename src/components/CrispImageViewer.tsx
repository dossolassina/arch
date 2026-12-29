import { useEffect, useRef, useState } from 'react';

interface CrispImageViewerProps {
  src: string;
  alt: string;
  zoom: number;
  rotation: number;
  minHeightClass?: string;
}

/**
 * Renders full-resolution images cleanly at any zoom level and 90-degree rotation
 * by scaling actual layout dimensions instead of CSS transform: scale(), preventing
 * blurry low-res GPU texture upscaling and scroll-edge clipping.
 */
export function CrispImageViewer({
  src,
  alt,
  zoom,
  rotation,
  minHeightClass = '',
}: CrispImageViewerProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [naturalSize, setNaturalSize] = useState<{ w: number; h: number } | null>(null);
  const [containerSize, setContainerSize] = useState<{ w: number; h: number }>({ w: 0, h: 0 });

  useEffect(() => {
    setNaturalSize(null);
  }, [src]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const measure = () => {
      const w = Math.floor(el.clientWidth);
      const h = Math.floor(el.clientHeight);
      if (w > 0 && h > 0) {
        setContainerSize((prev) =>
          Math.abs(prev.w - w) >= 8 || Math.abs(prev.h - h) >= 8 ? { w, h } : prev
        );
      }
    };

    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const normRot = ((rotation % 360) + 360) % 360;
  const swapped = normRot === 90 || normRot === 270;

  let imgW: number | undefined;
  let imgH: number | undefined;
  let boxW: number | undefined;
  let boxH: number | undefined;

  if (naturalSize && containerSize.w > 0 && containerSize.h > 0) {
    const availW = Math.max(containerSize.w - 48, 200);
    const availH = Math.max(containerSize.h - 48, 200);
    const rotNatW = swapped ? naturalSize.h : naturalSize.w;
    const rotNatH = swapped ? naturalSize.w : naturalSize.h;
    const fitRatio = Math.min(availW / rotNatW, availH / rotNatH, 1);

    imgW = Math.max(1, Math.round(naturalSize.w * fitRatio * zoom));
    imgH = Math.max(1, Math.round(naturalSize.h * fitRatio * zoom));
    boxW = swapped ? imgH : imgW;
    boxH = swapped ? imgW : imgH;
  }

  return (
    <div
      ref={containerRef}
      className={`flex-1 overflow-auto p-6 bg-zinc-200/80 dark:bg-zinc-950 flex ${minHeightClass}`}
    >
      <div
        className="m-auto relative flex items-center justify-center shrink-0"
        style={boxW && boxH ? { width: `${boxW}px`, height: `${boxH}px` } : undefined}
      >
        <img
          src={src}
          alt={alt}
          referrerPolicy="no-referrer"
          decoding="async"
          onLoad={(e) => {
            const target = e.currentTarget;
            if (target.naturalWidth > 0 && target.naturalHeight > 0) {
              setNaturalSize({ w: target.naturalWidth, h: target.naturalHeight });
            }
          }}
          style={
            imgW && imgH
              ? {
                  width: `${imgW}px`,
                  height: `${imgH}px`,
                  maxWidth: 'none',
                  maxHeight: 'none',
                  transform: normRot !== 0 ? `rotate(${normRot}deg)` : undefined,
                }
              : {
                  transform: normRot !== 0 ? `rotate(${normRot}deg)` : undefined,
                }
          }
          className="block shadow-md bg-white border border-zinc-300 dark:border-zinc-700 select-none"
        />
      </div>
    </div>
  );
}
