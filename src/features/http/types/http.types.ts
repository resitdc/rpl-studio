export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

export type HttpRequestTab = 'params' | 'headers' | 'body';
export type HttpResponseTab = 'body' | 'headers';
export type HttpBodyType = 'none' | 'json' | 'form-data';
export type HttpWorkspaceMode = 'http' | 'websocket';
export type HttpSidebarTab = 'collections' | 'env';
export type WsConnectionStatus = 'disconnected' | 'connecting' | 'connected';

export interface KeyValueRow {
  id: string;
  enabled: boolean;
  key: string;
  value: string;
}

export interface HttpSendResponse {
  statusCode: number;
  statusText: string;
  durationMs: number;
  sizeBytes: number;
  headers: Record<string, string>;
  body: string;
  isJson: boolean;
}

export interface SavedHttpRequest {
  id: string;
  name: string;
  method: HttpMethod;
  url: string;
  headers: KeyValueRow[];
  bodyType: HttpBodyType;
  jsonBody: string;
  formFields: KeyValueRow[];
  updatedAt: number;
}

export interface HttpWorkspaceData {
  collections: SavedHttpRequest[];
  envVars: KeyValueRow[];
}

export interface WsMessageItem {
  id: string;
  direction: 'in' | 'out' | 'system';
  text: string;
  timestamp: number;
}

export interface HttpState {
  mode: HttpWorkspaceMode;
  projectPath: string;
  isSidebarOpen: boolean;
  sidebarTab: HttpSidebarTab;

  method: HttpMethod;
  url: string;
  activeRequestTab: HttpRequestTab;
  activeResponseTab: HttpResponseTab;

  queryParams: KeyValueRow[];
  pathVariables: Record<string, string>;
  headers: KeyValueRow[];
  bodyType: HttpBodyType;
  jsonBody: string;
  formFields: KeyValueRow[];

  collections: SavedHttpRequest[];
  envVars: KeyValueRow[];

  isSending: boolean;
  response: HttpSendResponse | null;
  errorMessage: string | null;
  toastMessage: string | null;

  // WebSocket Tester state
  wsUrl: string;
  wsStatus: WsConnectionStatus;
  wsInput: string;
  wsMessages: WsMessageItem[];

  setMode: (mode: HttpWorkspaceMode) => void;
  toggleSidebar: () => void;
  setSidebarTab: (tab: HttpSidebarTab) => void;
  setProjectPath: (path: string) => Promise<void>;

  setMethod: (method: HttpMethod) => void;
  setUrl: (url: string) => void;
  setActiveRequestTab: (tab: HttpRequestTab) => void;
  setActiveResponseTab: (tab: HttpResponseTab) => void;

  addQueryParam: () => void;
  updateQueryParam: (id: string, patch: Partial<Omit<KeyValueRow, 'id'>>) => void;
  removeQueryParam: (id: string) => void;
  setPathVariable: (name: string, value: string) => void;

  addHeader: () => void;
  updateHeader: (id: string, patch: Partial<Omit<KeyValueRow, 'id'>>) => void;
  removeHeader: (id: string) => void;

  setBodyType: (bodyType: HttpBodyType) => void;
  setJsonBody: (body: string) => void;
  addFormField: () => void;
  updateFormField: (id: string, patch: Partial<Omit<KeyValueRow, 'id'>>) => void;
  removeFormField: (id: string) => void;

  // Collections & Env Vars
  saveCurrentToCollection: (name: string) => Promise<void>;
  loadFromCollection: (item: SavedHttpRequest) => void;
  deleteFromCollection: (id: string) => Promise<void>;
  addEnvVar: () => void;
  updateEnvVar: (id: string, patch: Partial<Omit<KeyValueRow, 'id'>>) => void;
  removeEnvVar: (id: string) => void;
  importCurl: (curlCommand: string) => boolean;

  sendRequest: () => Promise<void>;
  copyResponseBody: () => Promise<boolean>;

  // WebSocket actions
  setWsUrl: (url: string) => void;
  setWsInput: (text: string) => void;
  connectWs: () => Promise<void>;
  disconnectWs: () => Promise<void>;
  sendWsMessage: () => Promise<void>;
  clearWsMessages: () => void;
  handleWsStatusEvent: (status: WsConnectionStatus, message?: string | null) => void;
  handleWsMessageEvent: (direction: 'in' | 'out', text: string, timestamp: number) => void;
}
