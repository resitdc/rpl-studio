import { invokeCommand } from '@/core/ipc';
import type {
  ClassroomPacket,
  IdentityInfo,
  OnlineTunnelInfo,
  RoomSessionInfo,
} from '../types/classroom.types';

export interface LiveCodeIpcPayload {
  code: string;
  fileName?: string;
  selectionStart?: number;
  selectionEnd?: number;
  selectionStartLine?: number;
  selectionStartColumn?: number;
  selectionEndLine?: number;
  selectionEndColumn?: number;
}

export interface SavedAttachmentResult {
  savedPath: string;
  sizeBytes: number;
}

export function hostRoomIpc(
  customCode: string | null,
  identity: IdentityInfo,
  projectPath: string,
): Promise<RoomSessionInfo> {
  return invokeCommand<
    RoomSessionInfo,
    { customCode: string | null; identity: IdentityInfo; projectPath: string }
  >('classroom_host_room', { customCode, identity, projectPath });
}

export function joinRoomIpc(
  roomCode: string,
  identity: IdentityInfo,
  projectPath: string,
): Promise<RoomSessionInfo> {
  return invokeCommand<
    RoomSessionInfo,
    { roomCode: string; identity: IdentityInfo; projectPath: string }
  >('classroom_join_room', { roomCode, identity, projectPath });
}

export function disconnectRoomIpc(): Promise<void> {
  return invokeCommand<void>('classroom_disconnect');
}

export function sendChatIpc(
  text: string,
  fileName: string | null,
  fileBase64: string | null,
): Promise<ClassroomPacket> {
  return invokeCommand<
    ClassroomPacket,
    { text: string; fileName: string | null; fileBase64: string | null }
  >('classroom_send_chat', { text, fileName, fileBase64 });
}

export function sendLiveCodeIpc(payload: LiveCodeIpcPayload): Promise<void> {
  return invokeCommand<void, { payload: LiveCodeIpcPayload }>(
    'classroom_send_live_code',
    { payload },
  );
}

export function setLiveCodeSharingIpc(enabled: boolean): Promise<void> {
  return invokeCommand<void, { enabled: boolean }>(
    'classroom_set_live_code_sharing',
    { enabled },
  );
}

export function requestStudentCodeIpc(
  targetUuid: string,
  enable: boolean,
): Promise<void> {
  return invokeCommand<void, { targetUuid: string; enable: boolean }>(
    'classroom_request_student_code',
    { targetUuid, enable },
  );
}

export function broadcastTerminalIpc(output: string): Promise<void> {
  return invokeCommand<void, { output: string }>('classroom_broadcast_terminal', {
    output,
  });
}

export function loadChatHistoryIpc(
  projectPath: string,
  roomCode: string,
): Promise<ClassroomPacket[]> {
  return invokeCommand<
    ClassroomPacket[],
    { projectPath: string; roomCode: string }
  >('classroom_load_chat_history', { projectPath, roomCode });
}

export function saveAttachmentIpc(
  projectPath: string,
  fileName: string,
  fileBase64: string,
): Promise<SavedAttachmentResult> {
  return invokeCommand<
    SavedAttachmentResult,
    { projectPath: string; fileName: string; fileBase64: string }
  >('classroom_save_attachment', { projectPath, fileName, fileBase64 });
}

export function broadcastProjectZipIpc(): Promise<ClassroomPacket> {
  return invokeCommand<ClassroomPacket>('classroom_broadcast_project_zip');
}

export function extractProjectZipIpc(
  projectPath: string,
  fileBase64: string,
): Promise<number> {
  return invokeCommand<number, { projectPath: string; fileBase64: string }>(
    'classroom_extract_project_zip',
    { projectPath, fileBase64 },
  );
}

export function setCollaborativeModeIpc(enabled: boolean): Promise<void> {
  return invokeCommand<void, { enabled: boolean }>(
    'classroom_set_collaborative_mode',
    { enabled },
  );
}

export function sendPeerCursorIpc(payload: LiveCodeIpcPayload): Promise<void> {
  return invokeCommand<void, { payload: LiveCodeIpcPayload }>(
    'classroom_send_peer_cursor',
    { payload },
  );
}

export function enableOnlineTunnelIpc(): Promise<OnlineTunnelInfo> {
  return invokeCommand<OnlineTunnelInfo>('classroom_enable_online_tunnel');
}

export function disableOnlineTunnelIpc(): Promise<void> {
  return invokeCommand<void>('classroom_disable_online_tunnel');
}
