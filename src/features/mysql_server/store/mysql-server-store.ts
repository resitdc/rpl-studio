import { create } from 'zustand';
import { isTauriRuntime } from '@/core/ipc';
import {
  mysqlClearLogsIpc,
  mysqlCreateUserIpc,
  mysqlDeleteUserIpc,
  mysqlGetStatusIpc,
  mysqlRestartIpc,
  mysqlSetEnabledIpc,
  mysqlStartIpc,
  mysqlStopIpc,
  mysqlUpdateConfigIpc,
  mysqlUpdateUserIpc,
} from '../services/mysql-server-ipc';
import type {
  MysqlCreateUserRequest,
  MysqlQueryLogEntry,
  MysqlServerStatus,
  MysqlUpdateConfigRequest,
  MysqlUpdateUserRequest,
} from '../types/mysql-server.types';

const MAX_LOGS = 100;

interface MysqlServerStoreState {
  status: MysqlServerStatus | null;
  isManagerOpen: boolean;
  isLoading: boolean;
  isBusy: boolean;
  errorMessage: string | null;
  toastMessage: string | null;

  loadStatus: (force?: boolean) => Promise<void>;
  openManager: () => Promise<void>;
  closeManager: () => void;
  setEnabled: (enabled: boolean) => Promise<void>;
  startServer: () => Promise<void>;
  stopServer: () => Promise<void>;
  restartServer: () => Promise<void>;
  toggleServer: () => Promise<void>;
  updateConfig: (req: MysqlUpdateConfigRequest) => Promise<boolean>;
  createUser: (req: MysqlCreateUserRequest) => Promise<boolean>;
  updateUser: (req: MysqlUpdateUserRequest) => Promise<boolean>;
  deleteUser: (username: string, host: string) => Promise<boolean>;
  applySuggestedPort: () => Promise<void>;
  clearLogs: () => Promise<void>;
  applyStatusEvent: (status: MysqlServerStatus) => void;
  appendQueryLog: (entry: MysqlQueryLogEntry) => void;
  showToast: (msg: string) => void;
  clearError: () => void;
}

let toastTimer: ReturnType<typeof setTimeout> | null = null;

