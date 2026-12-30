import type { ComponentType } from 'react';
import { create } from 'zustand';
import { commandRegistry } from '@/core/commands';
import type {
  BottomPanelContribution,
  CustomFileViewerContribution,
  FeatureModule,
  MainViewContribution,
  OverlayContribution,
  RightPanelContribution,
  SidebarViewContribution,
  StatusBarContribution,
  TitleBarActionContribution,
  WorkspaceContribution,
} from './featureTypes';

interface FeatureRegistryState {
  features: FeatureModule[];
  welcomeScreen: ComponentType | null;
  welcomeServices: OverlayContribution[];
  sidebarViews: SidebarViewContribution[];
  rightPanels: RightPanelContribution[];
  workspaces: WorkspaceContribution[];
  mainViews: MainViewContribution[];
  mainSplitViews: OverlayContribution[];
  titleBarActions: TitleBarActionContribution[];
  bottomPanels: BottomPanelContribution[];
  bottomAccessories: OverlayContribution[];
  statusBarItems: StatusBarContribution[];
  overlays: OverlayContribution[];
  fileViewers: CustomFileViewerContribution[];
  registerFeature: (feature: FeatureModule) => void;
  unregisterFeature: (featureId: string) => void;
}

const byOrder = <T extends { order?: number }>(a: T, b: T) =>
  (a.order ?? 100) - (b.order ?? 100);

const commandDisposers = new Map<string, Array<() => void>>();

function buildRegistryCollections(features: FeatureModule[]) {
  const welcomeFeature = features.find((f) => f.welcomeScreen);
  return {
    features,
    welcomeScreen: welcomeFeature?.welcomeScreen ?? null,
    welcomeServices: features.flatMap((f) => f.welcomeServices ?? []).sort(byOrder),
    sidebarViews: features.flatMap((f) => f.sidebarViews ?? []).sort(byOrder),
    rightPanels: features.flatMap((f) => f.rightPanels ?? []).sort(byOrder),
    workspaces: features.flatMap((f) => f.workspaces ?? []).sort(byOrder),
    mainViews: features.flatMap((f) => f.mainViews ?? []).sort(byOrder),
    mainSplitViews: features.flatMap((f) => f.mainSplitViews ?? []).sort(byOrder),
    titleBarActions: features.flatMap((f) => f.titleBarActions ?? []).sort(byOrder),
    bottomPanels: features.flatMap((f) => f.bottomPanels ?? []).sort(byOrder),
    bottomAccessories: features.flatMap((f) => f.bottomAccessories ?? []).sort(byOrder),
    statusBarItems: features.flatMap((f) => f.statusBarItems ?? []).sort(byOrder),
    overlays: features.flatMap((f) => f.overlays ?? []).sort(byOrder),
    fileViewers: features.flatMap((f) => f.fileViewers ?? []).sort(byOrder),
  };
}

export const useFeatureRegistry = create<FeatureRegistryState>((set, get) => ({
  features: [],
  welcomeScreen: null,
  welcomeServices: [],
  sidebarViews: [],
  rightPanels: [],
  workspaces: [],
  mainViews: [],
  mainSplitViews: [],
  titleBarActions: [],
  bottomPanels: [],
  bottomAccessories: [],
  statusBarItems: [],
  overlays: [],
  fileViewers: [],

  registerFeature: (feature) => {
    if (get().features.some((f) => f.id === feature.id)) {
      return;
    }

    const disposers: Array<() => void> = [];
    for (const command of feature.commands ?? []) {
      disposers.push(commandRegistry.register(command));
    }
    commandDisposers.set(feature.id, disposers);

    set((state) => buildRegistryCollections([...state.features, feature]));

    void feature.onInit?.();
  },

  unregisterFeature: (featureId) => {
    const existing = get().features.find((f) => f.id === featureId);
    if (!existing) return;

    existing.onDispose?.();
    for (const dispose of commandDisposers.get(featureId) ?? []) {
      dispose();
    }
    commandDisposers.delete(featureId);

    set((state) =>
      buildRegistryCollections(state.features.filter((f) => f.id !== featureId)),
    );
  },
}));
