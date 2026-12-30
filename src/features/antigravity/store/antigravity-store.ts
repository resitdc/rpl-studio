import { create } from 'zustand';
import { eventBus } from '@/core/events';
import {
  agyGetAccountIpc,
  agyGetStatusIpc,
  agyInstallBinaryIpc,
  agyListModelsIpc,
  agyLoadProjectChatIpc,
  agyLogoutIpc,
  agyResetProjectChatIpc,
  agyRespondPermissionIpc,
  agySendMessageIpc,
  agyStartLoginIpc,
  agyStopRunIpc,
  agySubmitLoginCodeIpc,
  listenAgyAuthChangedIpc,
  listenAgyInstallProgressIpc,
  listenAgyStreamIpc,
  openExternalUrlIpc,
} from '../services/antigravity-ipc';
import type {
  AgyAccountInfo,
  AgyAttachment,
  AgyChatMessage,
  AgyExecutionMode,
  AgyInstallProgressEvent,
  AgyModel,
  AgyPermissionOption,
  AgyPermissionRequest,
  AgyPermissionToolCall,
  AgyStatus,
  AgyStreamPayload,
  AgyToolStep,
} from '../types/antigravity.types';

const MODEL_STORAGE_KEY = 'rpl_studio_agy_model';
const MODE_STORAGE_KEY = 'rpl_studio_agy_permission_mode';

function readSavedModel(): string {
  try {
    return localStorage.getItem(MODEL_STORAGE_KEY) || '';
  } catch {
    return '';
  }
}

function readSavedMode(): AgyExecutionMode {
  try {
    const raw = localStorage.getItem(MODE_STORAGE_KEY);
    if (
      raw === 'turbo' ||
      raw === 'accept-edits' ||
      raw === 'ask' ||
      raw === 'plan'
    ) {
      return raw;
    }
  } catch {
    // ignore
  }
  return 'turbo';
}

export function getPermScope(tc: AgyPermissionToolCall): {
  key: string;
  label: string;
  title: string;
} {
  const args =
    tc.rawInput && Object.keys(tc.rawInput).length > 0
      ? tc.rawInput
      : tc.args && Object.keys(tc.args).length > 0
        ? tc.args
        : undefined;
  const server = typeof args?.ServerName === 'string' ? args.ServerName.trim() : '';
  const mcpTool = typeof args?.ToolName === 'string' ? args.ToolName.trim() : '';
  const baseName = (tc.name || tc.title || 'Tool').trim();

  if (server) {
    return {
      key: `mcp:${server}`,
      label: server,
      title: mcpTool ? `${server} · ${mcpTool}` : baseName,
    };
  }
  return {
    key: `tool:${baseName}`,
    label: baseName,
    title: tc.title || baseName,
  };
}

export function findAllowOptionId(options: AgyPermissionOption[]): string {
  const hit =
    options.find((o) => o.kind === 'allow_once' || o.optionId === 'allow') ??
    options.find(
      (o) =>
        o.kind?.startsWith('allow') || o.name.toLowerCase().includes('allow'),
    );
  return hit?.optionId ?? 'allow';
}

export function findDenyOptionId(options: AgyPermissionOption[]): string {
  const hit =
    options.find((o) => o.kind === 'reject_once' || o.optionId === 'deny') ??
    options.find(
      (o) =>
        o.kind?.startsWith('reject') || o.name.toLowerCase().includes('deny'),
    );
  return hit?.optionId ?? 'cancelled';
}

interface SessionGrant {
  key: string;
  label: string;
}

interface AntigravityState {
  projectPath: string;
  activeEditorFile: { path: string; fileName: string } | null;

  status: AgyStatus | null;
  account: AgyAccountInfo | null;
  models: AgyModel[];
  selectedModel: string;
  mode: AgyExecutionMode;

  isInitializing: boolean;
  isLoadingAccount: boolean;
  isInstalling: boolean;
  installProgress: AgyInstallProgressEvent | null;

