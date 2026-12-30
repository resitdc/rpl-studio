import type { AppInfo } from '@/core/ipc';

export interface RecentProject {
  name: string;
  path: string;
  lastOpened: number;
}

export interface ExportZipResponse {
  outputPath: string;
  fileName: string;
  fileCount: number;
}

export interface WelcomeState {
  appInfo: AppInfo | null;
  recentProjects: RecentProject[];
  exportingPath: string | null;
  noticeMessage: string | null;
  noticeTone: 'info' | 'error';
  loadAppInfo: () => Promise<void>;
  loadRecentProjects: () => Promise<void>;
  recordRecentProject: (path: string) => void;
  removeRecentProject: (path: string) => void;
  exportRecentProject: (path: string) => Promise<void>;
  setNotice: (message: string | null, tone?: 'info' | 'error') => void;
}
