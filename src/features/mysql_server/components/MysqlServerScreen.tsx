import { useMemo, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  CheckCircle2,
  Copy,
  Database,
  Eye,
  EyeOff,
  Play,
  RefreshCw,
  RotateCw,
  Save,
  Square,
  Terminal,
  Trash2,
  XCircle,
} from 'lucide-react';
import { Button, ToggleSwitch } from '@/components/ui';
import { cn } from '@/utils/cn';
import { useMysqlServerStore } from '../store/mysql-server-store';
import type { MysqlServerStatus } from '../types/mysql-server.types';
import styles from './MysqlServerScreen.module.scss';

type SnippetLang = 'mysqli' | 'pdo' | 'laravel' | 'node';

function formatLogTime(ts: number): string {
  const d = new Date(ts);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  return `${hh}:${mm}:${ss}`;
}

function buildConnectionSnippet(
  lang: SnippetLang,
  status: MysqlServerStatus,
): string {
  const dbName = status.databases[0] || 'rpl_studio';
  const esc = (s: string) => s.replace(/\\/g, '\\\\').replace(/'/g, "\\'");

  switch (lang) {
    case 'mysqli':
      return `<?php
$conn = new mysqli(
  '${esc(status.host)}',
  '${esc(status.username)}',
  '${esc(status.password)}',
  '${esc(dbName)}',
  ${status.port}
);

if ($conn->connect_error) {
  die('Koneksi gagal: ' . $conn->connect_error);
}
echo 'Terhubung ke MySQL RPL Studio!';`;

    case 'pdo':
      return `<?php
$dsn = 'mysql:host=${esc(status.host)};port=${status.port};dbname=${esc(dbName)};charset=utf8mb4';
$pdo = new PDO($dsn, '${esc(status.username)}', '${esc(status.password)}', [
  PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
]);
echo 'PDO terhubung!';`;

    case 'laravel':
      return `DB_CONNECTION=mysql
DB_HOST=${status.host}
DB_PORT=${status.port}
DB_DATABASE=${dbName}
DB_USERNAME=${status.username}
DB_PASSWORD=${status.password}`;

    case 'node':
      return `import mysql from 'mysql2/promise';

const conn = await mysql.createConnection({
  host: '${esc(status.host)}',
  port: ${status.port},
  user: '${esc(status.username)}',
  password: '${esc(status.password)}',
  database: '${esc(dbName)}',
});

const [rows] = await conn.execute('SELECT 1 + 1 AS hasil');
console.log(rows);`;
  }
}

function MysqlConfigForm({
  status,
  isBusy,
  onSave,
}: {
  status: MysqlServerStatus;
  isBusy: boolean;
  onSave: (req: {
    username: string;
    password: string;
    port: number;
    autoStart: boolean;
  }) => Promise<boolean>;
}) {
  const [username, setUsername] = useState(status.username);
  const [password, setPassword] = useState(status.password);
  const [port, setPort] = useState(String(status.port));
  const [autoStart, setAutoStart] = useState(status.autoStart);
  const [showPassword, setShowPassword] = useState(false);
  const [validationError, setValidationError] = useState<string | null>(null);

  const isDirty =
    username.trim() !== status.username ||
    password !== status.password ||
    Number(port) !== status.port ||
    autoStart !== status.autoStart;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const trimmedUser = username.trim();
    const parsedPort = Number(port);
    if (!trimmedUser) {
      setValidationError('Username tidak boleh kosong.');
      return;
    }
    if (!Number.isInteger(parsedPort) || parsedPort < 1024 || parsedPort > 65535) {
      setValidationError('Port harus berupa angka antara 1024 sampai 65535.');
      return;
    }
    setValidationError(null);
    await onSave({
      username: trimmedUser,
      password,
      port: parsedPort,
      autoStart,
    });
  };

  return (
    <form className={styles.configForm} onSubmit={(e) => void handleSubmit(e)}>
      <div className={styles.formGrid}>
        <div className={styles.field}>
          <label className={styles.fieldLabel} htmlFor="mysql-cfg-user">
            Username
          </label>
          <input
            id="mysql-cfg-user"
            type="text"
            className={styles.input}
            value={username}
            autoCorrect="off"
            autoCapitalize="none"
            spellCheck={false}
            placeholder="root"
            onChange={(e) => setUsername(e.target.value)}
          />
        </div>

        <div className={styles.field}>
          <label className={styles.fieldLabel} htmlFor="mysql-cfg-port">
            Port TCP
          </label>
          <input
            id="mysql-cfg-port"
            type="text"
            inputMode="numeric"
            className={styles.input}
            value={port}
            placeholder="3306"
            onChange={(e) => setPort(e.target.value.replace(/[^\d]/g, ''))}
          />
        </div>
      </div>

      <div className={styles.field}>
        <label className={styles.fieldLabel} htmlFor="mysql-cfg-password">
          Password
        </label>
        <div className={styles.passwordWrap}>
          <input
            id="mysql-cfg-password"
            type={showPassword ? 'text' : 'password'}
            className={styles.input}
            value={password}
            autoComplete="new-password"
            placeholder="Kosongkan untuk tanpa password (seperti XAMPP)"
            onChange={(e) => setPassword(e.target.value)}
          />
          <button
            type="button"
            className={styles.eyeBtn}
            aria-label={showPassword ? 'Sembunyikan password' : 'Tampilkan password'}
            aria-pressed={showPassword}
            onClick={() => setShowPassword((v) => !v)}
          >
            {showPassword ? <EyeOff size={15} /> : <Eye size={15} />}
          </button>
        </div>
        <span className={styles.fieldHint}>
          Host lokal selalu <code>{status.host}</code>. Jika server sedang aktif,
          menyimpan perubahan akan me-restart server otomatis.
        </span>
      </div>

      <div className={styles.toggleRow}>
        <div className={styles.toggleInfo}>
          <span className={styles.toggleTitle}>Jalankan Otomatis (Auto-Start)</span>
          <span className={styles.toggleDesc}>
            Nyalakan MySQL Server otomatis setiap kali RPL Studio dibuka
          </span>
        </div>
        <ToggleSwitch
          checked={autoStart}
          disabled={isBusy}
          label="Auto-Start MySQL Server"
          onChange={setAutoStart}
        />
      </div>

      {validationError ? (
        <div className={styles.errorBanner} role="alert">
          <AlertTriangle size={14} />
          <span>{validationError}</span>
        </div>
      ) : null}

      <div className={styles.formActions}>
        <Button
          type="submit"
          variant="primary"
          size="sm"
          leftIcon={<Save size={14} />}
          disabled={isBusy || !isDirty}
        >
          Simpan Konfigurasi
        </Button>
      </div>
    </form>
  );
}

