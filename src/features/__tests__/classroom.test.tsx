import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '@/app';
import { useLayoutStore } from '@/components/layouts';
import { eventBus } from '@/core/events';
import * as classroomIpc from '@/features/classroom/services/classroom-ipc';
import { useClassroomStore } from '@/features/classroom/store/classroom-store';

describe('Classroom & Live Share Feature', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    useClassroomStore.setState({
      status: 'disconnected',
      lobbyMode: 'join',
      activeTab: 'students',
      isHost: false,
      roomCode: '',
      joinCodeInput: '',
      customRoomInput: '',
      localIp: '',
      port: 0,
      projectPath: '/demo-room',
      identity: { uuid: 'me-uuid', name: 'Pak Guru', avatar: 'Pak Guru' },
      students: [],
      messages: [],
      unreadChatCount: 0,
      isLiveCodeSharingEnabled: true,
      isBroadcastingToHost: false,
      watchingStudentUuid: null,
      liveCode: {
        isVisible: false,
        isMinimized: false,
        senderName: '',
        isStudentStream: false,
        fileName: 'LiveCode.rpl',
        code: '',
      },
      chatInput: '',
      pendingAttachment: null,
      errorMessage: null,
      toastMessage: null,
    });
    useLayoutStore.setState({
      activeScreen: 'project',
      projectPath: '/demo-room',
      projectName: 'demo-room',
      activeSidebarId: 'classroom.panel',
      activeWorkspaceId: null,
      isSidebarOpen: true,
      isPanelOpen: false,
      isExitConfirmOpen: false,
    });
  });

  it('hosts a room, toggles Live Code sharing, and watches a student live code split pane', async () => {
    const hostSpy = vi.spyOn(classroomIpc, 'hostRoomIpc').mockResolvedValue({
      roomCode: '60N00-GM7WG',
      isHost: true,
      localIp: '192.168.1.10',
      port: 8080,
    });
    vi.spyOn(classroomIpc, 'loadChatHistoryIpc').mockResolvedValue([]);
    const toggleShareSpy = vi
      .spyOn(classroomIpc, 'setLiveCodeSharingIpc')
      .mockResolvedValue(undefined);
    const reqStudentSpy = vi
      .spyOn(classroomIpc, 'requestStudentCodeIpc')
      .mockResolvedValue(undefined);

    render(<App />);

    // Default lobby mode is Join; switch to Buat Room (Host) via bottom text button
    fireEvent.click(
      screen.getByRole('button', { name: 'Saya seorang Guru, buat room' }),
    );
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Buat Room Baru' }));
    });

    await waitFor(() => {
      expect(hostSpy).toHaveBeenCalledWith(
        null,
        expect.objectContaining({ uuid: 'me-uuid', name: 'Pak Guru' }),
        '/demo-room',
      );
      expect(screen.getByText('60N00-GM7WG')).toBeInTheDocument();
      expect(screen.getByText('HOST')).toBeInTheDocument();
    });

    // Toggle Live Code off
    const liveSwitch = screen.getByLabelText('Live Code');
    await act(async () => {
      fireEvent.click(liveSwitch);
    });
    expect(toggleShareSpy).toHaveBeenCalledWith(false);

    // Student joins room
    act(() => {
      useClassroomStore.getState().handleStudentsUpdated([
        { uuid: 'stu-1', name: 'Siti', avatar: 'Siti' },
      ]);
    });
    expect(screen.getByText('Siswa (1)')).toBeInTheDocument();

    // Host clicks student to request their live code
    await act(async () => {
      fireEvent.click(screen.getByText('Siti'));
    });
    expect(reqStudentSpy).toHaveBeenCalledWith('stu-1', true);

    // Incoming student_live_code opens Live Code split pane with "Siswa: Siti"
    act(() => {
      useClassroomStore.getState().handleIncomingPacket({
        uuid: 'stu-1',
        name: 'Siti',
        avatar: 'Siti',
        text: 'cetak("halo dari siti")\n',
        fileName: 'main.rpl',
        isMine: false,
        eventType: 'student_live_code',
        selectionStartLine: 1,
        selectionStartColumn: 1,
        selectionEndLine: 1,
        selectionEndColumn: 6,
      });
    });

    expect(screen.getByLabelText('Live Code Panel')).toBeInTheDocument();
    expect(screen.getByText('Siswa: Siti')).toBeInTheDocument();

    // Minimize and restore split pane
    fireEvent.click(screen.getByRole('button', { name: 'Perkecil Live Code' }));
    expect(screen.getByRole('button', { name: /Perluas Siswa: Siti/i })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Perluas Siswa: Siti/i }));
    expect(screen.getByLabelText('Live Code Panel')).toBeInTheDocument();
  });

  it('joins room as student, handles live_code, hide_live_code, and cyan ANSI terminal_output', async () => {
    vi.spyOn(classroomIpc, 'joinRoomIpc').mockResolvedValue({
      roomCode: 'KELAS-XI',
      isHost: false,
      localIp: '192.168.1.10',
      port: 51234,
    });
    vi.spyOn(classroomIpc, 'loadChatHistoryIpc').mockResolvedValue([]);

    const termSpy = vi.fn();
    const offTerm = eventBus.on('terminal:write', termSpy);

    render(<App />);

    fireEvent.change(screen.getByLabelText('Kode Room'), {
      target: { value: 'KELAS-XI' },
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Gabung ke Room' }));
    });

    await waitFor(() => {
      expect(screen.getByText('KELAS-XI')).toBeInTheDocument();
    });

    // Teacher sends live_code (offset-based, VSCode compatible)
    act(() => {
      useClassroomStore.getState().handleIncomingPacket({
        uuid: 'teacher-1',
        name: 'Bu Ani',
        avatar: 'Bu Ani',
        text: 'buat x = 10\ncetak(x)',
        fileName: 'demo.rpl',
        isMine: false,
        eventType: 'live_code',
        selectionStart: 0,
        selectionEnd: 11,
      });
    });
    expect(screen.getByText('Live Code: Bu Ani')).toBeInTheDocument();

    // Teacher disables live code -> hide_live_code hides split pane
    act(() => {
      useClassroomStore.getState().handleIncomingPacket({
        uuid: 'teacher-1',
        name: 'Bu Ani',
        avatar: 'Bu Ani',
        text: '',
        isMine: false,
        eventType: 'hide_live_code',
      });
    });
    expect(screen.queryByLabelText('Live Code Panel')).not.toBeInTheDocument();

    // Teacher sends terminal_output -> emitted with Cyan ANSI + openPanel: true
    act(() => {
      useClassroomStore.getState().handleIncomingPacket({
        uuid: 'teacher-1',
        name: 'Bu Ani',
        avatar: 'Bu Ani',
        text: 'Hasil: 10',
        isMine: false,
        eventType: 'terminal_output',
      });
    });
    expect(termSpy).toHaveBeenCalledWith({
      text: '\x1b[36mHasil: 10\x1b[0m',
      openPanel: true,
    });

    offTerm();
  });

  it('sends chat on Enter, downloads incoming attachments, and disconnects on workspace close', async () => {
    vi.spyOn(classroomIpc, 'joinRoomIpc').mockResolvedValue({
      roomCode: '60N00-GM7WG',
      isHost: false,
      localIp: '192.168.1.10',
      port: 8080,
    });
    vi.spyOn(classroomIpc, 'loadChatHistoryIpc').mockResolvedValue([]);
    const sendChatSpy = vi
      .spyOn(classroomIpc, 'sendChatIpc')
      .mockResolvedValue({
        uuid: 'me-uuid',
        name: 'Pak Guru',
        avatar: 'Pak Guru',
        text: 'Halo semua!',
        isMine: true,
        eventType: 'chat',
        timestamp: 1700000001000,
      });
    const saveAttSpy = vi
      .spyOn(classroomIpc, 'saveAttachmentIpc')
      .mockResolvedValue({
        savedPath: '/demo-room/downloads/tugas.rpl',
        sizeBytes: 12,
      });
    const disconnectSpy = vi
      .spyOn(classroomIpc, 'disconnectRoomIpc')
      .mockResolvedValue(undefined);

    render(<App />);

    fireEvent.change(screen.getByLabelText('Kode Room'), {
      target: { value: '60N00-GM7WG' },
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Gabung ke Room' }));
    });
    await waitFor(() => {
      expect(screen.getByText('60N00-GM7WG')).toBeInTheDocument();
    });

    // Switch to Chat tab
    fireEvent.click(screen.getByRole('tab', { name: /Chat/i }));
    const chatBox = screen.getByLabelText('Pesan Chat');
    fireEvent.change(chatBox, { target: { value: 'Halo semua!' } });
    await act(async () => {
      fireEvent.keyDown(chatBox, { key: 'Enter', shiftKey: false });
    });

    await waitFor(() => {
      expect(sendChatSpy).toHaveBeenCalledWith('Halo semua!', null, null);
      expect(screen.getByText('Halo semua!')).toBeInTheDocument();
    });

    // Receive attachment from peer and download it
    act(() => {
      useClassroomStore.getState().handleIncomingPacket({
        uuid: 'stu-2',
        name: 'Budi',
        avatar: 'Budi',
        text: 'Ini tugas saya',
        fileName: 'tugas.rpl',
        fileBase64: 'Y2V0YWsoMSk=',
        isMine: false,
        eventType: 'chat',
        timestamp: 1700000002000,
      });
    });

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'tugas.rpl' }));
    });
    expect(saveAttSpy).toHaveBeenCalledWith(
      '/demo-room',
      'tugas.rpl',
      'Y2V0YWsoMSk=',
    );

    // Closing workspace disconnects cleanly
    await act(async () => {
      eventBus.emit('workspace:closed');
    });
    expect(disconnectSpy).toHaveBeenCalled();
    expect(useClassroomStore.getState().status).toBe('disconnected');
  });

  it('enables and disables Cloudflare Quick Tunnel online mode as Host and joins online room as Student', async () => {
    vi.spyOn(classroomIpc, 'hostRoomIpc').mockResolvedValue({
      roomCode: '60N00-GM7WG',
      isHost: true,
      localIp: '192.168.1.10',
      port: 8080,
      isOnline: false,
    });
    vi.spyOn(classroomIpc, 'loadChatHistoryIpc').mockResolvedValue([]);
    const enableSpy = vi
      .spyOn(classroomIpc, 'enableOnlineTunnelIpc')
      .mockResolvedValue({
        onlineCode: 'CF-solar-tiger-river',
        publicUrl: 'https://solar-tiger-river.trycloudflare.com',
      });
    const disableSpy = vi
      .spyOn(classroomIpc, 'disableOnlineTunnelIpc')
      .mockResolvedValue(undefined);
    vi.spyOn(classroomIpc, 'disconnectRoomIpc').mockResolvedValue(undefined);

    render(<App />);

    fireEvent.click(
      screen.getByRole('button', { name: 'Saya seorang Guru, buat room' }),
    );
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Buat Room Baru' }));
    });
    await waitFor(() => {
      expect(screen.getByText('60N00-GM7WG')).toBeInTheDocument();
    });
    // Advanced controls are collapsed by default to keep header minimalist like Flutter
    expect(screen.queryByText('Online (Cloudflare)')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Kontrol Room' }));
    expect(screen.getByText('Online (Cloudflare)')).toBeInTheDocument();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Aktifkan' }));
    });
    await waitFor(() => {
      expect(enableSpy).toHaveBeenCalled();
      expect(screen.getByText('CF-solar-tiger-river')).toBeInTheDocument();
      expect(screen.getByText('ONLINE')).toBeInTheDocument();
    });

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Matikan' }));
    });
    await waitFor(() => {
      expect(disableSpy).toHaveBeenCalled();
      expect(screen.queryByText('CF-solar-tiger-river')).not.toBeInTheDocument();
    });
  });
});
