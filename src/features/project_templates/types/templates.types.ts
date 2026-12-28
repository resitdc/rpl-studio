export type TemplateCategory =
  | 'semua'
  | 'rakoda'
  | 'html'
  | 'php'
  | 'node'
  | 'python'
  | 'java';

export type TemplateIconKey = 'rpl' | 'html' | 'php' | 'js' | 'ts' | 'py' | 'java';

export interface TemplateCategoryMeta {
  id: TemplateCategory;
  label: string;
  runtimeKey: string | null;
}

export interface ProjectTemplateDefinition {
  id: string;
  name: string;
  description: string;
  category: Exclude<TemplateCategory, 'semua'>;
  tag: string;
  iconKey: TemplateIconKey;
  hasJsTsToggle?: boolean;
  hasSqliteOption?: boolean;
  cliCommand?: string;
  downloadUrl?: string;
}

export interface CreateProjectRequest {
  name: string;
  parentPath: string;
  templateId: string;
  useTypeScript: boolean;
  useSqlite: boolean;
}

export interface CreateProjectResponse {
  name: string;
  path: string;
  templateId: string;
}

export interface ProjectTemplatesState {
  isOpen: boolean;
  step: 0 | 1;
  selectedCategory: TemplateCategory;
  selectedTemplate: ProjectTemplateDefinition | null;
  searchQuery: string;
  installedRuntimes: string[];
  isLoadingRuntimes: boolean;
  projectName: string;
  parentPath: string;
  useTypeScript: boolean;
  useSqlite: boolean;
  isCreating: boolean;
  errorMessage: string | null;

  openWizard: () => Promise<void>;
  closeWizard: () => void;
  setSearchQuery: (query: string) => void;
  setSelectedCategory: (category: TemplateCategory) => void;
  selectTemplate: (template: ProjectTemplateDefinition) => void;
  goBackToStep1: () => void;
  setProjectName: (name: string) => void;
  setParentPath: (path: string) => void;
  browseParentPath: () => Promise<void>;
  setUseTypeScript: (useTs: boolean) => void;
  setUseSqlite: (useSqlite: boolean) => void;
  createProject: () => Promise<boolean>;
}