export function MysqlServerScreen({ onBack }: { onBack?: () => void }) {
  const status = useMysqlServerStore((s) => s.status);
  const isBusy = useMysqlServerStore((s) => s.isBusy);
  const isLoading = useMysqlServerStore((s) => s.isLoading);
  const errorMessage = useMysqlServerStore((s) => s.errorMessage);
  const toastMessage = useMysqlServerStore((s) => s.toastMessage);

  const loadStatus = useMysqlServerStore((s) => s.loadStatus);
  const startServer = useMysqlServerStore((s) => s.startServer);
  const stopServer = useMysqlServerStore((s) => s.stopServer);
  const restartServer = useMysqlServerStore((s) => s.restartServer);
  const updateConfig = useMysqlServerStore((s) => s.updateConfig);
  const applySuggestedPort = useMysqlServerStore((s) => s.applySuggestedPort);
  const clearLogs = useMysqlServerStore((s) => s.clearLogs);
  const showToast = useMysqlServerStore((s) => s.showToast);

  const [snippetLang, setSnippetLang] = useState<SnippetLang>('mysqli');
  const [copiedSnippet, setCopiedSnippet] = useState(false);

  const snippetCode = useMemo(() => {
    if (!status) return '';
    return buildConnectionSnippet(snippetLang, status);
  }, [snippetLang, status]);

  const handleCopySnippet = async () => {
    if (!snippetCode) return;
    try {
      await navigator.clipboard.writeText(snippetCode);
      setCopiedSnippet(true);
      showToast('Kode koneksi disalin ke clipboard');
      setTimeout(() => setCopiedSnippet(false), 1800);
    } catch {
      showToast('Gagal menyalin kode');
    }
  };

  const configKey = status
    ? `${status.username}|${status.password}|${status.port}|${status.autoStart}`
    : 'loading';

  return (
    <div className={styles.page}>
      <header className={styles.appBar}>
        {onBack ? (
          <button
            type="button"
            className={styles.iconBtn}
            aria-label="Kembali"
            title="Kembali"
            onClick={onBack}
          >
            <ArrowLeft size={20} />
          </button>
        ) : null}
        <h1 className={styles.appBarTitle}>MySQL Server</h1>
        <button
          type="button"
          className={styles.iconBtn}
          aria-label="Muat ulang status MySQL"
          title="Muat ulang"
          disabled={isLoading}
          onClick={() => void loadStatus()}
        >
          <RefreshCw size={16} />
        </button>
      </header>

      <div className={styles.content}>
        <div className={styles.inner}>
          {!status ? (
            <div className={styles.loadingState}>Memuat status MySQL Server...</div>
          ) : (
            <>
              {/* 1. Status & Control Card */}
              <section className={styles.card} aria-label="Kontrol Server">
                <div className={styles.statusHeader}>
                  <div className={styles.statusIdentity}>
                    <div
                      className={cn(
                        styles.heroIcon,
                        status.running && styles.heroIconRunning,
                      )}
                    >
                      <Database size={22} />
                    </div>
                    <div>
                      <div className={styles.heroTitleRow}>
                        <h2 className={styles.heroTitle}>Embedded MySQL</h2>
                        <span
                          className={cn(
                            styles.statusPill,
                            status.running ? styles.pillOn : styles.pillOff,
                          )}
                        >
                          <span className={styles.pillDot} aria-hidden="true" />
                          <span>{status.running ? 'Aktif' : 'Berhenti'}</span>
                        </span>
                      </div>
                      <p className={styles.heroSub}>
                        <code>
                          {status.host}:{status.port}
                        </code>{' '}
                        · {status.version}
                      </p>
                    </div>
                  </div>

                  <div className={styles.controlBtns}>
                    {status.running ? (
                      <>
                        <Button
                          variant="secondary"
                          size="sm"
                          leftIcon={<RotateCw size={13} />}
                          disabled={isBusy}
                          onClick={() => void restartServer()}
                        >
                          Restart
                        </Button>
                        <Button
                          variant="danger"
                          size="sm"
                          leftIcon={<Square size={13} />}
                          disabled={isBusy}
                          onClick={() => void stopServer()}
                        >
                          Stop
                        </Button>
                      </>
                    ) : (
                      <Button
                        variant="primary"
                        size="sm"
                        leftIcon={<Play size={13} />}
                        disabled={isBusy || !status.enabled}
                        onClick={() => void startServer()}
                      >
                        Start Server
                      </Button>
                    )}
                  </div>
                </div>

                {status.portConflict && status.suggestedPort ? (
                  <div className={styles.conflictBanner} role="alert">
                    <div className={styles.conflictInfo}>
                      <AlertTriangle size={16} className={styles.conflictIcon} />
                      <div>
                        <strong>Port {status.port} sedang dipakai aplikasi lain</strong>
                        <p>
                          Kemungkinan XAMPP/MariaDB lain sedang berjalan di port ini.
                          Kamu bisa pindah ke port alternatif dengan 1 klik.
                        </p>
                      </div>
                    </div>
                    <Button
                      variant="primary"
                      size="sm"
                      disabled={isBusy}
                      onClick={() => void applySuggestedPort()}
                    >
                      Gunakan Port {status.suggestedPort}
                    </Button>
                  </div>
                ) : null}

                {errorMessage ? (
                  <div className={styles.errorBanner} role="alert">
                    <XCircle size={15} />
                    <span>{errorMessage}</span>
                  </div>
                ) : null}

                <div className={styles.metricsRow}>
                  <div className={styles.metricBox}>
                    <span className={styles.metricLabel}>Database</span>
                    <span className={styles.metricValue}>
                      {status.databases.length}
                    </span>
                  </div>
                  <div className={styles.metricBox}>
                    <span className={styles.metricLabel}>Koneksi Aktif</span>
                    <span className={styles.metricValue}>
                      {status.activeConnections}
                    </span>
                  </div>
                  <div className={styles.metricBoxWide}>
                    <span className={styles.metricLabel}>Folder Data</span>
                    <span className={styles.metricPath} title={status.dataDir}>
                      {status.dataDir}
                    </span>
                  </div>
                </div>

                {status.databases.length > 0 ? (
                  <div className={styles.dbChipsRow}>
                    <span className={styles.dbChipsLabel}>Database Tersedia:</span>
                    <div className={styles.dbChips}>
                      {status.databases.map((db) => (
                        <span key={db} className={styles.dbChip}>
                          {db}
                        </span>
                      ))}
                    </div>
                  </div>
                ) : null}
              </section>

              {/* 2. Configuration Card */}
              <section className={styles.card} aria-label="Konfigurasi Server">
                <h2 className={styles.sectionTitle}>PENGATURAN SERVER</h2>
                <MysqlConfigForm
                  key={configKey}
                  status={status}
                  isBusy={isBusy}
                  onSave={updateConfig}
                />
              </section>

              {/* 3. Connection Snippets Card */}
              <section className={styles.card} aria-label="Contoh Kode Koneksi">
                <div className={styles.cardHeaderRow}>
                  <h2 className={styles.sectionTitle}>CONTOH KODE KONEKSI</h2>
                  <button
                    type="button"
                    className={styles.copySnippetBtn}
                    onClick={() => void handleCopySnippet()}
                  >
                    {copiedSnippet ? <Check size={13} /> : <Copy size={13} />}
                    <span>{copiedSnippet ? 'Disalin' : 'Salin Kode'}</span>
                  </button>
                </div>

                <div className={styles.snippetTabs} role="tablist" aria-label="Bahasa Snippet">
                  {(
                    [
                      { id: 'mysqli', label: 'PHP mysqli' },
                      { id: 'pdo', label: 'PHP PDO' },
                      { id: 'laravel', label: 'Laravel .env' },
                      { id: 'node', label: 'Node mysql2' },
                    ] as Array<{ id: SnippetLang; label: string }>
                  ).map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      role="tab"
                      aria-selected={snippetLang === tab.id}
                      className={cn(
                        styles.snippetTab,
                        snippetLang === tab.id && styles.snippetTabActive,
                      )}
                      onClick={() => setSnippetLang(tab.id)}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>

                <pre className={styles.snippetPre}>{snippetCode}</pre>
                <p className={styles.helperNote}>
                  Untuk mengelola tabel &amp; data, buka <strong>Database Manager</strong>{' '}
                  di dalam project lalu pilih <strong>Isi Otomatis MySQL Lokal</strong>.
                </p>
              </section>

              {/* 4. Live Query Log Card */}
              <section className={styles.card} aria-label="Live Query Log">
                <div className={styles.cardHeaderRow}>
                  <div className={styles.logTitleGroup}>
                    <Terminal size={14} className={styles.logIcon} />
                    <h2 className={styles.sectionTitle}>
                      LIVE QUERY LOG ({status.logs.length})
                    </h2>
                  </div>
                  <button
                    type="button"
                    className={styles.clearLogBtn}
                    disabled={status.logs.length === 0}
                    onClick={() => void clearLogs()}
                  >
                    <Trash2 size={12} />
                    <span>Bersihkan</span>
                  </button>
                </div>

                {status.logs.length === 0 ? (
                  <div className={styles.emptyLog}>
                    Belum ada query masuk. Query dari PHP, Laravel, Node.js, atau
                    Database Manager akan tampil di sini secara real-time.
                  </div>
                ) : (
                  <div className={styles.logList}>
                    {status.logs.map((entry) => (
                      <div
                        key={entry.id}
                        className={cn(
                          styles.logRow,
                          !entry.ok && styles.logRowError,
                        )}
                      >
                        <span className={styles.logStatusIcon}>
                          {entry.ok ? (
                            <CheckCircle2 size={13} className={styles.okIcon} />
                          ) : (
                            <XCircle size={13} className={styles.errIcon} />
                          )}
                        </span>
                        <div className={styles.logBody}>
                          <div className={styles.logMeta}>
                            <span>{formatLogTime(entry.timestampMs)}</span>
                            {entry.database ? (
                              <span className={styles.logDbBadge}>
                                {entry.database}
                              </span>
                            ) : null}
                            <span>{entry.durationMs} ms</span>
                            {entry.ok ? (
                              <span>{entry.rowsAffected} baris</span>
                            ) : null}
                          </div>
                          <code className={styles.logSql}>{entry.sql}</code>
                          {entry.error ? (
                            <span className={styles.logErrorText}>
                              {entry.error}
                            </span>
                          ) : null}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </>
          )}
        </div>
      </div>

      {toastMessage ? (
        <div className={styles.toast} role="status">
          {toastMessage}
        </div>
      ) : null}
    </div>
  );
}

export function MysqlServerOverlay() {
  const isManagerOpen = useMysqlServerStore((s) => s.isManagerOpen);
  const closeManager = useMysqlServerStore((s) => s.closeManager);

  if (!isManagerOpen) return null;

  return (
    <div
      className={styles.overlay}
      role="dialog"
      aria-modal="true"
      aria-label="Pengelola MySQL Server"
    >
      <MysqlServerScreen onBack={closeManager} />
    </div>
  );
}
