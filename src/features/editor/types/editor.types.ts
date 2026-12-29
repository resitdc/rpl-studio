import type { StudioEditorTheme } from '@/lib/monaco';

export interface ReadFileResponse {
  path: string;
  fileName: string;
  content: string;
  sizeBytes: number;
  lineCount?: number;
  maxLineLength?: number;
  isLargeFile?: boolean;
}

export interface WriteFileResponse {
  path: string;
  sizeBytes: number;
}

export interface EditorTab {
  path: string;
  fileName: string;
  isModified: boolean;
  /** Whether the file's text/model is currently resident in memory (LRU-managed). */
  isLoaded: boolean;
  sizeBytes: number;
  lineCount: number;
  isLargeFile: boolean;
  language: string;
  languageLabel: string;
  /** Optional registered CustomFileViewer id (Image, PDF, Spreadsheet). */
  viewerId?: string | null;
  lastAccessedSeq: number;
  pendingLineJump: number | null;
  /** Incremented whenever disk content is reloaded into an already-open tab. */
  revision: number;
}

export interface EditorState {
  tabs: EditorTab[];
  activePath: string | null;
  activeCursorLine: number;
  activeCursorColumn: number;
  isLoadingActiveTab: boolean;
  fontSize: number;
  theme: StudioEditorTheme;
  wordWrap: boolean;
  autoCloseHtmlTags: boolean;
  isAutoSave: boolean;
  isLowEndMode: boolean;
  pendingClosePath: string | null;
  toastMessage: string | null;
  errorMessage: string | null;

  openFile: (path: string, lineNumber?: number) => Promise<void>;
  openEntryFileForWorkspace: (rootPath: string) => Promise<void>;
  setActiveTab: (path: string) => Promise<void>;
  markTabModified: (path: string, isModified: boolean) => void;
  scheduleAutoSave: (path: string) => void;
  updateActiveCursor: (path: string, line: number, column: number) => void;
  clearPendingLineJump: (path: string) => void;
  saveTab: (path: string) => Promise<boolean>;
  saveAllDirtyTabs: () => Promise<boolean>;
  saveActiveTab: () => Promise<boolean>;
  requestCloseTab: (path: string) => void;
  requestCloseActiveTab: () => void;
  confirmCloseWithoutSave: () => void;
  confirmSaveAndClose: () => Promise<void>;
  cancelClose: () => void;
  handleFileRenamed: (oldPath: string, newPath: string, newName: string) => void;
  handleFileDeleted: (path: string) => void;
  reloadCleanTabs: (paths: string[]) => Promise<void>;
  zoomIn: () => void;
  zoomOut: () => void;
  applySettings: (settings: {
    fontSize: number;
    theme: StudioEditorTheme;
    wordWrap: boolean;
    autoCloseHtmlTags: boolean;
    isAutoSave: boolean;
    isLowEndMode: boolean;
  }) => void;
  clearError: () => void;
  resetAll: () => void;
}
