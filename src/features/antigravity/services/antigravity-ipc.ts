import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import { open as openFileDialog } from '@tauri-apps/plugin-dialog';
import { openUrl } from '@tauri-apps/plugin-opener';
import { invokeCommand, isTauriRuntime } from '@/core/ipc';
import type {
  AgyAccountInfo,
  AgyAttachment,
  AgyExecutionMode,
  AgyInstallProgressEvent,
  AgyLoginStartResult,
  AgyModel,
  AgyProjectTranscript,
  AgyStatus,
  AgyStreamPayload,
} from '../types/antigravity.types';

export async function agyGetStatusIpc(): Promise<AgyStatus> {
  if (!isTauriRuntime()) {
    return {
      installed: false,
      path: null,
      version: null,
      platform: 'web',
      isAndroid: false,
    };
  }
  return invokeCommand<AgyStatus>('agy_get_status');
}

export async function agyInstallBinaryIpc(): Promise<AgyStatus> {
  return invokeCommand<AgyStatus>('agy_install_binary');
}

export async function agyGetAccountIpc(
  includeUsage = true,
): Promise<AgyAccountInfo> {
  if (!isTauriRuntime()) {
    return {
      signedIn: false,
      rawStatus: 'Mode preview browser (butuh Tauri runtime)',
    };
  }
  return invokeCommand<AgyAccountInfo, { includeUsage: boolean }>(
    'agy_get_account',
    { includeUsage },
  );
}

export async function agyStartLoginIpc(
  logoutFirst = false,
  useCodeFlow = false,
): Promise<AgyLoginStartResult> {
  return invokeCommand<
    AgyLoginStartResult,
    { logoutFirst: boolean; useCodeFlow: boolean }
  >('agy_start_login', {
    logoutFirst,
    useCodeFlow,
  });
}

export async function agySubmitLoginCodeIpc(
  code: string,
): Promise<AgyAccountInfo> {
  return invokeCommand<AgyAccountInfo, { code: string }>(
    'agy_submit_login_code',
    { code },
  );
}

export async function agyLogoutIpc(): Promise<AgyAccountInfo> {
  return invokeCommand<AgyAccountInfo>('agy_logout');
}

export async function agyListModelsIpc(): Promise<AgyModel[]> {
  if (!isTauriRuntime()) return [];
  return invokeCommand<AgyModel[]>('agy_list_models');
}

export async function agyLoadProjectChatIpc(
  projectPath: string,
): Promise<AgyProjectTranscript> {
  if (!isTauriRuntime() || !projectPath) {
    return {
      projectPath,
      conversationId: '',
      updatedAt: '',
      messages: [],
    };
  }
  return invokeCommand<AgyProjectTranscript, { projectPath: string }>(
    'agy_load_project_chat',
    { projectPath },
  );
}

export async function agyResetProjectChatIpc(
  projectPath: string,
): Promise<void> {
  if (!isTauriRuntime() || !projectPath) return;
  await invokeCommand<void, { projectPath: string }>('agy_reset_project_chat', {
    projectPath,
  });
}

export async function agySendMessageIpc(params: {
  projectPath: string;
  prompt: string;
  model?: string;
  mode: AgyExecutionMode;
  attachments: AgyAttachment[];
}): Promise<{ runId: string }> {
  return invokeCommand<
    { runId: string },
    {
      request: {
        projectPath: string;
        prompt: string;
        model: string | null;
        mode: AgyExecutionMode;
        attachments: AgyAttachment[];
      };
    }
  >('agy_send_message', {
    request: {
      projectPath: params.projectPath,
      prompt: params.prompt,
      model: params.model || null,
      mode: params.mode,
      attachments: params.attachments,
    },
  });
}

export async function agyStopRunIpc(runId: string): Promise<boolean> {
  if (!isTauriRuntime()) return false;
  return invokeCommand<boolean, { runId: string }>('agy_stop_run', { runId });
}

export async function agyRespondPermissionIpc(
  runId: string,
  permId: string,
  optionId: string,
): Promise<void> {
  await invokeCommand<void, { runId: string; permId: string; optionId: string }>(
    'agy_respond_permission',
    {
      runId,
      permId,
      optionId,
    },
  );
}

export async function openExternalUrlIpc(url: string): Promise<void> {
  if (isTauriRuntime()) {
    await openUrl(url);
  } else {
    window.open(url, '_blank', 'noopener,noreferrer');
  }
}

export async function pickAttachmentFilesIpc(): Promise<AgyAttachment[]> {
  if (!isTauriRuntime()) return [];
  let selected: string | string[] | null = null;
  try {
    selected = await openFileDialog({
      multiple: true,
      filters: [
        {
          name: 'Media & Kode',
          extensions: [
            'png',
            'jpg',
            'jpeg',
            'webp',
            'gif',
            'mp4',
            'webm',
            'rpl',
            'ts',
            'tsx',
            'js',
            'jsx',
            'html',
            'css',
            'json',
            'py',
            'php',
            'sql',
            'md',
            'txt',
          ],
        },
      ],
    });
  } catch {
    return [];
  }
  if (!selected) return [];
  const rawPaths = Array.isArray(selected) ? selected : [selected];
  const paths = rawPaths.filter((p) => !/^content:\/\//i.test(p.trim()));
  if (paths.length === 0 && rawPaths.length > 0) {
    throw new Error(
      'Lampiran berbasis URI content:// Android belum didukung langsung oleh Antigravity. Gunakan tombol "+File" dari editor atau simpan file di dalam folder proyek.',
    );
  }
  return paths.map((p, idx) => {
    const name = p.split(/[\\/]/).pop() ?? p;
    const isImage = /\.(png|jpe?g|webp|gif|heic)$/i.test(name);
    return {
      id: `att-${Date.now()}-${idx}`,
      name,
      path: p,
      kind: isImage ? 'image' : 'file',
    };
  });
}

export async function listenAgyStreamIpc(
  handler: (payload: AgyStreamPayload) => void,
): Promise<UnlistenFn> {
  if (!isTauriRuntime()) return () => {};
  return listen<AgyStreamPayload>('agy:stream', (ev) => {
    if (ev.payload) handler(ev.payload);
  });
}

export async function listenAgyAuthChangedIpc(
  handler: () => void,
): Promise<UnlistenFn> {
  if (!isTauriRuntime()) return () => {};
  return listen('agy:auth-changed', () => {
    handler();
  });
}

export async function listenAgyInstallProgressIpc(
  handler: (payload: AgyInstallProgressEvent) => void,
): Promise<UnlistenFn> {
  if (!isTauriRuntime()) return () => {};
  return listen<AgyInstallProgressEvent>('agy:install-progress', (ev) => {
    if (ev.payload) handler(ev.payload);
  });
}
