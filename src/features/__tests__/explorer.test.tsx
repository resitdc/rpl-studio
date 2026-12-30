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
      draggingEntry: null,
      dropTargetDir: null,
      errorMessage: null,
      dialog: null,
      folderPicker: null,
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

  it('supports pointer drag-and-drop of files/folders into another folder, out to root, Escape cancel, and self-drop guard', async () => {
    vi.spyOn(explorerIpc, 'readDirectory').mockImplementation(async (dir) => {
      if (dir === '/demo') {
        return [
          { name: 'assets', path: '/demo/assets', isDir: true, extension: null },
          { name: 'index.html', path: '/demo/index.html', isDir: false, extension: 'html' },
        ];
      }
      if (dir === '/demo/assets') {
        return [
          { name: 'css', path: '/demo/assets/css', isDir: true, extension: null },
          { name: 'js', path: '/demo/assets/js', isDir: true, extension: null },
        ];
      }
      if (dir === '/demo/assets/js') {
        return [
          { name: 'app.js', path: '/demo/assets/js/app.js', isDir: false, extension: 'js' },
        ];
      }
      return [];
    });
    vi.spyOn(editorIpc, 'findWorkspaceEntryFile').mockResolvedValue(null);

    const moveSpy = vi.spyOn(explorerIpc, 'moveEntryIpc').mockImplementation(
      async (sourcePath, targetDir) => {
        const name = sourcePath.split('/').pop()!;
        const isDir = !name.includes('.');
        return {
          name,
          path: `${targetDir}/${name}`,
          isDir,
          extension: isDir ? null : name.split('.').pop() ?? null,
        };
      },
    );

    const onRenamed = vi.fn();
    const unsubRenamed = eventBus.on('file:renamed', onRenamed);

    await act(async () => {
      await useExplorerStore.getState().setRootPath('/demo');
      await useExplorerStore.getState().toggleDir({
        name: 'assets',
        path: '/demo/assets',
        isDir: true,
        extension: null,
      });
      await useExplorerStore.getState().toggleDir({
        name: 'js',
        path: '/demo/assets/js',
        isDir: true,
        extension: null,
      });
    });

    render(<App />);

    const sidebarTree = screen.getByRole('tree', { name: 'File Explorer' });
    const sidebarContainer = sidebarTree.parentElement!;
    vi.spyOn(sidebarContainer, 'getBoundingClientRect').mockReturnValue({
      left: 0,
      top: 0,
      right: 260,
      bottom: 600,
      width: 260,
      height: 600,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });

    const assetsRow = screen.getByText('assets').closest('[role="treeitem"]') as HTMLElement;
    const indexRow = screen.getByText('index.html').closest('[role="treeitem"]') as HTMLElement;
    const appJsRow = screen.getByText('app.js').closest('[role="treeitem"]') as HTMLElement;
    const jsRow = screen.getByText('js').closest('[role="treeitem"]') as HTMLElement;

    let hitElement: Element | null = null;
    Object.defineProperty(document, 'elementFromPoint', {
      configurable: true,
      value: vi.fn(() => hitElement),
    });

    const dispatchPointer = (
      target: EventTarget,
      type: 'pointerdown' | 'pointermove' | 'pointerup',
      clientX: number,
      clientY: number,
    ) => {
      const ev = new MouseEvent(type, {
        bubbles: true,
        cancelable: true,
        button: 0,
        clientX,
        clientY,
      });
      target.dispatchEvent(ev);
    };

    // 1. Drag index.html into assets folder
    hitElement = assetsRow;
    act(() => {
      dispatchPointer(indexRow, 'pointerdown', 40, 120);
      dispatchPointer(window, 'pointermove', 40, 40);
    });
    expect(useExplorerStore.getState().draggingEntry?.path).toBe('/demo/index.html');
    expect(useExplorerStore.getState().dropTargetDir).toBe('/demo/assets');

    await act(async () => {
      dispatchPointer(window, 'pointerup', 40, 40);
    });
    expect(moveSpy).toHaveBeenCalledWith('/demo/index.html', '/demo/assets');
    expect(onRenamed).toHaveBeenCalledWith({
      oldPath: '/demo/index.html',
      newPath: '/demo/assets/index.html',
      newName: 'index.html',
    });

    // 2. Drag nested app.js OUT of assets/js into empty area (root /demo)
    moveSpy.mockClear();
    hitElement = sidebarTree;
    act(() => {
      dispatchPointer(appJsRow, 'pointerdown', 60, 100);
      dispatchPointer(window, 'pointermove', 60, 450);
    });
    expect(useExplorerStore.getState().dropTargetDir).toBe('/demo');

    await act(async () => {
      dispatchPointer(window, 'pointerup', 60, 450);
    });
    expect(moveSpy).toHaveBeenCalledWith('/demo/assets/js/app.js', '/demo');

    // 3. Guard: dragging assets folder into its own descendant (js) MUST be ignored
    moveSpy.mockClear();
    hitElement = jsRow;
    act(() => {
      dispatchPointer(assetsRow, 'pointerdown', 40, 40);
      dispatchPointer(window, 'pointermove', 50, 80);
    });
    expect(useExplorerStore.getState().dropTargetDir).toBeNull();

    await act(async () => {
      dispatchPointer(window, 'pointerup', 50, 80);
    });
    expect(moveSpy).not.toHaveBeenCalled();

    // 4. Pressing Escape cancels an active drag cleanly
    hitElement = sidebarTree;
    act(() => {
      dispatchPointer(jsRow, 'pointerdown', 50, 80);
      dispatchPointer(window, 'pointermove', 50, 450);
    });
    expect(useExplorerStore.getState().draggingEntry?.path).toBe('/demo/assets/js');
    act(() => {
      fireEvent.keyDown(window, { key: 'Escape' });
    });
    expect(useExplorerStore.getState().draggingEntry).toBeNull();
    expect(moveSpy).not.toHaveBeenCalled();

    unsubRenamed();
  });

  it('opens in-app FolderPickerModal on Android when clicking Buka Project on Welcome screen and opens selected project', async () => {
    const win = window as unknown as {
      __RPL_ANDROID_PICKER__?: { pickExternalFolder: () => void };
    };
    const pickExternalSpy = vi.fn(() => {
      window.dispatchEvent(
        new CustomEvent('rpl-android-folder-picked', {
          detail: { path: '/data/user/0/com.rakoda.rplstudio/files/RPLProjects/WebImported', imported: true },
        }),
      );
    });
    win.__RPL_ANDROID_PICKER__ = { pickExternalFolder: pickExternalSpy };

    try {
      vi.spyOn(explorerIpc, 'getDefaultProjectsDirIpc').mockResolvedValue(
        '/data/user/0/com.rakoda.rplstudio/files/RPLProjects',
      );
      vi.spyOn(explorerIpc, 'readDirectory').mockImplementation(async (dir) => {
        if (dir === '/data/user/0/com.rakoda.rplstudio/files/RPLProjects') {
          return [
            {
              name: 'Web1',
              path: '/data/user/0/com.rakoda.rplstudio/files/RPLProjects/Web1',
              isDir: true,
              extension: null,
            },
          ];
        }
        return [
          {
            name: 'index.html',
            path: `${dir}/index.html`,
            isDir: false,
            extension: 'html',
          },
        ];
      });
      vi.spyOn(editorIpc, 'findWorkspaceEntryFile').mockResolvedValue(null);

      render(<App />);

      // On Welcome screen, tap "Buka Project"
      fireEvent.click(screen.getByText('Buka Project'));

      // FolderPickerModal opens listing RPLProjects + File Manager HP button
      expect(await screen.findByText('Web1')).toBeInTheDocument();
      expect(screen.getByText('File Manager HP')).toBeInTheDocument();

      // Clicking "Buka" on Web1 opens that project and transitions to Project Workbench
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Buka' }));
      });

      await waitFor(() => {
        expect(useExplorerStore.getState().rootPath).toBe(
          '/data/user/0/com.rakoda.rplstudio/files/RPLProjects/Web1',
        );
        expect(useLayoutStore.getState().activeScreen).toBe('project');
      });

      // Also verify File Manager HP native bridge picks & opens external folder
      fireEvent.click(screen.getByLabelText('Buka Folder Lain'));
      expect(await screen.findByText('File Manager HP')).toBeInTheDocument();
      await act(async () => {
        fireEvent.click(screen.getByText('File Manager HP'));
      });
      expect(pickExternalSpy).toHaveBeenCalled();
      await waitFor(() => {
        expect(useExplorerStore.getState().rootPath).toBe(
          '/data/user/0/com.rakoda.rplstudio/files/RPLProjects/WebImported',
        );
      });
    } finally {
      delete win.__RPL_ANDROID_PICKER__;
    }
  });
});
