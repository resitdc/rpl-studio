import type { StudioEditorTheme } from '@/lib/monaco';

export interface ReadFileResponse {
  path: string;
  fileName: string;
  content: string;
  sizeBytes: number;
}

export interface WriteFileResponse {
  path: string;
  sizeBytes: number;
}

export interface EditorTab {
  path: string;
  fileName: string;
  content: string;
  savedContent: string;
  isModified: boolean;
  language: string;
  languageLabel: string;
  cursorLine: number;
  cursorColumn: number;
  pendingLineJump: number | null;
}

export interface EditorState {
  tabs: EditorTab[];
  activePath: string | null;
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
  setActiveTab: (path: string) => void;
  updateContent: (path: string, content: string) => void;
  updateCursor: (path: string, line: number, column: number) => void;
  clearPendingLineJump: (path: string) => void;
  saveTab: (path: string) => Promise<boolean>;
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
