import { invoke } from '@tauri-apps/api/core';
import type { AppErrorPayload } from '@shared/types/result';

export class TauriIpcError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'TauriIpcError';
    this.code = code;
  }
}

export function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

function normalizeError(err: unknown): TauriIpcError {
  if (err && typeof err === 'object' && 'code' in err && 'message' in err) {
    const payload = err as AppErrorPayload;
    return new TauriIpcError(String(payload.code), String(payload.message));
  }
  if (err instanceof Error) {
    return new TauriIpcError('IPC_ERROR', err.message);
  }
  return new TauriIpcError('UNKNOWN_ERROR', String(err));
}

/**
 * Typed wrapper around Tauri's `invoke`.
 * All feature services MUST call Rust commands through this helper so errors
 * are consistently normalized into `TauriIpcError`.
 */
export async function invokeCommand<TResponse, TArgs extends Record<string, unknown> = Record<string, never>>(
  command: string,
  args?: TArgs,
): Promise<TResponse> {
  if (!isTauriRuntime()) {
    throw new TauriIpcError(
      'NOT_IN_TAURI',
      `Command "${command}" membutuhkan runtime Tauri (jalankan dengan pnpm tauri:dev).`,
    );
  }
  try {
    return await invoke<TResponse>(command, args);
  } catch (err) {
    throw normalizeError(err);
  }
}
