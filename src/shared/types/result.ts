export interface AppErrorPayload {
  code: string;
  message: string;
}

export type AsyncStatus = 'idle' | 'loading' | 'success' | 'error';
