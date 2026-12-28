import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '@/app';
import { useLayoutStore } from '@/components/layouts';
import { eventBus } from '@/core/events';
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
      isLoading: false,
      errorMessage: null,
      dialog: null,
    });
  });

  it('transitions from Welcome to Project Workbench on workspace:opened and emits file:openRequested', async () => {
    vi.spyOn(explorerIpc, 'readDirectory').mockResolvedValue([
      { name: 'src', path: '/demo/src', isDir: true, extension: null },
      { name: 'main.rpl', path: '/demo/main.rpl', isDir: false, extension: 'rpl' },
    ]);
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
});
