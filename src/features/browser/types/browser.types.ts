export type DevToolsTab = 'elements' | 'console' | 'network' | 'application';

export type DeviceViewportMode = 'desktop' | 'tablet' | 'mobile';

export type NetworkFilter =
  | 'all'
  | 'fetch'
  | 'doc'
  | 'css'
  | 'js'
  | 'img'
  | 'media';

export type NetworkDetailSubTab = 'headers' | 'payload' | 'response';

export interface ConsoleLogEntry {
  id: string;
  level: 'log' | 'warn' | 'error' | 'info' | 'input' | 'output';
  text: string;
}

export interface NetworkRequestEntry {
  id: string;
  url: string;
  method: string;
  status: string;
  statusCode: number;
  contentType: string;
  payload: string;
  response: string;
  requestHeaders: Record<string, string>;
  responseHeaders: Record<string, string>;
  durationMs: number;
  resourceType: string;
}

export interface LocalServerStatus {
  isRunning: boolean;
  kind: 'static' | 'php' | null;
  port: number | null;
  localUrl: string | null;
  networkUrl: string | null;
  rootPath: string | null;
}

export type DetectedWebProjectType = 'php-web' | 'static-html' | 'none';

export interface BrowserState {
  // Navigation
  currentUrl: string;
  addressInput: string;
  history: string[];
  historyIndex: number;
  reloadNonce: number;
  isLoading: boolean;
  deviceMode: DeviceViewportMode;
  isLiveReloadEnabled: boolean;

  // Local HTTP / PHP Server
  workspaceRoot: string | null;
  activeEditorFile: string | null;
  detectedProjectType: DetectedWebProjectType;
  preferredPort: number;
  isPortDialogOpen: boolean;
  serverStatus: LocalServerStatus;
  isServerBusy: boolean;

  // DevTools
  isDevToolsOpen: boolean;
  activeDevToolsTab: DevToolsTab;
  pageHtml: string;
  consoleLogs: ConsoleLogEntry[];
  networkRequests: NetworkRequestEntry[];
  networkFilter: NetworkFilter;
  selectedNetworkId: string | null;
  cookies: Record<string, string>;
  localStorageMap: Record<string, string>;

  // Actions
  navigate: (rawInput: string) => void;
  syncNativeUrl: (url: string) => void;
  setAddressInput: (val: string) => void;
  goBack: () => void;
  goForward: () => void;
  reload: () => void;
  setLoading: (loading: boolean) => void;
  setDeviceMode: (mode: DeviceViewportMode) => void;
  toggleLiveReload: () => void;
  handleFileSaved: () => void;

  setWorkspaceRoot: (rootPath: string | null) => Promise<void>;
  setActiveEditorFile: (fileName: string | null) => void;
  openPortDialog: () => void;
  closePortDialog: () => void;
  setPreferredPort: (port: number) => void;
  startLocalServer: (targetFilePath?: string) => Promise<void>;
  stopLocalServer: () => Promise<void>;

  toggleDevTools: () => void;
  setActiveDevToolsTab: (tab: DevToolsTab) => void;
  setNetworkFilter: (filter: NetworkFilter) => void;
  setSelectedNetworkId: (id: string | null) => void;
  clearConsoleLogs: () => void;
  clearNetworkRequests: () => void;
  appendConsoleLog: (entry: Omit<ConsoleLogEntry, 'id'>) => void;
  upsertNetworkRequest: (entry: NetworkRequestEntry) => void;
  applyPageSnapshot: (snapshot: {
    html: string;
    cookies: Record<string, string>;
    localStorage: Record<string, string>;
  }) => void;
}
