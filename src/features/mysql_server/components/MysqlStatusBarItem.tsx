import { Database } from 'lucide-react';
import { cn } from '@/utils/cn';
import { useMysqlServerStore } from '../store/mysql-server-store';
import styles from './MysqlStatusBarItem.module.scss';

export function MysqlStatusBarItem() {
  const status = useMysqlServerStore((s) => s.status);
  const openManager = useMysqlServerStore((s) => s.openManager);

  if (!status?.enabled) return null;

  return (
    <button
      type="button"
      className={cn(
        styles.statusBtn,
        status.running && styles.statusBtnRunning,
      )}
      title={
        status.running
          ? status.allowLan && status.lanIp
            ? `MySQL Server aktif di ${status.host}:${status.port} (LAN: ${status.lanIp}:${status.port}) — klik untuk kelola`
            : `MySQL Server aktif di ${status.host}:${status.port} — klik untuk kelola`
          : `MySQL Server berhenti (port ${status.port}) — klik untuk menyalakan`
      }
      aria-label="Status MySQL Server"
      onClick={() => void openManager()}
    >
      <Database size={11} />
      <span>MySQL :{status.port}</span>
      <span
        className={cn(
          styles.dot,
          status.running ? styles.dotOn : styles.dotOff,
        )}
        aria-hidden="true"
      />
    </button>
  );
}