export const useMysqlServerStore = create<MysqlServerStoreState>((set, get) => ({
  status: null,
  isManagerOpen: false,
  isLoading: false,
  isBusy: false,
  errorMessage: null,
  toastMessage: null,

  showToast: (msg) => {
    set({ toastMessage: msg });
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      set({ toastMessage: null });
    }, 2400);
  },

  clearError: () => set({ errorMessage: null }),

  applyStatusEvent: (status) => {
    set({ status });
  },

  appendQueryLog: (entry) => {
    set((state) => {
      if (!state.status) return state;
      if (state.status.logs.some((item) => item.id === entry.id)) {
        return state;
      }
      const nextLogs = [entry, ...state.status.logs].slice(0, MAX_LOGS);
      return {
        status: {
          ...state.status,
          logs: nextLogs,
        },
      };
    });
  },

  loadStatus: async (force = false) => {
    if (!force && !isTauriRuntime() && get().status) return;
    set({ isLoading: true });
    try {
      const status = await mysqlGetStatusIpc();
      set({ status, isLoading: false, errorMessage: null });
    } catch {
      set({ isLoading: false });
    }
  },

  openManager: async () => {
    set({ isManagerOpen: true, errorMessage: null });
    await get().loadStatus();
  },

  closeManager: () => set({ isManagerOpen: false, errorMessage: null }),

  setEnabled: async (enabled) => {
    set({ isBusy: true, errorMessage: null });
    try {
      const status = await mysqlSetEnabledIpc(enabled);
      set({ status, isBusy: false });
    } catch (err) {
      set({
        isBusy: false,
        errorMessage: err instanceof Error ? err.message : String(err),
      });
    }
  },

  startServer: async () => {
    set({ isBusy: true, errorMessage: null });
    try {
      const status = await mysqlStartIpc();
      set({ status, isBusy: false });
      const addr =
        status.allowLan && status.lanIp
          ? `${status.lanIp}:${status.port} (LAN)`
          : `${status.host}:${status.port}`;
      get().showToast(`MySQL Server aktif di ${addr}`);
    } catch (err) {
      set({
        isBusy: false,
        errorMessage: err instanceof Error ? err.message : String(err),
      });
      // Refresh status so portConflict / suggestedPort updates
      await get().loadStatus();
    }
  },

  stopServer: async () => {
    set({ isBusy: true, errorMessage: null });
    try {
      const status = await mysqlStopIpc();
      set({ status, isBusy: false });
      get().showToast('MySQL Server dihentikan');
    } catch (err) {
      set({
        isBusy: false,
        errorMessage: err instanceof Error ? err.message : String(err),
      });
    }
  },

  restartServer: async () => {
    set({ isBusy: true, errorMessage: null });
    try {
      const status = await mysqlRestartIpc();
      set({ status, isBusy: false });
      get().showToast(`MySQL Server dimulai ulang di port ${status.port}`);
    } catch (err) {
      set({
        isBusy: false,
        errorMessage: err instanceof Error ? err.message : String(err),
      });
      await get().loadStatus();
    }
  },

  toggleServer: async () => {
    const current = get().status;
    if (current?.running) {
      await get().stopServer();
    } else {
      await get().startServer();
    }
  },

  updateConfig: async (req) => {
    set({ isBusy: true, errorMessage: null });
    try {
      const status = await mysqlUpdateConfigIpc(req);
      set({ status, isBusy: false });
      get().showToast(
        status.running
          ? `Konfigurasi disimpan & server dimulai ulang di port ${status.port}`
          : 'Konfigurasi MySQL Server disimpan',
      );
      return true;
    } catch (err) {
      set({
        isBusy: false,
        errorMessage: err instanceof Error ? err.message : String(err),
      });
      return false;
    }
  },

  createUser: async (req) => {
    set({ isBusy: true, errorMessage: null });
    try {
      const status = await mysqlCreateUserIpc(req);
      set({ status, isBusy: false });
      get().showToast(`Pengguna '${req.username}'@'${req.host}' berhasil dibuat`);
      return true;
    } catch (err) {
      set({
        isBusy: false,
        errorMessage: err instanceof Error ? err.message : String(err),
      });
      return false;
    }
  },

  updateUser: async (req) => {
    set({ isBusy: true, errorMessage: null });
    try {
      const status = await mysqlUpdateUserIpc(req);
      set({ status, isBusy: false });
      get().showToast(`Pengguna '${req.username}'@'${req.host}' diperbarui`);
      return true;
    } catch (err) {
      set({
        isBusy: false,
        errorMessage: err instanceof Error ? err.message : String(err),
      });
      return false;
    }
  },

  deleteUser: async (username, host) => {
    set({ isBusy: true, errorMessage: null });
    try {
      const status = await mysqlDeleteUserIpc(username, host);
      set({ status, isBusy: false });
      get().showToast(`Pengguna '${username}'@'${host}' dihapus`);
      return true;
    } catch (err) {
      set({
        isBusy: false,
        errorMessage: err instanceof Error ? err.message : String(err),
      });
      return false;
    }
  },

  applySuggestedPort: async () => {
    const st = get().status;
    if (!st || !st.suggestedPort) return;
    const ok = await get().updateConfig({
      username: st.username,
      password: st.password,
      port: st.suggestedPort,
      autoStart: st.autoStart,
      allowLan: st.allowLan,
    });
    if (ok) {
      await get().startServer();
    }
  },

  clearLogs: async () => {
    try {
      const status = await mysqlClearLogsIpc();
      set({ status });
    } catch {
      // ignore
    }
  },
}));