  // Google Login flow state
  loginBusy: boolean;
  loginMode: 'browser' | 'code' | null;
  loginAuthUrl: string | null;
  loginNotice: string | null;
  loginError: string | null;

  // 1 persistent chat per project
  conversationId: string;
  messages: AgyChatMessage[];
  composerAttachments: AgyAttachment[];
  isLoadingChat: boolean;

  // Streaming state
  isStreaming: boolean;
  activeRunId: string | null;
  streamingAssistantId: string | null;
  pendingPerms: AgyPermissionRequest[];
  answeringPermIds: Record<string, boolean>;
  sessionGrants: SessionGrant[];

  // UI state
  isAccountModalOpen: boolean;
  isResetConfirmOpen: boolean;
  toastMessage: string | null;
  errorMessage: string | null;

  // Actions
  initialize: () => Promise<void>;
  refreshStatusAndAccount: (includeUsage?: boolean) => Promise<void>;
  installBinary: () => Promise<void>;
  startGoogleLogin: (opts?: {
    logoutFirst?: boolean;
    useCodeFlow?: boolean;
  }) => Promise<void>;
  submitLoginCode: (code: string) => Promise<void>;
  logout: () => Promise<void>;
  loadModels: () => Promise<void>;
  setSelectedModel: (id: string) => void;
  setMode: (mode: AgyExecutionMode) => void;

  loadProjectChat: (projectPath: string) => Promise<void>;
  sendMessage: (
    prompt: string,
    attachments?: AgyAttachment[],
  ) => Promise<void>;
  stopRun: () => Promise<void>;
  respondPermission: (
    perm: AgyPermissionRequest,
    decision: 'allow' | 'allow_session' | 'deny',
  ) => Promise<void>;
  revokeSessionGrant: (key: string) => void;

  setResetConfirmOpen: (open: boolean) => void;
  confirmResetChat: () => Promise<void>;
  setAccountModalOpen: (open: boolean) => void;
  addComposerAttachments: (atts: AgyAttachment[]) => void;
  removeComposerAttachment: (id: string) => void;
  clearComposerAttachments: () => void;
  showToast: (msg: string) => void;
  clearError: () => void;
  handleStreamEvent: (ev: AgyStreamPayload) => void;
}

let toastTimer: ReturnType<typeof setTimeout> | null = null;
let authPollTimer: ReturnType<typeof setInterval> | null = null;
let listenersBound = false;

function stopAuthPolling() {
  if (authPollTimer) {
    clearInterval(authPollTimer);
    authPollTimer = null;
  }
}

