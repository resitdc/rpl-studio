export interface FsEntry {
  name: string;
  path: string;
  isDir: boolean;
  extension: string | null;
}

export interface ImportFilesResponse {
  importedPaths: string[];
  count: number;
}

export type ExplorerDialogState =
  | { kind: 'create-file'; parentPath: string }
  | { kind: 'create-dir'; parentPath: string }
  | { kind: 'rename'; entry: FsEntry }
  | { kind: 'delete'; entry: FsEntry }
  | null;

export interface ExplorerClipboard {
  mode: 'cut' | 'copy';
  entry: FsEntry;
}

export interface ExplorerContextMenuState {
  x: number;
  y: number;
  entry: FsEntry;
}

export interface ExplorerFolderPickerState {
  open: boolean;
  title: string;
  mode: 'open-workspace' | 'pick-only';
}

export interface ExplorerState {
  rootPath: string | null;
  rootName: string | null;
  entriesByDir: Record<string, FsEntry[]>;
  expandedPaths: Record<string, boolean>;
  selectedPath: string | null;
  clipboard: ExplorerClipboard | null;
  renamingPath: string | null;
  contextMenu: ExplorerContextMenuState | null;
  isLoading: boolean;
  isDragOver: boolean;
  draggingEntry: FsEntry | null;
  dropTargetDir: string | null;
  errorMessage: string | null;
  toastMessage: string | null;
  dialog: ExplorerDialogState;
  folderPicker: ExplorerFolderPickerState | null;

  openFolderDialog: () => Promise<void>;
  openFolderPicker: (options?: {
    title?: string;
    mode?: 'open-workspace' | 'pick-only';
  }) => Promise<string | null>;
  resolveFolderPicker: (path: string | null) => void;
  setRootPath: (path: string) => Promise<void>;
  syncWorkspaceOpened: (path: string) => Promise<void>;
  resetWorkspace: () => void;
  restoreLastWorkspace: () => Promise<void>;
  refreshDir: (dirPath: string) => Promise<void>;
  refreshAll: (silent?: boolean) => Promise<void>;
  toggleDir: (entry: FsEntry) => Promise<void>;
  selectEntry: (entry: FsEntry) => void;
  getTargetParentPath: () => string | null;

  openContextMenu: (entry: FsEntry, x: number, y: number) => void;
  closeContextMenu: () => void;
  cutEntry: (entry: FsEntry) => void;
  copyEntry: (entry: FsEntry) => void;
  pasteIntoEntry: (targetEntry: FsEntry | null) => Promise<void>;
  copyPath: (entry: FsEntry, relative: boolean) => Promise<void>;
  startRename: (entry: FsEntry) => void;
  cancelInlineRename: () => void;
  addToAntigravityChat: (entry: FsEntry) => void;

  startInternalDrag: (entry: FsEntry) => void;
  setDropTargetDir: (dirPath: string | null) => void;
  endInternalDrag: () => void;
  moveEntryByDrag: (sourcePath: string, targetDir: string) => Promise<boolean>;

  importFilesViaDialog: () => Promise<void>;
  importDroppedPaths: (sourcePaths: string[]) => Promise<void>;
  setDragOver: (active: boolean) => void;
  startWatching: () => Promise<void>;
  stopWatching: () => Promise<void>;

  openDialog: (dialog: ExplorerDialogState) => void;
  closeDialog: () => void;
  submitCreateFile: (parentPath: string, name: string) => Promise<boolean>;
  submitCreateDir: (parentPath: string, name: string) => Promise<boolean>;
  submitRename: (oldPath: string, newName: string) => Promise<boolean>;
  submitDelete: (path: string) => Promise<boolean>;
  clearError: () => void;
}
