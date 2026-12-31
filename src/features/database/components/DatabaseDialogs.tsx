import { useEffect, useMemo, useState } from 'react';
import { open as openFileDialog } from '@tauri-apps/plugin-dialog';
import { Copy, Database, FolderOpen, Plus, Trash2, Zap } from 'lucide-react';
import { Button, Modal, Select } from '@/components/ui';
import { isTauriRuntime } from '@/core/ipc';
import { cn } from '@/utils/cn';
import {
  getEmbeddedMysqlPresetIpc,
  type EmbeddedMysqlPreset,
} from '../services/database-ipc';
import { useDatabaseStore } from '../store/database-store';
import type {
  AlterColumnSpec,
  ColumnInfo,
  CreateColumnSpec,
  DbConnectionConfig,
  DbEngine,
} from '../types/database.types';
import styles from './DatabaseWorkspace.module.scss';

const TYPE_PRESETS = [
  'INTEGER',
  'INT',
  'BIGINT',
  'SERIAL',
  'TEXT',
  'VARCHAR',
  'REAL',
  'DECIMAL',
  'BOOLEAN',
  'DATE',
  'DATETIME',
  'TIMESTAMP',
  'JSON',
  'BLOB',
];

interface DraftColumn extends CreateColumnSpec {
  length: string;
  originalName?: string | null;
}

function splitDataTypeAndLength(rawType: string): {
  baseType: string;
  length: string;
} {
  const trimmed = rawType.trim();
  const match = /^([A-Za-z_ ]+)\(([^)]+)\)$/.exec(trimmed);
  if (match) {
    return {
      baseType: match[1]!.trim().toUpperCase(),
      length: match[2]!.trim(),
    };
  }
  return {
    baseType: trimmed.toUpperCase() || 'TEXT',
    length: '',
  };
}

function columnInfoToDraft(col: ColumnInfo): DraftColumn {
  const { baseType, length } = splitDataTypeAndLength(col.dataType);
  return {
    originalName: col.name,
    name: col.name,
    dataType: TYPE_PRESETS.includes(baseType) ? baseType : 'TEXT',
    length,
    primaryKey: col.primaryKey,
    notNull: col.notNull,
    autoIncrement: col.autoIncrement,
    unique: col.unique,
    defaultValue: col.defaultValue ?? undefined,
  };
}

function resolveSqlitePath(input: string, projectPath: string): string {
  const trimmed = input.trim();
  // Already absolute Unix or Windows path
  if (trimmed.startsWith('/') || /^[a-zA-Z]:[\\/]/.test(trimmed)) {
    return trimmed;
  }
  let fileName = trimmed || 'database.db';
  if (
    !fileName.endsWith('.db') &&
    !fileName.endsWith('.sqlite') &&
    !fileName.endsWith('.sqlite3')
  ) {
    fileName = `${fileName}.db`;
  }
  if (!projectPath) return fileName;
  const cleanRoot = projectPath.replace(/[\\/]+$/, '');
  return `${cleanRoot}/${fileName}`;
}

