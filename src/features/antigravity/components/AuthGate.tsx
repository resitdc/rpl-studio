import { useState, type FormEvent } from 'react';
import {
  CheckCircle2,
  Download,
  ExternalLink,
  KeyRound,
  RefreshCw,
} from 'lucide-react';
import { AntigravityIcon, Button } from '@/components/ui';
import { openExternalUrlIpc } from '../services/antigravity-ipc';
import { useAntigravityStore } from '../store/antigravity-store';
import styles from './AntigravityPanel.module.scss';

function GoogleLogoSvg() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      aria-hidden="true"
      className={styles.googleIcon}
    >
      <path
        fill="#EA4335"
        d="M12 5.04c1.94 0 3.51.68 4.75 1.81l3.51-3.51C18.08 1.19 15.3 0 12 0 7.31 0 3.25 2.69 1.28 6.61l4.08 3.17C6.34 6.91 8.95 5.04 12 5.04z"
      />
      <path
        fill="#4285F4"
        d="M23.49 12.27c0-.79-.07-1.54-.19-2.27H12v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58l3.86 3c2.26-2.09 3.56-5.17 3.56-8.82z"
      />
      <path
        fill="#FBBC05"
        d="M5.36 14.22A7.12 7.12 0 0 1 4.98 12c0-.77.14-1.52.38-2.22L1.28 6.61A11.98 11.98 0 0 0 0 12c0 1.94.46 3.77 1.28 5.39l4.08-3.17z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.86-3c-1.08.72-2.45 1.16-4.07 1.16-3.05 0-5.66-1.87-6.64-4.53l-4.08 3.17C3.25 21.31 7.31 24 12 24z"
      />
    </svg>
  );
}