export const useAntigravityStore = create<AntigravityState>((set, get) => ({
  projectPath: '',
  activeEditorFile: null,

  status: null,
  account: null,
  models: [],
  selectedModel: readSavedModel(),
  mode: readSavedMode(),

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
  composerAttachments: [],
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

  showToast: (msg) => {
    set({ toastMessage: msg });
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      set({ toastMessage: null });
    }, 2400);
  },

  clearError: () => set({ errorMessage: null, loginError: null }),

  setSelectedModel: (id) => {
    set({ selectedModel: id });
    try {
      localStorage.setItem(MODEL_STORAGE_KEY, id);
    } catch {
      // ignore
    }
  },

  setMode: (mode) => {
    set({ mode });
    try {
      localStorage.setItem(MODE_STORAGE_KEY, mode);
    } catch {
      // ignore
    }
    if (mode === 'turbo') {
      const waiting = get().pendingPerms;
      if (waiting.length > 0) {
        set({ pendingPerms: [] });
        for (const perm of waiting) {
          void agyRespondPermissionIpc(
            perm.runId,
            perm.permId,
            findAllowOptionId(perm.options),
          ).catch(() => {
            // Re-queue if IPC failed
            set((s) => ({
              pendingPerms: s.pendingPerms.some((p) => p.permId === perm.permId)
                ? s.pendingPerms
                : [...s.pendingPerms, perm],
            }));
          });
        }
      }
    }
  },

  setAccountModalOpen: (open) => {
    set({ isAccountModalOpen: open });
    if (open) {
      void get().refreshStatusAndAccount(true);
    }
  },

  setResetConfirmOpen: (open) => set({ isResetConfirmOpen: open }),

  addComposerAttachments: (atts) =>
    set((s) => {
      const next = [...s.composerAttachments];
      for (const att of atts) {
        if (!next.some((existing) => existing.path === att.path)) {
          next.push(att);
        }
      }
      return { composerAttachments: next };
    }),

  removeComposerAttachment: (id) =>
    set((s) => ({
      composerAttachments: s.composerAttachments.filter((a) => a.id !== id),
    })),

  clearComposerAttachments: () => set({ composerAttachments: [] }),

  initialize: async () => {
    if (!listenersBound) {
      listenersBound = true;
      void listenAgyStreamIpc((payload) => {
        get().handleStreamEvent(payload);
      });
      void listenAgyAuthChangedIpc(() => {
        stopAuthPolling();
        set({
          loginBusy: false,
          loginMode: null,
          loginAuthUrl: null,
          loginNotice: null,
          loginError: null,
        });
        void get().refreshStatusAndAccount(true);
      });
      void listenAgyInstallProgressIpc((ev) => {
        set({ installProgress: ev });
      });
    }

    set({ isInitializing: true });
    try {
      await get().refreshStatusAndAccount(true);
      const { projectPath } = get();
      if (projectPath) {
        await get().loadProjectChat(projectPath);
      }
    } finally {
      set({ isInitializing: false });
    }
  },

  refreshStatusAndAccount: async (includeUsage = true) => {
    set({ isLoadingAccount: true });
    try {
      const status = await agyGetStatusIpc();
      set({ status });

      if (!status.installed) {
        set({
          account: {
            signedIn: false,
            rawStatus: 'Antigravity CLI belum terpasang',
          },
          models: [],
        });
        return;
      }

      const account = await agyGetAccountIpc(includeUsage);
      set({ account });

      if (account.signedIn) {
        stopAuthPolling();
        set({
          loginBusy: false,
          loginMode: null,
          loginAuthUrl: null,
          loginNotice: null,
          loginError: null,
        });
        await get().loadModels();
      }
    } catch (err) {
      set({
        errorMessage: err instanceof Error ? err.message : String(err),
      });
    } finally {
      set({ isLoadingAccount: false });
    }
  },

  installBinary: async () => {
    if (get().isInstalling) return;
    set({
      isInstalling: true,
      installProgress: {
        stage: 'starting',
        message: 'Menyiapkan instalasi Antigravity CLI...',
        progress: 5,
      },
      errorMessage: null,
    });
    try {
      const status = await agyInstallBinaryIpc();
      set({ status, isInstalling: false });
      get().showToast('Antigravity berhasil dipasang!');
      await get().refreshStatusAndAccount(true);
    } catch (err) {
      set({
        isInstalling: false,
        errorMessage: err instanceof Error ? err.message : String(err),
      });
    }
  },

  startGoogleLogin: async (opts) => {
    const logoutFirst = opts?.logoutFirst ?? false;
    const useCodeFlow = opts?.useCodeFlow ?? Boolean(get().status?.isAndroid);
    set((state) => ({
      loginBusy: true,
      loginError: null,
      loginNotice: null,
      account: logoutFirst
        ? {
            ...(state.account ?? {
              signedIn: false,
              email: null,
              rawStatus: '',
            }),
            signedIn: false,
          }
        : state.account,
    }));
    try {
      const res = await agyStartLoginIpc(logoutFirst, useCodeFlow);
      set((state) => ({
        loginMode: res.mode,
        loginAuthUrl: res.authUrl ?? null,
        loginNotice: res.message,
        account:
          logoutFirst || res.mode === 'code'
            ? {
                ...(state.account ?? {
                  signedIn: false,
                  email: null,
                  rawStatus: '',
                }),
                signedIn: false,
              }
            : state.account,
      }));

      if (res.mode === 'code' && res.authUrl) {
        set({ loginBusy: false });
        try {
          await openExternalUrlIpc(res.authUrl);
        } catch {
          // User can still tap the link manually in the UI
        }
        return;
      }

      // Desktop browser flow: poll login status gently until OAuth finishes
      set({ loginBusy: false });
      stopAuthPolling();
      let attempts = 0;
      authPollTimer = setInterval(() => {
        attempts += 1;
        if (attempts > 60) {
          stopAuthPolling();
          return;
        }
        void (async () => {
          try {
            const acc = await agyGetAccountIpc(false);
            if (acc.signedIn) {
              stopAuthPolling();
              set({
                loginMode: null,
                loginAuthUrl: null,
                loginNotice: null,
              });
              await get().refreshStatusAndAccount(true);
              get().showToast(
                acc.email
                  ? `Berhasil masuk sebagai ${acc.email}`
                  : 'Berhasil masuk dengan Google',
              );
            }
          } catch {
            // keep polling
          }
        })();
      }, 2000);
    } catch (err) {
      set({
        loginBusy: false,
        loginError: err instanceof Error ? err.message : String(err),
      });
    }
  },

  submitLoginCode: async (code) => {
    const trimmed = code.trim();
    if (!trimmed) {
      set({ loginError: 'Tempel kode otorisasi dari Google terlebih dahulu.' });
      return;
    }
    set({ loginBusy: true, loginError: null });
    try {
      const account = await agySubmitLoginCodeIpc(trimmed);
      set({
        account,
        loginBusy: false,
        loginMode: null,
        loginAuthUrl: null,
        loginNotice: null,
      });
      if (account.signedIn) {
        await get().loadModels();
        get().showToast(
          account.email
            ? `Berhasil masuk sebagai ${account.email}`
            : 'Berhasil masuk dengan Google',
        );
      }
    } catch (err) {
      set({
        loginBusy: false,
        loginError: err instanceof Error ? err.message : String(err),
      });
    }
  },

  logout: async () => {
    stopAuthPolling();
    set({ loginBusy: true, loginError: null });
    try {
      const account = await agyLogoutIpc();
      set({
        account,
        models: [],
        loginBusy: false,
        loginMode: null,
        loginAuthUrl: null,
        loginNotice: null,
        isAccountModalOpen: false,
      });
      get().showToast('Berhasil keluar dari akun Antigravity');
    } catch (err) {
      set({
        loginBusy: false,
        errorMessage: err instanceof Error ? err.message : String(err),
      });
    }
  },

  loadModels: async () => {
    try {
      const models = await agyListModelsIpc();
      if (models.length === 0) return;
      const current = get().selectedModel;
      const nextSelected =
        current && models.some((m) => m.id === current)
          ? current
          : (models.find((m) => m.id === 'gemini-4-neon-medium') ??
              models.find((m) => m.id === 'gemini-4-neon-high') ??
              models[0])?.id ?? '';
      set({ models, selectedModel: nextSelected });
      if (nextSelected) {
        try {
          localStorage.setItem(MODEL_STORAGE_KEY, nextSelected);
        } catch {
          // ignore
        }
      }
    } catch {
      // ignore model loading failures when offline
    }
  },

  loadProjectChat: async (projectPath) => {
    const clean = projectPath.trim();
    const prev = get();

    // Never wipe an active streaming turn when the same project refreshes/re-emits workspace:opened
    if (clean && prev.projectPath === clean && prev.isStreaming) {
      return;
    }

    // If switching away from another project while a run is active, terminate the stale run cleanly
    if (prev.isStreaming || prev.activeRunId) {
      const staleRunId = prev.activeRunId;
      if (staleRunId) {
        void agyStopRunIpc(staleRunId).catch(() => {});
      }
      set({
        isStreaming: false,
        activeRunId: null,
        streamingAssistantId: null,
        pendingPerms: [],
      });
    }

    if (!clean) {
      set({
        projectPath: '',
        conversationId: '',
        messages: [],
        pendingPerms: [],
        sessionGrants: [],
      });
      return;
    }
    set({
      projectPath: clean,
      isLoadingChat: true,
      pendingPerms: [],
      sessionGrants: [],
      errorMessage: null,
    });
    try {
      const tr = await agyLoadProjectChatIpc(clean);
      const latest = get();
      if (latest.projectPath !== clean || latest.isStreaming) return;
      set({
        conversationId: tr.conversationId || '',
        messages: tr.messages ?? [],
        isLoadingChat: false,
      });
    } catch (err) {
      const latest = get();
      if (latest.projectPath !== clean || latest.isStreaming) return;
      set({
        conversationId: '',
        messages: [],
        isLoadingChat: false,
        errorMessage: err instanceof Error ? err.message : String(err),
      });
    }
  },

  sendMessage: async (rawPrompt, attachments = []) => {
    const state = get();
    if (state.isStreaming) return;
    if (!state.projectPath) {
      set({ errorMessage: 'Buka folder proyek terlebih dahulu.' });
      return;
    }
    const text = rawPrompt.trim();
    if (!text && attachments.length === 0) return;

    const displayPrompt = text || 'Tolong cek dan analisa lampiran berikut.';
    const now = new Date().toISOString();
    const userMsg: AgyChatMessage = {
      id: `u-${Date.now()}`,
      role: 'user',
      text: displayPrompt,
      attachments: attachments.length > 0 ? attachments : undefined,
      createdAt: now,
    };
    const assistantId = `a-${Date.now()}`;
    const assistantMsg: AgyChatMessage = {
      id: assistantId,
      role: 'assistant',
      text: '',
      tools: [],
      steps: [],
      editedFiles: [],
      model: state.selectedModel || null,
      status: 'streaming',
      createdAt: now,
    };

    set((s) => ({
      messages: [...s.messages, userMsg, assistantMsg],
      isStreaming: true,
      activeRunId: null,
      streamingAssistantId: assistantId,
      pendingPerms: [],
      errorMessage: null,
    }));

    try {
      const res = await agySendMessageIpc({
        projectPath: state.projectPath,
        prompt: displayPrompt,
        model: state.selectedModel || undefined,
        mode: state.mode,
        attachments,
      });
      set({ activeRunId: res.runId });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      set((s) => ({
        isStreaming: false,
        activeRunId: null,
        streamingAssistantId: null,
        messages: s.messages.map((m) =>
          m.id === assistantId
            ? { ...m, text: `**Error:** ${msg}`, status: 'error' }
            : m,
        ),
      }));
    }
  },

  stopRun: async () => {
    const runId = get().activeRunId;
    if (runId) {
      await agyStopRunIpc(runId).catch(() => false);
    }
  },

  respondPermission: async (perm, decision) => {
    const optionId =
      decision === 'deny'
        ? findDenyOptionId(perm.options)
        : findAllowOptionId(perm.options);
    const scope = getPermScope(perm.toolCall);

    if (decision === 'allow_session') {
      set((s) => ({
        sessionGrants: s.sessionGrants.some((g) => g.key === scope.key)
          ? s.sessionGrants
          : [...s.sessionGrants, { key: scope.key, label: scope.label }],
      }));
    }

    set((s) => ({
      answeringPermIds: { ...s.answeringPermIds, [perm.permId]: true },
    }));

    try {
      await agyRespondPermissionIpc(perm.runId, perm.permId, optionId);
      const remaining = get().pendingPerms.filter(
        (p) => p.permId !== perm.permId,
      );
      set({ pendingPerms: remaining });

      if (decision === 'allow_session') {
        const matching = remaining.filter(
          (p) => getPermScope(p.toolCall).key === scope.key,
        );
        for (const m of matching) {
          void agyRespondPermissionIpc(
            m.runId,
            m.permId,
            findAllowOptionId(m.options),
          ).catch(() => {});
        }
        set((s) => ({
          pendingPerms: s.pendingPerms.filter(
            (p) => getPermScope(p.toolCall).key !== scope.key,
          ),
        }));
        get().showToast(`Diizinkan untuk sesi ini: ${scope.label}`);
      }
    } catch (err) {
      get().showToast(
        `Gagal kirim izin: ${err instanceof Error ? err.message : String(err)}`,
      );
    } finally {
      set((s) => {
        const next = { ...s.answeringPermIds };
        delete next[perm.permId];
        return { answeringPermIds: next };
      });
    }
  },

  revokeSessionGrant: (key) => {
    set((s) => ({
      sessionGrants: s.sessionGrants.filter((g) => g.key !== key),
    }));
  },

  confirmResetChat: async () => {
    const { projectPath, isStreaming } = get();
    if (isStreaming || !projectPath) return;
    try {
      await agyResetProjectChatIpc(projectPath);
      set({
        conversationId: '',
        messages: [],
        pendingPerms: [],
        sessionGrants: [],
        isResetConfirmOpen: false,
      });
      get().showToast('Riwayat chat proyek ini di-reset');
    } catch (err) {
      set({
        isResetConfirmOpen: false,
        errorMessage: err instanceof Error ? err.message : String(err),
      });
    }
  },

  handleStreamEvent: (ev) => {
    const state = get();
    if (ev.projectPath && state.projectPath && ev.projectPath !== state.projectPath) {
      return;
    }
    if (
      ev.event !== 'run_started' &&
      ev.runId &&
      state.activeRunId &&
      ev.runId !== state.activeRunId
    ) {
      // Ignore late events from an older superseded run
      return;
    }
    const targetId = state.streamingAssistantId;

    const patchAssistant = (
      updater: (m: AgyChatMessage) => AgyChatMessage,
    ) => {
      if (!targetId) return;
      set((s) => ({
        messages: s.messages.map((m) => (m.id === targetId ? updater(m) : m)),
      }));
    };

    switch (ev.event) {
      case 'run_started':
        if (ev.runId) set({ activeRunId: ev.runId });
        break;

      case 'init':
        if (ev.conversationId) set({ conversationId: ev.conversationId });
        if (ev.model) {
          patchAssistant((m) => ({ ...m, model: ev.model }));
        }
        break;

      case 'thought_delta':
        if (ev.delta) {
          patchAssistant((m) => ({
            ...m,
            thought: `${m.thought ?? ''}${ev.delta}`,
          }));
        }
        break;

      case 'text_delta':
        if (ev.delta) {
          patchAssistant((m) => ({
            ...m,
            text: `${m.text}${ev.delta}`,
          }));
        }
        break;

      case 'steps_update':
        if (Array.isArray(ev.steps)) {
          patchAssistant((m) => ({ ...m, steps: ev.steps }));
        }
        break;

      case 'focus_update':
        if (ev.focus) {
          patchAssistant((m) => ({ ...m, focus: ev.focus }));
        }
        break;

      case 'files_update':
        if (Array.isArray(ev.files)) {
          patchAssistant((m) => ({ ...m, editedFiles: ev.files }));
        }
        break;

      case 'tool_update':
        if (ev.tool) {
          const incoming: AgyToolStep = ev.tool;
          patchAssistant((m) => {
            const prevTools = m.tools ?? [];
            const idx = prevTools.findIndex(
              (t) => t.stepIndex === incoming.stepIndex,
            );
            const nextTools =
              idx >= 0
                ? prevTools.map((t, i) => (i === idx ? incoming : t))
                : [...prevTools, incoming];
            return { ...m, tools: nextTools };
          });
        }
        break;

      case 'permission_request': {
        if (!ev.runId || !ev.permId) break;
        const permReq: AgyPermissionRequest = {
          runId: ev.runId,
          permId: ev.permId,
          toolCall: ev.toolCall ?? {},
          options: ev.options ?? [],
        };
        const scope = getPermScope(permReq.toolCall);
        const shouldAutoAllow =
          get().mode === 'turbo' ||
          get().sessionGrants.some((g) => g.key === scope.key);
        if (shouldAutoAllow) {
          void agyRespondPermissionIpc(
            permReq.runId,
            permReq.permId,
            findAllowOptionId(permReq.options),
          ).catch(() => {
            // Fall back to manual approval card if auto-grant IPC failed so the run never deadlocks
            set((s) => ({
              pendingPerms: s.pendingPerms.some(
                (p) => p.permId === permReq.permId,
              )
                ? s.pendingPerms
                : [...s.pendingPerms, permReq],
            }));
          });
        } else {
          set((s) => ({
            pendingPerms: s.pendingPerms.some(
              (p) => p.permId === permReq.permId,
            )
              ? s.pendingPerms
              : [...s.pendingPerms, permReq],
          }));
        }
        break;
      }

      case 'error':
        if (ev.error) {
          patchAssistant((m) => ({
            ...m,
            text: m.text
              ? `${m.text}\n\n**Error:** ${ev.error}`
              : `**Error:** ${ev.error}`,
            status: 'error',
          }));
        }
        break;

      case 'done': {
        if (ev.conversationId) {
          set({ conversationId: ev.conversationId });
        }
        patchAssistant((m) => ({
          ...m,
          durationSeconds: ev.durationSeconds ?? m.durationSeconds,
          usage: ev.usage ?? m.usage,
          editedFiles:
            ev.editedFiles && ev.editedFiles.length > 0
              ? ev.editedFiles
              : m.editedFiles,
          status: m.status === 'error' ? 'error' : (ev.status ?? 'done'),
        }));
        set({
          isStreaming: false,
          activeRunId: null,
          streamingAssistantId: null,
          pendingPerms: [],
        });

        // Sync modified files back into open Editor tabs via eventBus
        if (ev.editedFiles && ev.editedFiles.length > 0) {
          eventBus.emit('files:replaced', {
            paths: ev.editedFiles.map((f) => f.path),
          });
        }
        // Refresh 5h quota silently after turn completes
        void get().refreshStatusAndAccount(true);
        break;
      }
    }
  },
}));

// Keep Antigravity strictly bound to 1 chat history per active project (zero cross-feature imports)
eventBus.on('workspace:opened', ({ path }) => {
  void useAntigravityStore.getState().loadProjectChat(path);
});

eventBus.on('workspace:closed', () => {
  const store = useAntigravityStore.getState();
  void store.stopRun();
  stopAuthPolling();
  useAntigravityStore.setState({
    projectPath: '',
    activeEditorFile: null,
    conversationId: '',
    messages: [],
    isStreaming: false,
    activeRunId: null,
    streamingAssistantId: null,
    pendingPerms: [],
    sessionGrants: [],
  });
});

eventBus.on('editor:activeFileChanged', ({ path, fileName }) => {
  useAntigravityStore.setState({
    activeEditorFile: path && fileName ? { path, fileName } : null,
  });
});

eventBus.on('antigravity:attachFile', ({ path, name }) => {
  const isImage = /\.(png|jpe?g|webp|gif|heic)$/i.test(name);
  useAntigravityStore.getState().addComposerAttachments([
    {
      id: `ctx-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name,
      path,
      kind: isImage ? 'image' : 'file',
    },
  ]);
  useAntigravityStore.getState().showToast(`Dilampirkan: ${name}`);
});
