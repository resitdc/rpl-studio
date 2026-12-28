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
      createTableModal: null,
      rowModal: null,
      dropTableTarget: null,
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
      expect(screen.getByText('sekolah.sqlite')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Buat Tabel' })).toBeInTheDocument();
    });

    // Open Visual Create Table modal
    fireEvent.click(screen.getByRole('button', { name: 'Buat Tabel' }));
    fireEvent.change(screen.getByLabelText('Nama Tabel'), {
      target: { value: 'siswa' },
    });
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
          expect.objectContaining({ name: 'nama', notNull: true }),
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
      });

    const updateRowSpy = vi.spyOn(dbIpc, 'updateRowIpc').mockResolvedValue(1);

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
      { id: 21, name: 'Zara Updated' },
    );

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

    // Open SQL Editor from connection action button
    fireEvent.click(screen.getByLabelText('SQL Editor School DB'));
    const sqlBox = screen.getByLabelText('SQL Editor');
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
});
