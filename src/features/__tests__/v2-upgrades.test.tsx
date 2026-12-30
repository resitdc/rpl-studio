import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '@/app';
import { useLayoutStore } from '@/components/layouts';
import { eventBus } from '@/core/events';
import * as classroomIpc from '@/features/classroom/services/classroom-ipc';
import { useClassroomStore } from '@/features/classroom/store/classroom-store';
import * as editorIpc from '@/features/editor/services/editor-ipc';
import { usePaletteStore } from '@/features/editor/store/palette-store';
import * as httpIpc from '@/features/http/services/http-ipc';
import { useHttpStore } from '@/features/http/store/http-store';
import {
  generateCodeSnippet,
  interpolateEnvVars,
  parseCurlCommand,
} from '@/features/http/utils/curl-and-snippets';
import { formatRakodaCode } from '@/lib/monaco';

describe('V2 Exclusive Upgrades (#1 Editor/Rakoda, #4 Classroom, #5 HTTP)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    usePaletteStore.setState({
      isOpen: false,
      mode: 'files',
      workspaceRoot: '/demo-project',
    });
    useLayoutStore.setState({
      activeScreen: 'project',
      projectPath: '/demo-project',
      projectName: 'demo-project',
      activeSidebarId: 'classroom.panel',
      activeWorkspaceId: null,
      isSidebarOpen: true,
      isPanelOpen: false,
      isExitConfirmOpen: false,
    });
  });

  it('Upgrade #1: formats Rakoda code deterministically and opens files via Quick Open (Ctrl+P) & Command Palette (Ctrl+Shift+P)', async () => {
    const raw = 'buat x = 1\njika x == 1 maka\ncetak("ok")\ntidak\ncetak("no")\nselesai\n';
    expect(formatRakodaCode(raw)).toBe(
      'buat x = 1\njika x == 1 maka\n  cetak("ok")\ntidak\n  cetak("no")\nselesai\n',
    );

    vi.spyOn(editorIpc, 'listWorkspaceFiles').mockResolvedValue([
      { path: '/demo-project/main.rpl', relativePath: 'main.rpl', fileName: 'main.rpl' },
      { path: '/demo-project/src/helper.rpl', relativePath: 'src/helper.rpl', fileName: 'helper.rpl' },
    ]);

    const openSpy = vi.fn();
    const offOpen = eventBus.on('file:openRequested', openSpy);

    render(<App />);

    // Open Quick Open with Ctrl+P
    await act(async () => {
      fireEvent.keyDown(window, { key: 'p', ctrlKey: true });
    });

    await waitFor(() => {
      expect(screen.getByLabelText('Quick Open File')).toBeInTheDocument();
      expect(screen.getByText('helper.rpl')).toBeInTheDocument();
    });

    const input = screen.getByLabelText('Cari file proyek...');
    fireEvent.change(input, { target: { value: 'help' } });
    fireEvent.keyDown(input, { key: 'Enter' });

    expect(openSpy).toHaveBeenCalledWith({ path: '/demo-project/src/helper.rpl' });

    // Open Command Palette with Ctrl+Shift+P and find Format Document command
    await act(async () => {
      fireEvent.keyDown(window, { key: 'p', ctrlKey: true, shiftKey: true });
    });
    expect(screen.getByLabelText('Command Palette')).toBeInTheDocument();
    expect(screen.getByText(/Rapikan Kode/)).toBeInTheDocument();

    offOpen();
  });

  it('Upgrade #4: Classroom broadcasts starter project ZIP, applies it on student, handles reconnect & multi-cursor mode', async () => {
    useClassroomStore.setState({
      status: 'connected',
      isHost: true,
      roomCode: '60N00-GM7WG',
      projectPath: '/demo-project',
      identity: { uuid: 'host-1', name: 'Pak Guru', avatar: 'Pak Guru' },
      students: [{ uuid: 'stu-1', name: 'Budi', avatar: 'Budi' }],
      messages: [],
      isLiveCodeSharingEnabled: true,
      isCollaborativeMode: false,
      peerCursors: {},
      reconnectingAttempt: null,
      pendingProjectBundle: null,
      isSyncingProject: false,
    });

    const broadcastZipSpy = vi
      .spyOn(classroomIpc, 'broadcastProjectZipIpc')
      .mockResolvedValue({
        uuid: 'host-1',
        name: 'Pak Guru',
        avatar: 'Pak Guru',
        text: 'Starter project dibagikan (4 KB)',
        fileName: 'demo-project.zip',
        fileBase64: 'UEsDBAoAAAAAA==',
        isMine: true,
        eventType: 'project_bundle',
        timestamp: Date.now(),
      });
    const collabSpy = vi
      .spyOn(classroomIpc, 'setCollaborativeModeIpc')
      .mockResolvedValue(undefined);

    render(<App />);

    // Open Kontrol Room menu, then Host toggles Multi-Kursor and sends Starter Project
    fireEvent.click(screen.getByRole('button', { name: 'Kontrol Room' }));
    await act(async () => {
      fireEvent.click(screen.getByLabelText('Multi-Kursor'));
    });
    expect(collabSpy).toHaveBeenCalledWith(true);

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Kirim Starter Project/i }));
    });
    expect(broadcastZipSpy).toHaveBeenCalled();

    // Switch to Student side: receives project_bundle + reconnecting status + peer_cursor
    const extractSpy = vi
      .spyOn(classroomIpc, 'extractProjectZipIpc')
      .mockResolvedValue(3);

    act(() => {
      useClassroomStore.setState({ isHost: false });
      useClassroomStore.getState().handleIncomingPacket({
        uuid: 'host-1',
        name: 'Pak Guru',
        avatar: 'Pak Guru',
        text: 'Starter project dibagikan',
        fileName: 'starter.zip',
        fileBase64: 'UEsDBAoAAAAAA==',
        isMine: false,
        eventType: 'project_bundle',
      });
      useClassroomStore.getState().handleReconnectingEvent(2);
      useClassroomStore.getState().handleIncomingPacket({
        uuid: 'stu-2',
        name: 'Ayu',
        avatar: 'Ayu',
        text: '',
        isMine: false,
        eventType: 'peer_cursor',
        selectionStartLine: 3,
        selectionStartColumn: 1,
        selectionEndLine: 3,
        selectionEndColumn: 8,
      });
    });

    expect(screen.getByText('Menyambungkan ulang (2/3)...')).toBeInTheDocument();
    expect(useClassroomStore.getState().peerCursors['stu-2']?.name).toBe('Ayu');

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Terapkan' }));
    });
    expect(extractSpy).toHaveBeenCalledWith('/demo-project', 'UEsDBAoAAAAAA==');
  });

  it('Upgrade #5: HTTP Client supports env var interpolation, cURL import, code snippets, collections, and WebSocket Tester', async () => {
    // Pure unit checks for env vars, cURL parser, and code generator
    expect(
      interpolateEnvVars('{{base_url}}/api/{{ver}}', [
        { id: '1', enabled: true, key: 'base_url', value: 'http://localhost:8000' },
        { id: '2', enabled: true, key: 'ver', value: 'v1' },
      ]),
    ).toBe('http://localhost:8000/api/v1');

    const parsed = parseCurlCommand(
      `curl -X POST "https://api.rakoda.dev/items" -H "Authorization: Bearer tok123" -d '{"nama":"Buku"}'`,
    );
    expect(parsed?.method).toBe('POST');
    expect(parsed?.url).toBe('https://api.rakoda.dev/items');
    expect(parsed?.headers[0]).toEqual({
      key: 'Authorization',
      value: 'Bearer tok123',
    });

    const rakodaCode = generateCodeSnippet('rakoda', {
      method: 'POST',
      url: 'https://api.rakoda.dev/items',
      headers: [],
      bodyType: 'json',
      jsonBody: '{"nama":"Buku"}',
      formFields: [],
    });
    expect(rakodaCode).toContain('web.kirim(url, payload)');

    const jsCode = generateCodeSnippet('javascript', {
      method: 'GET',
      url: 'https://api.rakoda.dev/items',
      headers: [{ key: 'Accept', value: 'application/json' }],
      bodyType: 'none',
      jsonBody: '',
      formFields: [],
    });
    expect(jsCode).toContain('await fetch(');

    // UI flow: Save to Collection, switch to WebSocket mode, connect & send message
    useLayoutStore.setState({ activeWorkspaceId: 'http.workspace' });
    useHttpStore.setState({
      mode: 'http',
      projectPath: '/demo-project',
      isSidebarOpen: false,
      collections: [],
      wsStatus: 'disconnected',
      wsMessages: [],
      wsInput: '',
    });

    vi.spyOn(httpIpc, 'saveHttpWorkspaceDataIpc').mockResolvedValue(undefined);
    const wsConnectSpy = vi.spyOn(httpIpc, 'wsConnectIpc').mockResolvedValue(undefined);
    const wsSendSpy = vi.spyOn(httpIpc, 'wsSendIpc').mockResolvedValue(undefined);

    render(<App />);

    // Save current request to Collection
    fireEvent.click(screen.getByRole('button', { name: 'Simpan' }));
    fireEvent.change(screen.getByLabelText('Nama Request'), {
      target: { value: 'Tes Todo' },
    });
    await act(async () => {
      const saveBtns = screen.getAllByRole('button', { name: 'Simpan' });
      fireEvent.click(saveBtns[saveBtns.length - 1]!);
    });
    expect(screen.getByText('Tes Todo')).toBeInTheDocument();

    // Switch to WebSocket Tester mode
    fireEvent.click(screen.getByRole('tab', { name: 'WebSocket' }));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Hubungkan' }));
    });
    expect(wsConnectSpy).toHaveBeenCalled();

    const wsInput = screen.getByLabelText('Pesan WebSocket');
    fireEvent.change(wsInput, { target: { value: '{"ping":true}' } });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Kirim WS' }));
    });
    expect(wsSendSpy).toHaveBeenCalledWith('{"ping":true}');
    expect(screen.getByText('{"ping":true}')).toBeInTheDocument();
  });
});
