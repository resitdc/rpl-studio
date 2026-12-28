import { useEffect } from 'react';
import { Play } from 'lucide-react';
import rakodaLogo from '@/assets/logos/rakoda-white.svg';
import { Button } from '@/components/ui';
import { useWelcomeStore } from '../store/welcome-store';
import styles from './WelcomeView.module.scss';

export function WelcomeView() {
  const appInfo = useWelcomeStore((s) => s.appInfo);
  const sampleCode = useWelcomeStore((s) => s.sampleCode);
  const output = useWelcomeStore((s) => s.output);
  const durationMs = useWelcomeStore((s) => s.durationMs);
  const status = useWelcomeStore((s) => s.status);
  const errorMessage = useWelcomeStore((s) => s.errorMessage);
  const loadAppInfo = useWelcomeStore((s) => s.loadAppInfo);
  const setSampleCode = useWelcomeStore((s) => s.setSampleCode);
  const runSampleCode = useWelcomeStore((s) => s.runSampleCode);

  useEffect(() => {
    void loadAppInfo();
  }, [loadAppInfo]);

  return (
    <div className={styles.container}>
      <header className={styles.hero}>
        <img src={rakodaLogo} alt="Rakoda Logo" className={styles.logo} />
        <div>
          <h1 className={styles.title}>RPL Studio v2</h1>
          <p className={styles.subtitle}>
            Fondasi modular Tauri v2 + React + TypeScript + SCSS + Zustand + Rakoda Rust Runtime
          </p>
        </div>
      </header>

      <section className={styles.card}>
        <div className={styles.cardHeader}>
          <span className={styles.cardTitle}>Uji Integrasi Rakoda Runtime (Rust IPC)</span>
          <Button
            size="sm"
            leftIcon={<Play size={14} />}
            disabled={status === 'loading'}
            onClick={() => void runSampleCode()}
          >
            {status === 'loading' ? 'Menjalankan...' : 'Jalankan'}
          </Button>
        </div>

        <textarea
          className={styles.codeInput}
          value={sampleCode}
          onChange={(e) => setSampleCode(e.target.value)}
          rows={4}
          spellCheck={false}
        />

        {errorMessage ? (
          <pre className={styles.errorBox}>{errorMessage}</pre>
        ) : null}

        {output ? (
          <div className={styles.outputWrapper}>
            <div className={styles.outputMeta}>
              Output {durationMs !== null ? `(${durationMs} ms)` : ''}
            </div>
            <pre className={styles.outputBox}>{output}</pre>
          </div>
        ) : null}
      </section>

      {appInfo ? (
        <section className={styles.metaGrid}>
          <div className={styles.metaItem}>
            <span className={styles.metaLabel}>Versi</span>
            <span className={styles.metaValue}>v{appInfo.version}</span>
          </div>
          <div className={styles.metaItem}>
            <span className={styles.metaLabel}>Platform</span>
            <span className={styles.metaValue}>
              {appInfo.capabilities.os} ({appInfo.capabilities.arch})
            </span>
          </div>
          <div className={styles.metaItem}>
            <span className={styles.metaLabel}>Mode</span>
            <span className={styles.metaValue}>
              {appInfo.capabilities.isMobile ? 'Mobile (Android)' : 'Desktop'}
            </span>
          </div>
        </section>
      ) : null}
    </div>
  );
}
