import { create } from 'zustand';
import { eventBus } from '@core/events';
import { TauriIpcError } from '@core/ipc';
import { executeRakodaCode, fetchAppInfo } from '../services/welcomeIpc';
import type { WelcomeState } from '../types/welcome.types';

const DEFAULT_RAKODA_CODE = `tulis("Halo dari RPL Studio v2 (Tauri + Rust)!")`;

export const useWelcomeStore = create<WelcomeState>((set, get) => ({
  appInfo: null,
  sampleCode: DEFAULT_RAKODA_CODE,
  output: '',
  durationMs: null,
  status: 'idle',
  errorMessage: null,

  loadAppInfo: async () => {
    try {
      const appInfo = await fetchAppInfo();
      set({ appInfo });
    } catch {
      // Fallback gracefully when previewed in plain browser without Tauri runtime.
    }
  },

  setSampleCode: (code) => set({ sampleCode: code }),

  runSampleCode: async () => {
    set({ status: 'loading', errorMessage: null });
    try {
      const result = await executeRakodaCode(get().sampleCode);
      set({
        status: 'success',
        output: result.output,
        durationMs: result.durationMs,
      });
      eventBus.emit('rakoda:executed', {
        output: result.output,
        durationMs: result.durationMs,
      });
    } catch (err) {
      const message =
        err instanceof TauriIpcError
          ? `[${err.code}] ${err.message}`
          : String(err);
      set({ status: 'error', errorMessage: message });
    }
  },
}));
