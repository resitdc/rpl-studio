export type ClassroomStatus = 'disconnected' | 'connecting' | 'connected';
export type LobbyMode = 'join' | 'host';
export type ClassroomTab = 'students' | 'chat';

export interface ConnectedStudent {
  uuid: string;
  name: string;
  avatar: string;
}

export interface ClassroomPacket {
  uuid: string;
  name: string;
  avatar: string;
  text: string;
  fileName?: string;
  fileBase64?: string;
  isMine: boolean;
  eventType: string;
  selectionStart?: number;
  selectionEnd?: number;
  selectionStartLine?: number;
  selectionStartColumn?: number;
  selectionEndLine?: number;
  selectionEndColumn?: number;
  timestamp?: number;
  students?: ConnectedStudent[];
}

export interface RoomSessionInfo {
  roomCode: string;
  isHost: boolean;
  localIp: string;
  port: number;
  isOnline?: boolean;
  onlineCode?: string;
  publicUrl?: string;
}

export interface OnlineTunnelInfo {
  onlineCode: string;
  publicUrl: string;
}

export interface LiveCodeViewState {
  isVisible: boolean;
  isMinimized: boolean;
  senderName: string;
  isStudentStream: boolean;
  fileName: string;
  code: string;
  selectionStart?: number;
  selectionEnd?: number;
  selectionStartLine?: number;
  selectionStartColumn?: number;
  selectionEndLine?: number;
  selectionEndColumn?: number;
}

export interface IdentityInfo {
  uuid: string;
  name: string;
  avatar: string;
}

export interface PendingAttachment {
  fileName: string;
  fileBase64: string;
  sizeBytes: number;
}

export interface PeerCursorInfo {
  uuid: string;
  name: string;
  colorIndex: number;
  selectionStartLine: number;
  selectionStartColumn: number;
  selectionEndLine: number;
  selectionEndColumn: number;
}

export interface IncomingProjectBundle {
  senderName: string;
  fileName: string;
  fileBase64: string;
}

export interface ClassroomState {
  status: ClassroomStatus;
  lobbyMode: LobbyMode;
  activeTab: ClassroomTab;
  isHost: boolean;
  roomCode: string;
  joinCodeInput: string;
  customRoomInput: string;
  localIp: string;
  port: number;
  isOnlineRoom: boolean;
  onlineCode: string | null;
  onlinePublicUrl: string | null;
  isOnlineTunnelBusy: boolean;
  onlineTunnelStatus: string | null;

  projectPath: string;
  identity: IdentityInfo;

  students: ConnectedStudent[];
  messages: ClassroomPacket[];
  unreadChatCount: number;

  isLiveCodeSharingEnabled: boolean;
  isCollaborativeMode: boolean;
  isBroadcastingToHost: boolean;
  watchingStudentUuid: string | null;
  liveCode: LiveCodeViewState;
  peerCursors: Record<string, PeerCursorInfo>;
  reconnectingAttempt: number | null;
  pendingProjectBundle: IncomingProjectBundle | null;
  isSyncingProject: boolean;

  chatInput: string;
  pendingAttachment: PendingAttachment | null;
  errorMessage: string | null;
  toastMessage: string | null;

  setLobbyMode: (mode: LobbyMode) => void;
  setActiveTab: (tab: ClassroomTab) => void;
  setJoinCodeInput: (val: string) => void;
  setCustomRoomInput: (val: string) => void;
  setChatInput: (val: string) => void;
  setPendingAttachment: (att: PendingAttachment | null) => void;
  setProjectPath: (path: string) => void;
  setIdentity: (identity: IdentityInfo) => void;
  clearError: () => void;

  hostRoom: () => Promise<void>;
  joinRoom: () => Promise<void>;
  enableOnlineTunnel: () => Promise<void>;
  disableOnlineTunnel: () => Promise<void>;
  disconnect: () => Promise<void>;
  sendChat: () => Promise<void>;
  downloadAttachment: (fileName: string, fileBase64: string) => Promise<void>;
  toggleLiveCodeSharing: (enabled: boolean) => Promise<void>;
  toggleCollaborativeMode: (enabled: boolean) => Promise<void>;
  broadcastStarterProject: () => Promise<void>;
  applyStarterProject: () => Promise<void>;
  dismissStarterProject: () => void;
  watchStudent: (student: ConnectedStudent) => Promise<void>;
  stopWatchingStudent: () => Promise<void>;

  setLiveCodeMinimized: (minimized: boolean) => void;
  closeLiveCodePane: () => void;
  copyRoomCode: () => Promise<void>;
  copyOnlineCode: () => Promise<void>;
  handleTunnelStatusEvent: (stage: string, message: string) => void;

  handleIncomingPacket: (packet: ClassroomPacket) => void;
  handleStudentsUpdated: (students: ConnectedStudent[]) => void;
  handleReconnectingEvent: (attempt: number) => void;
  handleReconnectedEvent: () => void;
  handleDisconnectedEvent: () => void;
  handleLocalEditorSnapshot: (snapshot: {
    fileName: string;
    content: string;
    selectionStart: number;
    selectionEnd: number;
    selectionStartLine: number;
    selectionStartColumn: number;
    selectionEndLine: number;
    selectionEndColumn: number;
  }) => void;
  broadcastTerminalOutput: (output: string) => void;
}
