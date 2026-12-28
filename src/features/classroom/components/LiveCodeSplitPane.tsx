import { lazy, Suspense, useMemo } from 'react';
import { Maximize2, Minimize2, X } from 'lucide-react';
import { useClassroomStore } from '../store/classroom-store';
import styles from './LiveCodeSplitPane.module.scss';

const LiveCodeMonacoPane = lazy(() => import('./LiveCodeMonacoPane'));

export function LiveCodeSplitPane() {
  const liveCode = useClassroomStore((s) => s.liveCode);
  const peerCursorsMap = useClassroomStore((s) => s.peerCursors);
  const setLiveCodeMinimized = useClassroomStore((s) => s.setLiveCodeMinimized);
  const closeLiveCodePane = useClassroomStore((s) => s.closeLiveCodePane);

  const peerCursors = useMemo(
    () => Object.values(peerCursorsMap),
    [peerCursorsMap],
  );

  if (!liveCode.isVisible) {
    return null;
  }

  const label = liveCode.isStudentStream
    ? `Siswa: ${liveCode.senderName}`
    : `Live Code: ${liveCode.senderName}`;

  if (liveCode.isMinimized) {
    return (
      <div
        className={styles.minimizedStrip}
        role="button"
        tabIndex={0}
        aria-label={`Perluas ${label}`}
        onClick={() => setLiveCodeMinimized(false)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            setLiveCodeMinimized(false);
          }
        }}
      >
        <Maximize2 size={14} />
        <span className={styles.minimizedLabel}>{label}</span>
      </div>
    );
  }

  return (
    <section className={styles.splitPane} aria-label="Live Code Panel">
      <div className={styles.header}>
        <div className={styles.titleGroup}>
          <span className={styles.liveDot} />
          <span className={styles.titleText}>{label}</span>
          <span className={styles.fileBadge}>{liveCode.fileName}</span>
        </div>

        <div className={styles.actions}>
          <button
            type="button"
            className={styles.headerBtn}
            title="Perkecil Live Code"
            aria-label="Perkecil Live Code"
            onClick={() => setLiveCodeMinimized(true)}
          >
            <Minimize2 size={13} />
          </button>
          <button
            type="button"
            className={styles.headerBtn}
            title="Tutup Live Code"
            aria-label="Tutup Live Code"
            onClick={closeLiveCodePane}
          >
            <X size={14} />
          </button>
        </div>
      </div>

      <div className={styles.editorContainer}>
        <Suspense
          fallback={<div className={styles.loading}>Memuat Live Code...</div>}
        >
          <LiveCodeMonacoPane liveCode={liveCode} peerCursors={peerCursors} />
        </Suspense>
      </div>
    </section>
  );
}
