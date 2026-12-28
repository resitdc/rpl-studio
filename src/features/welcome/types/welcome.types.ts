import type { AppInfo } from '@/core/ipc';

export interface RecentProject {
  name: string;
  path: string;
  lastOpened: number;
}

export interface WelcomeState {
  appInfo: AppInfo | null;
  recentProjects: RecentProject[];
  noticeMessage: string | null;
  loadAppInfo: () => Promise<void>;
  loadRecentProjects: () => void;
  recordRecentProject: (path: string) => void;
  removeRecentProject: (path: string) => void;
  setNotice: (message: string | null) => void;
}
