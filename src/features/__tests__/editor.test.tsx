import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '@/app';
import { handleGlobalEditAction, handleGlobalSelectAll } from '@/app/select-all';
import { useLayoutStore } from '@/components/layouts';
import { eventBus } from '@/core/events';
import * as editorIpc from '@/features/editor/services/editor-ipc';
import * as monacoBridge from '@/features/editor/services/monaco-bridge';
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

  it('supports cross-OS Select All (Cmd/Ctrl+A) and Toggle Word Wrap (Option/Alt+Z)', async () => {
    vi.spyOn(editorIpc, 'readFileContent').mockResolvedValue({
      path: '/demo/wrap.rpl',
      fileName: 'wrap.rpl',
      content: 'cetak "baris panjang"',
      sizeBytes: 21,
    });

    render(<App />);

    act(() => {
      eventBus.emit('file:openRequested', { path: '/demo/wrap.rpl' });
    });

    await screen.findByTestId('monaco-editor-mock');

    const initialWrap = useEditorStore.getState().wordWrap;

    // macOS Option+Z produces key='Ω' with code='KeyZ'
    fireEvent.keyDown(window, { key: 'Ω', code: 'KeyZ', altKey: true });
    expect(useEditorStore.getState().wordWrap).toBe(!initialWrap);

    // Windows/Linux Alt+Z toggles back
    fireEvent.keyDown(window, { key: 'z', code: 'KeyZ', altKey: true });
    expect(useEditorStore.getState().wordWrap).toBe(initialWrap);

    // Cmd+A (macOS) and Ctrl+A (Windows/Linux) prevent default browser select-all
    const macSelectAll = new KeyboardEvent('keydown', {
      key: 'a',
      code: 'KeyA',
      metaKey: true,
      bubbles: true,
      cancelable: true,
    });
    window.dispatchEvent(macSelectAll);
    expect(macSelectAll.defaultPrevented).toBe(true);

    const winSelectAll = new KeyboardEvent('keydown', {
      key: 'a',
      code: 'KeyA',
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    });
    window.dispatchEvent(winSelectAll);
    expect(winSelectAll.defaultPrevented).toBe(true);
  });

  it('routes macOS native menu Select All to Monaco editor, regular inputs, and terminal accurately', async () => {
    vi.spyOn(editorIpc, 'readFileContent').mockResolvedValue({
      path: '/demo/select.rpl',
      fileName: 'select.rpl',
      content: 'baris 1\nbaris 2',
      sizeBytes: 15,
    });
    const selectAllSpy = vi.spyOn(monacoBridge, 'triggerMonacoSelectAll');

    render(<App />);

    act(() => {
      eventBus.emit('file:openRequested', { path: '/demo/select.rpl' });
    });

    await screen.findByTestId('monaco-editor-mock');

    // 1. Focus inside Monaco hidden .inputarea -> triggers Monaco Select All
    const monacoWrap = document.createElement('div');
    monacoWrap.className = 'monaco-editor';
    const monacoArea = document.createElement('textarea');
    monacoArea.className = 'inputarea';
    monacoWrap.appendChild(monacoArea);
    document.body.appendChild(monacoWrap);
    monacoArea.focus();

    handleGlobalSelectAll(false);
    expect(selectAllSpy).toHaveBeenCalledTimes(1);

    // 2. Focus inside Monaco Find widget textarea (not .inputarea) -> selects the input, NOT editor
    const findInput = document.createElement('textarea');
    findInput.className = 'input';
    findInput.value = 'cari ini';
    monacoWrap.appendChild(findInput);
    const inputSelectSpy = vi.spyOn(findInput, 'select');
    findInput.focus();

    handleGlobalSelectAll(false);
    expect(inputSelectSpy).toHaveBeenCalledTimes(1);
    expect(selectAllSpy).toHaveBeenCalledTimes(1);

    // 3. Focus inside xterm -> emits terminal:selectAll
    const terminalListener = vi.fn();
    const unsub = eventBus.on('terminal:selectAll', terminalListener);
    const xtermArea = document.createElement('textarea');
    xtermArea.className = 'xterm-helper-textarea';
    document.body.appendChild(xtermArea);
    xtermArea.focus();

    handleGlobalSelectAll(false);
    expect(terminalListener).toHaveBeenCalledTimes(1);

    unsub();
    monacoWrap.remove();
    xtermArea.remove();
  });

  it('routes macOS native menu and cross-OS keyboard Undo/Redo to Monaco without double-firing', async () => {
    vi.spyOn(editorIpc, 'readFileContent').mockResolvedValue({
      path: '/demo/undo.rpl',
      fileName: 'undo.rpl',
      content: 'cetak 1',
      sizeBytes: 7,
    });
    const undoSpy = vi.spyOn(monacoBridge, 'triggerMonacoUndo');
    const redoSpy = vi.spyOn(monacoBridge, 'triggerMonacoRedo');

    render(<App />);

    act(() => {
      eventBus.emit('file:openRequested', { path: '/demo/undo.rpl' });
    });

    await screen.findByTestId('monaco-editor-mock');

    const monacoWrap = document.createElement('div');
    monacoWrap.className = 'monaco-editor';
    const monacoArea = document.createElement('textarea');
    monacoArea.className = 'inputarea';
    monacoWrap.appendChild(monacoArea);
    document.body.appendChild(monacoWrap);
    monacoArea.focus();

    // macOS native menu Undo (Cmd+Z) & Redo (Cmd+Shift+Z)
    handleGlobalEditAction('undo', false);
    expect(undoSpy).toHaveBeenCalledTimes(1);

    handleGlobalEditAction('redo', false);
    expect(redoSpy).toHaveBeenCalledTimes(1);

    // Windows/Linux Ctrl+Z, Ctrl+Shift+Z, and Ctrl+Y
    const ctrlZ = new KeyboardEvent('keydown', {
      key: 'z',
      code: 'KeyZ',
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    });
    window.dispatchEvent(ctrlZ);
    expect(ctrlZ.defaultPrevented).toBe(true);
    expect(undoSpy).toHaveBeenCalledTimes(2);

    const ctrlShiftZ = new KeyboardEvent('keydown', {
      key: 'Z',
      code: 'KeyZ',
      ctrlKey: true,
      shiftKey: true,
      bubbles: true,
      cancelable: true,
    });
    window.dispatchEvent(ctrlShiftZ);
    expect(ctrlShiftZ.defaultPrevented).toBe(true);
    expect(redoSpy).toHaveBeenCalledTimes(2);

    const ctrlY = new KeyboardEvent('keydown', {
      key: 'y',
      code: 'KeyY',
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    });
    window.dispatchEvent(ctrlY);
    expect(ctrlY.defaultPrevented).toBe(true);
    expect(redoSpy).toHaveBeenCalledTimes(3);

    // Already-handled Monaco keydown event must not double-trigger undo
    const alreadyHandled = new KeyboardEvent('keydown', {
      key: 'z',
      code: 'KeyZ',
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    });
    alreadyHandled.preventDefault();
    window.dispatchEvent(alreadyHandled);
    expect(undoSpy).toHaveBeenCalledTimes(2);

    monacoWrap.remove();
  });

  it('closes only the active tab on Cmd/Ctrl+W and tab:closeActive without closing the app', async () => {
    vi.spyOn(editorIpc, 'readFileContent').mockImplementation(async (p) => ({
      path: p,
      fileName: p.split('/').pop() ?? 'file.rpl',
      content: 'cetak "ok"',
      sizeBytes: 10,
    }));

    render(<App />);

    act(() => {
      eventBus.emit('file:openRequested', { path: '/demo/a.rpl' });
    });
    await screen.findByRole('tab', { name: /a\.rpl/i });

    act(() => {
      eventBus.emit('file:openRequested', { path: '/demo/b.rpl' });
    });
    await screen.findByRole('tab', { name: /b\.rpl/i });
    expect(useEditorStore.getState().tabs).toHaveLength(2);

    // Triggering tab:closeActive (macOS Cmd+W native menu bridge) closes only b.rpl
    act(() => {
      eventBus.emit('tab:closeActive');
    });
    expect(useEditorStore.getState().tabs).toHaveLength(1);
    expect(useEditorStore.getState().activePath).toBe('/demo/a.rpl');

    // Ctrl+W (Windows/Linux) or Cmd+W prevents default and closes a.rpl
    const isMac = /mac/i.test(navigator.platform || navigator.userAgent);
    const closeKeyEvent = new KeyboardEvent('keydown', {
      key: 'w',
      code: 'KeyW',
      metaKey: isMac,
      ctrlKey: !isMac,
      bubbles: true,
      cancelable: true,
    });
    act(() => {
      window.dispatchEvent(closeKeyEvent);
    });
    expect(closeKeyEvent.defaultPrevented).toBe(true);
    expect(useEditorStore.getState().tabs).toHaveLength(0);
  });

  it('preserves dirty state if a document is edited while saveTab IPC is in flight', async () => {
    vi.spyOn(editorIpc, 'readFileContent').mockResolvedValue({
      path: '/demo/race.rpl',
      fileName: 'race.rpl',
      content: 'v1',
      sizeBytes: 2,
    });

    let resolveWrite!: (v: { path: string; sizeBytes: number }) => void;
    vi.spyOn(editorIpc, 'writeFileContent').mockImplementation(
      () =>
        new Promise((res) => {
          resolveWrite = res;
        }),
    );

    await useEditorStore.getState().openFile('/demo/race.rpl');
    monacoBridge.setDocumentBuffer('/demo/race.rpl', 'v2');
    useEditorStore.getState().markTabModified('/demo/race.rpl', true);

    const savePromise = useEditorStore.getState().saveTab('/demo/race.rpl');

    // Simulate user typing again BEFORE the disk write finishes
    monacoBridge.setDocumentBuffer('/demo/race.rpl', 'v3');
    resolveWrite({ path: '/demo/race.rpl', sizeBytes: 2 });
    await savePromise;

    const tab = useEditorStore.getState().tabs.find((t) => t.path === '/demo/race.rpl');
    expect(tab?.isModified).toBe(true);
  });
});
