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

export interface ExplorerState {
  rootPath: string | null;
  rootName: string | null;
  entriesByDir: Record<string, FsEntry[]>;
  expandedPaths: Record<string, boolean>;
  selectedPath: string | null;
  isLoading: boolean;
  isDragOver: boolean;
  errorMessage: string | null;
  toastMessage: string | null;
  dialog: ExplorerDialogState;

  openFolderDialog: () => Promise<void>;
  setRootPath: (path: string) => Promise<void>;
  restoreLastWorkspace: () => Promise<void>;
  refreshDir: (dirPath: string) => Promise<void>;
  refreshAll: () => Promise<void>;
  toggleDir: (entry: FsEntry) => Promise<void>;
  selectEntry: (entry: FsEntry) => void;
  getTargetParentPath: () => string | null;

  importFilesViaDialog: () => Promise<void>;
  importDroppedPaths: (sourcePaths: string[]) => Promise<void>;
  setDragOver: (active: boolean) => void;
  stopWatching: () => Promise<void>;

  openDialog: (dialog: ExplorerDialogState) => void;
  closeDialog: () => void;
  submitCreateFile: (parentPath: string, name: string) => Promise<boolean>;
  submitCreateDir: (parentPath: string, name: string) => Promise<boolean>;
  submitRename: (oldPath: string, newName: string) => Promise<boolean>;
  submitDelete: (path: string) => Promise<boolean>;
  clearError: () => void;
}
