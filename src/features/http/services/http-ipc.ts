import { invokeCommand } from '@/core/ipc';
import type { HttpBodyType, HttpMethod, HttpSendResponse } from '../types/http.types';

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
