export type DistributionMode = 'desktop' | 'playstore';

export interface SystemRuntimeInfo {
  os: string;
  arch: string;
  distributionMode: DistributionMode;
  allowExternalDownloads: boolean;
}

export interface RuntimeTarget {
  url: string;
  sha256: string;
  size: number;
}

export interface BuiltInRuntimeInfo {
  id: string;
  name: string;
  version: string;
  description: string;
  languageKey: string;
  toggleable?: boolean;
  enabled?: boolean;
}

export interface RuntimeVersionEntry {
  id: string;
  runtimeKey: string;
  version: string;
  isLatest: boolean;
  isCompatible: boolean;
  isInstalled: boolean;
  installPath: string | null;
  target: RuntimeTarget | null;
}

export interface RuntimeManifestResponse {
  systemInfo: SystemRuntimeInfo;
  builtInRuntimes: BuiltInRuntimeInfo[];
  entries: RuntimeVersionEntry[];
}

export type RuntimeDownloadStage =
  | 'idle'
  | 'downloading'
  | 'verifying'
  | 'extracting'
  | 'configuring'
  | 'installed'
  | 'error';

export interface RuntimeProgressPayload {
  runtimeId: string;
  stage: RuntimeDownloadStage;
  progress: number;
  downloadedBytes: number;
  totalBytes: number;
  message?: string | null;
}

export interface InstalledVersionOption {
  label: string;
  exePath: string;
  source: 'managed' | 'system';
}

export interface ListInstalledResponse {
  language: string;
  options: InstalledVersionOption[];
}

export interface GeneratedImageInfo {
  path: string;
  fileName: string;
  dataUrl: string;
}

export interface ExecuteCodeResponse {
  output: string;
  exitCode: number;
  durationMs: number;
  timedOut: boolean;
  generatedImage: GeneratedImageInfo | null;
}

export interface ActiveDocumentSnapshot {
  path: string;
  fileName: string;
  language: string;
  content: string;
}

export interface VersionPickerState {
  language: string;
  filePath: string;
  fileName: string;
  content: string;
  options: InstalledVersionOption[];
}

export interface RuntimeState {
  isManagerOpen: boolean;
  manifest: RuntimeManifestResponse | null;
  isLoadingManifest: boolean;
  manifestError: string | null;
  progressById: Record<string, RuntimeProgressPayload>;
  pendingDeleteEntry: RuntimeVersionEntry | null;
  togglingBuiltInId: string | null;

  activeFilePath: string | null;
  activeFileName: string | null;
  serverIsRunning: boolean;
  serverPort: number | null;
  detectedWebProjectType: string;
  isRunningCode: boolean;
  versionPicker: VersionPickerState | null;
  generatedImage: GeneratedImageInfo | null;

  openManager: () => Promise<void>;
  closeManager: () => void;
  loadManifest: () => Promise<void>;
  downloadRuntime: (entry: RuntimeVersionEntry) => Promise<void>;
  requestDeleteRuntime: (entry: RuntimeVersionEntry) => void;
  cancelDeleteRuntime: () => void;
  confirmDeleteRuntime: () => Promise<void>;
  toggleBuiltInRuntime: (builtIn: BuiltInRuntimeInfo, enabled: boolean) => Promise<void>;
  applyProgressEvent: (payload: RuntimeProgressPayload) => void;

  setActiveFile: (path: string | null, fileName: string | null) => void;
  setServerState: (
    isRunning: boolean,
    port: number | null,
    detectedWebProjectType: string,
  ) => void;
  runActiveFile: () => Promise<void>;
  selectVersionAndRun: (exePath: string) => Promise<void>;
  cancelVersionPicker: () => void;
  closeGeneratedImage: () => void;
  openGeneratedImageInTab: () => void;
}
