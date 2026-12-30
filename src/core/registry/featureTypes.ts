import type { ComponentType, ReactNode } from 'react';
import type { CommandDefinition } from '@/core/commands';

export interface SidebarViewContribution {
  id: string;
  title: string;
  icon: ReactNode;
  order?: number;
  component: ComponentType;
}

export interface RightPanelContribution {
  id: string;
  title: string;
  icon: ReactNode;
  order?: number;
  component: ComponentType;
}

export interface WorkspaceContribution {
  id: string;
  title: string;
  icon: ReactNode;
  order?: number;
  component: ComponentType;
}

export interface MainViewContribution {
  id: string;
  title: string;
  order?: number;
  component: ComponentType;
}

export interface TitleBarActionContribution {
  id: string;
  order?: number;
  component: ComponentType;
}

export interface BottomPanelContribution {
  id: string;
  title: string;
  order?: number;
  component: ComponentType;
  headerActions?: ComponentType;
}

export interface StatusBarContribution {
  id: string;
  alignment: 'left' | 'right';
  order?: number;
  component: ComponentType;
}

export interface OverlayContribution {
  id: string;
  order?: number;
  component: ComponentType;
}

export interface CustomFileViewerProps {
  path: string;
  fileName: string;
}

export interface CustomFileViewerContribution {
  id: string;
  extensions: string[];
  label: string;
  order?: number;
  component: ComponentType<CustomFileViewerProps>;
}

/**
 * Every feature under `src/features/<name>/index.tsx` exports a single `FeatureModule`.
 * Adding or removing a feature only requires registering/unregistering it in `src/app/bootstrap.ts`.
 */
export interface FeatureModule {
  id: string;
  name: string;
  welcomeScreen?: ComponentType;
  welcomeServices?: OverlayContribution[];
  sidebarViews?: SidebarViewContribution[];
  rightPanels?: RightPanelContribution[];
  workspaces?: WorkspaceContribution[];
  mainViews?: MainViewContribution[];
  mainSplitViews?: OverlayContribution[];
  titleBarActions?: TitleBarActionContribution[];
  bottomPanels?: BottomPanelContribution[];
  bottomAccessories?: OverlayContribution[];
  statusBarItems?: StatusBarContribution[];
  overlays?: OverlayContribution[];
  fileViewers?: CustomFileViewerContribution[];
  commands?: CommandDefinition[];
  onInit?: () => void | Promise<void>;
  onDispose?: () => void;
}
