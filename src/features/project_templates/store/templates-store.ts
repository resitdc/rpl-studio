import { create } from 'zustand';
import { eventBus } from '@/core/events';
import {
  createProjectFromTemplate,
  detectInstalledRuntimes,
  getDefaultProjectsDir,
  pickParentFolder,
} from '../services/templates-ipc';
import type { ProjectTemplatesState } from '../types/templates.types';

export const useProjectTemplatesStore = create<ProjectTemplatesState>(
  (set, get) => ({
    isOpen: false,
    step: 0,
    selectedCategory: 'semua',
    selectedTemplate: null,
    searchQuery: '',
    installedRuntimes: [],
    isLoadingRuntimes: false,
    projectName: '',
    parentPath: '',
    useTypeScript: false,
    useSqlite: false,
    isCreating: false,
    errorMessage: null,

    openWizard: async () => {
      set({
        isOpen: true,
        step: 0,
        selectedCategory: 'semua',
        selectedTemplate: null,
        searchQuery: '',
        projectName: '',
        useTypeScript: false,
        useSqlite: false,
        isCreating: false,
        errorMessage: null,
        isLoadingRuntimes: true,
      });

      const [defaultDirResult, runtimesResult] = await Promise.allSettled([
        getDefaultProjectsDir(),
        detectInstalledRuntimes(),
      ]);

      set((state) => ({
        parentPath:
          defaultDirResult.status === 'fulfilled'
            ? defaultDirResult.value
            : state.parentPath,
        installedRuntimes:
          runtimesResult.status === 'fulfilled' ? runtimesResult.value : [],
        isLoadingRuntimes: false,
      }));
    },

    closeWizard: () => {
      if (get().isCreating) return;
      set({ isOpen: false, errorMessage: null });
    },

    setSearchQuery: (query) => set({ searchQuery: query }),

    setSelectedCategory: (category) => set({ selectedCategory: category }),

    selectTemplate: (template) =>
      set({
        selectedTemplate: template,
        step: 1,
        useTypeScript: false,
        useSqlite: false,
        errorMessage: null,
      }),

    goBackToStep1: () => {
      if (get().isCreating) return;
      set({ step: 0, errorMessage: null });
    },

    setProjectName: (name) => set({ projectName: name, errorMessage: null }),

    setParentPath: (path) => set({ parentPath: path, errorMessage: null }),

    browseParentPath: async () => {
      try {
        const picked = await pickParentFolder();
        if (picked) {
          if (/^content:\/\//i.test(picked.trim())) {
            set({
              errorMessage:
                'Android tidak mendukung pembuatan proyek langsung di URI content://. Gunakan folder default aplikasi.',
            });
            return;
          }
          set({ parentPath: picked, errorMessage: null });
        }
      } catch (err) {
        set({
          errorMessage: err instanceof Error ? err.message : String(err),
        });
      }
    },

    setUseTypeScript: (useTs) => set({ useTypeScript: useTs }),

    setUseSqlite: (useSqlite) => set({ useSqlite }),

    createProject: async () => {
      const state = get();
      const name = state.projectName.trim();
      if (!name) {
        set({ errorMessage: 'Nama project tidak boleh kosong.' });
        return false;
      }
      if (!state.parentPath.trim()) {
        set({ errorMessage: 'Pilih folder penyimpanan terlebih dahulu.' });
        return false;
      }
      if (!state.selectedTemplate) {
        set({ errorMessage: 'Pilih template terlebih dahulu.' });
        return false;
      }

      set({ isCreating: true, errorMessage: null });
      try {
        const result = await createProjectFromTemplate({
          name,
          parentPath: state.parentPath.trim(),
          templateId: state.selectedTemplate.id,
          useTypeScript: state.useTypeScript,
          useSqlite: state.useSqlite,
        });

        set({ isCreating: false, isOpen: false });
        eventBus.emit('workspace:opened', { path: result.path });
        return true;
      } catch (err) {
        set({
          isCreating: false,
          errorMessage: err instanceof Error ? err.message : String(err),
        });
        return false;
      }
    },
  }),
);