export function AuthGate() {
  const status = useAntigravityStore((s) => s.status);
  const isInstalling = useAntigravityStore((s) => s.isInstalling);
  const installProgress = useAntigravityStore((s) => s.installProgress);
  const loginBusy = useAntigravityStore((s) => s.loginBusy);
  const loginMode = useAntigravityStore((s) => s.loginMode);
  const loginAuthUrl = useAntigravityStore((s) => s.loginAuthUrl);
  const loginNotice = useAntigravityStore((s) => s.loginNotice);
  const loginError = useAntigravityStore((s) => s.loginError);
  const errorMessage = useAntigravityStore((s) => s.errorMessage);
  const isLoadingAccount = useAntigravityStore((s) => s.isLoadingAccount);

  const installBinary = useAntigravityStore((s) => s.installBinary);
  const startGoogleLogin = useAntigravityStore((s) => s.startGoogleLogin);
  const submitLoginCode = useAntigravityStore((s) => s.submitLoginCode);
  const refreshStatusAndAccount = useAntigravityStore(
    (s) => s.refreshStatusAndAccount,
  );

  const [authCode, setAuthCode] = useState('');

  const handleSubmitCode = (e: FormEvent) => {
    e.preventDefault();
    void submitLoginCode(authCode);
  };

  // Stage 1: agy binary not installed yet
  if (!status?.installed) {
    return (
      <div className={styles.gateRoot}>
        <div className={styles.gateCard}>
          <span className={styles.gateLogo}>
            <AntigravityIcon size={26} />
          </span>
          <h3 className={styles.gateTitle}>Pasang Antigravity</h3>
          <p className={styles.gateDesc}>
            Asisten AI Antigravity membutuhkan engine CLI resmi Google (
            <code>{status?.platform ?? 'native'}</code>). Pasang otomatis dalam
            1 klik tanpa membuka terminal.
          </p>

          {isInstalling && installProgress ? (
            <div className={styles.progressBox}>
              <div className={styles.progressMeta}>
                <span>{installProgress.message}</span>
                <span>{installProgress.progress}%</span>
              </div>
              <progress
                className={styles.quotaProgress}
                value={installProgress.progress}
                max={100}
              />
            </div>
          ) : null}

          {errorMessage ? (
            <div className={styles.gateError} role="alert">
              {errorMessage}
            </div>
          ) : null}

          <div className={styles.gateActions}>
            <Button
              variant="primary"
              size="sm"
              disabled={isInstalling}
              leftIcon={<Download size={14} />}
              onClick={() => void installBinary()}
            >
              {isInstalling ? 'Memasang...' : 'Pasang Antigravity'}
            </Button>
            <Button
              variant="secondary"
              size="sm"
              disabled={isInstalling || isLoadingAccount}
              leftIcon={<RefreshCw size={13} />}
              onClick={() => void refreshStatusAndAccount(true)}
            >
              Cek Ulang
            </Button>
          </div>
        </div>
      </div>
    );
  }

  // Stage 2: Installed, but user MUST sign in with Google before using Antigravity
  return (
    <div className={styles.gateRoot}>
      <div className={styles.gateCard}>
        <span className={styles.gateLogo}>
          <AntigravityIcon size={26} />
        </span>
        <h3 className={styles.gateTitle}>Masuk ke Antigravity</h3>
        <p className={styles.gateDesc}>
          Login menggunakan akun Google terlebih dahulu untuk mulai chat dan
          meminta bantuan coding langsung pada proyek ini.
        </p>

        <button
          type="button"
          className={styles.googleLoginBtn}
          disabled={loginBusy}
          onClick={() =>
            void startGoogleLogin({
              logoutFirst: false,
              useCodeFlow: Boolean(status.isAndroid),
            })
          }
        >
          <GoogleLogoSvg />
          <span>
            {loginBusy ? 'Membuka login Google...' : 'Masuk dengan Google'}
          </span>
        </button>

        {!status.isAndroid && loginMode !== 'code' ? (
          <button
            type="button"
            className={styles.gateAltLink}
            disabled={loginBusy}
            onClick={() =>
              void startGoogleLogin({
                logoutFirst: false,
                useCodeFlow: true,
              })
            }
          >
            <KeyRound size={12} />
            <span>Atau login dengan kode otorisasi (tanpa redirect)</span>
          </button>
        ) : null}

        {loginNotice ? (
          <div className={styles.gateNotice} role="status">
            <CheckCircle2 size={14} />
            <span>{loginNotice}</span>
          </div>
        ) : null}

        {loginMode === 'code' ? (
          <form className={styles.codeLoginForm} onSubmit={handleSubmitCode}>
            {loginAuthUrl ? (
              <button
                type="button"
                className={styles.openUrlBtn}
                onClick={() => void openExternalUrlIpc(loginAuthUrl)}
              >
                <ExternalLink size={13} />
                <span>Buka Halaman Login Google</span>
              </button>
            ) : null}

            <label className={styles.codeLabel} htmlFor="agy-auth-code">
              Tempel Kode Otorisasi Google
            </label>
            <input
              id="agy-auth-code"
              type="text"
              className={styles.codeInput}
              placeholder="Tempel kode di sini..."
              value={authCode}
              onChange={(e) => setAuthCode(e.target.value)}
            />
            <Button
              type="submit"
              variant="primary"
              size="sm"
              disabled={loginBusy || !authCode.trim()}
            >
              {loginBusy ? 'Memverifikasi...' : 'Konfirmasi Login'}
            </Button>
          </form>
        ) : null}

        {loginError || errorMessage ? (
          <div className={styles.gateError} role="alert">
            {loginError || errorMessage}
          </div>
        ) : null}

        {loginMode === 'browser' ? (
          <Button
            variant="ghost"
            size="sm"
            disabled={isLoadingAccount}
            leftIcon={<RefreshCw size={13} />}
            onClick={() => void refreshStatusAndAccount(true)}
          >
            Sudah login? Cek Status
          </Button>
        ) : null}
      </div>
    </div>
  );
}
