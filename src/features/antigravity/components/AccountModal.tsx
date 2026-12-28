import { useEffect, useState } from 'react';
import {
  ArrowLeftRight,
  KeyRound,
  LogOut,
  PieChart,
  RefreshCw,
} from 'lucide-react';
import { Button, Modal } from '@/components/ui';
import { cn } from '@/utils/cn';
import { useAntigravityStore } from '../store/antigravity-store';
import styles from './AntigravityPanel.module.scss';

function fmtCountdown(iso: string | null | undefined, nowMs: number): string {
  if (!iso) return '';
  const target = new Date(iso).getTime();
  if (Number.isNaN(target)) return '';
  const diffSec = Math.max(0, Math.floor((target - nowMs) / 1000));
  if (diffSec <= 0) return 'Memperbarui...';
  const days = Math.floor(diffSec / 86400);
  const hours = Math.floor((diffSec % 86400) / 3600);
  const mins = Math.floor((diffSec % 3600) / 60);
  if (days > 0) return hours > 0 ? `Reset ${days}h ${hours}j` : `Reset ${days}h`;
  if (hours > 0) return mins > 0 ? `Reset ${hours}j ${mins}m` : `Reset ${hours}j`;
  return `Reset ${Math.max(1, mins)}m`;
}

export function AccountModal() {
  const open = useAntigravityStore((s) => s.isAccountModalOpen);
  const status = useAntigravityStore((s) => s.status);
  const account = useAntigravityStore((s) => s.account);
  const isLoadingAccount = useAntigravityStore((s) => s.isLoadingAccount);
  const loginBusy = useAntigravityStore((s) => s.loginBusy);
  const setAccountModalOpen = useAntigravityStore((s) => s.setAccountModalOpen);
  const refreshStatusAndAccount = useAntigravityStore(
    (s) => s.refreshStatusAndAccount,
  );
  const startGoogleLogin = useAntigravityStore((s) => s.startGoogleLogin);
  const logout = useAntigravityStore((s) => s.logout);

  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  useEffect(() => {
    if (!open) return;
    const id = setInterval(() => setNowMs(Date.now()), 30_000);
    return () => clearInterval(id);
  }, [open]);

  if (!open) return null;

  const initial = account?.email ? account.email.charAt(0).toUpperCase() : '?';

  return (
    <Modal
      open={open}
      title="Akun & Kuota Antigravity"
      onClose={() => setAccountModalOpen(false)}
      footer={
        <>
          <Button
            variant="ghost"
            size="sm"
            disabled={isLoadingAccount}
            leftIcon={<RefreshCw size={13} />}
            onClick={() => void refreshStatusAndAccount(true)}
          >
            Refresh
          </Button>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => setAccountModalOpen(false)}
          >
            Tutup
          </Button>
        </>
      }
    >
      <div className={styles.accountBody}>
        <div className={styles.accountCard}>
          <div className={styles.accountTopRow}>
            <span className={styles.accountAvatar}>{initial}</span>
            <div className={styles.accountMeta}>
              <div className={styles.accountEmail}>
                {account?.signedIn ? account.email || 'Signed in' : 'Belum login'}
              </div>
              <div className={styles.accountSub}>
                {account?.signedIn
                  ? account.method || 'Google OAuth'
                  : account?.rawStatus || 'Silakan masuk dengan Google'}
              </div>
            </div>
            <span
              className={cn(
                styles.statusBadge,
                account?.signedIn ? styles.statusBadgeOn : styles.statusBadgeOff,
              )}
            >
              {account?.signedIn ? 'Aktif' : 'Off'}
            </span>
          </div>

          <div className={styles.accountActions}>
            <Button
              variant="primary"
              size="sm"
              disabled={loginBusy}
              leftIcon={<ArrowLeftRight size={13} />}
              onClick={() => {
                setAccountModalOpen(false);
                void startGoogleLogin({
                  logoutFirst: Boolean(account?.signedIn),
                  useCodeFlow: Boolean(status?.isAndroid),
                });
              }}
            >
              Ganti Akun Google
            </Button>
            {!status?.isAndroid ? (
              <Button
                variant="secondary"
                size="sm"
                disabled={loginBusy}
                leftIcon={<KeyRound size={13} />}
                onClick={() => {
                  setAccountModalOpen(false);
                  void startGoogleLogin({
                    logoutFirst: Boolean(account?.signedIn),
                    useCodeFlow: true,
                  });
                }}
              >
                Login Kode
              </Button>
            ) : null}
            {account?.signedIn ? (
              <Button
                variant="danger"
                size="sm"
                disabled={loginBusy}
                leftIcon={<LogOut size={13} />}
                onClick={() => void logout()}
              >
                Logout
              </Button>
            ) : null}
          </div>
        </div>

        {isLoadingAccount && !account?.usage ? (
          <div className={styles.quotaLoading}>
            <PieChart size={15} />
            <span>Mengambil data kuota...</span>
          </div>
        ) : account?.usage && account.usage.groups.length > 0 ? (
          <div className={styles.quotaGroups}>
            {account.usage.groups.map((grp) => (
              <div key={grp.name} className={styles.quotaCard}>
                <div className={styles.quotaGroupTitle}>{grp.name}</div>
                {grp.description ? (
                  <div className={styles.quotaGroupDesc}>{grp.description}</div>
                ) : null}
                <div className={styles.quotaBucketList}>
                  {grp.buckets.map((b) => {
                    const countdown = fmtCountdown(b.resetTime, nowMs);
                    const tone =
                      b.remainingPct < 15
                        ? styles.quotaDanger
                        : b.remainingPct < 40
                          ? styles.quotaWarn
                          : '';
                    return (
                      <div key={b.id || b.name} className={styles.quotaRow}>
                        <div className={styles.quotaRowHead}>
                          <div>
                            <div className={styles.quotaRowName}>
                              {b.window === '5h'
                                ? '5h limit'
                                : b.window === 'weekly'
                                  ? 'Weekly limit'
                                  : b.name}
                            </div>
                            {countdown ? (
                              <div className={styles.quotaCountdown}>
                                {countdown}
                              </div>
                            ) : null}
                          </div>
                          <strong className={styles.quotaPct}>
                            {b.remainingPct}%
                          </strong>
                        </div>
                        <progress
                          className={cn(styles.quotaProgress, tone)}
                          value={b.remainingPct}
                          max={100}
                        />
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className={styles.quotaEmpty}>
            {account?.usageError ||
              (account?.signedIn
                ? 'Data kuota belum tersedia.'
                : 'Login terlebih dahulu untuk melihat kuota.')}
          </div>
        )}
      </div>
    </Modal>
  );
}
