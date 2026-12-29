import { create } from 'zustand';
import { eventBus } from '@/core/events';
import {
  broadcastProjectZipIpc,
  broadcastTerminalIpc,
  disableOnlineTunnelIpc,
  disconnectRoomIpc,
  enableOnlineTunnelIpc,
  extractProjectZipIpc,
  hostRoomIpc,
  joinRoomIpc,
  loadChatHistoryIpc,
  requestStudentCodeIpc,
  saveAttachmentIpc,
  sendChatIpc,
  sendLiveCodeIpc,
  sendPeerCursorIpc,
  setCollaborativeModeIpc,
  setLiveCodeSharingIpc,
} from '../services/classroom-ipc';
import type {
  ClassroomState,
  IdentityInfo,
  LiveCodeViewState,
} from '../types/classroom.types';

const INITIAL_LIVE_CODE: LiveCodeViewState = {
  isVisible: false,
  isMinimized: false,
  senderName: '',
  isStudentStream: false,
  fileName: 'LiveCode.rpl',
  code: '',
};

let toastTimer: ReturnType<typeof setTimeout> | null = null;
let liveCodeThrottleTimer: ReturnType<typeof setTimeout> | null = null;
let editorSyncUnsub: (() => void) | null = null;

function readInitialIdentity(): IdentityInfo {
  try {
    const uuid =
      localStorage.getItem('identity_uuid') ||
      (typeof crypto !== 'undefined' && crypto.randomUUID
        ? crypto.randomUUID()
        : `rpl-${Date.now()}`);
    const name = localStorage.getItem('identity_name') || 'Pengguna';
    const avatar = localStorage.getItem('identity_avatar') || name || '🐼';
    return { uuid, name, avatar };
  } catch {
    return { uuid: `rpl-${Date.now()}`, name: 'Pengguna', avatar: '🐼' };
  }
}

export function getClassroomAvatarUrl(seed: string): string {
  const safe = seed.trim() || '🐼';
  return `https://api.dicebear.com/9.x/adventurer/png?seed=${encodeURIComponent(safe)}`;
}

function showTransientToast(
  set: (partial: Partial<ClassroomState>) => void,
  message: string,
) {
  set({ toastMessage: message });
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    set({ toastMessage: null });
  }, 2200);
}

function syncEditorStreamSubscription(
  shouldListen: boolean,
  get: () => ClassroomState,
) {
  if (shouldListen && !editorSyncUnsub) {
    editorSyncUnsub = eventBus.on('editor:contentChanged', (snap) => {
      get().handleLocalEditorSnapshot(snap);
    });
  } else if (!shouldListen && editorSyncUnsub) {
    editorSyncUnsub();
    editorSyncUnsub = null;
  }
}

