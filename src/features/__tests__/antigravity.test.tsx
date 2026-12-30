import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '@/app';
import { useLayoutStore } from '@/components/layouts';
import { eventBus } from '@/core/events';
import * as agyIpc from '@/features/antigravity/services/antigravity-ipc';
import { useAntigravityStore } from '@/features/antigravity/store/antigravity-store';

describe('Antigravity Right Panel (Pure Chat, Google Login Gate, 1-Chat-per-Project & ACP Streaming)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.spyOn(agyIpc, 'listenAgyStreamIpc').mockResolvedValue(() => {});
    vi.spyOn(agyIpc, 'listenAgyAuthChangedIpc').mockResolvedValue(() => {});
    vi.spyOn(agyIpc, 'listenAgyInstallProgressIpc').mockResolvedValue(() => {});
    vi.spyOn(agyIpc, 'openExternalUrlIpc').mockResolvedValue(undefined);

    useAntigravityStore.setState({
      projectPath: '/demo-proj-a',
      activeEditorFile: null,
      status: null,
      account: null,
      models: [],
      selectedModel: '',
      mode: 'ask',
      isInitializing: false,
      isLoadingAccount: false,
      isInstalling: false,
      installProgress: null,
      loginBusy: false,
      loginMode: null,
      loginAuthUrl: null,
      loginNotice: null,
      loginError: null,
      conversationId: '',
      messages: [],
      isLoadingChat: false,
      isStreaming: false,
      activeRunId: null,
      streamingAssistantId: null,
      pendingPerms: [],
      answeringPermIds: {},
      sessionGrants: [],
      isAccountModalOpen: false,
      isResetConfirmOpen: false,
      toastMessage: null,
      errorMessage: null,
    });

    useLayoutStore.setState({
      activeScreen: 'project',
      projectPath: '/demo-proj-a',
      projectName: 'demo-proj-a',
      activeSidebarId: 'explorer.tree',
      activeRightPanelId: 'antigravity.panel',
      activeWorkspaceId: null,
      isSidebarOpen: false,
      isRightPanelOpen: false,
      isPanelOpen: false,
      isExitConfirmOpen: false,
    });
  });

  it('requires installing agy and signing in with Google (supporting Android code flow) before chat is accessible', async () => {
    vi.spyOn(agyIpc, 'agyGetStatusIpc')
      .mockResolvedValueOnce({
        installed: false,
        path: null,
        version: null,
        platform: 'android_arm64',
        isAndroid: true,
      })
      .mockResolvedValue({
        installed: true,
        path: '/data/app/libagy.so',
        version: '1.6.4',
        platform: 'android_arm64',
        isAndroid: true,
      });

    const installSpy = vi.spyOn(agyIpc, 'agyInstallBinaryIpc').mockResolvedValue({
      installed: true,
      path: '/data/app/libagy.so',
      version: '1.6.4',
      platform: 'android_arm64',
      isAndroid: true,
    });

    vi.spyOn(agyIpc, 'agyGetAccountIpc').mockResolvedValue({
      signedIn: false,
      rawStatus: 'Not signed in',
    });

    const startLoginSpy = vi.spyOn(agyIpc, 'agyStartLoginIpc').mockResolvedValue({
      mode: 'code',
      message: 'Buka halaman login Google lalu tempel kode otorisasi.',
      authUrl: 'https://accounts.google.com/o/oauth2/v2/auth?client_id=agy',
    });

    const submitCodeSpy = vi.spyOn(agyIpc, 'agySubmitLoginCodeIpc').mockResolvedValue({
      signedIn: true,
      email: 'siswa@smk.sch.id',
      method: 'Google OAuth',
      rawStatus: 'Signed in as siswa@smk.sch.id',
      usage: {
        groups: [
          {
            name: 'Gemini',
            buckets: [
              {
                id: 'g-5h',
                name: '5h',
                window: '5h',
                remainingFraction: 0.85,
                remainingPct: 85,
              },
            ],
          },
        ],
      },
    });

    vi.spyOn(agyIpc, 'agyListModelsIpc').mockResolvedValue([
      { id: 'gemini-4-neon-medium', label: 'Gemini Neon (Medium)' },
    ]);
    vi.spyOn(agyIpc, 'agyLoadProjectChatIpc').mockResolvedValue({
      projectPath: '/demo-proj-a',
      conversationId: '',
      updatedAt: '',
      messages: [],
    });

    render(<App />);

    // Open right panel via TitleBar button
    fireEvent.click(screen.getByLabelText('Toggle Antigravity'));

    // Stage 1: Install Gate (no CLI tab anywhere)
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Pasang Antigravity' })).toBeInTheDocument();
    });
    expect(screen.queryByRole('button', { name: /^CLI$/i })).not.toBeInTheDocument();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Pasang Antigravity' }));
    });
    expect(installSpy).toHaveBeenCalledTimes(1);

    // Stage 2: Mandatory Google Login Gate
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Masuk dengan Google' })).toBeInTheDocument();
    });

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Masuk dengan Google' }));
    });
    expect(startLoginSpy).toHaveBeenCalledWith(false, true);

    await waitFor(() => {
      expect(screen.getByLabelText('Tempel Kode Otorisasi Google')).toBeInTheDocument();
    });

    fireEvent.change(screen.getByLabelText('Tempel Kode Otorisasi Google'), {
      target: { value: '4/0A-AUTH-CODE' },
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Konfirmasi Login' }));
    });
    expect(submitCodeSpy).toHaveBeenCalledWith('4/0A-AUTH-CODE');

    // Unlocked Pure Chat mode with 5h quota badge
    await waitFor(() => {
      expect(screen.getByLabelText('Ketik pesan untuk Antigravity')).toBeInTheDocument();
      expect(screen.getByText('5h 85%')).toBeInTheDocument();
    });
  });

  it('embeds 1 chat per project, streams ACP thoughts/tools/permissions/files, and syncs edits back to IDE', async () => {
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
      method: 'Google OAuth',
      rawStatus: 'Signed in as guru@rpl.id',
      usage: {
        groups: [
          {
            name: 'Gemini',
            buckets: [
              {
                id: 'g-5h',
                name: '5h',
                window: '5h',
                remainingFraction: 0.9,
                remainingPct: 90,
              },
            ],
          },
        ],
      },
    });
    vi.spyOn(agyIpc, 'agyListModelsIpc').mockResolvedValue([
      { id: 'gemini-4-neon-medium', label: 'Gemini Neon (Medium)' },
      { id: 'gemini-4-helium-high', label: 'Gemini Helium (High)' },
    ]);

    const loadChatSpy = vi
      .spyOn(agyIpc, 'agyLoadProjectChatIpc')
      .mockImplementation(async (projPath) => ({
        projectPath: projPath,
        conversationId: projPath === '/demo-proj-b' ? 'conv-b' : 'conv-a',
        updatedAt: '',
        messages:
          projPath === '/demo-proj-b'
            ? [
                {
                  id: 'm-b1',
                  role: 'user',
                  text: 'Chat khusus proyek B',
                  createdAt: '2026-12-29T00:00:00Z',
                },
              ]
            : [],
      }));

    const sendSpy = vi
      .spyOn(agyIpc, 'agySendMessageIpc')
      .mockResolvedValue({ runId: 'run-42' });
    const permSpy = vi
      .spyOn(agyIpc, 'agyRespondPermissionIpc')
      .mockResolvedValue(undefined);
    const resetSpy = vi
      .spyOn(agyIpc, 'agyResetProjectChatIpc')
      .mockResolvedValue(undefined);

    const openedFiles: string[] = [];
    const replacedFiles: string[][] = [];
    const unsubOpen = eventBus.on('file:openRequested', ({ path }) => {
      openedFiles.push(path);
    });
    const unsubReplaced = eventBus.on('files:replaced', ({ paths }) => {
      replacedFiles.push(paths);
    });

    useLayoutStore.setState({ isRightPanelOpen: true });
    render(<App />);

    await waitFor(() => {
      expect(screen.getByLabelText('Ketik pesan untuk Antigravity')).toBeInTheDocument();
    });

    // Send prompt on Project A
    const input = screen.getByLabelText('Ketik pesan untuk Antigravity');
    fireEvent.change(input, { target: { value: 'Perbaiki main.rpl' } });
    await act(async () => {
      fireEvent.click(screen.getByLabelText('Kirim pesan'));
    });

    expect(sendSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        projectPath: '/demo-proj-a',
        prompt: 'Perbaiki main.rpl',
      }),
    );

    // Simulate ACP streaming updates + permission request + file edit
    await act(async () => {
      const handle = useAntigravityStore.getState().handleStreamEvent;
      handle({ event: 'thought_delta', projectPath: '/demo-proj-a', delta: 'Membaca file utama...' });
      handle({
        event: 'steps_update',
        projectPath: '/demo-proj-a',
        steps: [{ title: 'Perbaiki sintaks', status: 'in_progress' }],
      });
      handle({
        event: 'permission_request',
        runId: 'run-42',
        projectPath: '/demo-proj-a',
        permId: 'perm-1',
        toolCall: { name: 'edit_file', title: 'Edit main.rpl' },
        options: [
          { optionId: 'allow', name: 'Allow', kind: 'allow_once' },
          { optionId: 'deny', name: 'Deny', kind: 'reject_once' },
        ],
      });
    });

    expect(screen.getByText('Butuh Persetujuan')).toBeInTheDocument();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Allow' }));
    });
    expect(permSpy).toHaveBeenCalledWith('run-42', 'perm-1', 'allow');

    await act(async () => {
      const handle = useAntigravityStore.getState().handleStreamEvent;
      handle({
        event: 'files_update',
        projectPath: '/demo-proj-a',
        files: [{ path: '/demo-proj-a/main.rpl', action: 'edited' }],
      });
      handle({
        event: 'text_delta',
        projectPath: '/demo-proj-a',
        delta: 'Sudah diperbaiki di **main.rpl**.',
      });
      handle({
        event: 'done',
        runId: 'run-42',
        projectPath: '/demo-proj-a',
        conversationId: 'conv-a',
        status: 'done',
        durationSeconds: 2.3,
        editedFiles: [{ path: '/demo-proj-a/main.rpl', action: 'edited' }],
      });
    });

    expect(screen.getByText(/Sudah diperbaiki/i)).toBeInTheDocument();
    expect(screen.getByText('1 file changed')).toBeInTheDocument();
    expect(replacedFiles).toContainEqual(['/demo-proj-a/main.rpl']);

    // Clicking edited file opens it directly in IDE Editor
    fireEvent.click(screen.getByText('1 file changed'));
    fireEvent.click(screen.getByRole('button', { name: /main\.rpl/i }));
    expect(openedFiles).toContain('/demo-proj-a/main.rpl');

    // Switching project loads that project's dedicated embedded chat
    await act(async () => {
      eventBus.emit('workspace:opened', { path: '/demo-proj-b' });
    });

    await waitFor(() => {
      expect(loadChatSpy).toHaveBeenCalledWith('/demo-proj-b');
      expect(screen.getByText('Chat khusus proyek B')).toBeInTheDocument();
    });

    // Reset chat on Project B
    fireEvent.click(screen.getByLabelText('Reset chat proyek'));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Reset Chat' }));
    });
    expect(resetSpy).toHaveBeenCalledWith('/demo-proj-b');

    // Verify permission selector only exposes "Selalu Izinkan" and "Tanya Izin"
    const permSelect = screen.getByLabelText('Mode izin Antigravity') as HTMLSelectElement;
    expect(screen.queryByRole('option', { name: 'Auto' })).not.toBeInTheDocument();
    expect(screen.queryByRole('option', { name: 'Plan' })).not.toBeInTheDocument();
    expect(screen.queryByRole('option', { name: 'Edit Auto' })).not.toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'Selalu Izinkan' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'Tanya Izin' })).toBeInTheDocument();

    permSpy.mockClear();
    fireEvent.change(permSelect, { target: { value: 'turbo' } });
    expect(useAntigravityStore.getState().mode).toBe('turbo');

    await act(async () => {
      useAntigravityStore.getState().handleStreamEvent({
        event: 'permission_request',
        runId: 'run-99',
        projectPath: '/demo-proj-b',
        permId: 'perm-turbo-1',
        toolCall: { name: 'write_file', title: 'Write index.html' },
        options: [
          { optionId: 'allow_once', name: 'Allow', kind: 'allow_once' },
          { optionId: 'deny', name: 'Deny', kind: 'reject_once' },
        ],
      });
    });

    expect(screen.queryByText('Butuh Persetujuan')).not.toBeInTheDocument();
    expect(permSpy).toHaveBeenCalledWith('run-99', 'perm-turbo-1', 'allow_once');

    unsubOpen();
    unsubReplaced();
  });

  it('shows code input on account switch and guards active streams across workspace switches', async () => {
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
      method: 'Google OAuth',
      rawStatus: 'Signed in as guru@rpl.id',
    });
    vi.spyOn(agyIpc, 'agyListModelsIpc').mockResolvedValue([
      { id: 'gemini-4-neon-medium', label: 'Gemini Neon (Medium)' },
    ]);
    vi.spyOn(agyIpc, 'agyStartLoginIpc').mockResolvedValue({
      mode: 'code',
      message: 'Tempel kode otorisasi dari browser.',
      authUrl: 'https://accounts.google.com/o/oauth2/v2/auth?client_id=agy',
    });
    const stopSpy = vi.spyOn(agyIpc, 'agyStopRunIpc').mockResolvedValue(true);
    const loadSpy = vi.spyOn(agyIpc, 'agyLoadProjectChatIpc').mockResolvedValue({
      projectPath: '/demo-proj-b',
      conversationId: 'conv-b',
      updatedAt: '',
      messages: [],
    });

    // 1. Mid-stream same-project workspace:opened must NOT wipe live messages
    useAntigravityStore.setState({
      projectPath: '/demo-proj-a',
      isStreaming: true,
      activeRunId: 'run-live',
      streamingAssistantId: 'a-1',
      messages: [
        { id: 'u-1', role: 'user', text: 'Halo', createdAt: '2026-01-01T00:00:00Z' },
        { id: 'a-1', role: 'assistant', text: 'Sedang mengetik...', status: 'streaming', createdAt: '2026-01-01T00:00:00Z' },
      ],
    });
    await useAntigravityStore.getState().loadProjectChat('/demo-proj-a');
    expect(loadSpy).not.toHaveBeenCalled();
    expect(useAntigravityStore.getState().messages).toHaveLength(2);
    expect(useAntigravityStore.getState().isStreaming).toBe(true);

    // 2. Switching to a different project cancels the stale run and resets streaming
    await useAntigravityStore.getState().loadProjectChat('/demo-proj-b');
    expect(stopSpy).toHaveBeenCalledWith('run-live');
    expect(useAntigravityStore.getState().isStreaming).toBe(false);
    expect(useAntigravityStore.getState().projectPath).toBe('/demo-proj-b');

    // 3. Starting code-flow login while previously signed in must reveal AuthGate code input
    useAntigravityStore.setState({
      status: {
        installed: true,
        path: '/usr/local/bin/agy',
        version: '1.6.4',
        platform: 'darwin_arm64',
        isAndroid: false,
      },
      account: {
        signedIn: true,
        email: 'guru@rpl.id',
        rawStatus: 'Signed in as guru@rpl.id',
      },
    });
    render(<App />);
    fireEvent.click(screen.getByLabelText('Toggle Antigravity'));
    await act(async () => {
      await useAntigravityStore
        .getState()
        .startGoogleLogin({ logoutFirst: true, useCodeFlow: true });
    });
    expect(screen.getByLabelText('Tempel Kode Otorisasi Google')).toBeInTheDocument();
  });
});
