import { create } from 'zustand';
import { STUDIO_CONFIG } from '@/config/studio';
import { eventBus } from '@/core/events';
import { TauriIpcError } from '@/core/ipc';
import { executeRakodaCode, fetchAppInfo } from '../services/welcome-ipc';
import type { WelcomeState } from '../types/welcome.types';

export const useWelcomeStore = create<WelcomeState>((set, get) => ({
  appInfo: null,
  sampleCode: STUDIO_CONFIG.defaultSampleCode,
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
