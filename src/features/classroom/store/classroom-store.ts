import { create } from 'zustand';
import { eventBus } from '@/core/events';
import {
  broadcastTerminalIpc,
  disconnectRoomIpc,
  hostRoomIpc,
  joinRoomIpc,
  loadChatHistoryIpc,
  requestStudentCodeIpc,
  saveAttachmentIpc,
  sendChatIpc,
  sendLiveCodeIpc,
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

  projectPath: '',
  identity: readInitialIdentity(),

  students: [],
  messages: [],
  unreadChatCount: 0,

  isLiveCodeSharingEnabled: true,
  isBroadcastingToHost: false,
  watchingStudentUuid: null,
  liveCode: INITIAL_LIVE_CODE,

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
  setProjectPath: (projectPath) => set({ projectPath }),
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
      showTransientToast(set, `Terhubung ke room ${info.roomCode}`);
    } catch (err) {
      set({
        status: 'disconnected',
        errorMessage: err instanceof Error ? err.message : String(err),
      });
    }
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
      students: [],
      messages: [],
      unreadChatCount: 0,
      isLiveCodeSharingEnabled: true,
      isBroadcastingToHost: false,
      watchingStudentUuid: null,
      liveCode: INITIAL_LIVE_CODE,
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
    syncEditorStreamSubscription(enabled, get);
    try {
      await setLiveCodeSharingIpc(enabled);
      if (enabled) {
        eventBus.emit('editor:requestSnapshot');
      }
    } catch (err) {
      set({ errorMessage: err instanceof Error ? err.message : String(err) });
    }
  },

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
      default:
        break;
    }
  },

  handleStudentsUpdated: (students) => set({ students }),

  handleDisconnectedEvent: () => {
    syncEditorStreamSubscription(false, get);
    set({
      status: 'disconnected',
      isHost: false,
      roomCode: '',
      students: [],
      isBroadcastingToHost: false,
      watchingStudentUuid: null,
      liveCode: INITIAL_LIVE_CODE,
      errorMessage: 'Koneksi ke room terputus.',
    });
  },

  handleLocalEditorSnapshot: (snap) => {
    const state = get();
    if (state.status !== 'connected') return;
    if (state.isHost && !state.isLiveCodeSharingEnabled) return;
    if (!state.isHost && !state.isBroadcastingToHost) return;

    if (liveCodeThrottleTimer) clearTimeout(liveCodeThrottleTimer);
    liveCodeThrottleTimer = setTimeout(() => {
      void sendLiveCodeIpc({
        code: snap.content,
        fileName: snap.fileName,
        selectionStart: snap.selectionStart,
        selectionEnd: snap.selectionEnd,
        selectionStartLine: snap.selectionStartLine,
        selectionStartColumn: snap.selectionStartColumn,
        selectionEndLine: snap.selectionEndLine,
        selectionEndColumn: snap.selectionEndColumn,
      });
    }, 60);
  },

  broadcastTerminalOutput: (output) => {
    const state = get();
    if (state.status !== 'connected' || !state.isHost || !output.trim()) return;
    void broadcastTerminalIpc(output);
  },
}));
