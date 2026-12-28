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

  projectPath: string;
  identity: IdentityInfo;

  students: ConnectedStudent[];
  messages: ClassroomPacket[];
  unreadChatCount: number;

  isLiveCodeSharingEnabled: boolean;
  isBroadcastingToHost: boolean;
  watchingStudentUuid: string | null;
  liveCode: LiveCodeViewState;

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
  disconnect: () => Promise<void>;
  sendChat: () => Promise<void>;
  downloadAttachment: (fileName: string, fileBase64: string) => Promise<void>;
  toggleLiveCodeSharing: (enabled: boolean) => Promise<void>;
  watchStudent: (student: ConnectedStudent) => Promise<void>;
  stopWatchingStudent: () => Promise<void>;

  setLiveCodeMinimized: (minimized: boolean) => void;
  closeLiveCodePane: () => void;
  copyRoomCode: () => Promise<void>;

  handleIncomingPacket: (packet: ClassroomPacket) => void;
  handleStudentsUpdated: (students: ConnectedStudent[]) => void;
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
