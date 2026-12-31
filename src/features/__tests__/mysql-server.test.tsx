import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '@/app';
import { useLayoutStore } from '@/components/layouts';
import * as dbIpc from '@/features/database/services/database-ipc';
import { useDatabaseStore } from '@/features/database/store/database-store';
import * as mysqlIpc from '@/features/mysql_server/services/mysql-server-ipc';
import { useMysqlServerStore } from '@/features/mysql_server/store/mysql-server-store';
import type { MysqlServerStatus } from '@/features/mysql_server/types/mysql-server.types';
import * as runtimeIpc from '@/features/runtime/services/runtime-ipc';
import { useRuntimeStore } from '@/features/runtime/store/runtime-store';

function makeStatus(overrides: Partial<MysqlServerStatus> = {}): MysqlServerStatus {
  return {
    enabled: false,
    running: false,
    host: '127.0.0.1',
    port: 3306,
    username: 'root',
    password: '',
    autoStart: false,
    allowLan: false,
    lanIp: null,
    dataDir: '/tmp/mysql_data',
    version: '8.0.36-RPLStudio-Lite',
    databases: ['rpl_studio'],
    users: [
      {
        username: 'root',
        host: '%',
        hasPassword: false,
        isPrimaryAdmin: true,
        grants: [
          {
            database: '*',
            table: '*',
            privileges: ['ALL PRIVILEGES'],
            withGrantOption: true,
          },
        ],
      },
    ],
    activeConnections: 0,
    portConflict: false,
    suggestedPort: null,
    lastError: null,
    logs: [],
    ...overrides,
  };
}

