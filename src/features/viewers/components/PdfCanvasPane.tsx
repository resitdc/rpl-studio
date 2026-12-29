import { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, ZoomIn, ZoomOut } from 'lucide-react';
import {
  getDocument,
  GlobalWorkerOptions,
  type PDFDocumentProxy,
} from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { readViewerBinary } from '../services/viewers-ipc';
import styles from './PdfViewer.module.scss';

GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

interface PdfCanvasPaneProps {
  path: string;
}

export default function PdfCanvasPane({ path }: PdfCanvasPaneProps) {
  const [pdfDoc, setPdfDoc] = useState<PDFDocumentProxy | null>(null);
  const [pageNumber, setPageNumber] = useState(1);
  const [pageCount, setPageCount] = useState(0);
  const [zoom, setZoom] = useState(1.2);
  const [error, setError] = useState<string | null>(null);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  // Load PDF document from Rust binary reader
  useEffect(() => {
    let cancelled = false;
    let activeTask: ReturnType<typeof getDocument> | null = null;

    readViewerBinary(path)
      .then(async (res) => {
        if (cancelled) return;
        const data = base64ToBytes(res.base64);
        const task = getDocument({ data });
        activeTask = task;
        const doc = await task.promise;
        if (cancelled) {
          void task.destroy();
          return;
        }
        setPdfDoc(doc);
        setPageCount(doc.numPages);
        setPageNumber(1);
        setError(null);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : String(err));
      });

    return () => {
      cancelled = true;
      if (activeTask) {
        void activeTask.destroy();
      }
    };
  }, [path]);

  // Render active page onto canvas
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!pdfDoc || !canvas) return;

    let cancelled = false;
    let renderTask: { cancel: () => void; promise: Promise<void> } | null = null;
    let activePage: { cleanup?: () => boolean } | null = null;

    pdfDoc
      .getPage(pageNumber)
      .then((page) => {
        if (cancelled) {
          page.cleanup?.();
          return;
        }
        activePage = page;
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const cssViewport = page.getViewport({ scale: zoom });
        const viewport = page.getViewport({ scale: zoom * dpr });
        canvas.width = Math.floor(viewport.width);
        canvas.height = Math.floor(viewport.height);
        canvas.style.setProperty('--pdf-w', `${Math.floor(cssViewport.width)}px`);
        canvas.style.setProperty('--pdf-h', `${Math.floor(cssViewport.height)}px`);

        const ctx = canvas.getContext('2d');
        if (!ctx) return;

        renderTask = page.render({
          canvas,
          canvasContext: ctx,
          viewport,
        });
        return renderTask.promise;
      })
      .catch(() => {
        // Ignore cancelled render task when rapidly flipping pages.
      });

    return () => {
      cancelled = true;
      renderTask?.cancel();
      activePage?.cleanup?.();
    };
  }, [pdfDoc, pageNumber, zoom]);

  const goPrev = () => setPageNumber((p) => Math.max(1, p - 1));
  const goNext = () => setPageNumber((p) => Math.min(pageCount || 1, p + 1));

  return (
    <div className={styles.container}>
      <div className={styles.toolbar}>
        <span className={styles.pageLabel}>
          Halaman {pageCount > 0 ? pageNumber : 0} dari {pageCount}
        </span>

        <div className={styles.controls}>
          <button
            type="button"
            className={styles.toolBtn}
            title="Perkecil"
            aria-label="Perkecil PDF"
            onClick={() => setZoom((z) => Math.max(0.5, Number((z - 0.2).toFixed(2))))}
          >
            <ZoomOut size={15} />
          </button>
          <span className={styles.zoomLabel}>{Math.round(zoom * 100)}%</span>
          <button
            type="button"
            className={styles.toolBtn}
            title="Perbesar"
            aria-label="Perbesar PDF"
            onClick={() => setZoom((z) => Math.min(3, Number((z + 0.2).toFixed(2))))}
          >
            <ZoomIn size={15} />
          </button>
          <span className={styles.divider} />
          <button
            type="button"
            className={styles.toolBtn}
            title="Halaman Sebelumnya"
            aria-label="Halaman Sebelumnya"
            disabled={pageNumber <= 1}
            onClick={goPrev}
          >
            <ChevronLeft size={18} />
          </button>
          <button
            type="button"
            className={styles.toolBtn}
            title="Halaman Berikutnya"
            aria-label="Halaman Berikutnya"
            disabled={pageNumber >= pageCount}
            onClick={goNext}
          >
            <ChevronRight size={18} />
          </button>
        </div>
      </div>

      <div className={styles.canvasArea}>
        {error ? (
          <div className={styles.errorText} role="alert">
            Gagal memuat PDF: {error}
          </div>
        ) : !pdfDoc ? (
          <div className={styles.loadingText}>Memuat dokumen PDF...</div>
        ) : (
          <canvas ref={canvasRef} className={styles.canvas} />
        )}
      </div>
    </div>
  );
}
