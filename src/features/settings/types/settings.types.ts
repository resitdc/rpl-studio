import type { StudioSettingsSnapshot } from '@/core/events';
import type { StudioEditorTheme } from '@/lib/monaco';

export interface SettingsState extends StudioSettingsSnapshot {
  isOverlayOpen: boolean;
  profileName: string;
  profileAvatar: string;

  initSettings: () => void;
  openOverlay: () => void;
  closeOverlay: () => void;
  setLowEndMode: (enabled: boolean) => void;
  setAutoSave: (enabled: boolean) => void;
  setAutoCloseHtmlTags: (enabled: boolean) => void;
  setWordWrap: (enabled: boolean) => void;
  setEditorFontSize: (size: number) => void;
  setEditorTheme: (theme: StudioEditorTheme) => void;
  setTerminalFontSize: (size: number) => void;
  setTerminalHeight: (height: number) => void;
  syncProfile: (name: string, avatar: string) => void;
}
