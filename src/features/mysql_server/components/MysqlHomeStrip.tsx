import { useEffect } from 'react';
import { Database, Play, Settings2, Square } from 'lucide-react';
import { cn } from '@/utils/cn';
import { useMysqlServerStore } from '../store/mysql-server-store';
import styles from './MysqlHomeStrip.module.scss';

export function MysqlHomeStrip() {
  const status = useMysqlServerStore((s) => s.status);
  const isBusy = useMysqlServerStore((s) => s.isBusy);
  const loadStatus = useMysqlServerStore((s) => s.loadStatus);
  const toggleServer = useMysqlServerStore((s) => s.toggleServer);
  const openManager = useMysqlServerStore((s) => s.openManager);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  if (!status?.enabled) return null;

  return (
    <section
      className={cn(styles.strip, status.running && styles.stripRunning)}
      aria-label="Layanan MySQL Server"
    >
      <div className={styles.left}>
        <div className={styles.iconBox}>
          <Database size={18} />
        </div>
        <div className={styles.meta}>
          <div className={styles.titleRow}>
            <span className={styles.title}>MySQL Server</span>
            <span
              className={cn(
                styles.statusBadge,
                status.running
                  ? styles.statusRunning
                  : status.portConflict
                    ? styles.statusWarn
                    : styles.statusStopped,
              )}
            >
              <span className={styles.dot} aria-hidden="true" />
              <span>
                {status.running
                  ? 'Aktif'
                  : status.portConflict
                    ? 'Port Bentrok'
                    : 'Berhenti'}
              </span>
            </span>
            {status.allowLan ? (
              <span className={styles.lanBadge}>LAN</span>
            ) : null}
          </div>
          <span className={styles.subtitle}>
            {status.allowLan && status.lanIp
              ? `${status.lanIp}:${status.port}`
              : `${status.host}:${status.port}`}{' '}
            · user: <code>{status.username}</code>
          </span>
        </div>
      </div>

      <div className={styles.actions}>
        <button
          type="button"
          className={cn(
            styles.powerBtn,
            status.running ? styles.stopBtn : styles.startBtn,
          )}
          disabled={isBusy}
          onClick={() => void toggleServer()}
        >
          {status.running ? <Square size={12} /> : <Play size={12} />}
          <span>{status.running ? 'Stop' : 'Start'}</span>
        </button>

        <button
          type="button"
          className={styles.manageBtn}
          onClick={() => void openManager()}
        >
          <Settings2 size={13} />
          <span>Kelola</span>
        </button>
      </div>
    </section>
  );
}
