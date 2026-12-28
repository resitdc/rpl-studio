export interface SearchMatch {
  lineNumber: number;
  lineText: string;
}

export interface SearchFileResult {
  filePath: string;
  fileName: string;
  relativePath: string;
  matches: SearchMatch[];
}

export interface SearchWorkspaceResponse {
  results: SearchFileResult[];
  totalMatches: number;
  truncated: boolean;
}

export interface ReplaceWorkspaceResponse {
  replacedCount: number;
  fileCount: number;
  modifiedPaths: string[];
}

export interface SearchState {
  rootPath: string | null;
  query: string;
  replacement: string;
  showReplace: boolean;
  results: SearchFileResult[];
  totalMatches: number;
  truncated: boolean;
  collapsedFiles: Record<string, boolean>;
  isSearching: boolean;
  isReplacing: boolean;
  toastMessage: string | null;
  errorMessage: string | null;

  setRootPath: (path: string | null) => void;
  setQuery: (query: string) => void;
  setReplacement: (replacement: string) => void;
  toggleShowReplace: () => void;
  toggleFileCollapsed: (filePath: string) => void;
  runSearch: () => Promise<void>;
  runReplaceAll: () => Promise<void>;
  openMatch: (filePath: string, lineNumber: number) => void;
  clearError: () => void;
  resetAll: () => void;
}
