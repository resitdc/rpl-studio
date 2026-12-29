import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { cn } from '@/utils/cn';
import styles from './VirtualList.module.scss';

const DEFAULT_VIEWPORT_HEIGHT = 600;

export interface VirtualListProps<T> {
  items: readonly T[];
  rowHeight: number;
  overscan?: number;
  getKey: (item: T, index: number) => string;
  renderRow: (item: T, index: number) => ReactNode;
  className?: string;
  role?: string;
  ariaLabel?: string;
}

/**
 * Lightweight fixed-height virtualized list for large trees and result lists
 * (renders only visible rows + overscan to keep DOM tiny on 4GB PCs & Android).
 */
export function VirtualList<T>({
  items,
  rowHeight,
  overscan = 8,
  getKey,
  renderRow,
  className,
  role,
  ariaLabel,
}: VirtualListProps<T>) {
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const spacerRef = useRef<HTMLDivElement | null>(null);
  const windowRef = useRef<HTMLDivElement | null>(null);

  const [scrollTop, setScrollTop] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(DEFAULT_VIEWPORT_HEIGHT);

  useEffect(() => {
    const el = viewportRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;

    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry) return;
      const nextHeight = Math.round(entry.contentRect.height);
      if (nextHeight > 0) {
        setViewportHeight((prev) => (prev === nextHeight ? prev : nextHeight));
      }
    });

    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const handleScroll = useCallback(() => {
    const el = viewportRef.current;
    if (!el) return;
    setScrollTop(el.scrollTop);
  }, []);

  const totalCount = items.length;
  const totalHeight = totalCount * rowHeight;
  const maxScrollTop = Math.max(0, totalHeight - viewportHeight);
  const effectiveScrollTop = Math.min(scrollTop, maxScrollTop);
  const visibleCount = Math.ceil(viewportHeight / rowHeight);
  const rawStart = Math.floor(effectiveScrollTop / rowHeight) - overscan;
  const startIndex = Math.max(0, Math.min(rawStart, Math.max(0, totalCount - 1)));
  const endIndex = Math.min(
    totalCount,
    Math.floor(effectiveScrollTop / rowHeight) + visibleCount + overscan,
  );
  const offsetY = startIndex * rowHeight;

  useLayoutEffect(() => {
    if (viewportRef.current && viewportRef.current.scrollTop > maxScrollTop) {
      viewportRef.current.scrollTop = maxScrollTop;
    }
  }, [maxScrollTop]);

  useLayoutEffect(() => {
    spacerRef.current?.style.setProperty(
      '--virtual-total-height',
      `${totalHeight}px`,
    );
  }, [totalHeight]);

  useLayoutEffect(() => {
    windowRef.current?.style.setProperty(
      '--virtual-offset-y',
      `${offsetY}px`,
    );
  }, [offsetY]);

  const visibleItems = items.slice(startIndex, endIndex);

  return (
    <div
      ref={viewportRef}
      className={cn(styles.viewport, className)}
      role={role}
      aria-label={ariaLabel}
      onScroll={handleScroll}
    >
      <div ref={spacerRef} className={styles.spacer}>
        <div ref={windowRef} className={styles.window}>
          {visibleItems.map((item, localIdx) => {
            const index = startIndex + localIdx;
            return (
              <div key={getKey(item, index)} className={styles.rowSlot}>
                {renderRow(item, index)}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
