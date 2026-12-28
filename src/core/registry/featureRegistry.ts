import { create } from 'zustand';
import { commandRegistry } from '@/core/commands';
import type {
  BottomPanelContribution,
  FeatureModule,
  MainViewContribution,
  SidebarViewContribution,
  StatusBarContribution,
} from './featureTypes';

interface FeatureRegistryState {
  features: FeatureModule[];
  sidebarViews: SidebarViewContribution[];
  mainViews: MainViewContribution[];
  bottomPanels: BottomPanelContribution[];
  statusBarItems: StatusBarContribution[];
  registerFeature: (feature: FeatureModule) => void;
  unregisterFeature: (featureId: string) => void;
}

const byOrder = <T extends { order?: number }>(a: T, b: T) =>
  (a.order ?? 100) - (b.order ?? 100);

const commandDisposers = new Map<string, Array<() => void>>();

export const useFeatureRegistry = create<FeatureRegistryState>((set, get) => ({
  features: [],
  sidebarViews: [],
  mainViews: [],
  bottomPanels: [],
  statusBarItems: [],

  registerFeature: (feature) => {
    if (get().features.some((f) => f.id === feature.id)) {
      return;
    }

    const disposers: Array<() => void> = [];
    for (const command of feature.commands ?? []) {
      disposers.push(commandRegistry.register(command));
    }
    commandDisposers.set(feature.id, disposers);

    set((state) => {
      const features = [...state.features, feature];
      return {
        features,
        sidebarViews: features.flatMap((f) => f.sidebarViews ?? []).sort(byOrder),
        mainViews: features.flatMap((f) => f.mainViews ?? []).sort(byOrder),
        bottomPanels: features.flatMap((f) => f.bottomPanels ?? []).sort(byOrder),
        statusBarItems: features.flatMap((f) => f.statusBarItems ?? []).sort(byOrder),
      };
    });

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

    set((state) => {
      const features = state.features.filter((f) => f.id !== featureId);
      return {
        features,
        sidebarViews: features.flatMap((f) => f.sidebarViews ?? []).sort(byOrder),
        mainViews: features.flatMap((f) => f.mainViews ?? []).sort(byOrder),
        bottomPanels: features.flatMap((f) => f.bottomPanels ?? []).sort(byOrder),
        statusBarItems: features.flatMap((f) => f.statusBarItems ?? []).sort(byOrder),
      };
    });
  },
}));
