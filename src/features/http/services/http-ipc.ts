import { invokeCommand } from '@/core/ipc';
import type {
  HttpBodyType,
  HttpMethod,
  HttpSendResponse,
  HttpWorkspaceData,
} from '../types/http.types';

export interface HttpSendPayload {
  method: HttpMethod;
  url: string;
  headers: Array<{ key: string; value: string }>;
  bodyType: HttpBodyType;
  rawBody: string;
  formFields: Array<{ key: string; value: string }>;
}

export function sendHttpRequestIpc(
  request: HttpSendPayload,
): Promise<HttpSendResponse> {
  return invokeCommand<HttpSendResponse, { request: HttpSendPayload }>(
    'http_send_request',
    { request },
  );
}

export function loadHttpWorkspaceDataIpc(
  projectPath: string,
): Promise<HttpWorkspaceData> {
  return invokeCommand<HttpWorkspaceData, { projectPath: string }>(
    'http_load_workspace_data',
    { projectPath },
  );
}

export function saveHttpWorkspaceDataIpc(
  projectPath: string,
  data: HttpWorkspaceData,
): Promise<void> {
  return invokeCommand<
    void,
    { projectPath: string; data: HttpWorkspaceData }
  >('http_save_workspace_data', { projectPath, data });
}

export function wsConnectIpc(url: string): Promise<void> {
  return invokeCommand<void, { url: string }>('http_ws_connect', { url });
}

export function wsSendIpc(text: string): Promise<void> {
  return invokeCommand<void, { text: string }>('http_ws_send', { text });
}

export function wsDisconnectIpc(): Promise<void> {
  return invokeCommand<void>('http_ws_disconnect');
}
