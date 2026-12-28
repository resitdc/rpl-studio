import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '@/app';
import { useLayoutStore } from '@/components/layouts';
import { eventBus } from '@/core/events';
import * as editorIpc from '@/features/editor/services/editor-ipc';
import * as searchIpc from '@/features/search/services/search-ipc';
import { useSearchStore } from '@/features/search/store/search-store';

describe('Global Search & Replace All Feature', () => {
  beforeEach(() => {
    useSearchStore.getState().resetAll();
    useSearchStore.getState().setRootPath('/demo');
    useLayoutStore.setState({
      activeScreen: 'project',
      projectPath: '/demo',
      projectName: 'demo',
      activeSidebarId: 'search.panel',
      activeWorkspaceId: null,
      isSidebarOpen: true,
      isPanelOpen: false,
      isExitConfirmOpen: false,
    });
  });

  it('searches workspace, displays highlighted matches, and emits file:openRequested with lineNumber', async () => {
    vi.spyOn(searchIpc, 'searchInWorkspace').mockResolvedValue({
      results: [
        {
          filePath: '/demo/main.rpl',
          fileName: 'main.rpl',
          relativePath: 'main.rpl',
          matches: [{ lineNumber: 4, lineText: 'tampilkan "Halo Rakoda"' }],
        },
      ],
      totalMatches: 1,
      truncated: false,
    });
    vi.spyOn(editorIpc, 'readFileContent').mockResolvedValue({
      path: '/demo/main.rpl',
      fileName: 'main.rpl',
      content: 'line1\nline2\nline3\ntampilkan "Halo Rakoda"',
      sizeBytes: 42,
    });

    const onOpen = vi.fn();
    const unsubscribe = eventBus.on('file:openRequested', onOpen);

    render(<App />);
    const input = screen.getByPlaceholderText('Search');
    fireEvent.change(input, { target: { value: 'Rakoda' } });
    fireEvent.keyDown(input, { key: 'Enter' });

    expect(await screen.findByText('1 hasil di 1 file')).toBeInTheDocument();

    const matchButton = screen.getByText('4').closest('button');
    expect(matchButton).not.toBeNull();
    await act(async () => {
      fireEvent.click(matchButton!);
    });

    expect(onOpen).toHaveBeenCalledWith({ path: '/demo/main.rpl', line: 4 });
    unsubscribe();
  });

  it('executes Replace All, emits files:replaced, and displays summary toast', async () => {
    vi.spyOn(searchIpc, 'searchInWorkspace').mockResolvedValue({
      results: [],
      totalMatches: 0,
      truncated: false,
    });
    const replaceSpy = vi.spyOn(searchIpc, 'replaceInWorkspace').mockResolvedValue({
      replacedCount: 3,
      fileCount: 2,
      modifiedPaths: ['/demo/a.rpl', '/demo/b.rpl'],
    });

    const onReplaced = vi.fn();
    const unsubscribe = eventBus.on('files:replaced', onReplaced);

    render(<App />);
    fireEvent.click(screen.getByLabelText('Toggle Replace'));
    fireEvent.change(screen.getByPlaceholderText('Search'), { target: { value: 'halo' } });
    fireEvent.change(screen.getByPlaceholderText('Replace'), { target: { value: 'hai' } });

    await act(async () => {
      fireEvent.click(screen.getByLabelText('Replace All'));
    });

    await waitFor(() => {
      expect(replaceSpy).toHaveBeenCalledWith('/demo', 'halo', 'hai');
      expect(onReplaced).toHaveBeenCalledWith({
        paths: ['/demo/a.rpl', '/demo/b.rpl'],
      });
      expect(screen.getByText('3 kecocokan diganti di 2 file')).toBeInTheDocument();
    });
    unsubscribe();
  });
});
