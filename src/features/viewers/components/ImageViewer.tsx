import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type MouseEvent,
} from 'react';
import { RotateCcw, ZoomIn, ZoomOut } from 'lucide-react';
import type { CustomFileViewerProps } from '@/core/registry';
import { readViewerBinary } from '../services/viewers-ipc';
import styles from './ImageViewer.module.scss';

const MIN_SCALE = 0.1;
const MAX_SCALE = 10;

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function ImageViewer({ path, fileName }: CustomFileViewerProps) {
  const [dataUrl, setDataUrl] = useState<string | null>(null);
  const [sizeBytes, setSizeBytes] = useState(0);
  const [dimensions, setDimensions] = useState<{ w: number; h: number } | null>(
    null,
  );
  const [error, setError] = useState<string | null>(null);
  const [scale, setScale] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });

  const stageRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<{ startX: number; startY: number; origX: number; origY: number } | null>(
    null,
  );

  useEffect(() => {
    let cancelled = false;
    readViewerBinary(path)
      .then((res) => {
        if (cancelled) return;
        setDataUrl(`data:${res.mimeType};base64,${res.base64}`);
        setSizeBytes(res.sizeBytes);
        setError(null);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : String(err));
      });
    return () => {
      cancelled = true;
    };
  }, [path]);

  useLayoutEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    el.style.setProperty('--img-scale', String(scale));
    el.style.setProperty('--img-pan-x', `${pan.x}px`);
    el.style.setProperty('--img-pan-y', `${pan.y}px`);
  }, [scale, pan.x, pan.y]);

  const zoomBy = (factor: number) => {
    setScale((prev) =>
      Math.min(MAX_SCALE, Math.max(MIN_SCALE, Number((prev * factor).toFixed(2)))),
    );
  };

  const resetView = () => {
    setScale(1);
    setPan({ x: 0, y: 0 });
  };

  // Attach non-passive wheel listener so preventDefault() works without browser warnings
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const onWheel = (e: globalThis.WheelEvent) => {
      e.preventDefault();
      const factor = e.deltaY < 0 ? 1.15 : 1 / 1.15;
      setScale((prev) =>
        Math.min(MAX_SCALE, Math.max(MIN_SCALE, Number((prev * factor).toFixed(2)))),
      );
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  const handleMouseDown = (e: MouseEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    dragRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      origX: pan.x,
      origY: pan.y,
    };
  };

  const handleMouseMove = (e: MouseEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag) return;
    setPan({
      x: drag.origX + (e.clientX - drag.startX),
      y: drag.origY + (e.clientY - drag.startY),
    });
  };

  const handleMouseUp = () => {
    dragRef.current = null;
  };

  return (
    <div className={styles.container}>
      <div className={styles.toolbar}>
        <div className={styles.meta}>
          <span className={styles.fileName}>{fileName}</span>
          {dimensions ? (
            <span className={styles.badge}>
              {dimensions.w} × {dimensions.h} px
            </span>
          ) : null}
          {sizeBytes > 0 ? (
            <span className={styles.badge}>{formatBytes(sizeBytes)}</span>
          ) : null}
        </div>

        <div className={styles.controls}>
          <button
            type="button"
            className={styles.toolBtn}
            title="Perkecil"
            aria-label="Perkecil gambar"
            onClick={() => zoomBy(1 / 1.25)}
          >
            <ZoomOut size={15} />
          </button>
          <span className={styles.zoomLabel}>{Math.round(scale * 100)}%</span>
          <button
            type="button"
            className={styles.toolBtn}
            title="Perbesar"
            aria-label="Perbesar gambar"
            onClick={() => zoomBy(1.25)}
          >
            <ZoomIn size={15} />
          </button>
          <button
            type="button"
            className={styles.toolBtn}
            title="Reset Zoom"
            aria-label="Reset zoom"
            onClick={resetView}
          >
            <RotateCcw size={14} />
          </button>
        </div>
      </div>

      <div
        ref={stageRef}
        className={styles.stage}
        onMouseDown={handleMouseDown}
        onMouseMove={handleMouseMove}
        onMouseUp={handleMouseUp}
        onMouseLeave={handleMouseUp}
      >
        {error ? (
          <div className={styles.errorText} role="alert">
            Gagal memuat gambar: {error}
          </div>
        ) : !dataUrl ? (
          <div className={styles.loadingText}>Memuat gambar...</div>
        ) : (
          <img
            src={dataUrl}
            alt={fileName}
            draggable={false}
            className={styles.image}
            onLoad={(e) => {
              const img = e.currentTarget;
              setDimensions({ w: img.naturalWidth, h: img.naturalHeight });
            }}
            onError={() => {
              setError('File gambar rusak atau format tidak didukung.');
            }}
          />
        )}
      </div>
    </div>
  );
}
