import { act, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '@/app';
import { useLayoutStore } from '@/components/layouts';
import * as editorIpc from '@/features/editor/services/editor-ipc';
import { useEditorStore } from '@/features/editor/store/editor-store';
import { useExplorerStore } from '@/features/explorer/store/explorer-store';
import type { FsEntry } from '@/features/explorer/types/explorer.types';
import { useSettingsStore } from '@/features/settings/store/settings-store';

describe('Low-End & Large-Project Performance Optimizations', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    useEditorStore.getState().resetAll();
    useSettingsStore.getState().setLowEndMode(false);
    useLayoutStore.setState({
      activeScreen: 'project',
      projectPath: '/big-project',
      projectName: 'big-project',
      activeSidebarId: 'explorer.tree',
      activeWorkspaceId: null,
      isSidebarOpen: true,
      isPanelOpen: false,
      isExitConfirmOpen: false,
    });
  });

  it('supports 10+ open tabs with LRU hibernation, protects dirty tabs, and rehydrates on click', async () => {
    const readSpy = vi
      .spyOn(editorIpc, 'readFileContent')
      .mockImplementation(async (path) => {
        const content = `// file ${path}\n`;
        const fileName = path.split('/').pop() ?? path;
        return {
          path,
          fileName,
          content,
          sizeBytes: content.length,
          lineCount: 2,
          maxLineLength: content.length,
          isLargeFile: false,
        };
      });

    useSettingsStore.getState().setLowEndMode(true);

    await act(async () => {
      for (let i = 1; i <= 10; i += 1) {
        await useEditorStore.getState().openFile(`/big-project/file_${i}.rpl`);
        if (i === 1) {
          useEditorStore.getState().markTabModified('/big-project/file_1.rpl', true);
        }
      }
    });

    const stateAfterOpen = useEditorStore.getState();
    // All 10 tabs remain open in the tab bar
    expect(stateAfterOpen.tabs).toHaveLength(10);
    // Dirty tab 1 is protected and stays loaded
    expect(
      stateAfterOpen.tabs.find((t) => t.path === '/big-project/file_1.rpl')?.isLoaded,
    ).toBe(true);
    // Clean loaded tabs are capped at 2 (file_9 & file_10)
    const loadedCleanPaths = stateAfterOpen.tabs
      .filter((t) => t.isLoaded && !t.isModified)
      .map((t) => t.path);
    expect(loadedCleanPaths).toEqual([
      '/big-project/file_9.rpl',
      '/big-project/file_10.rpl',
    ]);

    // Switching back to hibernated file_2 rehydrates it seamlessly from disk
    const callsBeforeSwitch = readSpy.mock.calls.length;
    await act(async () => {
      await useEditorStore.getState().setActiveTab('/big-project/file_2.rpl');
    });

    expect(readSpy.mock.calls.length).toBe(callsBeforeSwitch + 1);
    expect(
      useEditorStore.getState().tabs.find((t) => t.path === '/big-project/file_2.rpl')
        ?.isLoaded,
    ).toBe(true);
  });

  it('auto-detects minified / multi-thousand-line files and displays Large File badge', async () => {
    const hugeMinified = 'var x=1;'.repeat(1000); // 8,000 chars on 1 line
    vi.spyOn(editorIpc, 'readFileContent').mockResolvedValue({
      path: '/big-project/bootstrap.min.js',
      fileName: 'bootstrap.min.js',
      content: hugeMinified,
      sizeBytes: hugeMinified.length,
    });

    render(<App />);

    await act(async () => {
      await useEditorStore.getState().openFile('/big-project/bootstrap.min.js');
    });

    expect(useEditorStore.getState().tabs[0]?.isLargeFile).toBe(true);
    expect(await screen.findByText('Large File')).toBeInTheDocument();
  });

  it('virtualizes Explorer tree so 2,000 files only mount a small viewport slice of DOM nodes', () => {
    const entries: FsEntry[] = Array.from({ length: 2000 }, (_, i) => ({
      name: `module_${String(i).padStart(4, '0')}.rpl`,
      path: `/big-project/module_${String(i).padStart(4, '0')}.rpl`,
      isDir: false,
      extension: 'rpl',
      size: 120,
    }));

    useExplorerStore.setState({
      rootPath: '/big-project',
      rootName: 'big-project',
      entriesByDir: { '/big-project': entries },
      expandedPaths: {},
      selectedPath: null,
      isLoading: false,
      errorMessage: null,
    });

    render(<App />);

    const renderedRows = screen.getAllByRole('treeitem');
    expect(renderedRows.length).toBeGreaterThan(10);
    expect(renderedRows.length).toBeLessThan(80);
  });
});
