import { useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  Eye,
  EyeOff,
  KeyRound,
  Pencil,
  Plus,
  Shield,
  Trash2,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { Button } from '@/components/ui';
import { cn } from '@/utils/cn';
import type {
  MysqlCreateUserRequest,
  MysqlGrant,
  MysqlUpdateUserRequest,
  MysqlUserInfo,
} from '../types/mysql-server.types';
import styles from './MysqlServerScreen.module.scss';

const PRIVILEGE_OPTIONS = [
  'ALL PRIVILEGES',
  'SELECT',
  'INSERT',
  'UPDATE',
  'DELETE',
  'CREATE',
  'DROP',
  'ALTER',
  'INDEX',
  'CREATE USER',
] as const;

const HOST_PRESETS = [
  { label: 'Semua Host (%)', value: '%' },
  { label: 'Lokal (localhost)', value: 'localhost' },
  { label: 'Subnet LAN', value: '192.168.1.%' },
] as const;

function formatGrantSummary(grant: MysqlGrant): string {
  const privs =
    grant.privileges.length > 0 ? grant.privileges.join(', ') : 'USAGE';
  const dbPart = grant.database === '*' ? '*' : `\`${grant.database}\``;
  const tblPart = grant.table === '*' ? '*' : `\`${grant.table}\``;
  const opt = grant.withGrantOption ? ' + GRANT' : '';
  return `${privs} ON ${dbPart}.${tblPart}${opt}`;
}

function buildSqlPreview(
  mode: 'create' | 'edit',
  username: string,
  host: string,
  password: string,
  clearPassword: boolean,
  grants: MysqlGrant[],
): string {
  const u = username.trim() || 'siswa1';
  const h = host.trim() || '%';
  const lines: string[] = [];

  if (mode === 'create') {
    const pwPart = password
      ? ` IDENTIFIED BY '${'•'.repeat(Math.min(password.length, 8))}'`
      : " IDENTIFIED BY ''";
    lines.push(`CREATE USER '${u}'@'${h}'${pwPart};`);
  } else if (clearPassword) {
    lines.push(`ALTER USER '${u}'@'${h}' IDENTIFIED BY '';`);
  } else if (password) {
    lines.push(
      `ALTER USER '${u}'@'${h}' IDENTIFIED BY '${'•'.repeat(Math.min(password.length, 8))}';`,
    );
  }

  for (const g of grants) {
    if (g.privileges.length === 0 && !g.withGrantOption) continue;
    const privs = g.privileges.length > 0 ? g.privileges.join(', ') : 'USAGE';
    const dbPart = g.database === '*' ? '*' : `\`${g.database}\``;
    const tblPart = g.table === '*' ? '*' : `\`${g.table}\``;
    const opt = g.withGrantOption ? ' WITH GRANT OPTION' : '';
    lines.push(`GRANT ${privs} ON ${dbPart}.${tblPart} TO '${u}'@'${h}'${opt};`);
  }

  if (lines.length === 0) {
    lines.push(`-- Tidak ada perubahan hak akses untuk '${u}'@'${h}'`);
  }
  return lines.join('\n');
}

interface UserModalProps {
  mode: 'create' | 'edit';
  initialUser: MysqlUserInfo | null;
  databases: string[];
  isBusy: boolean;
  onClose: () => void;
  onCreate: (req: MysqlCreateUserRequest) => Promise<boolean>;
  onUpdate: (req: MysqlUpdateUserRequest) => Promise<boolean>;
}

function MysqlUserModal({
  mode,
  initialUser,
  databases,
  isBusy,
  onClose,
  onCreate,
  onUpdate,
}: UserModalProps) {
  const defaultDb = databases[0] ?? '*';
  const [username, setUsername] = useState(initialUser?.username ?? '');
  const [host, setHost] = useState(initialUser?.host ?? '%');
  const [password, setPassword] = useState('');
  const [clearPassword, setClearPassword] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [grants, setGrants] = useState<MysqlGrant[]>(() => {
    if (initialUser) {
      return initialUser.grants.map((g) => ({
        ...g,
        privileges: [...g.privileges],
      }));
    }
    return [
      {
        database: defaultDb,
        table: '*',
        privileges: ['SELECT', 'INSERT', 'UPDATE', 'DELETE'],
        withGrantOption: false,
      },
    ];
  });
  const [validationError, setValidationError] = useState<string | null>(null);

  const applyPreset = (
    preset: 'crud' | 'db_all' | 'readonly' | 'full_admin',
  ) => {
    const dbTarget = databases[0] ?? '*';
    if (preset === 'full_admin') {
      setGrants([
        {
          database: '*',
          table: '*',
          privileges: ['ALL PRIVILEGES'],
          withGrantOption: true,
        },
      ]);
    } else if (preset === 'db_all') {
      setGrants([
        {
          database: dbTarget,
          table: '*',
          privileges: ['ALL PRIVILEGES'],
          withGrantOption: false,
        },
      ]);
    } else if (preset === 'readonly') {
      setGrants([
        {
          database: dbTarget,
          table: '*',
          privileges: ['SELECT'],
          withGrantOption: false,
        },
      ]);
    } else {
      setGrants([
        {
          database: dbTarget,
          table: '*',
          privileges: ['SELECT', 'INSERT', 'UPDATE', 'DELETE'],
          withGrantOption: false,
        },
      ]);
    }
  };

  const addGrantRule = () => {
    setGrants((prev) => [
      ...prev,
      {
        database: defaultDb,
        table: '*',
        privileges: ['SELECT'],
        withGrantOption: false,
      },
    ]);
  };

  const removeGrantRule = (index: number) => {
    setGrants((prev) => prev.filter((_, idx) => idx !== index));
  };

  const updateGrantField = (
    index: number,
    patch: Partial<MysqlGrant>,
  ) => {
    setGrants((prev) =>
      prev.map((item, idx) => (idx === index ? { ...item, ...patch } : item)),
    );
  };

  const togglePrivilege = (index: number, priv: string) => {
    setGrants((prev) =>
      prev.map((item, idx) => {
        if (idx !== index) return item;
        if (priv === 'ALL PRIVILEGES') {
          const hasAll = item.privileges.includes('ALL PRIVILEGES');
          return {
            ...item,
            privileges: hasAll ? [] : ['ALL PRIVILEGES'],
          };
        }
        const withoutAll = item.privileges.filter((p) => p !== 'ALL PRIVILEGES');
        const exists = withoutAll.includes(priv);
        return {
          ...item,
          privileges: exists
            ? withoutAll.filter((p) => p !== priv)
            : [...withoutAll, priv],
        };
      }),
    );
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const trimmedUser = username.trim();
    const trimmedHost = host.trim() || '%';
    if (!trimmedUser) {
      setValidationError('Username tidak boleh kosong.');
      return;
    }
    if (/['"`]/.test(trimmedUser)) {
      setValidationError('Username tidak boleh mengandung tanda kutip.');
      return;
    }
    setValidationError(null);

    const cleanedGrants = grants
      .map((g) => ({
        database: g.database.trim() || '*',
        table: g.table.trim() || '*',
        privileges: g.privileges,
        withGrantOption: g.withGrantOption,
      }))
      .filter((g) => g.privileges.length > 0 || g.withGrantOption);

    const ok =
      mode === 'create'
        ? await onCreate({
            username: trimmedUser,
            host: trimmedHost,
            password,
            grants: cleanedGrants,
          })
        : await onUpdate({
            username: trimmedUser,
            host: trimmedHost,
            password: clearPassword ? '' : password ? password : null,
            grants: cleanedGrants,
          });

    if (ok) {
      onClose();
    }
  };

  const sqlPreview = buildSqlPreview(
    mode,
    username,
    host,
    password,
    clearPassword,
    grants,
  );

  return (
    <div
      className={styles.modalBackdrop}
      role="dialog"
      aria-modal="true"
      aria-label={mode === 'create' ? 'Tambah Pengguna MySQL' : 'Edit Pengguna MySQL'}
    >
      <div className={styles.modalCard}>
        <div className={styles.modalHeader}>
          <div className={styles.modalTitleGroup}>
            <UserPlus size={16} className={styles.logIcon} />
            <h3 className={styles.modalTitle}>
              {mode === 'create'
                ? 'Tambah Pengguna MySQL'
                : `Edit '${initialUser?.username}'@'${initialUser?.host}'`}
            </h3>
          </div>
          <button
            type="button"
            className={styles.modalCloseBtn}
            aria-label="Tutup dialog pengguna"
            onClick={onClose}
          >
            <X size={16} />
          </button>
        </div>

        <form className={styles.modalBody} onSubmit={(e) => void handleSubmit(e)}>
          <div className={styles.formGrid}>
            <div className={styles.field}>
              <label className={styles.fieldLabel} htmlFor="mysql-user-name">
                Username
              </label>
              <input
                id="mysql-user-name"
                type="text"
                className={styles.input}
                value={username}
                disabled={mode === 'edit'}
                autoCorrect="off"
                autoCapitalize="none"
                spellCheck={false}
                placeholder="mis. siswa1"
                onChange={(e) => setUsername(e.target.value)}
              />
            </div>

            <div className={styles.field}>
              <label className={styles.fieldLabel} htmlFor="mysql-user-host">
                Host Diizinkan
              </label>
              <input
                id="mysql-user-host"
                type="text"
                className={styles.input}
                value={host}
                disabled={mode === 'edit'}
                autoCorrect="off"
                autoCapitalize="none"
                spellCheck={false}
                placeholder="%"
                onChange={(e) => setHost(e.target.value)}
              />
            </div>
          </div>

          {mode === 'create' ? (
            <div className={styles.presetChipsRow}>
              {HOST_PRESETS.map((preset) => (
                <button
                  key={preset.value}
                  type="button"
                  className={cn(
                    styles.presetChip,
                    host === preset.value && styles.presetChipActive,
                  )}
                  onClick={() => setHost(preset.value)}
                >
                  {preset.label}
                </button>
              ))}
            </div>
          ) : null}

          <div className={styles.field}>
            <label className={styles.fieldLabel} htmlFor="mysql-user-password">
              Password
            </label>
            <div className={styles.passwordWrap}>
              <input
                id="mysql-user-password"
                type={showPassword ? 'text' : 'password'}
                className={styles.input}
                value={password}
                disabled={clearPassword}
                autoComplete="new-password"
                placeholder={
                  mode === 'create'
                    ? 'Kosongkan untuk tanpa password'
                    : 'Biarkan kosong jika tidak ingin mengganti password'
                }
                onChange={(e) => setPassword(e.target.value)}
              />
              <button
                type="button"
                className={styles.eyeBtn}
                aria-label={
                  showPassword ? 'Sembunyikan password' : 'Tampilkan password'
                }
                onClick={() => setShowPassword((v) => !v)}
              >
                {showPassword ? <EyeOff size={15} /> : <Eye size={15} />}
              </button>
            </div>
            {mode === 'edit' ? (
              <label className={styles.checkboxLine}>
                <input
                  type="checkbox"
                  checked={clearPassword}
                  onChange={(e) => {
                    setClearPassword(e.target.checked);
                    if (e.target.checked) setPassword('');
                  }}
                />
                <span>Hapus password (izinkan login tanpa kata sandi)</span>
              </label>
            ) : null}
          </div>

          <div className={styles.grantsSection}>
            <div className={styles.grantsHeader}>
              <span className={styles.fieldLabel}>Hak Akses (Privileges)</span>
              <button
                type="button"
                className={styles.addRuleBtn}
                onClick={addGrantRule}
              >
                <Plus size={12} />
                <span>Tambah Aturan</span>
              </button>
            </div>

            <div className={styles.presetChipsRow}>
              <button
                type="button"
                className={styles.presetChip}
                onClick={() => applyPreset('crud')}
              >
                Preset: CRUD Data
              </button>
              <button
                type="button"
                className={styles.presetChip}
                onClick={() => applyPreset('db_all')}
              >
                Preset: Penuh 1 DB
              </button>
              <button
                type="button"
                className={styles.presetChip}
                onClick={() => applyPreset('readonly')}
              >
                Preset: Read-Only
              </button>
              <button
                type="button"
                className={styles.presetChip}
                onClick={() => applyPreset('full_admin')}
              >
                Preset: Admin Penuh
              </button>
            </div>

            {grants.length === 0 ? (
              <div className={styles.emptyLog}>
                Belum ada hak akses (hanya boleh login / USAGE). Klik &ldquo;Tambah
                Aturan&rdquo; atau pilih preset di atas.
              </div>
            ) : (
              <div className={styles.grantRulesList}>
                {grants.map((rule, idx) => {
                  const hasAll = rule.privileges.includes('ALL PRIVILEGES');
                  const dbOptions = Array.from(
                    new Set([
                      '*',
                      ...databases,
                      ...(rule.database && rule.database !== '*'
                        ? [rule.database]
                        : []),
                    ]),
                  );
                  return (
                    <div key={idx} className={styles.grantRuleCard}>
                      <div className={styles.grantScopeRow}>
                        <div className={styles.field}>
                          <label
                            className={styles.miniLabel}
                            htmlFor={`grant-db-${idx}`}
                          >
                            Database
                          </label>
                          <select
                            id={`grant-db-${idx}`}
                            className={styles.selectInput}
                            value={rule.database}
                            onChange={(e) =>
                              updateGrantField(idx, { database: e.target.value })
                            }
                          >
                            {dbOptions.map((db) => (
                              <option key={db} value={db}>
                                {db === '*' ? '* (Semua Database)' : db}
                              </option>
                            ))}
                          </select>
                        </div>

                        <div className={styles.field}>
                          <label
                            className={styles.miniLabel}
                            htmlFor={`grant-tbl-${idx}`}
                          >
                            Tabel
                          </label>
                          <input
                            id={`grant-tbl-${idx}`}
                            type="text"
                            className={styles.input}
                            value={rule.table}
                            placeholder="* (semua tabel)"
                            onChange={(e) =>
                              updateGrantField(idx, { table: e.target.value })
                            }
                          />
                        </div>

                        <button
                          type="button"
                          className={styles.removeRuleBtn}
                          aria-label={`Hapus aturan hak akses ${idx + 1}`}
                          title="Hapus aturan"
                          onClick={() => removeGrantRule(idx)}
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>

                      <div className={styles.privChipsGrid}>
                        {PRIVILEGE_OPTIONS.map((priv) => {
                          const active =
                            priv === 'ALL PRIVILEGES'
                              ? hasAll
                              : hasAll || rule.privileges.includes(priv);
                          return (
                            <button
                              key={priv}
                              type="button"
                              aria-pressed={active}
                              className={cn(
                                styles.privChip,
                                active && styles.privChipActive,
                                priv === 'ALL PRIVILEGES' &&
                                  active &&
                                  styles.privChipAll,
                              )}
                              onClick={() => togglePrivilege(idx, priv)}
                            >
                              {priv}
                            </button>
                          );
                        })}
                      </div>

                      <label className={styles.checkboxLine}>
                        <input
                          type="checkbox"
                          checked={rule.withGrantOption}
                          onChange={(e) =>
                            updateGrantField(idx, {
                              withGrantOption: e.target.checked,
                            })
                          }
                        />
                        <span>WITH GRANT OPTION (boleh meneruskan hak akses)</span>
                      </label>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div className={styles.sqlPreviewBox}>
            <span className={styles.miniLabel}>Pratinjau Perintah SQL</span>
            <pre className={styles.sqlPreviewCode}>{sqlPreview}</pre>
          </div>

          {validationError ? (
            <div className={styles.errorBanner} role="alert">
              <AlertTriangle size={14} />
              <span>{validationError}</span>
            </div>
          ) : null}

          <div className={styles.modalActions}>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={onClose}
            >
              Batal
            </Button>
            <Button
              type="submit"
              variant="primary"
              size="sm"
              disabled={isBusy}
            >
              {mode === 'create' ? 'Buat Pengguna' : 'Simpan Perubahan'}
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}

export function MysqlUsersSection({
  users,
  databases,
  isBusy,
  onCreateUser,
  onUpdateUser,
  onDeleteUser,
}: {
  users: MysqlUserInfo[];
  databases: string[];
  isBusy: boolean;
  onCreateUser: (req: MysqlCreateUserRequest) => Promise<boolean>;
  onUpdateUser: (req: MysqlUpdateUserRequest) => Promise<boolean>;
  onDeleteUser: (username: string, host: string) => Promise<boolean>;
}) {
  const [modalState, setModalState] = useState<
    | { open: false }
    | { open: true; mode: 'create'; user: null }
    | { open: true; mode: 'edit'; user: MysqlUserInfo }
  >({ open: false });
  const [confirmDeleteKey, setConfirmDeleteKey] = useState<string | null>(null);

  return (
    <section className={styles.card} aria-label="Pengguna dan Hak Akses">
      <div className={styles.cardHeaderRow}>
        <div className={styles.logTitleGroup}>
          <Users size={14} className={styles.logIcon} />
          <h2 className={styles.sectionTitle}>
            PENGGUNA &amp; HAK AKSES ({users.length})
          </h2>
        </div>
        <Button
          variant="primary"
          size="sm"
          leftIcon={<UserPlus size={13} />}
          disabled={isBusy}
          onClick={() =>
            setModalState({ open: true, mode: 'create', user: null })
          }
        >
          Tambah Pengguna
        </Button>
      </div>

      <p className={styles.usersHint}>
        Buat akun terpisah per siswa atau aplikasi lengkap dengan batasan host
        dan hak akses database/tabel. Perubahan lewat SQL (
        <code>CREATE USER</code>, <code>GRANT</code>, <code>REVOKE</code>) juga
        otomatis tampil di sini.
      </p>

      {users.length === 0 ? (
        <div className={styles.emptyLog}>
          Belum ada pengguna terdaftar.
        </div>
      ) : (
        <div className={styles.userList}>
          {users.map((user) => {
            const key = `${user.username}@${user.host}`;
            const isConfirming = confirmDeleteKey === key;
            return (
              <div key={key} className={styles.userCard}>
                <div className={styles.userCardTop}>
                  <div className={styles.userIdentity}>
                    <code className={styles.userAccountName}>
                      &apos;{user.username}&apos;@&apos;{user.host}&apos;
                    </code>
                    {user.isPrimaryAdmin ? (
                      <span className={styles.adminBadge}>
                        <Shield size={10} />
                        <span>Admin Utama</span>
                      </span>
                    ) : null}
                    <span
                      className={cn(
                        styles.passBadge,
                        user.hasPassword
                          ? styles.passBadgeSet
                          : styles.passBadgeEmpty,
                      )}
                    >
                      <KeyRound size={10} />
                      <span>
                        {user.hasPassword ? 'Password Aktif' : 'Tanpa Password'}
                      </span>
                    </span>
                  </div>

                  <div className={styles.userActions}>
                    {user.isPrimaryAdmin ? (
                      <span className={styles.adminLockedHint}>
                        Pengaturan Server
                      </span>
                    ) : isConfirming ? (
                      <div className={styles.confirmDeleteRow}>
                        <button
                          type="button"
                          className={styles.confirmDangerBtn}
                          disabled={isBusy}
                          onClick={async () => {
                            const ok = await onDeleteUser(
                              user.username,
                              user.host,
                            );
                            if (ok) setConfirmDeleteKey(null);
                          }}
                        >
                          Hapus
                        </button>
                        <button
                          type="button"
                          className={styles.cancelSmallBtn}
                          onClick={() => setConfirmDeleteKey(null)}
                        >
                          Batal
                        </button>
                      </div>
                    ) : (
                      <>
                        <button
                          type="button"
                          className={styles.userActionBtn}
                          aria-label={`Edit pengguna ${user.username}@${user.host}`}
                          title="Edit password & hak akses"
                          disabled={isBusy}
                          onClick={() =>
                            setModalState({
                              open: true,
                              mode: 'edit',
                              user,
                            })
                          }
                        >
                          <Pencil size={13} />
                        </button>
                        <button
                          type="button"
                          className={cn(
                            styles.userActionBtn,
                            styles.userActionDanger,
                          )}
                          aria-label={`Hapus pengguna ${user.username}@${user.host}`}
                          title="Hapus pengguna"
                          disabled={isBusy}
                          onClick={() => setConfirmDeleteKey(key)}
                        >
                          <Trash2 size={13} />
                        </button>
                      </>
                    )}
                  </div>
                </div>

                <div className={styles.userGrantsRow}>
                  {user.grants.length === 0 ? (
                    <span className={styles.grantChipMuted}>
                      USAGE ON *.* (Belum ada hak akses)
                    </span>
                  ) : (
                    user.grants.map((g, i) => (
                      <span key={i} className={styles.grantChip}>
                        {formatGrantSummary(g)}
                      </span>
                    ))
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {modalState.open ? (
        <MysqlUserModal
          mode={modalState.mode}
          initialUser={modalState.user}
          databases={databases}
          isBusy={isBusy}
          onClose={() => setModalState({ open: false })}
          onCreate={onCreateUser}
          onUpdate={onUpdateUser}
        />
      ) : null}
    </section>
  );
}
