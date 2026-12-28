import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '@/app';
import { useLayoutStore } from '@/components/layouts';
import { eventBus } from '@/core/events';
import * as editorIpc from '@/features/editor/services/editor-ipc';
import { useEditorStore } from '@/features/editor/store/editor-store';

describe('Editor Feature (Multi-Tab, Dirty State, Save & EventBus)', () => {
  beforeEach(() => {
    useEditorStore.getState().resetAll();
    useLayoutStore.setState({
      activeScreen: 'project',
      projectPath: '/demo',
      projectName: 'demo',
      activeSidebarId: 'explorer.tree',
      activeWorkspaceId: null,
      isSidebarOpen: false,
      isPanelOpen: false,
      isExitConfirmOpen: false,
    });
  });

  it('opens a file via eventBus, marks dirty on edit, saves via IPC, and prompts on unsaved close', async () => {
    vi.spyOn(editorIpc, 'readFileContent').mockResolvedValue({
      path: '/demo/main.rpl',
      fileName: 'main.rpl',
      content: 'tampilkan "Halo"',
      sizeBytes: 16,
    });
    const writeSpy = vi.spyOn(editorIpc, 'writeFileContent').mockResolvedValue({
      path: '/demo/main.rpl',
      sizeBytes: 22,
    });

    render(<App />);

    act(() => {
      eventBus.emit('file:openRequested', { path: '/demo/main.rpl' });
    });

    const editorInput = await screen.findByTestId('monaco-editor-mock');
    expect(editorInput).toHaveValue('tampilkan "Halo"');
    expect(screen.getByRole('tab', { name: /main\.rpl/i })).toBeInTheDocument();

    // Edit content -> becomes dirty
    fireEvent.change(editorInput, { target: { value: 'tampilkan "Halo Dunia"' } });
    expect(useEditorStore.getState().tabs[0]?.isModified).toBe(true);

    // Attempt to close dirty tab -> shows confirmation modal
    const closeBtn = screen.getByRole('button', { name: 'Tutup main.rpl' });
    fireEvent.click(closeBtn);
    expect(screen.getByText('Simpan Perubahan?')).toBeInTheDocument();

    // Click Simpan -> saves via IPC and closes tab
    const modalSaveBtn = screen.getAllByRole('button', { name: 'Simpan' }).at(-1);
    expect(modalSaveBtn).toBeDefined();
    fireEvent.click(modalSaveBtn!);

    await waitFor(() => {
      expect(writeSpy).toHaveBeenCalledWith('/demo/main.rpl', 'tampilkan "Halo Dunia"');
      expect(useEditorStore.getState().tabs).toHaveLength(0);
    });
  });

  it('synchronizes renamed and deleted files via eventBus without importing explorer', async () => {
    vi.spyOn(editorIpc, 'readFileContent').mockResolvedValue({
      path: '/demo/old.rpl',
      fileName: 'old.rpl',
      content: 'cetak 1',
      sizeBytes: 7,
    });

    await useEditorStore.getState().openFile('/demo/old.rpl');

    act(() => {
      eventBus.emit('file:renamed', {
        oldPath: '/demo/old.rpl',
        newPath: '/demo/new.rpl',
        newName: 'new.rpl',
      });
    });

    expect(useEditorStore.getState().tabs[0]?.fileName).toBe('new.rpl');
    expect(useEditorStore.getState().activePath).toBe('/demo/new.rpl');

    act(() => {
      eventBus.emit('file:deleted', { path: '/demo/new.rpl' });
    });

    expect(useEditorStore.getState().tabs).toHaveLength(0);
    expect(useEditorStore.getState().activePath).toBeNull();
  });
});
