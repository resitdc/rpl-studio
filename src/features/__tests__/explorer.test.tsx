import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '@/app';
import { eventBus } from '@/core/events';
import * as explorerIpc from '@/features/explorer/services/explorer-ipc';
import { useExplorerStore } from '@/features/explorer/store/explorer-store';

describe('Explorer Feature', () => {
  beforeEach(() => {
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

  it('renders empty state with Buka Folder button by default', () => {
    render(<App />);
    expect(screen.getByRole('button', { name: /Buka Folder/i })).toBeInTheDocument();
  });

  it('renders directory entries and emits file:openRequested on file click', async () => {
    vi.spyOn(explorerIpc, 'readDirectory').mockResolvedValue([
      { name: 'src', path: '/demo/src', isDir: true, extension: null },
      { name: 'main.rpl', path: '/demo/main.rpl', isDir: false, extension: 'rpl' },
    ]);

    const onOpen = vi.fn();
    const unsubscribe = eventBus.on('file:openRequested', onOpen);

    await useExplorerStore.getState().setRootPath('/demo');
    render(<App />);

    const fileItem = await screen.findByText('main.rpl');
    fireEvent.click(fileItem);

    expect(onOpen).toHaveBeenCalledWith({ path: '/demo/main.rpl' });
    unsubscribe();
  });
});
