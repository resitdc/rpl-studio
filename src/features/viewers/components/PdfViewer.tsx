import { lazy, Suspense } from 'react';
import type { CustomFileViewerProps } from '@/core/registry';
import styles from './PdfViewer.module.scss';

// Lazy-load pdfjs-dist so Welcome Screen pays zero PDF bundle cost.
const PdfCanvasPane = lazy(() => import('./PdfCanvasPane'));

export function PdfViewer({ path }: CustomFileViewerProps) {
  return (
    <Suspense
      fallback={
        <div className={styles.container}>
          <div className={styles.canvasArea}>
            <div className={styles.loadingText}>Memuat PDF viewer...</div>
          </div>
        </div>
      }
    >
      <PdfCanvasPane path={path} />
    </Suspense>
  );
}
