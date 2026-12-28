import { invokeCommand } from '@/core/ipc';
import type {
  ConsoleCommandRequest,
  ConsoleCommandResponse,
  SpawnTerminalRequest,
  SpawnTerminalResponse,
} from '../types/terminal.types';

export function spawnTerminalSession(
  request: SpawnTerminalRequest,
): Promise<SpawnTerminalResponse> {
  return invokeCommand<SpawnTerminalResponse, { request: SpawnTerminalRequest }>(
    'terminal_spawn',
    { request },
  );
}

export function writeTerminalSession(
  sessionId: string,
  data: string,
): Promise<void> {
  return invokeCommand<void, { request: { sessionId: string; data: string } }>(
    'terminal_write',
    { request: { sessionId, data } },
  );
}

export function resizeTerminalSession(
  sessionId: string,
  cols: number,
  rows: number,
): Promise<void> {
  return invokeCommand<
    void,
    { request: { sessionId: string; cols: number; rows: number } }
  >('terminal_resize', { request: { sessionId, cols, rows } });
}

export function killTerminalSession(sessionId?: string | null): Promise<void> {
  return invokeCommand<void, { request: { sessionId: string | null } }>(
    'terminal_kill',
    { request: { sessionId: sessionId ?? null } },
  );
}

export function runConsoleCommand(
  request: ConsoleCommandRequest,
): Promise<ConsoleCommandResponse> {
  return invokeCommand<ConsoleCommandResponse, { request: ConsoleCommandRequest }>(
    'terminal_run_console_command',
    { request },
  );
}
