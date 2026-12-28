import { create } from 'zustand';
import { eventBus } from '@/core/events';
import { TauriIpcError } from '@/core/ipc';
import { exportProjectZip, fetchAppInfo } from '../services/welcome-ipc';
import type { RecentProject, WelcomeState } from '../types/welcome.types';

const RECENT_PROJECTS_KEY = 'rpl_studio_recent_projects';
const MAX_RECENT_PROJECTS = 10;

function extractName(fullPath: string): string {
  const normalized = fullPath.replace(/[\\/]+$/, '');
  const parts = normalized.split(/[\\/]/);
  return parts[parts.length - 1] || normalized;
}

function readStoredRecents(): RecentProject[] {
  try {
    const raw = localStorage.getItem(RECENT_PROJECTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (item): item is RecentProject =>
          Boolean(item) &&
          typeof item === 'object' &&
          typeof (item as RecentProject).name === 'string' &&
          typeof (item as RecentProject).path === 'string' &&
          typeof (item as RecentProject).lastOpened === 'number',
      )
      .sort((a, b) => b.lastOpened - a.lastOpened)
      .slice(0, MAX_RECENT_PROJECTS);
  } catch {
    return [];
  }
}

function writeStoredRecents(items: RecentProject[]): void {
  try {
    localStorage.setItem(RECENT_PROJECTS_KEY, JSON.stringify(items));
  } catch {
    // Ignore storage quota or restricted storage errors.
  }
}

export const useWelcomeStore = create<WelcomeState>((set, get) => ({
  appInfo: null,
  recentProjects: readStoredRecents(),
  exportingPath: null,
  noticeMessage: null,
  noticeTone: 'info',

  loadAppInfo: async () => {
    try {
      const appInfo = await fetchAppInfo();
      set({ appInfo });
    } catch {
      // Ignore when previewed in plain browser without Tauri runtime.
    }
  },

  loadRecentProjects: () => {
    set({ recentProjects: readStoredRecents() });
  },

  recordRecentProject: (path) => {
    const next: RecentProject[] = [
      {
        name: extractName(path),
        path,
        lastOpened: Date.now(),
      },
      ...get().recentProjects.filter((p) => p.path !== path),
    ].slice(0, MAX_RECENT_PROJECTS);
    writeStoredRecents(next);
    set({ recentProjects: next });
  },

  removeRecentProject: (path) => {
    const next = get().recentProjects.filter((p) => p.path !== path);
    writeStoredRecents(next);
    set({ recentProjects: next });
  },

  exportRecentProject: async (path) => {
    set({ exportingPath: path, noticeMessage: null });
    try {
      const result = await exportProjectZip(path);
      set({
        exportingPath: null,
        noticeMessage: `Berhasil diekspor ke: ${result.fileName}`,
        noticeTone: 'info',
      });
    } catch (err) {
      const msg = err instanceof TauriIpcError ? err.message : String(err);
      set({
        exportingPath: null,
        noticeMessage: `Gagal mengekspor: ${msg}`,
        noticeTone: 'error',
      });
    }
  },

  setNotice: (message, tone = 'info') =>
    set({ noticeMessage: message, noticeTone: tone }),
}));

// Record every opened workspace automatically via Event Bus (zero cross-feature coupling).
eventBus.on('workspace:opened', ({ path }) => {
  useWelcomeStore.getState().recordRecentProject(path);
});