function ConnectionModalInner({
  editing,
  onClose,
}: {
  editing: DbConnectionConfig | null;
  onClose: () => void;
}) {
  const projectPath = useDatabaseStore((s) => s.projectPath);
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
  const [localMysql, setLocalMysql] = useState<EmbeddedMysqlPreset | null>(null);

  useEffect(() => {
    let active = true;
    void getEmbeddedMysqlPresetIpc().then((preset) => {
      if (active && preset?.enabled && preset.running) {
        setLocalMysql(preset);
      }
    });
    return () => {
      active = false;
    };
  }, []);

  const handleAutofillLocalMysql = () => {
    if (!localMysql) return;
    setEngine('mysql');
    if (!name.trim()) {
      setName('MySQL Lokal RPL Studio');
    }
    setHost(localMysql.host || '127.0.0.1');
    setPort(String(localMysql.port || 3306));
    setUsername(localMysql.username || 'root');
    setPassword(localMysql.password || '');
    setDatabase(localMysql.databases[0] ?? '');
    setTestResult(null);
  };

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

  const buildConfig = (): DbConnectionConfig => {
    const resolvedSqlite =
      engine === 'sqlite' ? resolveSqlitePath(filePath, projectPath) : undefined;
    const parsedPort = Number(port);
    const validPort =
      Number.isInteger(parsedPort) && parsedPort >= 1 && parsedPort <= 65535
        ? parsedPort
        : engine === 'postgres'
          ? 5432
          : 3306;
    return {
      id: editing?.id ?? `conn-${Date.now()}`,
      name:
        name.trim() ||
        (engine === 'sqlite'
          ? (resolvedSqlite?.split(/[\\/]/).pop() ?? 'database.db')
          : `${engine.toUpperCase()} (${host})`),
      engine,
      filePath: resolvedSqlite,
      host: engine !== 'sqlite' ? host.trim() : undefined,
      port: engine !== 'sqlite' ? validPort : undefined,
      username: engine !== 'sqlite' ? username.trim() : undefined,
      password: engine !== 'sqlite' ? password : undefined,
      database: engine !== 'sqlite' ? database.trim() || undefined : undefined,
    };
  };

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
            <option value="sqlite">SQLITE</option>
            <option value="mysql">MYSQL / MARIADB</option>
            <option value="postgres">POSTGRESQL</option>
          </Select>
        </div>

        {engine === 'mysql' && localMysql?.running ? (
          <div className={styles.localMysqlBanner}>
            <div className={styles.localMysqlInfo}>
              <Database size={15} className={styles.localMysqlIcon} />
              <div className={styles.localMysqlText}>
                <div className={styles.localMysqlHeader}>
                  <strong>MySQL Lokal</strong>
                  <span className={cn(styles.localMysqlBadge, styles.localMysqlBadgeOn)}>
                    Aktif · :{localMysql.port}
                  </span>
                </div>
                <span>
                  Langsung isi host, port, username &amp; password secara otomatis.
                </span>
              </div>
            </div>
            <div className={styles.localMysqlBtns}>
              <Button
                variant="secondary"
                size="sm"
                leftIcon={<Zap size={12} />}
                onClick={handleAutofillLocalMysql}
              >
                Isi Otomatis MySQL Lokal
              </Button>
            </div>
          </div>
        ) : null}

        {engine === 'sqlite' ? (
          <div className={styles.formRow}>
            <label className={styles.fieldLabel} htmlFor="db-sqlite-path">
              Nama File SQLite (otomatis dibuat di folder proyek)
            </label>
            <div className={styles.inputWithBtn}>
              <input
                id="db-sqlite-path"
                type="text"
                className={styles.textInput}
                placeholder="Kosongkan untuk default (database.db)"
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
            <span className={styles.helperHint}>
              Target: <code>{resolveSqlitePath(filePath, projectPath)}</code>
            </span>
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
  const createTableModal = useDatabaseStore((s) => s.createTableModal);
  const connections = useDatabaseStore((s) => s.connections);
  const submitCreateTable = useDatabaseStore((s) => s.submitCreateTable);

  const engine: DbEngine =
    connections.find((c) => c.id === createTableModal?.connectionId)?.engine ??
    'sqlite';

  const [tableName, setTableName] = useState('');
  const [columns, setColumns] = useState<DraftColumn[]>([
    {
      name: 'id',
      dataType: engine === 'postgres' ? 'SERIAL' : engine === 'mysql' ? 'INT' : 'INTEGER',
      length: '',
      primaryKey: true,
      notNull: true,
      autoIncrement: true,
      unique: false,
    },
    {
      name: 'nama',
      dataType: engine === 'mysql' ? 'VARCHAR' : 'TEXT',
      length: engine === 'mysql' ? '255' : '',
      primaryKey: false,
      notNull: true,
      autoIncrement: false,
      unique: false,
    },
  ]);

  const updateCol = (idx: number, patch: Partial<DraftColumn>) => {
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
        length: '',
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

  const finalCols = useMemo<CreateColumnSpec[]>(
    () =>
      columns
        .filter((c) => c.name.trim().length > 0)
        .map((c) => ({
          name: c.name.trim(),
          dataType:
            c.length.trim().length > 0 && !c.dataType.includes('(')
              ? `${c.dataType.trim()}(${c.length.trim()})`
              : c.dataType.trim() || 'TEXT',
          primaryKey: c.primaryKey,
          notNull: c.notNull,
          autoIncrement: c.autoIncrement,
          unique: c.unique,
        })),
    [columns],
  );

  const previewSql = useMemo(() => {
    const tName = tableName.trim() || 'nama_tabel';
    const colLines = finalCols.map((c) => {
      const flags = [
        c.primaryKey ? 'PRIMARY KEY' : '',
        c.autoIncrement
          ? engine === 'mysql'
            ? 'AUTO_INCREMENT'
            : engine === 'sqlite'
              ? 'AUTOINCREMENT'
              : ''
          : '',
        c.notNull ? 'NOT NULL' : '',
        c.unique ? 'UNIQUE' : '',
      ]
        .filter(Boolean)
        .join(' ');
      return `  "${c.name}" ${c.dataType}${flags ? ` ${flags}` : ''}`;
    });
    return `CREATE TABLE "${tName}" (\n${colLines.join(',\n')}\n);`;
  }, [tableName, finalCols, engine]);

  const handleSubmit = async () => {
    if (!tableName.trim() || finalCols.length === 0) return;
    await submitCreateTable(tableName.trim(), finalCols);
  };

  return (
    <Modal
      open
      title="Buat Tabel"
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" size="sm" onClick={onClose}>
            Batal
          </Button>
          <Button
            variant="primary"
            size="sm"
            disabled={!tableName.trim() || finalCols.length === 0}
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

        <div className={styles.columnsHeaderRow}>
          <span className={styles.fieldLabel}>Kolom ({columns.length})</span>
          <button
            type="button"
            className={cn(styles.toolActionBtn, styles.toolActionTeal)}
            onClick={addCol}
          >
            <Plus size={12} />
            <span>Tambah Kolom</span>
          </button>
        </div>

        <div className={styles.columnsCardScroll}>
          {columns.map((col, idx) => (
            <div key={idx} className={styles.createColRow}>
              <div className={styles.createColTop}>
                <span className={styles.colIndexBadge}>{idx + 1}</span>
                <input
                  type="text"
                  className={cn(styles.textInput, styles.colNameInput)}
                  placeholder="Nama kolom"
                  aria-label={`Nama kolom ${idx + 1}`}
                  value={col.name}
                  onChange={(e) => updateCol(idx, { name: e.target.value })}
                />
                <Select
                  size="sm"
                  fullWidth
                  wrapperClassName={styles.colTypeSelect}
                  aria-label={`Tipe data kolom ${idx + 1}`}
                  value={
                    TYPE_PRESETS.includes(col.dataType.toUpperCase())
                      ? col.dataType.toUpperCase()
                      : 'TEXT'
                  }
                  onChange={(e) => updateCol(idx, { dataType: e.target.value })}
                >
                  {TYPE_PRESETS.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </Select>
                <input
                  type="text"
                  className={cn(styles.textInput, styles.colLengthInput)}
                  placeholder="Panjang"
                  aria-label={`Panjang kolom ${idx + 1}`}
                  value={col.length}
                  onChange={(e) => updateCol(idx, { length: e.target.value })}
                />
                <button
                  type="button"
                  className={cn(
                    styles.iconBtn,
                    styles.iconBtnDanger,
                    styles.colRemoveBtn,
                  )}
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
                  aria-pressed={col.primaryKey}
                  className={cn(
                    styles.constraintChip,
                    col.primaryKey && styles.chipPkActive,
                  )}
                  onClick={() =>
                    updateCol(idx, {
                      primaryKey: !col.primaryKey,
                      notNull: !col.primaryKey ? true : col.notNull,
                    })
                  }
                >
                  Primary Key
                </button>
                <button
                  type="button"
                  aria-pressed={col.notNull}
                  className={cn(
                    styles.constraintChip,
                    col.notNull && styles.chipNnActive,
                  )}
                  onClick={() => updateCol(idx, { notNull: !col.notNull })}
                >
                  Not Null
                </button>
                <button
                  type="button"
                  aria-pressed={col.autoIncrement}
                  className={cn(
                    styles.constraintChip,
                    col.autoIncrement && styles.chipAiActive,
                  )}
                  onClick={() => {
                    const nextAi = !col.autoIncrement;
                    updateCol(idx, {
                      autoIncrement: nextAi,
                      ...(nextAi
                        ? {
                            primaryKey: true,
                            notNull: true,
                            dataType:
                              engine === 'postgres'
                                ? 'SERIAL'
                                : engine === 'mysql'
                                  ? 'INT'
                                  : 'INTEGER',
                          }
                        : {}),
                    });
                  }}
                >
                  Auto Increment
                </button>
                <button
                  type="button"
                  aria-pressed={col.unique}
                  className={cn(
                    styles.constraintChip,
                    col.unique && styles.chipUqActive,
                  )}
                  onClick={() => updateCol(idx, { unique: !col.unique })}
                >
                  Unique
                </button>
              </div>
            </div>
          ))}
        </div>

        <pre className={styles.ddlPreview}>{previewSql}</pre>
      </div>
    </Modal>
  );
}

function EditTableModalInner({ onClose }: { onClose: () => void }) {
  const editTableModal = useDatabaseStore((s) => s.editTableModal);
  const connections = useDatabaseStore((s) => s.connections);
  const submitEditTable = useDatabaseStore((s) => s.submitEditTable);

  const engine: DbEngine =
    connections.find((c) => c.id === editTableModal?.connectionId)?.engine ??
    'sqlite';

  const [tableName, setTableName] = useState(editTableModal?.table ?? '');
  const [columns, setColumns] = useState<DraftColumn[]>(() =>
    editTableModal && editTableModal.columns.length > 0
      ? editTableModal.columns.map(columnInfoToDraft)
      : [
          {
            originalName: null,
            name: 'id',
            dataType:
              engine === 'postgres'
                ? 'SERIAL'
                : engine === 'mysql'
                  ? 'INT'
                  : 'INTEGER',
            length: '',
            primaryKey: true,
            notNull: true,
            autoIncrement: true,
            unique: false,
          },
        ],
  );
  const [saving, setSaving] = useState(false);

  const updateCol = (idx: number, patch: Partial<DraftColumn>) => {
    setColumns((prev) =>
      prev.map((col, i) => (i === idx ? { ...col, ...patch } : col)),
    );
  };

  const addCol = () => {
    setColumns((prev) => [
      ...prev,
      {
        originalName: null,
        name: '',
        dataType: 'TEXT',
        length: '',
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

  const finalCols = useMemo<AlterColumnSpec[]>(
    () =>
      columns
        .filter((c) => c.name.trim().length > 0)
        .map((c) => ({
          originalName: c.originalName ?? null,
          name: c.name.trim(),
          dataType:
            c.length.trim().length > 0 && !c.dataType.includes('(')
              ? `${c.dataType.trim()}(${c.length.trim()})`
              : c.dataType.trim() || 'TEXT',
          primaryKey: c.primaryKey,
          notNull: c.notNull,
          autoIncrement: c.autoIncrement,
          unique: c.unique,
          ...(c.defaultValue !== undefined
            ? { defaultValue: c.defaultValue }
            : {}),
        })),
    [columns],
  );

  const previewSql = useMemo(() => {
    const oldName = editTableModal?.table ?? 'tabel';
    const nextName = tableName.trim() || oldName;
    const colLines = finalCols.map((c) => {
      const flags = [
        c.primaryKey ? 'PRIMARY KEY' : '',
        c.autoIncrement
          ? engine === 'mysql'
            ? 'AUTO_INCREMENT'
            : engine === 'sqlite'
              ? 'AUTOINCREMENT'
              : ''
          : '',
        c.notNull ? 'NOT NULL' : '',
        c.unique ? 'UNIQUE' : '',
      ]
        .filter(Boolean)
        .join(' ');
      const tag = c.originalName
        ? c.originalName !== c.name
          ? ` -- rename dari "${c.originalName}"`
          : ''
        : ' -- kolom baru';
      return `  "${c.name}" ${c.dataType}${flags ? ` ${flags}` : ''}${tag}`;
    });
    const header =
      oldName !== nextName
        ? `-- Rename tabel "${oldName}" -> "${nextName}" (data tetap aman)\n`
        : `-- Perbarui struktur tabel "${nextName}" (data tetap aman)\n`;
    return `${header}CREATE TABLE "${nextName}" (\n${colLines.join(',\n')}\n);`;
  }, [editTableModal?.table, tableName, finalCols, engine]);

  const handleSubmit = async () => {
    if (!tableName.trim() || finalCols.length === 0 || saving) return;
    setSaving(true);
    try {
      await submitEditTable(tableName.trim(), finalCols);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open
      title={`Edit Tabel: ${editTableModal?.table ?? ''}`}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" size="sm" onClick={onClose}>
            Batal
          </Button>
          <Button
            variant="primary"
            size="sm"
            disabled={!tableName.trim() || finalCols.length === 0 || saving}
            onClick={() => void handleSubmit()}
          >
            {saving ? 'Menyimpan...' : 'Simpan Perubahan'}
          </Button>
        </>
      }
    >
      <div className={styles.modalForm}>
        <div className={styles.formRow}>
          <label className={styles.fieldLabel} htmlFor="edit-table-name">
            Nama Tabel
          </label>
          <input
            id="edit-table-name"
            type="text"
            className={styles.textInput}
            placeholder="Nama tabel"
            value={tableName}
            onChange={(e) => setTableName(e.target.value)}
          />
        </div>

        <div className={styles.columnsHeaderRow}>
          <span className={styles.fieldLabel}>Kolom ({columns.length})</span>
          <button
            type="button"
            className={cn(styles.toolActionBtn, styles.toolActionTeal)}
            onClick={addCol}
          >
            <Plus size={12} />
            <span>Tambah Kolom</span>
          </button>
        </div>

        <div className={styles.columnsCardScroll}>
          {columns.map((col, idx) => (
            <div key={col.originalName ?? `new-${idx}`} className={styles.createColRow}>
              <div className={styles.createColTop}>
                <span className={styles.colIndexBadge}>{idx + 1}</span>
                <input
                  type="text"
                  className={cn(styles.textInput, styles.colNameInput)}
                  placeholder="Nama kolom"
                  aria-label={`Edit nama kolom ${idx + 1}`}
                  value={col.name}
                  onChange={(e) => updateCol(idx, { name: e.target.value })}
                />
                <Select
                  size="sm"
                  fullWidth
                  wrapperClassName={styles.colTypeSelect}
                  aria-label={`Edit tipe data kolom ${idx + 1}`}
                  value={
                    TYPE_PRESETS.includes(col.dataType.toUpperCase())
                      ? col.dataType.toUpperCase()
                      : 'TEXT'
                  }
                  onChange={(e) => updateCol(idx, { dataType: e.target.value })}
                >
                  {TYPE_PRESETS.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </Select>
                <input
                  type="text"
                  className={cn(styles.textInput, styles.colLengthInput)}
                  placeholder="Panjang"
                  aria-label={`Edit panjang kolom ${idx + 1}`}
                  value={col.length}
                  onChange={(e) => updateCol(idx, { length: e.target.value })}
                />
                <button
                  type="button"
                  className={cn(
                    styles.iconBtn,
                    styles.iconBtnDanger,
                    styles.colRemoveBtn,
                  )}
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
                  aria-pressed={col.primaryKey}
                  className={cn(
                    styles.constraintChip,
                    col.primaryKey && styles.chipPkActive,
                  )}
                  onClick={() =>
                    updateCol(idx, {
                      primaryKey: !col.primaryKey,
                      notNull: !col.primaryKey ? true : col.notNull,
                    })
                  }
                >
                  Primary Key
                </button>
                <button
                  type="button"
                  aria-pressed={col.notNull}
                  className={cn(
                    styles.constraintChip,
                    col.notNull && styles.chipNnActive,
                  )}
                  onClick={() => updateCol(idx, { notNull: !col.notNull })}
                >
                  Not Null
                </button>
                <button
                  type="button"
                  aria-pressed={col.autoIncrement}
                  className={cn(
                    styles.constraintChip,
                    col.autoIncrement && styles.chipAiActive,
                  )}
                  onClick={() => {
                    const nextAi = !col.autoIncrement;
                    updateCol(idx, {
                      autoIncrement: nextAi,
                      ...(nextAi
                        ? {
                            primaryKey: true,
                            notNull: true,
                            dataType:
                              engine === 'postgres'
                                ? 'SERIAL'
                                : engine === 'mysql'
                                  ? 'INT'
                                  : 'INTEGER',
                          }
                        : {}),
                    });
                  }}
                >
                  Auto Increment
                </button>
                <button
                  type="button"
                  aria-pressed={col.unique}
                  className={cn(
                    styles.constraintChip,
                    col.unique && styles.chipUqActive,
                  )}
                  onClick={() => updateCol(idx, { unique: !col.unique })}
                >
                  Unique
                </button>
              </div>
            </div>
          ))}
        </div>

        <pre className={styles.ddlPreview}>{previewSql}</pre>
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
          ? `Insert into ${rowModal.table}`
          : `Edit Row in ${rowModal.table}`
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

function CreateDatabaseModalInner({
  connectionId,
  onClose,
}: {
  connectionId: string;
  onClose: () => void;
}) {
  const conn = useDatabaseStore((s) =>
    s.connections.find((c) => c.id === connectionId),
  );
  const submitCreateDatabase = useDatabaseStore((s) => s.submitCreateDatabase);

  const [dbName, setDbName] = useState('');
  const [localError, setLocalError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const trimmed = dbName.trim();
  const isValidName = /^[A-Za-z0-9_-]{1,64}$/.test(trimmed);
  const previewSql =
    conn?.engine === 'postgres'
      ? `CREATE DATABASE "${trimmed || 'nama_database'}";`
      : `CREATE DATABASE \`${trimmed || 'nama_database'}\`;`;

  const handleSubmit = async () => {
    if (!trimmed) {
      setLocalError('Nama database tidak boleh kosong.');
      return;
    }
    if (!isValidName) {
      setLocalError(
        'Gunakan huruf, angka, underscore (_), atau tanda hubung (-) tanpa spasi.',
      );
      return;
    }
    setLocalError(null);
    setSubmitting(true);
    const ok = await submitCreateDatabase(trimmed);
    setSubmitting(false);
    if (ok) {
      onClose();
    }
  };

  return (
    <Modal
      open
      title={`Buat Database Baru${conn ? ` (${conn.name})` : ''}`}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" size="sm" onClick={onClose}>
            Batal
          </Button>
          <Button
            variant="primary"
            size="sm"
            disabled={submitting || !trimmed}
            onClick={() => void handleSubmit()}
          >
            {submitting ? 'Membuat...' : 'Buat Database'}
          </Button>
        </>
      }
    >
      <div className={styles.formGrid}>
        <div className={styles.field}>
          <label className={styles.fieldLabel} htmlFor="db-create-name">
            Nama Database
          </label>
          <input
            id="db-create-name"
            type="text"
            autoFocus
            className={styles.textInput}
            placeholder="Contoh: wordpress, toko_db, sekolah"
            value={dbName}
            onChange={(e) => {
              setDbName(e.target.value);
              setLocalError(null);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                void handleSubmit();
              }
            }}
          />
        </div>

        <div className={styles.field}>
          <span className={styles.fieldLabel}>Pratinjau SQL</span>
          <pre className={styles.ddlPreview}>{previewSql}</pre>
        </div>

        {localError ? (
          <div className={styles.errorBanner} role="alert">
            {localError}
          </div>
        ) : null}
      </div>
    </Modal>
  );
}

export function DatabaseDialogs() {
  const connectionModal = useDatabaseStore((s) => s.connectionModal);
  const closeConnectionModal = useDatabaseStore((s) => s.closeConnectionModal);
  const createDatabaseModal = useDatabaseStore((s) => s.createDatabaseModal);
  const closeCreateDatabaseModal = useDatabaseStore(
    (s) => s.closeCreateDatabaseModal,
  );
  const dropDatabaseTarget = useDatabaseStore((s) => s.dropDatabaseTarget);
  const cancelDropDatabase = useDatabaseStore((s) => s.cancelDropDatabase);
  const confirmDropDatabase = useDatabaseStore((s) => s.confirmDropDatabase);
  const createTableModal = useDatabaseStore((s) => s.createTableModal);
  const closeCreateTableModal = useDatabaseStore((s) => s.closeCreateTableModal);
  const editTableModal = useDatabaseStore((s) => s.editTableModal);
  const closeEditTableModal = useDatabaseStore((s) => s.closeEditTableModal);
  const rowModal = useDatabaseStore((s) => s.rowModal);
  const dropTableTarget = useDatabaseStore((s) => s.dropTableTarget);
  const cancelDropTable = useDatabaseStore((s) => s.cancelDropTable);
  const confirmDropTable = useDatabaseStore((s) => s.confirmDropTable);
  const deleteRowTabId = useDatabaseStore((s) => s.deleteRowTabId);
  const cancelDeleteSelectedRow = useDatabaseStore(
    (s) => s.cancelDeleteSelectedRow,
  );
  const confirmDeleteSelectedRow = useDatabaseStore(
    (s) => s.confirmDeleteSelectedRow,
  );
  const cellPreview = useDatabaseStore((s) => s.cellPreview);
  const closeCellPreview = useDatabaseStore((s) => s.closeCellPreview);

  const [copiedCell, setCopiedCell] = useState(false);

  const handleCopyCell = async () => {
    if (!cellPreview) return;
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(cellPreview.value);
    }
    setCopiedCell(true);
    setTimeout(() => setCopiedCell(false), 1400);
  };

  return (
    <>
      {connectionModal.open ? (
        <ConnectionModalInner
          key={connectionModal.editing?.id ?? 'new'}
          editing={connectionModal.editing}
          onClose={closeConnectionModal}
        />
      ) : null}

      {createDatabaseModal ? (
        <CreateDatabaseModalInner
          key={createDatabaseModal.connectionId}
          connectionId={createDatabaseModal.connectionId}
          onClose={closeCreateDatabaseModal}
        />
      ) : null}

      <Modal
        open={Boolean(dropDatabaseTarget)}
        title="Hapus Database?"
        onClose={cancelDropDatabase}
        footer={
          <>
            <Button variant="secondary" size="sm" onClick={cancelDropDatabase}>
              Batal
            </Button>
            <Button
              variant="danger"
              size="sm"
              onClick={() => void confirmDropDatabase()}
            >
              Hapus Database
            </Button>
          </>
        }
      >
        <p className={styles.fieldLabel}>
          Apakah kamu yakin ingin menghapus database{' '}
          <strong>{dropDatabaseTarget?.database}</strong>? Semua tabel dan data
          di dalamnya akan hilang permanen.
        </p>
      </Modal>

      {createTableModal ? (
        <CreateTableModalInner
          key={`${createTableModal.connectionId}-${createTableModal.database}`}
          onClose={closeCreateTableModal}
        />
      ) : null}

      {editTableModal ? (
        <EditTableModalInner
          key={`${editTableModal.connectionId}-${editTableModal.database}-${editTableModal.table}`}
          onClose={closeEditTableModal}
        />
      ) : null}

      {rowModal ? (
        <RowModalInner key={`${rowModal.mode}-${rowModal.tabId}`} />
      ) : null}

      <Modal
        open={Boolean(dropTableTarget)}
        title="Drop Table"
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

      <Modal
        open={Boolean(deleteRowTabId)}
        title="Hapus Baris?"
        onClose={cancelDeleteSelectedRow}
        footer={
          <>
            <Button variant="secondary" size="sm" onClick={cancelDeleteSelectedRow}>
              Batal
            </Button>
            <Button
              variant="danger"
              size="sm"
              onClick={() => void confirmDeleteSelectedRow()}
            >
              Hapus Baris
            </Button>
          </>
        }
      >
        <p className={styles.fieldLabel}>
          Apakah kamu yakin ingin menghapus baris yang dipilih?
        </p>
      </Modal>

      <Modal
        open={Boolean(cellPreview)}
        title={cellPreview ? `Nilai Kolom: ${cellPreview.column}` : ''}
        onClose={closeCellPreview}
        footer={
          <>
            <Button variant="secondary" size="sm" onClick={closeCellPreview}>
              Tutup
            </Button>
            <Button
              variant="primary"
              size="sm"
              leftIcon={<Copy size={13} />}
              onClick={() => void handleCopyCell()}
            >
              {copiedCell ? 'Tersalin!' : 'Salin Nilai'}
            </Button>
          </>
        }
      >
        <pre className={styles.ddlPreview}>{cellPreview?.value ?? ''}</pre>
      </Modal>
    </>
  );
}
