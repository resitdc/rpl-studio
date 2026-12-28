export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

export type HttpRequestTab = 'params' | 'headers' | 'body';
export type HttpResponseTab = 'body' | 'headers';
export type HttpBodyType = 'none' | 'json' | 'form-data';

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

export interface HttpState {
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

  isSending: boolean;
  response: HttpSendResponse | null;
  errorMessage: string | null;
  toastMessage: string | null;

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

  sendRequest: () => Promise<void>;
  copyResponseBody: () => Promise<boolean>;
}
