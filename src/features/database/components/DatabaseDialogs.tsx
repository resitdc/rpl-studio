import { useState } from 'react';
import { open as openFileDialog } from '@tauri-apps/plugin-dialog';
import { FolderOpen, Plus, Trash2 } from 'lucide-react';
import { Button, Modal, Select } from '@/components/ui';
import { isTauriRuntime } from '@/core/ipc';
import { cn } from '@/utils/cn';
import { useDatabaseStore } from '../store/database-store';
import type {
  CreateColumnSpec,
  DbConnectionConfig,
  DbEngine,
} from '../types/database.types';
import styles from './DatabaseWorkspace.module.scss';

const COLUMN_TYPES = [
  'INTEGER',
  'TEXT',
  'VARCHAR(255)',
  'BIGINT',
  'REAL',
  'DECIMAL(10,2)',
  'BOOLEAN',
  'DATE',
  'DATETIME',
  'TIMESTAMP',
  'JSON',
  'BLOB',
];

function ConnectionModalInner({
  editing,
  onClose,
}: {
  editing: DbConnectionConfig | null;
  onClose: () => void;
}) {
  const saveConnection = useDatabaseStore((s) => s.saveConnection);
  const testConnection = useDatabaseStore((s) => s.testConnection);

  const [engine, setEngine] = useState<DbEngine>(editing?.engine ?? 'sqlite');
  const [name, setName] = useState(editing?.name ?? '');
  const [filePath, setFilePath] = useState(editing?.filePath ?? '');
  const [host, setHost] = useState(
    editing?.host ?? (engine === 'postgres' ? 'localhost' : '127.0.0.1'),
  );
  const [port, setPort] = useState(
    String(editing?.port ?? (engine === 'postgres' ? 5432 : 3306)),
  );
  const [username, setUsername] = useState(
    editing?.username ?? (engine === 'postgres' ? 'postgres' : 'root'),
  );
  const [password, setPassword] = useState(editing?.password ?? '');
  const [database, setDatabase] = useState(
    editing?.database ?? (engine === 'postgres' ? 'postgres' : ''),
  );
  const [testResult, setTestResult] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);
  const [isTesting, setIsTesting] = useState(false);

  const handleEngineChange = (nextEngine: DbEngine) => {
    setEngine(nextEngine);
    setTestResult(null);
    if (!editing) {
      if (nextEngine === 'mysql') {
        setHost('127.0.0.1');
        setPort('3306');
        setUsername('root');
        setDatabase('');
      } else if (nextEngine === 'postgres') {
        setHost('localhost');
        setPort('5432');
        setUsername('postgres');
        setDatabase('postgres');
      }
    }
  };

  const buildConfig = (): DbConnectionConfig => ({
    id: editing?.id ?? `conn-${Date.now()}`,
    name:
      name.trim() ||
      (engine === 'sqlite'
        ? filePath.split(/[\\/]/).pop() || 'SQLite DB'
        : `${engine.toUpperCase()} (${host})`),
    engine,
    filePath: engine === 'sqlite' ? filePath.trim() : undefined,
    host: engine !== 'sqlite' ? host.trim() : undefined,
    port: engine !== 'sqlite' ? Number(port) || undefined : undefined,
    username: engine !== 'sqlite' ? username.trim() : undefined,
    password: engine !== 'sqlite' ? password : undefined,
    database: engine !== 'sqlite' ? database.trim() || undefined : undefined,
  });

  const handleBrowseSqlite = async () => {
    if (!isTauriRuntime()) return;
    try {
      const selected = await openFileDialog({
        multiple: false,
        filters: [{ name: 'SQLite Database', extensions: ['db', 'sqlite', 'sqlite3'] }],
      });
      if (typeof selected === 'string') {
        setFilePath(selected);
        if (!name.trim()) {
          setName(selected.split(/[\\/]/).pop() ?? 'SQLite DB');
        }
      }
    } catch {
      // Ignore canceled picker
    }
  };

  const handleTest = async () => {
    setIsTesting(true);
    setTestResult(null);
    try {
      const msg = await testConnection(buildConfig());
      setTestResult({ ok: true, message: msg });
    } catch (err) {
      setTestResult({
        ok: false,
        message: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setIsTesting(false);
    }
  };

  const handleSave = async () => {
    await saveConnection(buildConfig());
  };

  return (
    <Modal
      open
      title={editing ? 'Edit Koneksi Database' : 'Koneksi Database Baru'}
      onClose={onClose}
      footer={
        <>
          <Button
            variant="ghost"
            size="sm"
            disabled={isTesting}
            onClick={() => void handleTest()}
          >
            {isTesting ? 'Menguji...' : 'Tes Koneksi'}
          </Button>
          <Button variant="secondary" size="sm" onClick={onClose}>
            Batal
          </Button>
          <Button variant="primary" size="sm" onClick={() => void handleSave()}>
            Simpan
          </Button>
        </>
      }
    >
      <div className={styles.modalForm}>
        <div className={styles.formRow}>
          <label className={styles.fieldLabel} htmlFor="db-engine-select">
            Engine Database
          </label>
          <Select
            id="db-engine-select"
            size="sm"
            fullWidth
            value={engine}
            onChange={(e) => handleEngineChange(e.target.value as DbEngine)}
          >
            <option value="sqlite">SQLite</option>
            <option value="mysql">MySQL / MariaDB</option>
            <option value="postgres">PostgreSQL</option>
          </Select>
        </div>

        <div className={styles.formRow}>
          <label className={styles.fieldLabel} htmlFor="db-conn-name">
            Nama Koneksi
          </label>
          <input
            id="db-conn-name"
            type="text"
            className={styles.textInput}
            placeholder="Mis. Database Sekolah"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </div>

        {engine === 'sqlite' ? (
          <div className={styles.formRow}>
            <label className={styles.fieldLabel} htmlFor="db-sqlite-path">
              Path File SQLite
            </label>
            <div className={styles.inputWithBtn}>
              <input
                id="db-sqlite-path"
                type="text"
                className={styles.textInput}
                placeholder="/path/to/database.sqlite"
                value={filePath}
                onChange={(e) => setFilePath(e.target.value)}
              />
              <Button
                variant="secondary"
                size="sm"
                leftIcon={<FolderOpen size={13} />}
                onClick={() => void handleBrowseSqlite()}
              >
                Pilih
              </Button>
            </div>
          </div>
        ) : (
          <>
            <div className={styles.formGrid2}>
              <div className={styles.formRow}>
                <label className={styles.fieldLabel} htmlFor="db-host">
                  Host
                </label>
                <input
                  id="db-host"
                  type="text"
                  className={styles.textInput}
                  value={host}
                  onChange={(e) => setHost(e.target.value)}
                />
              </div>
              <div className={styles.formRow}>
                <label className={styles.fieldLabel} htmlFor="db-port">
                  Port
                </label>
                <input
                  id="db-port"
                  type="number"
                  className={styles.textInput}
                  value={port}
                  onChange={(e) => setPort(e.target.value)}
                />
              </div>
            </div>

            <div className={styles.formGrid2}>
              <div className={styles.formRow}>
                <label className={styles.fieldLabel} htmlFor="db-user">
                  Username
                </label>
                <input
                  id="db-user"
                  type="text"
                  className={styles.textInput}
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                />
              </div>
              <div className={styles.formRow}>
                <label className={styles.fieldLabel} htmlFor="db-pass">
                  Password
                </label>
                <input
                  id="db-pass"
                  type="password"
                  className={styles.textInput}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              </div>
            </div>

            <div className={styles.formRow}>
              <label className={styles.fieldLabel} htmlFor="db-default-db">
                Database Default
              </label>
              <input
                id="db-default-db"
                type="text"
                className={styles.textInput}
                placeholder={engine === 'postgres' ? 'postgres' : 'Opsional'}
                value={database}
                onChange={(e) => setDatabase(e.target.value)}
              />
            </div>
          </>
        )}

        {testResult ? (
          <div
            className={testResult.ok ? styles.testStatusOk : styles.testStatusErr}
            role="status"
          >
            {testResult.message}
          </div>
        ) : null}
      </div>
    </Modal>
  );
}

function CreateTableModalInner({ onClose }: { onClose: () => void }) {
  const submitCreateTable = useDatabaseStore((s) => s.submitCreateTable);
  const [tableName, setTableName] = useState('');
  const [columns, setColumns] = useState<CreateColumnSpec[]>([
    {
      name: 'id',
      dataType: 'INTEGER',
      primaryKey: true,
      notNull: true,
      autoIncrement: true,
      unique: false,
    },
    {
      name: 'nama',
      dataType: 'TEXT',
      primaryKey: false,
      notNull: true,
      autoIncrement: false,
      unique: false,
    },
  ]);

  const updateCol = (idx: number, patch: Partial<CreateColumnSpec>) => {
    setColumns((prev) =>
      prev.map((col, i) => (i === idx ? { ...col, ...patch } : col)),
    );
  };

  const addCol = () => {
    setColumns((prev) => [
      ...prev,
      {
        name: '',
        dataType: 'TEXT',
        primaryKey: false,
        notNull: false,
        autoIncrement: false,
        unique: false,
      },
    ]);
  };

  const removeCol = (idx: number) => {
    setColumns((prev) => prev.filter((_, i) => i !== idx));
  };

  const handleSubmit = async () => {
    if (!tableName.trim()) return;
    const validCols = columns.filter((c) => c.name.trim().length > 0);
    if (validCols.length === 0) return;
    await submitCreateTable(tableName.trim(), validCols);
  };

  return (
    <Modal
      open
      title="Buat Tabel Baru"
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" size="sm" onClick={onClose}>
            Batal
          </Button>
          <Button
            variant="primary"
            size="sm"
            disabled={!tableName.trim()}
            onClick={() => void handleSubmit()}
          >
            Buat Tabel
          </Button>
        </>
      }
    >
      <div className={styles.modalForm}>
        <div className={styles.formRow}>
          <label className={styles.fieldLabel} htmlFor="create-table-name">
            Nama Tabel
          </label>
          <input
            id="create-table-name"
            type="text"
            className={styles.textInput}
            placeholder="Mis. siswa"
            value={tableName}
            onChange={(e) => setTableName(e.target.value)}
          />
        </div>

        <span className={styles.fieldLabel}>Daftar Kolom</span>
        {columns.map((col, idx) => (
          <div key={idx} className={styles.createColRow}>
            <div className={styles.createColTop}>
              <input
                type="text"
                className={styles.textInput}
                placeholder="Nama kolom"
                aria-label={`Nama kolom ${idx + 1}`}
                value={col.name}
                onChange={(e) => updateCol(idx, { name: e.target.value })}
              />
              <Select
                size="sm"
                fullWidth
                aria-label={`Tipe data kolom ${idx + 1}`}
                value={col.dataType}
                onChange={(e) => updateCol(idx, { dataType: e.target.value })}
              >
                {COLUMN_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </Select>
              <button
                type="button"
                className={cn(styles.iconBtn, styles.iconBtnDanger)}
                aria-label={`Hapus kolom ${idx + 1}`}
                disabled={columns.length <= 1}
                onClick={() => removeCol(idx)}
              >
                <Trash2 size={13} />
              </button>
            </div>
            <div className={styles.chipRow}>
              <button
                type="button"
                className={cn(
                  styles.constraintChip,
                  col.primaryKey && styles.constraintChipActive,
                )}
                onClick={() => updateCol(idx, { primaryKey: !col.primaryKey })}
              >
                Primary Key
              </button>
              <button
                type="button"
                className={cn(
                  styles.constraintChip,
                  col.notNull && styles.constraintChipActive,
                )}
                onClick={() => updateCol(idx, { notNull: !col.notNull })}
              >
                Not Null
              </button>
              <button
                type="button"
                className={cn(
                  styles.constraintChip,
                  col.autoIncrement && styles.constraintChipActive,
                )}
                onClick={() =>
                  updateCol(idx, { autoIncrement: !col.autoIncrement })
                }
              >
                Auto Increment
              </button>
              <button
                type="button"
                className={cn(
                  styles.constraintChip,
                  col.unique && styles.constraintChipActive,
                )}
                onClick={() => updateCol(idx, { unique: !col.unique })}
              >
                Unique
              </button>
            </div>
          </div>
        ))}

        <Button
          variant="ghost"
          size="sm"
          leftIcon={<Plus size={13} />}
          onClick={addCol}
        >
          Tambah Kolom
        </Button>
      </div>
    </Modal>
  );
}

function RowModalInner() {
  const rowModal = useDatabaseStore((s) => s.rowModal);
  const closeRowModal = useDatabaseStore((s) => s.closeRowModal);
  const submitRowModal = useDatabaseStore((s) => s.submitRowModal);

  const [values, setValues] = useState<Record<string, string>>(
    rowModal?.initialValues ?? {},
  );

  if (!rowModal) return null;

  return (
    <Modal
      open
      title={
        rowModal.mode === 'insert'
          ? `Tambah Baris (${rowModal.table})`
          : `Edit Baris (${rowModal.table})`
      }
      onClose={closeRowModal}
      footer={
        <>
          <Button variant="secondary" size="sm" onClick={closeRowModal}>
            Batal
          </Button>
          <Button
            variant="primary"
            size="sm"
            onClick={() => void submitRowModal(values)}
          >
            {rowModal.mode === 'insert' ? 'Simpan Baris' : 'Update Baris'}
          </Button>
        </>
      }
    >
      <div className={styles.modalForm}>
        {rowModal.columns.map((col) => (
          <div key={col.name} className={styles.formRow}>
            <label
              className={styles.fieldLabel}
              htmlFor={`row-field-${col.name}`}
            >
              {col.name} ({col.dataType})
              {col.primaryKey ? ' • PK' : ''}
              {col.autoIncrement ? ' • Auto' : ''}
            </label>
            <input
              id={`row-field-${col.name}`}
              type="text"
              className={styles.textInput}
              placeholder={
                col.autoIncrement && rowModal.mode === 'insert'
                  ? 'Kosongkan untuk auto increment'
                  : col.notNull
                    ? 'Wajib diisi'
                    : 'NULL'
              }
              value={values[col.name] ?? ''}
              onChange={(e) =>
                setValues((prev) => ({ ...prev, [col.name]: e.target.value }))
              }
            />
          </div>
        ))}
      </div>
    </Modal>
  );
}

export function DatabaseDialogs() {
  const connectionModal = useDatabaseStore((s) => s.connectionModal);
  const closeConnectionModal = useDatabaseStore((s) => s.closeConnectionModal);
  const createTableModal = useDatabaseStore((s) => s.createTableModal);
  const closeCreateTableModal = useDatabaseStore((s) => s.closeCreateTableModal);
  const rowModal = useDatabaseStore((s) => s.rowModal);
  const dropTableTarget = useDatabaseStore((s) => s.dropTableTarget);
  const cancelDropTable = useDatabaseStore((s) => s.cancelDropTable);
  const confirmDropTable = useDatabaseStore((s) => s.confirmDropTable);

  return (
    <>
      {connectionModal.open ? (
        <ConnectionModalInner
          key={connectionModal.editing?.id ?? 'new'}
          editing={connectionModal.editing}
          onClose={closeConnectionModal}
        />
      ) : null}

      {createTableModal ? (
        <CreateTableModalInner
          key={`${createTableModal.connectionId}-${createTableModal.database}`}
          onClose={closeCreateTableModal}
        />
      ) : null}

      {rowModal ? (
        <RowModalInner
          key={`${rowModal.mode}-${rowModal.tabId}`}
        />
      ) : null}

      <Modal
        open={Boolean(dropTableTarget)}
        title="Hapus Tabel?"
        onClose={cancelDropTable}
        footer={
          <>
            <Button variant="secondary" size="sm" onClick={cancelDropTable}>
              Batal
            </Button>
            <Button
              variant="danger"
              size="sm"
              onClick={() => void confirmDropTable()}
            >
              Drop Table
            </Button>
          </>
        }
      >
        <p className={styles.fieldLabel}>
          Apakah kamu yakin ingin menghapus tabel{' '}
          <strong>{dropTableTarget?.table}</strong>? Semua data di dalamnya akan
          hilang permanen.
        </p>
      </Modal>
    </>
  );
}
