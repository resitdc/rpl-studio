import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '@/app';
import { useLayoutStore } from '@/components/layouts';
import { eventBus } from '@/core/events';
import * as dbIpc from '@/features/database/services/database-ipc';
import { useDatabaseStore } from '@/features/database/store/database-store';

describe('Database Workspace (SQLite/MySQL/Postgres, 5 Tabs, Visual Create Table & Query History)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    useDatabaseStore.setState({
      projectPath: '/demo-db',
      isLowEndMode: false,
      isSidebarOpen: true,
      connections: [],
      expandedNodes: {},
      databasesByConn: {},
      schemasByConnDb: {},
      tablesByKey: {},
      columnsByTableKey: {},
      loadingNodes: {},
      tabs: [],
      activeTabId: null,
      queryHistory: [],
      connectionModal: { open: false, editing: null },
      createDatabaseModal: null,
      dropDatabaseTarget: null,
      createTableModal: null,
      editTableModal: null,
      rowModal: null,
      dropTableTarget: null,
      deleteRowTabId: null,
      cellPreview: null,
      errorMessage: null,
      toastMessage: null,
    });
    useLayoutStore.setState({
      activeScreen: 'project',
      projectPath: '/demo-db',
      projectName: 'demo-db',
      activeSidebarId: 'explorer.tree',
      activeWorkspaceId: 'database.workspace',
      isSidebarOpen: false,
      isPanelOpen: false,
      isExitConfirmOpen: false,
    });
  });

  it('auto-registers SQLite file on Explorer click and creates a table visually', async () => {
    vi.spyOn(dbIpc, 'saveConnectionsIpc').mockResolvedValue(undefined);
    vi.spyOn(dbIpc, 'listDatabasesIpc').mockResolvedValue(['main']);
    const listTablesSpy = vi
      .spyOn(dbIpc, 'listTablesIpc')
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce(['siswa']);
    const createTableSpy = vi
      .spyOn(dbIpc, 'createTableIpc')
      .mockResolvedValue('CREATE TABLE "siswa" (...)');

    useLayoutStore.setState({ activeWorkspaceId: null });
    render(<App />);

    // Emit database:openSqliteFile (as emitted by Explorer when clicking .sqlite)
    await act(async () => {
      eventBus.emit('database:openSqliteFile', {
        path: '/demo-db/sekolah.sqlite',
      });
    });

    await waitFor(() => {
      expect(useLayoutStore.getState().activeWorkspaceId).toBe(
        'database.workspace',
      );
      expect(screen.getAllByText('sekolah.sqlite').length).toBeGreaterThanOrEqual(1);
      expect(screen.getByRole('button', { name: 'Buat Tabel' })).toBeInTheDocument();
    });

    // Open Visual Create Table modal & test Length field + live DDL preview
    fireEvent.click(screen.getByRole('button', { name: 'Buat Tabel' }));
    fireEvent.change(screen.getByLabelText('Nama Tabel'), {
      target: { value: 'siswa' },
    });
    fireEvent.change(screen.getByLabelText('Tipe data kolom 2'), {
      target: { value: 'VARCHAR' },
    });
    fireEvent.change(screen.getByLabelText('Panjang kolom 2'), {
      target: { value: '120' },
    });
    expect(screen.getByText(/CREATE TABLE "siswa"/i)).toBeInTheDocument();
    expect(screen.getByText(/VARCHAR\(120\)/i)).toBeInTheDocument();
    await act(async () => {
      const btns = screen.getAllByRole('button', { name: 'Buat Tabel' });
      fireEvent.click(btns[btns.length - 1]!);
    });

    await waitFor(() => {
      expect(createTableSpy).toHaveBeenCalledWith(
        expect.objectContaining({ engine: 'sqlite', filePath: '/demo-db/sekolah.sqlite' }),
        'main',
        null,
        'siswa',
        expect.arrayContaining([
          expect.objectContaining({ name: 'id', primaryKey: true, autoIncrement: true }),
          expect.objectContaining({ name: 'nama', dataType: 'VARCHAR(120)', notNull: true }),
        ]),
      );
      expect(listTablesSpy).toHaveBeenCalledTimes(3);
      expect(screen.getAllByText('siswa').length).toBeGreaterThanOrEqual(1);
    });
  });

  it('supports Table Data CRUD, Structure sub-tab, and Low-End Mode Next pagination without getting stuck', async () => {
    const conn = {
      id: 'c1',
      name: 'School DB',
      engine: 'sqlite' as const,
      filePath: '/demo-db/school.db',
    };
    useDatabaseStore.setState({
      isLowEndMode: true,
      connections: [conn],
      expandedNodes: { 'conn:c1': true, 'db:c1:main': true },
      databasesByConn: { c1: ['main'] },
      tablesByKey: { 'c1::main::': ['users'] },
    });

    vi.spyOn(dbIpc, 'getTableStructureIpc').mockResolvedValue([
      {
        name: 'id',
        dataType: 'INTEGER',
        notNull: true,
        defaultValue: null,
        primaryKey: true,
        autoIncrement: true,
        unique: false,
      },
      {
        name: 'name',
        dataType: 'TEXT',
        notNull: true,
        defaultValue: null,
        primaryKey: false,
        autoIncrement: false,
        unique: false,
      },
    ]);

    const getDataSpy = vi
      .spyOn(dbIpc, 'getTableDataIpc')
      .mockResolvedValueOnce({
        columns: ['id', 'name'],
        rows: [
          [1, 'Ayu'],
          [2, 'Budi'],
        ],
        affectedRows: 0,
        durationMs: 4,
        totalCount: 25,
        hasMore: true,
        isResultSet: true,
      })
      .mockResolvedValueOnce({
        columns: ['id', 'name'],
        rows: [[21, 'Zara']],
        affectedRows: 0,
        durationMs: 3,
        totalCount: 25,
        hasMore: false,
        isResultSet: true,
      })
      .mockResolvedValueOnce({
        columns: ['id', 'name'],
        rows: [[21, 'Zara Updated']],
        affectedRows: 0,
        durationMs: 3,
        totalCount: 25,
        hasMore: false,
        isResultSet: true,
      })
      .mockResolvedValue({
        columns: ['id', 'name'],
        rows: [],
        affectedRows: 0,
        durationMs: 2,
        totalCount: 24,
        hasMore: false,
        isResultSet: true,
      });

    const updateRowSpy = vi.spyOn(dbIpc, 'updateRowIpc').mockResolvedValue(1);
    const deleteRowSpy = vi.spyOn(dbIpc, 'deleteRowIpc').mockResolvedValue(1);
    vi.spyOn(dbIpc, 'saveQueryHistoryIpc').mockResolvedValue(undefined);

    render(<App />);

    // Click table in sidebar to open Table Data tab
    await act(async () => {
      fireEvent.click(screen.getByText('users'));
    });

    await waitFor(() => {
      expect(getDataSpy).toHaveBeenCalledWith(conn, 'main', null, 'users', 20, 0);
      expect(screen.getByText('Ayu')).toBeInTheDocument();
      expect(screen.getByText(/Limit 20/)).toBeInTheDocument();
    });

    // Filter rows live & clear filter
    const filterInput = screen.getByLabelText('Filter baris tabel');
    fireEvent.change(filterInput, { target: { value: 'Budi' } });
    expect(screen.queryByText('Ayu')).not.toBeInTheDocument();
    expect(screen.getByText('Budi')).toBeInTheDocument();
    fireEvent.change(filterInput, { target: { value: '' } });
    expect(screen.getByText('Ayu')).toBeInTheDocument();

    // Sort by name column descending
    const nameHeader = screen.getByText('name');
    fireEvent.click(nameHeader); // asc
    fireEvent.click(nameHeader); // desc
    const bodyRows = Array.from(document.querySelectorAll('tbody tr'));
    expect(bodyRows[0]?.textContent).toContain('Budi');

    // Double-click cell opens Cell Inspector modal
    fireEvent.doubleClick(screen.getByText('Budi'));
    expect(screen.getByText('Nilai Kolom: name')).toBeInTheDocument();
    fireEvent.click(screen.getAllByRole('button', { name: 'Tutup' })[0]!);

    // Next button MUST be enabled in Low-End Mode when hasMore === true
    const nextBtn = screen.getByLabelText('Halaman Berikutnya');
    expect(nextBtn).not.toBeDisabled();
    await act(async () => {
      fireEvent.click(nextBtn);
    });

    await waitFor(() => {
      expect(getDataSpy).toHaveBeenCalledWith(conn, 'main', null, 'users', 20, 20);
      expect(screen.getByText('Zara')).toBeInTheDocument();
    });

    // Select row and open Edit Row dialog
    fireEvent.click(screen.getByText('Zara'));
    fireEvent.click(screen.getByRole('button', { name: /Edit Row/i }));
    fireEvent.change(screen.getByLabelText(/name \(TEXT\)/i), {
      target: { value: 'Zara Updated' },
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Update Baris' }));
    });
    expect(updateRowSpy).toHaveBeenCalledWith(
      conn,
      'main',
      null,
      'users',
      { id: 21 },
      { name: 'Zara Updated' },
    );

    // Select row and confirm Delete Row modal
    fireEvent.click(screen.getByText('Zara Updated'));
    fireEvent.click(screen.getByRole('button', { name: /Delete Row/i }));
    expect(screen.getByText('Hapus Baris?')).toBeInTheDocument();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Hapus Baris' }));
    });
    expect(deleteRowSpy).toHaveBeenCalledWith(conn, 'main', null, 'users', {
      id: 21,
    });

    // Switch to Structure sub-tab
    fireEvent.click(screen.getByRole('button', { name: 'Structure' }));
    expect(screen.getByText('PK')).toBeInTheDocument();
    expect(screen.getByText('AI')).toBeInTheDocument();
  });

  it('runs SQL queries with autocomplete suggestions and logs to Query History', async () => {
    const conn = {
      id: 'c1',
      name: 'School DB',
      engine: 'sqlite' as const,
      filePath: '/demo-db/school.db',
    };
    useDatabaseStore.setState({
      connections: [conn],
      expandedNodes: { 'conn:c1': true, 'db:c1:main': true },
      databasesByConn: { c1: ['main'] },
      tablesByKey: { 'c1::main::': ['students'] },
    });

    const execSpy = vi.spyOn(dbIpc, 'executeQueryIpc').mockResolvedValue({
      columns: ['total'],
      rows: [[42]],
      affectedRows: 0,
      durationMs: 7,
      totalCount: null,
      hasMore: false,
      isResultSet: true,
    });
    const saveHistSpy = vi
      .spyOn(dbIpc, 'saveQueryHistoryIpc')
      .mockResolvedValue(undefined);

    render(<App />);

    // Open SQL Editor from connection action button (lazy Monaco pane)
    fireEvent.click(screen.getByLabelText('SQL Editor School DB'));
    const sqlBox = await screen.findByTestId('monaco-editor-mock');
    fireEvent.change(sqlBox, { target: { value: 'SELECT COUNT(*) AS total FROM stu' } });

    // Autocomplete suggests `students` table
    fireEvent.click(screen.getByRole('button', { name: 'students' }));
    expect((sqlBox as HTMLTextAreaElement).value).toContain('students');

    // Run query
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Run/i }));
    });

    await waitFor(() => {
      expect(execSpy).toHaveBeenCalled();
      expect(screen.getByText('42')).toBeInTheDocument();
      expect(saveHistSpy).toHaveBeenCalled();
    });

    // Open Query History tab and verify entry + Clear History
    fireEvent.click(screen.getByLabelText('Query History'));
    expect(screen.getByText(/SELECT COUNT\(\*\) AS total FROM students/)).toBeInTheDocument();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Clear History/i }));
    });
    expect(screen.getByText('Belum ada riwayat query.')).toBeInTheDocument();
  });

  it('resolves relative SQLite filenames into project directory and supports right-click tree context menu', async () => {
    const saveConnSpy = vi
      .spyOn(dbIpc, 'saveConnectionsIpc')
      .mockResolvedValue(undefined);
    vi.spyOn(dbIpc, 'listDatabasesIpc').mockResolvedValue(['main']);
    vi.spyOn(dbIpc, 'listTablesIpc').mockResolvedValue(['kelas']);

    render(<App />);

    // Open New Connection dialog from sidebar header
    fireEvent.click(screen.getByLabelText('Tambah Koneksi'));
    fireEvent.change(screen.getByLabelText('Nama Koneksi'), {
      target: { value: 'DB Lokal' },
    });
    fireEvent.change(screen.getByLabelText(/Nama File SQLite/i), {
      target: { value: 'akademik' },
    });
    expect(screen.getByText('/demo-db/akademik.db')).toBeInTheDocument();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Simpan' }));
    });

    await waitFor(() => {
      expect(saveConnSpy).toHaveBeenCalledWith(
        '/demo-db',
        expect.arrayContaining([
          expect.objectContaining({
            name: 'DB Lokal',
            engine: 'sqlite',
            filePath: '/demo-db/akademik.db',
          }),
        ]),
      );
    });

    // Right-click connection node in tree to open context menu
    const connNode = screen.getByTitle('DB Lokal');
    fireEvent.contextMenu(connNode);
    expect(screen.getByRole('menu')).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: 'Open SQL Editor' })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: 'Edit Connection' })).toBeInTheDocument();
  });

  it('shows SQL diagnostics and quick fix ONLY after clicking Run (not while typing)', async () => {
    const conn = {
      id: 'c1',
      name: 'School DB',
      engine: 'sqlite' as const,
      filePath: '/demo-db/school.db',
    };
    useDatabaseStore.setState({
      connections: [conn],
      expandedNodes: { 'conn:c1': true, 'db:c1:main': true },
      databasesByConn: { c1: ['main'] },
      tablesByKey: { 'c1::main::': ['Siswa'] },
    });

    vi.spyOn(dbIpc, 'executeQueryIpc').mockRejectedValue(
      new Error('near "1": syntax error in SELECT * FROM Siswa linit 1 at offset 26'),
    );
    vi.spyOn(dbIpc, 'saveQueryHistoryIpc').mockResolvedValue(undefined);

    render(<App />);
    fireEvent.click(screen.getByLabelText('SQL Editor School DB'));
    const sqlBox = await screen.findByTestId('monaco-editor-mock');

    // Typing an invalid query must NOT show diagnostics yet
    fireEvent.change(sqlBox, { target: { value: 'SELECT * FROM Siswa linit 1' } });
    expect(screen.queryByText(/Salah ketik kata kunci SQL/i)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Terapkan Perbaikan/i })).not.toBeInTheDocument();

    // Clicking Run reveals the diagnostic and 1-click Quick Fix
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Run/i }));
    });

    await waitFor(() => {
      expect(screen.getByText(/Salah ketik kata kunci SQL: "linit"/i)).toBeInTheDocument();
      expect(
        screen.getByRole('button', { name: /Terapkan Perbaikan: Ubah "linit" → "LIMIT"/i }),
      ).toBeInTheDocument();
    });

    // Applying Quick Fix updates SQL and clears diagnostics until next Run
    fireEvent.click(
      screen.getByRole('button', { name: /Terapkan Perbaikan: Ubah "linit" → "LIMIT"/i }),
    );
    expect((sqlBox as HTMLTextAreaElement).value).toBe('SELECT * FROM Siswa LIMIT 1');
    expect(screen.queryByText(/Salah ketik kata kunci SQL/i)).not.toBeInTheDocument();
  });

  it('visually edits an existing table structure (rename table, rename column, add column) and refreshes open tabs', async () => {
    const conn = {
      id: 'c1',
      name: 'School DB',
      engine: 'sqlite' as const,
      filePath: '/demo-db/school.db',
    };
    useDatabaseStore.setState({
      connections: [conn],
      expandedNodes: { 'conn:c1': true, 'db:c1:main': true },
      databasesByConn: { c1: ['main'] },
      tablesByKey: { 'c1::main::': ['students'] },
    });

    const initialCols = [
      {
        name: 'id',
        dataType: 'INTEGER',
        notNull: true,
        defaultValue: null,
        primaryKey: true,
        autoIncrement: true,
        unique: false,
      },
      {
        name: 'name',
        dataType: 'VARCHAR(100)',
        notNull: true,
        defaultValue: null,
        primaryKey: false,
        autoIncrement: false,
        unique: false,
      },
    ];
    const updatedCols = [
      initialCols[0]!,
      { ...initialCols[1]!, name: 'nama', unique: true },
      {
        name: 'kelas',
        dataType: 'TEXT',
        notNull: false,
        defaultValue: null,
        primaryKey: false,
        autoIncrement: false,
        unique: false,
      },
    ];

    vi.spyOn(dbIpc, 'getTableStructureIpc')
      .mockResolvedValueOnce(initialCols)
      .mockResolvedValueOnce(initialCols)
      .mockResolvedValue(updatedCols);
    vi.spyOn(dbIpc, 'getTableDataIpc').mockResolvedValue({
      columns: ['id', 'nama', 'kelas'],
      rows: [[1, 'Ayu', '11 RPL']],
      affectedRows: 0,
      durationMs: 2,
      totalCount: 1,
      hasMore: false,
      isResultSet: true,
    });
    const alterSpy = vi
      .spyOn(dbIpc, 'alterTableIpc')
      .mockResolvedValue('ALTER TABLE "students" ...');
    vi.spyOn(dbIpc, 'listTablesIpc').mockResolvedValue(['siswa']);
    vi.spyOn(dbIpc, 'saveQueryHistoryIpc').mockResolvedValue(undefined);

    render(<App />);

    // Open table and switch to Structure sub-tab
    await act(async () => {
      fireEvent.click(screen.getByText('students'));
    });
    fireEvent.click(screen.getByRole('button', { name: 'Structure' }));

    // Click Edit Tabel button in Structure toolbar
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Edit Tabel' }));
    });

    expect(await screen.findByText('Edit Tabel: students')).toBeInTheDocument();
    expect((screen.getByLabelText('Edit panjang kolom 2') as HTMLInputElement).value).toBe('100');

    // Rename table students -> siswa, rename column 2 name -> nama, add column 3 kelas
    fireEvent.change(screen.getByLabelText('Nama Tabel'), {
      target: { value: 'siswa' },
    });
    fireEvent.change(screen.getByLabelText('Edit nama kolom 2'), {
      target: { value: 'nama' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Tambah Kolom/i }));
    fireEvent.change(screen.getByLabelText('Edit nama kolom 3'), {
      target: { value: 'kelas' },
    });

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Simpan Perubahan' }));
    });

    await waitFor(() => {
      expect(alterSpy).toHaveBeenCalledWith(
        conn,
        'main',
        null,
        'students',
        'siswa',
        expect.arrayContaining([
          expect.objectContaining({ originalName: 'id', name: 'id' }),
          expect.objectContaining({ originalName: 'name', name: 'nama', dataType: 'VARCHAR(100)' }),
          expect.objectContaining({ originalName: null, name: 'kelas', dataType: 'TEXT' }),
        ]),
      );
      expect(screen.getAllByText('siswa').length).toBeGreaterThanOrEqual(1);
    });
  });

  it('creates and drops a MySQL database directly from Database Manager sidebar', async () => {
    const conn = {
      id: 'mysql-1',
      name: 'MySQL Lokal',
      engine: 'mysql' as const,
      host: '127.0.0.1',
      port: 3306,
      username: 'root',
      password: '',
    };
    useDatabaseStore.setState({
      connections: [conn],
      expandedNodes: { 'conn:mysql-1': true },
      databasesByConn: { 'mysql-1': ['rpl_studio'] },
    });

    const createDbSpy = vi
      .spyOn(dbIpc, 'createDatabaseIpc')
      .mockResolvedValue('wordpress');
    const dropDbSpy = vi
      .spyOn(dbIpc, 'dropDatabaseIpc')
      .mockResolvedValue(undefined);
    const listDbsSpy = vi
      .spyOn(dbIpc, 'listDatabasesIpc')
      .mockResolvedValueOnce(['rpl_studio', 'wordpress'])
      .mockResolvedValueOnce(['rpl_studio']);
    vi.spyOn(dbIpc, 'listTablesIpc').mockResolvedValue([]);
    vi.spyOn(dbIpc, 'saveQueryHistoryIpc').mockResolvedValue(undefined);

    render(<App />);

    // Open Create Database modal from MySQL connection row
    fireEvent.click(screen.getByLabelText('Buat Database di MySQL Lokal'));
    expect(screen.getByText('Buat Database Baru (MySQL Lokal)')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Nama Database'), {
      target: { value: 'wordpress' },
    });
    expect(screen.getByText('CREATE DATABASE `wordpress`;')).toBeInTheDocument();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Buat Database' }));
    });

    await waitFor(() => {
      expect(createDbSpy).toHaveBeenCalledWith(conn, 'wordpress');
      expect(screen.getAllByText('wordpress').length).toBeGreaterThanOrEqual(1);
    });

    // Drop the created database with confirmation
    fireEvent.click(screen.getByLabelText('Hapus Database wordpress'));
    expect(screen.getByText('Hapus Database?')).toBeInTheDocument();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Hapus Database' }));
    });

    await waitFor(() => {
      expect(dropDbSpy).toHaveBeenCalledWith(conn, 'wordpress');
      expect(listDbsSpy).toHaveBeenCalledTimes(2);
      expect(screen.queryByLabelText('Hapus Database wordpress')).not.toBeInTheDocument();
    });
  });
});