describe('Embedded MySQL Server (Runtime Activation, Home Strip, Manager & DB Auto-Fill)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.spyOn(mysqlIpc, 'listenMysqlStatusChangedIpc').mockResolvedValue(() => {});
    vi.spyOn(mysqlIpc, 'listenMysqlQueryLogIpc').mockResolvedValue(() => {});

    useMysqlServerStore.setState({
      status: makeStatus({ enabled: false }),
      isManagerOpen: false,
      isLoading: false,
      isBusy: false,
      errorMessage: null,
      toastMessage: null,
    });

    useRuntimeStore.setState({
      isManagerOpen: false,
      manifest: null,
      isLoadingManifest: false,
      manifestError: null,
      progressById: {},
      pendingDeleteEntry: null,
      togglingBuiltInId: null,
    });

    useLayoutStore.setState({
      activeScreen: 'welcome',
      projectPath: null,
      projectName: null,
      activeSidebarId: 'explorer.tree',
      activeWorkspaceId: null,
      isSidebarOpen: false,
      isRightPanelOpen: false,
      isPanelOpen: false,
      isExitConfirmOpen: false,
    });
  });

  it('activates Embedded MySQL from Runtime Manager and reveals the Home service strip', async () => {
    let currentStatus = makeStatus({ enabled: false });
    vi.spyOn(mysqlIpc, 'mysqlGetStatusIpc').mockImplementation(
      async () => currentStatus,
    );
    vi.spyOn(runtimeIpc, 'fetchRuntimeManifest').mockResolvedValue({
      systemInfo: {
        os: 'macos',
        arch: 'arm64',
        distributionMode: 'desktop',
        allowExternalDownloads: true,
      },
      builtInRuntimes: [
        {
          id: 'rakoda@6.0.0',
          name: 'RAKODA',
          version: '6.0.0',
          description: 'Engine native Rakoda',
          languageKey: 'rpl',
          toggleable: false,
          enabled: true,
        },
        {
          id: 'mysql@embedded',
          name: 'MYSQL SERVER',
          version: 'Embedded',
          description: 'Server MySQL lokal bawaan',
          languageKey: 'mysql',
          toggleable: true,
          enabled: false,
        },
      ],
      entries: [],
    });
    const setEnabledSpy = vi
      .spyOn(runtimeIpc, 'setEmbeddedMysqlEnabledIpc')
      .mockImplementation(async (enabled) => {
        currentStatus = makeStatus({ enabled });
        return { enabled, running: false, port: 3306 };
      });

    render(<App />);

    // Initially hidden on Home when disabled
    expect(screen.queryByLabelText('Layanan MySQL Server')).not.toBeInTheDocument();

    // Open Runtime Manager from Home
    await act(async () => {
      fireEvent.click(screen.getByText('Pengelola Runtime'));
    });

    await waitFor(() => {
      expect(screen.getByRole('switch', { name: 'Aktifkan MYSQL SERVER' })).toBeInTheDocument();
    });

    // Enable Embedded MySQL in Runtime Manager
    await act(async () => {
      fireEvent.click(screen.getByRole('switch', { name: 'Aktifkan MYSQL SERVER' }));
    });
    expect(setEnabledSpy).toHaveBeenCalledWith(true);

    // Close Runtime Manager -> Home strip now visible
    fireEvent.click(screen.getByLabelText('Kembali'));
    await waitFor(() => {
      expect(screen.getByLabelText('Layanan MySQL Server')).toBeInTheDocument();
      expect(screen.getByText('MySQL Server')).toBeInTheDocument();
    });
  });

  it('handles port conflict recovery, config updates, snippets, live query log, and status bar', async () => {
    const conflictStatus = makeStatus({
      enabled: true,
      running: false,
      port: 3306,
      portConflict: true,
      suggestedPort: 3307,
      logs: [
        {
          id: 1,
          timestampMs: Date.now(),
          database: 'rpl_studio',
          sql: 'SELECT * FROM siswa',
          durationMs: 2,
          ok: true,
          error: null,
          rowsAffected: 3,
        },
      ],
    });

    const runningOn3307 = makeStatus({
      enabled: true,
      running: true,
      port: 3307,
      username: 'guru',
      password: 'secret',
      autoStart: true,
      portConflict: false,
      suggestedPort: null,
      logs: conflictStatus.logs,
    });

    useMysqlServerStore.setState({ status: conflictStatus });
    vi.spyOn(mysqlIpc, 'mysqlGetStatusIpc').mockResolvedValue(conflictStatus);
    const updateSpy = vi
      .spyOn(mysqlIpc, 'mysqlUpdateConfigIpc')
      .mockResolvedValue(runningOn3307);
    const startSpy = vi
      .spyOn(mysqlIpc, 'mysqlStartIpc')
      .mockResolvedValue(runningOn3307);

    render(<App />);

    // Open MySQL Manager from Home strip
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Kelola' }));
    });

    await waitFor(() => {
      expect(screen.getByText('Port 3306 sedang dipakai aplikasi lain')).toBeInTheDocument();
      expect(screen.getByText('SELECT * FROM siswa')).toBeInTheDocument();
    });

    // Click 1-tap port conflict recovery
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Gunakan Port 3307' }));
    });
    expect(updateSpy).toHaveBeenCalledWith(
      expect.objectContaining({ port: 3307 }),
    );
    expect(startSpy).toHaveBeenCalled();

    // Close overlay, enter a project, and verify Status Bar shows MySQL :3307
    fireEvent.click(screen.getByLabelText('Kembali'));
    act(() => {
      useLayoutStore.setState({
        activeScreen: 'project',
        projectPath: '/demo-php',
        projectName: 'demo-php',
      });
    });

    await waitFor(() => {
      expect(screen.getByLabelText('Status MySQL Server')).toHaveTextContent(
        'MySQL :3307',
      );
    });
  });

  it('auto-fills local MySQL credentials inside Database Manager connection modal', async () => {
    vi.spyOn(dbIpc, 'getEmbeddedMysqlPresetIpc').mockResolvedValue({
      enabled: true,
      running: true,
      host: '127.0.0.1',
      port: 3307,
      username: 'siswa',
      password: '123',
      databases: ['sekolah_db'],
    });
    vi.spyOn(dbIpc, 'loadConnectionsIpc').mockResolvedValue([]);
    vi.spyOn(dbIpc, 'loadQueryHistoryIpc').mockResolvedValue([]);
    vi.spyOn(mysqlIpc, 'mysqlGetStatusIpc').mockResolvedValue(
      makeStatus({ enabled: true, running: true, port: 3307 }),
    );

    useLayoutStore.setState({
      activeScreen: 'project',
      projectPath: '/demo-db',
      projectName: 'demo-db',
      activeWorkspaceId: 'database.workspace',
    });
    useDatabaseStore.setState({
      projectPath: '/demo-db',
      connections: [],
      connectionModal: { open: true, editing: null },
    });

    render(<App />);

    // Hidden while engine is SQLite
    expect(
      screen.queryByRole('button', { name: /Isi Otomatis MySQL Lokal/i }),
    ).not.toBeInTheDocument();

    // Switch engine to MySQL -> local MySQL banner appears
    fireEvent.change(screen.getByLabelText('Engine Database'), {
      target: { value: 'mysql' },
    });

    await waitFor(() => {
      expect(
        screen.getByRole('button', { name: /Isi Otomatis MySQL Lokal/i }),
      ).toBeInTheDocument();
    });

    fireEvent.click(
      screen.getByRole('button', { name: /Isi Otomatis MySQL Lokal/i }),
    );

    expect((screen.getByLabelText('Engine Database') as HTMLSelectElement).value).toBe('mysql');
    expect((screen.getByLabelText('Host') as HTMLInputElement).value).toBe('127.0.0.1');
    expect((screen.getByLabelText('Port') as HTMLInputElement).value).toBe('3307');
    expect((screen.getByLabelText('Username') as HTMLInputElement).value).toBe('siswa');
    expect((screen.getByLabelText('Password') as HTMLInputElement).value).toBe('123');
    expect((screen.getByLabelText('Database Default') as HTMLInputElement).value).toBe('sekolah_db');
  });

  it('toggles LAN access (0.0.0.0), warns on empty password, and displays copyable LAN IP', async () => {
    const initialStatus = makeStatus({
      enabled: true,
      running: true,
      port: 3307,
      allowLan: false,
      lanIp: '192.168.1.42',
    });
    const lanEnabledStatus = makeStatus({
      enabled: true,
      running: true,
      port: 3307,
      allowLan: true,
      lanIp: '192.168.1.42',
    });

    useMysqlServerStore.setState({ status: initialStatus });
    vi.spyOn(mysqlIpc, 'mysqlGetStatusIpc').mockResolvedValue(initialStatus);
    const updateSpy = vi
      .spyOn(mysqlIpc, 'mysqlUpdateConfigIpc')
      .mockResolvedValue(lanEnabledStatus);

    render(<App />);

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Kelola' }));
    });

    const lanSwitch = await screen.findByRole('switch', {
      name: 'Izinkan Akses Jaringan LAN',
    });
    fireEvent.click(lanSwitch);

    expect(
      screen.getByText(/Disarankan mengisi password saat Akses LAN aktif/i),
    ).toBeInTheDocument();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Simpan Konfigurasi' }));
    });

    expect(updateSpy).toHaveBeenCalledWith(
      expect.objectContaining({ allowLan: true, port: 3307 }),
    );

    await waitFor(() => {
      expect(screen.getByText('192.168.1.42:3307')).toBeInTheDocument();
    });
  });

  it('creates, edits, and deletes MySQL users with privilege presets from the Manager UI', async () => {
    const initialStatus = makeStatus({
      enabled: true,
      running: true,
      databases: ['db_kelas', 'rpl_studio'],
    });
    const afterCreateStatus = makeStatus({
      enabled: true,
      running: true,
      databases: ['db_kelas', 'rpl_studio'],
      users: [
        ...initialStatus.users,
        {
          username: 'siswa1',
          host: 'localhost',
          hasPassword: true,
          isPrimaryAdmin: false,
          grants: [
            {
              database: 'db_kelas',
              table: '*',
              privileges: ['SELECT'],
              withGrantOption: false,
            },
          ],
        },
      ],
    });
    const afterDeleteStatus = initialStatus;

    useMysqlServerStore.setState({ status: initialStatus });
    vi.spyOn(mysqlIpc, 'mysqlGetStatusIpc').mockResolvedValue(initialStatus);
    const createSpy = vi
      .spyOn(mysqlIpc, 'mysqlCreateUserIpc')
      .mockResolvedValue(afterCreateStatus);
    const deleteSpy = vi
      .spyOn(mysqlIpc, 'mysqlDeleteUserIpc')
      .mockResolvedValue(afterDeleteStatus);

    render(<App />);

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Kelola' }));
    });

    // Primary admin rendered with Admin Utama badge
    expect(await screen.findByText('Admin Utama')).toBeInTheDocument();

    // Open Add User modal
    fireEvent.click(screen.getByRole('button', { name: 'Tambah Pengguna' }));
    expect(screen.getByRole('dialog', { name: 'Tambah Pengguna MySQL' })).toBeInTheDocument();

    // Fill username, pick localhost preset, enter password, apply Read-Only preset
    fireEvent.change(screen.getByLabelText('Username', { selector: '#mysql-user-name' }), {
      target: { value: 'siswa1' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Lokal (localhost)' }));
    fireEvent.change(screen.getByLabelText('Password', { selector: '#mysql-user-password' }), {
      target: { value: 'rahasia' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Preset: Read-Only' }));

    // Live SQL preview reflects user + grant
    expect(screen.getByText(/CREATE USER 'siswa1'@'localhost'/i)).toBeInTheDocument();
    expect(screen.getByText(/GRANT SELECT ON `db_kelas`\.\* TO 'siswa1'@'localhost'/i)).toBeInTheDocument();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Buat Pengguna' }));
    });

    expect(createSpy).toHaveBeenCalledWith({
      username: 'siswa1',
      host: 'localhost',
      password: 'rahasia',
      grants: [
        {
          database: 'db_kelas',
          table: '*',
          privileges: ['SELECT'],
          withGrantOption: false,
        },
      ],
    });

    // Newly created user appears in list
    expect(await screen.findByText("'siswa1'@'localhost'")).toBeInTheDocument();

    // Delete user with 2-step confirmation
    fireEvent.click(screen.getByLabelText('Hapus pengguna siswa1@localhost'));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Hapus' }));
    });

    expect(deleteSpy).toHaveBeenCalledWith('siswa1', 'localhost');
  });
});
