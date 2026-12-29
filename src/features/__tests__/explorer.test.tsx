import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '@/app';
import { useLayoutStore } from '@/components/layouts';
import { eventBus } from '@/core/events';
import * as agyIpc from '@/features/antigravity/services/antigravity-ipc';
import { useAntigravityStore } from '@/features/antigravity/store/antigravity-store';
import * as editorIpc from '@/features/editor/services/editor-ipc';
import * as explorerIpc from '@/features/explorer/services/explorer-ipc';
import { useExplorerStore } from '@/features/explorer/store/explorer-store';

describe('Explorer Feature & Project Workbench', () => {
  beforeEach(() => {
    useLayoutStore.setState({
      activeScreen: 'welcome',
      projectPath: null,
      projectName: null,
      activeSidebarId: 'explorer.tree',
      activeWorkspaceId: null,
      isSidebarOpen: true,
      isPanelOpen: false,
      isExitConfirmOpen: false,
    });
    useExplorerStore.setState({
      rootPath: null,
      rootName: null,
      entriesByDir: {},
      expandedPaths: {},
      selectedPath: null,
      clipboard: null,
      renamingPath: null,
      contextMenu: null,
      isLoading: false,
      errorMessage: null,
      dialog: null,
    });
    useAntigravityStore.setState({
      composerAttachments: [],
    });
  });

  it('transitions from Welcome to Project Workbench on workspace:opened and emits file:openRequested', async () => {
    vi.spyOn(explorerIpc, 'readDirectory').mockImplementation(async (dir) =>
      dir === '/demo'
        ? [
            { name: 'src', path: '/demo/src', isDir: true, extension: null },
            { name: 'main.rpl', path: '/demo/main.rpl', isDir: false, extension: 'rpl' },
          ]
        : [],
    );
    vi.spyOn(editorIpc, 'findWorkspaceEntryFile').mockResolvedValue(null);
    vi.spyOn(editorIpc, 'readFileContent').mockResolvedValue({
      path: '/demo/main.rpl',
      fileName: 'main.rpl',
      content: 'cetak 1',
      sizeBytes: 7,
    });

    const onOpen = vi.fn();
    const unsubscribe = eventBus.on('file:openRequested', onOpen);

    await act(async () => {
      await useExplorerStore.getState().setRootPath('/demo');
    });
    render(<App />);

    // Automatically transitioned to ProjectScreen (WorkbenchLayout)
    expect(screen.getByText('TERMINAL')).toBeInTheDocument();
    expect(screen.getByText('UTF-8')).toBeInTheDocument();

    const fileItem = await screen.findByText('main.rpl');
    await act(async () => {
      fireEvent.click(fileItem);
    });

    expect(onOpen).toHaveBeenCalledWith({ path: '/demo/main.rpl' });
    unsubscribe();
  });

  it('loads and refreshes Explorer immediately when workspace:opened is emitted by another feature (e.g. Buat Project)', async () => {
    let callCount = 0;
    vi.spyOn(explorerIpc, 'readDirectory').mockImplementation(async (dir) => {
      callCount += 1;
      if (dir === '/Users/dev/Documents/RPLProjects/Test002') {
        return callCount === 1
          ? [
              { name: 'assets', path: `${dir}/assets`, isDir: true, extension: null },
              { name: 'index.html', path: `${dir}/index.html`, isDir: false, extension: 'html' },
            ]
          : [
              { name: 'assets', path: `${dir}/assets`, isDir: true, extension: null },
              { name: 'index.html', path: `${dir}/index.html`, isDir: false, extension: 'html' },
              { name: 'style.css', path: `${dir}/style.css`, isDir: false, extension: 'css' },
            ];
      }
      return [];
    });
    vi.spyOn(editorIpc, 'findWorkspaceEntryFile').mockResolvedValue(null);

    render(<App />);

    // Emulate Create Project emitting workspace:opened directly without calling explorer.openPath
    act(() => {
      eventBus.emit('workspace:opened', {
        path: '/Users/dev/Documents/RPLProjects/Test002',
      });
    });

    // Explorer immediately populates instead of showing "Belum ada folder proyek yang dibuka."
    expect(await screen.findByText('assets')).toBeInTheDocument();
    expect(screen.getByText('index.html')).toBeInTheDocument();
    expect(
      screen.queryByText('Belum ada folder proyek yang dibuka.'),
    ).not.toBeInTheDocument();

    // Re-emitting workspace:opened for the same path (e.g. Classroom starter ZIP) refreshes tree
    act(() => {
      eventBus.emit('workspace:opened', {
        path: '/Users/dev/Documents/RPLProjects/Test002',
      });
    });
    expect(await screen.findByText('style.css')).toBeInTheDocument();
  });

  it('imports dropped files and shows success toast', async () => {
    vi.spyOn(explorerIpc, 'readDirectory').mockResolvedValue([]);
    vi.spyOn(editorIpc, 'findWorkspaceEntryFile').mockResolvedValue(null);
    const importSpy = vi.spyOn(explorerIpc, 'importFiles').mockResolvedValue({
      importedPaths: ['/demo/a.rpl', '/demo/b.rpl'],
      count: 2,
    });

    await act(async () => {
      await useExplorerStore.getState().setRootPath('/demo');
    });
    render(<App />);

    await act(async () => {
      await useExplorerStore.getState().importDroppedPaths(['/tmp/a.rpl', '/tmp/b.rpl']);
    });

    expect(importSpy).toHaveBeenCalledWith('/demo', ['/tmp/a.rpl', '/tmp/b.rpl']);
    expect(screen.getByText('Berhasil mengimpor 2 file')).toBeInTheDocument();
  });

  it('suppresses native contextmenu globally, shows full Explorer context menu, renames inline on desktop, and attaches to Antigravity Chat', async () => {
    Object.defineProperty(window, 'innerWidth', {
      configurable: true,
      writable: true,
      value: 1280,
    });

    const writeTextSpy = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: writeTextSpy },
    });

    vi.spyOn(explorerIpc, 'readDirectory').mockImplementation(async (dir) =>
      dir === '/demo'
        ? [
            { name: 'src', path: '/demo/src', isDir: true, extension: null },
            { name: 'main.rpl', path: '/demo/main.rpl', isDir: false, extension: 'rpl' },
          ]
        : [],
    );
    vi.spyOn(editorIpc, 'findWorkspaceEntryFile').mockResolvedValue(null);
    vi.spyOn(agyIpc, 'agyGetStatusIpc').mockResolvedValue({
      installed: true,
      path: '/usr/local/bin/agy',
      version: '1.6.4',
      platform: 'darwin_arm64',
      isAndroid: false,
    });
    vi.spyOn(agyIpc, 'agyGetAccountIpc').mockResolvedValue({
      signedIn: true,
      email: 'guru@rpl.id',
      rawStatus: 'Signed in as guru@rpl.id',
    });
    vi.spyOn(agyIpc, 'agyListModelsIpc').mockResolvedValue([]);
    vi.spyOn(agyIpc, 'agyLoadProjectChatIpc').mockResolvedValue({
      projectPath: '/demo',
      conversationId: '',
      updatedAt: '',
      messages: [],
    });

    const copySpy = vi.spyOn(explorerIpc, 'copyEntryIpc').mockResolvedValue({
      name: 'main copy.rpl',
      path: '/demo/src/main copy.rpl',
      isDir: false,
      extension: 'rpl',
    });
    const renameSpy = vi.spyOn(explorerIpc, 'renameEntry').mockResolvedValue({
      name: 'app.rpl',
      path: '/demo/app.rpl',
      isDir: false,
      extension: 'rpl',
    });

    await act(async () => {
      await useExplorerStore.getState().setRootPath('/demo');
    });
    render(<App />);

    // Global native contextmenu (Inspect / Refresh) MUST be prevented everywhere
    const globalCtx = new MouseEvent('contextmenu', {
      bubbles: true,
      cancelable: true,
    });
    window.dispatchEvent(globalCtx);
    expect(globalCtx.defaultPrevented).toBe(true);

    // Right-click file in Explorer shows all 8 menu items
    const mainRow = await screen.findByText('main.rpl');
    fireEvent.contextMenu(mainRow);

    expect(screen.getByRole('menuitem', { name: 'Cut' })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: 'Copy' })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: 'Paste' })).toBeDisabled();
    expect(screen.getByRole('menuitem', { name: 'Copy Path' })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: 'Copy Relative Path' })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: 'Rename' })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: 'Delete' })).toBeInTheDocument();
    expect(
      screen.getByRole('menuitem', { name: 'Add to Antigravity Chat' }),
    ).toBeInTheDocument();

    // Copy Relative Path
    await act(async () => {
      fireEvent.click(screen.getByRole('menuitem', { name: 'Copy Relative Path' }));
    });
    expect(writeTextSpy).toHaveBeenCalledWith('main.rpl');

    // Copy + Paste into `src` folder
    fireEvent.contextMenu(mainRow);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Copy' }));

    const srcRow = screen.getByText('src');
    fireEvent.contextMenu(srcRow);
    expect(screen.getByRole('menuitem', { name: 'Paste' })).not.toBeDisabled();
    await act(async () => {
      fireEvent.click(screen.getByRole('menuitem', { name: 'Paste' }));
    });
    expect(copySpy).toHaveBeenCalledWith('/demo/main.rpl', '/demo/src');

    // Desktop Inline Rename (NO popup modal!)
    fireEvent.contextMenu(mainRow);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Rename' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    const inlineInput = screen.getByLabelText('Rename main.rpl inline');
    expect(inlineInput).toBeInTheDocument();
    fireEvent.change(inlineInput, { target: { value: 'app.rpl' } });
    await act(async () => {
      fireEvent.keyDown(inlineInput, { key: 'Enter' });
    });
    expect(renameSpy).toHaveBeenCalledWith('/demo/main.rpl', 'app.rpl');

    // Add to Antigravity Chat opens right panel and attaches the file chip
    fireEvent.contextMenu(screen.getByText('main.rpl'));
    fireEvent.click(
      screen.getByRole('menuitem', { name: 'Add to Antigravity Chat' }),
    );
    await waitFor(() => {
      expect(useLayoutStore.getState().isRightPanelOpen).toBe(true);
      expect(
        useAntigravityStore
          .getState()
          .composerAttachments.some((a) => a.path === '/demo/main.rpl'),
      ).toBe(true);
    });
  });
});