export const useClassroomStore = create<ClassroomState>((set, get) => ({
  status: 'disconnected',
  lobbyMode: 'join',
  activeTab: 'students',
  isHost: false,
  roomCode: '',
  joinCodeInput: '',
  customRoomInput: '',
  localIp: '',
  port: 0,
  isOnlineRoom: false,
  onlineCode: null,
  onlinePublicUrl: null,
  isOnlineTunnelBusy: false,
  onlineTunnelStatus: null,

  projectPath: '',
  identity: readInitialIdentity(),

  students: [],
  messages: [],
  unreadChatCount: 0,

  isLiveCodeSharingEnabled: true,
  isCollaborativeMode: false,
  isBroadcastingToHost: false,
  watchingStudentUuid: null,
  liveCode: INITIAL_LIVE_CODE,
  peerCursors: {},
  reconnectingAttempt: null,
  pendingProjectBundle: null,
  isSyncingProject: false,

  chatInput: '',
  pendingAttachment: null,
  errorMessage: null,
  toastMessage: null,

  setLobbyMode: (lobbyMode) => set({ lobbyMode, errorMessage: null }),
  setActiveTab: (activeTab) =>
    set((state) => ({
      activeTab,
      unreadChatCount: activeTab === 'chat' ? 0 : state.unreadChatCount,
    })),
  setJoinCodeInput: (joinCodeInput) => set({ joinCodeInput, errorMessage: null }),
  setCustomRoomInput: (customRoomInput) => set({ customRoomInput, errorMessage: null }),
  setChatInput: (chatInput) => set({ chatInput }),
  setPendingAttachment: (pendingAttachment) => set({ pendingAttachment }),
  setProjectPath: (projectPath) => {
    const prev = get();
    if (
      prev.status !== 'disconnected' &&
      prev.projectPath &&
      prev.projectPath !== projectPath
    ) {
      void prev.disconnect();
    }
    set({ projectPath });
  },
  setIdentity: (identity) => set({ identity }),
  clearError: () => set({ errorMessage: null }),

  hostRoom: async () => {
    const state = get();
    if (state.status === 'connecting') return;

    set({ status: 'connecting', errorMessage: null });
    try {
      const customCode = state.customRoomInput.trim() || null;
      const info = await hostRoomIpc(customCode, state.identity, state.projectPath);
      let history = state.messages;
      try {
        history = await loadChatHistoryIpc(state.projectPath, info.roomCode);
      } catch {
        history = [];
      }

      set({
        status: 'connected',
        isHost: true,
        roomCode: info.roomCode,
        localIp: info.localIp,
        port: info.port,
        isOnlineRoom: false,
        onlineCode: null,
        onlinePublicUrl: null,
        isOnlineTunnelBusy: false,
        onlineTunnelStatus: null,
        students: [],
        messages: history,
        unreadChatCount: 0,
        isLiveCodeSharingEnabled: true,
        isBroadcastingToHost: false,
        watchingStudentUuid: null,
        liveCode: INITIAL_LIVE_CODE,
        errorMessage: null,
      });

      syncEditorStreamSubscription(true, get);
      eventBus.emit('editor:requestSnapshot');
      showTransientToast(set, `Room ${info.roomCode} berhasil dibuat`);
    } catch (err) {
      set({
        status: 'disconnected',
        errorMessage: err instanceof Error ? err.message : String(err),
      });
    }
  },

  joinRoom: async () => {
    const state = get();
    const code = state.joinCodeInput.trim();
    if (!code) {
      set({ errorMessage: 'Masukkan Kode Room terlebih dahulu.' });
      return;
    }
    if (state.status === 'connecting') return;

    set({ status: 'connecting', errorMessage: null });
    try {
      const info = await joinRoomIpc(code, state.identity, state.projectPath);
      let history = state.messages;
      try {
        history = await loadChatHistoryIpc(state.projectPath, info.roomCode);
      } catch {
        history = [];
      }

      set({
        status: 'connected',
        isHost: false,
        roomCode: info.roomCode,
        localIp: info.localIp,
        port: info.port,
        isOnlineRoom: Boolean(info.isOnline),
        onlineCode: info.onlineCode ?? null,
        onlinePublicUrl: info.publicUrl ?? null,
        isOnlineTunnelBusy: false,
        onlineTunnelStatus: null,
        students: [],
        messages: history,
        unreadChatCount: 0,
        isLiveCodeSharingEnabled: false,
        isBroadcastingToHost: false,
        watchingStudentUuid: null,
        liveCode: INITIAL_LIVE_CODE,
        errorMessage: null,
      });

      syncEditorStreamSubscription(false, get);
      showTransientToast(
        set,
        info.isOnline
          ? `Terhubung online ke ${info.roomCode}`
          : `Terhubung ke room ${info.roomCode}`,
      );
    } catch (err) {
      set({
        status: 'disconnected',
        errorMessage: err instanceof Error ? err.message : String(err),
      });
    }
  },

  enableOnlineTunnel: async () => {
    const state = get();
    if (!state.isHost || state.status !== 'connected' || state.isOnlineTunnelBusy) {
      return;
    }
    set({
      isOnlineTunnelBusy: true,
      onlineTunnelStatus: 'Menyiapkan Cloudflare Quick Tunnel...',
      errorMessage: null,
    });
    try {
      const info = await enableOnlineTunnelIpc();
      set({
        isOnlineRoom: true,
        onlineCode: info.onlineCode,
        onlinePublicUrl: info.publicUrl,
        isOnlineTunnelBusy: false,
        onlineTunnelStatus: null,
      });
      showTransientToast(set, `Room Online aktif: ${info.onlineCode}`);
    } catch (err) {
      set({
        isOnlineTunnelBusy: false,
        onlineTunnelStatus: null,
        errorMessage: err instanceof Error ? err.message : String(err),
      });
    }
  },

  disableOnlineTunnel: async () => {
    const state = get();
    if (!state.isHost) return;
    try {
      await disableOnlineTunnelIpc();
    } catch {
      // Best-effort stop
    }
    set({
      isOnlineRoom: false,
      onlineCode: null,
      onlinePublicUrl: null,
      isOnlineTunnelBusy: false,
      onlineTunnelStatus: null,
    });
    showTransientToast(set, 'Mode Online (Cloudflare) dimatikan');
  },

  disconnect: async () => {
    syncEditorStreamSubscription(false, get);
    if (liveCodeThrottleTimer) {
      clearTimeout(liveCodeThrottleTimer);
      liveCodeThrottleTimer = null;
    }
    try {
      await disconnectRoomIpc();
    } catch {
      // Best-effort cleanup
    }
    set({
      status: 'disconnected',
      isHost: false,
      roomCode: '',
      localIp: '',
      port: 0,
      isOnlineRoom: false,
      onlineCode: null,
      onlinePublicUrl: null,
      isOnlineTunnelBusy: false,
      onlineTunnelStatus: null,
      students: [],
      messages: [],
      unreadChatCount: 0,
      isLiveCodeSharingEnabled: true,
      isCollaborativeMode: false,
      isBroadcastingToHost: false,
      watchingStudentUuid: null,
      liveCode: INITIAL_LIVE_CODE,
      peerCursors: {},
      reconnectingAttempt: null,
      pendingProjectBundle: null,
      isSyncingProject: false,
      pendingAttachment: null,
      errorMessage: null,
    });
  },

  sendChat: async () => {
    const state = get();
    const text = state.chatInput.trim();
    const att = state.pendingAttachment;
    if (state.status !== 'connected' || (!text && !att)) return;

    set({ chatInput: '', pendingAttachment: null, errorMessage: null });
    try {
      const sent = await sendChatIpc(
        text,
        att?.fileName ?? null,
        att?.fileBase64 ?? null,
      );
      set((s) => ({
        messages: [...s.messages, { ...sent, isMine: true }],
      }));
    } catch (err) {
      set({
        chatInput: text,
        pendingAttachment: att,
        errorMessage: err instanceof Error ? err.message : String(err),
      });
    }
  },

  downloadAttachment: async (fileName, fileBase64) => {
    try {
      const res = await saveAttachmentIpc(get().projectPath, fileName, fileBase64);
      showTransientToast(set, `Tersimpan: ${res.savedPath}`);
    } catch (err) {
      set({ errorMessage: err instanceof Error ? err.message : String(err) });
    }
  },

  toggleLiveCodeSharing: async (enabled) => {
    const state = get();
    if (!state.isHost || state.status !== 'connected') return;

    set({ isLiveCodeSharingEnabled: enabled });
    syncEditorStreamSubscription(enabled || state.isCollaborativeMode, get);
    try {
      await setLiveCodeSharingIpc(enabled);
      if (enabled) {
        eventBus.emit('editor:requestSnapshot');
      }
    } catch (err) {
      set({ errorMessage: err instanceof Error ? err.message : String(err) });
    }
  },

  toggleCollaborativeMode: async (enabled) => {
    const state = get();
    if (!state.isHost || state.status !== 'connected') return;
    set({
      isCollaborativeMode: enabled,
      peerCursors: enabled ? state.peerCursors : {},
    });
    syncEditorStreamSubscription(
      state.isLiveCodeSharingEnabled || enabled,
      get,
    );
    try {
      await setCollaborativeModeIpc(enabled);
      showTransientToast(
        set,
        enabled ? 'Mode Kolaborasi Multi-Kursor aktif' : 'Mode Kolaborasi dimatikan',
      );
    } catch (err) {
      set({ errorMessage: err instanceof Error ? err.message : String(err) });
    }
  },

  broadcastStarterProject: async () => {
    const state = get();
    if (!state.isHost || state.status !== 'connected' || state.isSyncingProject) {
      return;
    }
    set({ isSyncingProject: true, errorMessage: null });
    try {
      const pkt = await broadcastProjectZipIpc();
      set((s) => ({
        isSyncingProject: false,
        messages: [...s.messages, { ...pkt, isMine: true }],
      }));
      showTransientToast(set, 'Starter project berhasil dikirim ke semua siswa');
    } catch (err) {
      set({
        isSyncingProject: false,
        errorMessage: err instanceof Error ? err.message : String(err),
      });
    }
  },

  applyStarterProject: async () => {
    const state = get();
    const bundle = state.pendingProjectBundle;
    if (!bundle || state.isSyncingProject) return;
    set({ isSyncingProject: true, errorMessage: null });
    try {
      const count = await extractProjectZipIpc(state.projectPath, bundle.fileBase64);
      set({ isSyncingProject: false, pendingProjectBundle: null });
      showTransientToast(set, `${count} file starter project berhasil diterapkan`);
      if (state.projectPath) {
        eventBus.emit('workspace:opened', { path: state.projectPath });
      }
    } catch (err) {
      set({
        isSyncingProject: false,
        errorMessage: err instanceof Error ? err.message : String(err),
      });
    }
  },

  dismissStarterProject: () => set({ pendingProjectBundle: null }),

  watchStudent: async (student) => {
    const state = get();
    if (!state.isHost || state.status !== 'connected') return;

    // Clicking the currently watched student toggles watching off
    if (state.watchingStudentUuid === student.uuid) {
      await get().stopWatchingStudent();
      return;
    }

    set({
      watchingStudentUuid: student.uuid,
      liveCode: {
        isVisible: true,
        isMinimized: false,
        senderName: student.name,
        isStudentStream: true,
        fileName: 'Menunggu kode siswa...',
        code: '// Menunggu siswa mengetik atau membuka file...',
      },
    });

    try {
      await requestStudentCodeIpc(student.uuid, true);
    } catch (err) {
      set({ errorMessage: err instanceof Error ? err.message : String(err) });
    }
  },

  stopWatchingStudent: async () => {
    const target = get().watchingStudentUuid;
    set({
      watchingStudentUuid: null,
      liveCode: INITIAL_LIVE_CODE,
    });
    if (target) {
      try {
        await requestStudentCodeIpc(target, false);
      } catch {
        // Ignore teardown error
      }
    }
  },

  setLiveCodeMinimized: (isMinimized) =>
    set((state) => ({
      liveCode: { ...state.liveCode, isMinimized },
    })),

  closeLiveCodePane: () => {
    const state = get();
    if (state.isHost && state.watchingStudentUuid) {
      void state.stopWatchingStudent();
      return;
    }
    set((s) => ({
      liveCode: { ...s.liveCode, isVisible: false },
    }));
  },

  copyRoomCode: async () => {
    const code = get().roomCode;
    if (!code) return;
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(code);
      }
      showTransientToast(set, 'Kode room disalin');
    } catch {
      // Ignore clipboard failure
    }
  },

  copyOnlineCode: async () => {
    const code = get().onlineCode;
    if (!code) return;
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(code);
      }
      showTransientToast(set, `Kode online ${code} disalin`);
    } catch {
      // Ignore clipboard failure
    }
  },

  handleTunnelStatusEvent: (stage, message) => {
    if (stage === 'ready' || stage === 'error') {
      set({ onlineTunnelStatus: null });
    } else {
      set({ onlineTunnelStatus: message });
    }
  },

  handleIncomingPacket: (packet) => {
    const state = get();
    switch (packet.eventType) {
      case 'chat': {
        set((s) => ({
          messages: [...s.messages, { ...packet, isMine: false }],
          unreadChatCount: s.activeTab === 'chat' ? 0 : s.unreadChatCount + 1,
        }));
        break;
      }
      case 'live_code': {
        if (state.isHost) return;
        set((s) => ({
          liveCode: {
            isVisible: true,
            isMinimized: s.liveCode.isVisible ? s.liveCode.isMinimized : false,
            senderName: packet.name || 'Guru',
            isStudentStream: false,
            fileName: packet.fileName || 'LiveCode_Guru.rpl',
            code: packet.text ?? '',
            selectionStart: packet.selectionStart,
            selectionEnd: packet.selectionEnd,
            selectionStartLine: packet.selectionStartLine,
            selectionStartColumn: packet.selectionStartColumn,
            selectionEndLine: packet.selectionEndLine,
            selectionEndColumn: packet.selectionEndColumn,
          },
        }));
        break;
      }
      case 'hide_live_code': {
        if (state.isHost) return;
        set({ liveCode: INITIAL_LIVE_CODE });
        break;
      }
      case 'request_code_stream': {
        if (state.isHost) return;
        if (packet.uuid === state.identity.uuid) {
          const shouldStream = packet.text === 'true';
          set({ isBroadcastingToHost: shouldStream });
          syncEditorStreamSubscription(shouldStream, get);
          if (shouldStream) {
            eventBus.emit('editor:requestSnapshot');
            showTransientToast(set, 'Guru sedang memantau kode Anda');
          }
        }
        break;
      }
      case 'student_live_code': {
        if (!state.isHost) return;
        if (state.watchingStudentUuid && state.watchingStudentUuid !== packet.uuid) {
          return;
        }
        set((s) => ({
          liveCode: {
            isVisible: true,
            isMinimized: s.liveCode.isVisible ? s.liveCode.isMinimized : false,
            senderName: packet.name || 'Siswa',
            isStudentStream: true,
            fileName: packet.fileName || 'LiveCode_Siswa.rpl',
            code: packet.text ?? '',
            selectionStart: packet.selectionStart,
            selectionEnd: packet.selectionEnd,
            selectionStartLine: packet.selectionStartLine,
            selectionStartColumn: packet.selectionStartColumn,
            selectionEndLine: packet.selectionEndLine,
            selectionEndColumn: packet.selectionEndColumn,
          },
        }));
        break;
      }
      case 'terminal_output': {
        if (state.isHost || !packet.text) return;
        eventBus.emit('terminal:write', {
          text: `\x1b[36m${packet.text}\x1b[0m`,
          openPanel: true,
        });
        break;
      }
      case 'project_bundle': {
        if (state.isHost || !packet.fileBase64) return;
        set((s) => ({
          pendingProjectBundle: {
            senderName: packet.name || 'Guru',
            fileName: packet.fileName || 'starter_project.zip',
            fileBase64: packet.fileBase64!,
          },
          messages: [...s.messages, { ...packet, isMine: false }],
          unreadChatCount: s.activeTab === 'chat' ? 0 : s.unreadChatCount + 1,
        }));
        showTransientToast(set, `Starter project diterima dari ${packet.name || 'Guru'}`);
        break;
      }
      case 'collaborative_mode': {
        const enabled = packet.text === 'true';
        set((s) => ({
          isCollaborativeMode: enabled,
          peerCursors: enabled ? s.peerCursors : {},
        }));
        if (!state.isHost) {
          syncEditorStreamSubscription(state.isBroadcastingToHost || enabled, get);
        }
        break;
      }
      case 'peer_cursor': {
        if (!packet.uuid || packet.uuid === state.identity.uuid) return;
        const sLine = packet.selectionStartLine ?? 1;
        const sCol = packet.selectionStartColumn ?? 1;
        const eLine = packet.selectionEndLine ?? sLine;
        const eCol = packet.selectionEndColumn ?? sCol;
        set((s) => {
          const existing = s.peerCursors[packet.uuid];
          const colorIndex =
            existing?.colorIndex ?? Object.keys(s.peerCursors).length % 6;
          return {
            peerCursors: {
              ...s.peerCursors,
              [packet.uuid]: {
                uuid: packet.uuid,
                name: packet.name || 'Peserta',
                colorIndex,
                selectionStartLine: sLine,
                selectionStartColumn: sCol,
                selectionEndLine: eLine,
                selectionEndColumn: eCol,
              },
            },
          };
        });
        break;
      }
      default:
        break;
    }
  },

  handleStudentsUpdated: (students) =>
    set((state) => {
      const activeUuids = new Set(students.map((st) => st.uuid));
      const nextCursors: typeof state.peerCursors = {};
      for (const [uuid, cursor] of Object.entries(state.peerCursors)) {
        if (activeUuids.has(uuid)) {
          nextCursors[uuid] = cursor;
        }
      }
      return { students, peerCursors: nextCursors };
    }),

  handleReconnectingEvent: (attempt) =>
    set({ reconnectingAttempt: attempt }),

  handleReconnectedEvent: () => {
    set({ reconnectingAttempt: null, errorMessage: null });
    showTransientToast(set, 'Tersambung kembali ke room');
  },

  handleDisconnectedEvent: () => {
    syncEditorStreamSubscription(false, get);
    set({
      status: 'disconnected',
      isHost: false,
      roomCode: '',
      students: [],
      isBroadcastingToHost: false,
      isCollaborativeMode: false,
      watchingStudentUuid: null,
      liveCode: INITIAL_LIVE_CODE,
      peerCursors: {},
      reconnectingAttempt: null,
      pendingProjectBundle: null,
      errorMessage: 'Koneksi ke room terputus.',
    });
  },

  handleLocalEditorSnapshot: (snap) => {
    const state = get();
    if (state.status !== 'connected') return;
    const shouldSendLive =
      (state.isHost && state.isLiveCodeSharingEnabled) ||
      (!state.isHost && state.isBroadcastingToHost);
    const shouldSendCursor = state.isCollaborativeMode;
    if (!shouldSendLive && !shouldSendCursor) return;

    if (liveCodeThrottleTimer) clearTimeout(liveCodeThrottleTimer);
    liveCodeThrottleTimer = setTimeout(() => {
      const payload = {
        code: snap.content,
        fileName: snap.fileName,
        selectionStart: snap.selectionStart,
        selectionEnd: snap.selectionEnd,
        selectionStartLine: snap.selectionStartLine,
        selectionStartColumn: snap.selectionStartColumn,
        selectionEndLine: snap.selectionEndLine,
        selectionEndColumn: snap.selectionEndColumn,
      };
      if (shouldSendLive) {
        void sendLiveCodeIpc(payload);
      }
      if (shouldSendCursor) {
        // Send lightweight cursor coordinates without duplicating the entire file body on every move
        void sendPeerCursorIpc({ ...payload, code: '' });
      }
    }, 60);
  },

  broadcastTerminalOutput: (output) => {
    const state = get();
    if (state.status !== 'connected' || !state.isHost || !output.trim()) return;
    void broadcastTerminalIpc(output);
  },
}));
