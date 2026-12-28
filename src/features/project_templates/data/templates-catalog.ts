import type {
  ProjectTemplateDefinition,
  TemplateCategoryMeta,
} from '../types/templates.types';

export const TEMPLATE_CATEGORIES: TemplateCategoryMeta[] = [
  { id: 'semua', label: 'Semua', runtimeKey: null },
  { id: 'rakoda', label: 'Rakoda', runtimeKey: null },
  { id: 'html', label: 'HTML', runtimeKey: null },
  { id: 'php', label: 'PHP', runtimeKey: 'php' },
  { id: 'node', label: 'Node.js', runtimeKey: 'node' },
  { id: 'python', label: 'Python', runtimeKey: 'python' },
  { id: 'java', label: 'Java', runtimeKey: 'java' },
];

export const ALL_PROJECT_TEMPLATES: ProjectTemplateDefinition[] = [
  // ── Selalu Tersedia (Rakoda & HTML) ─────────────────────────────
  {
    id: 'rakoda_empty',
    name: 'Kosong (Rakoda)',
    description: 'Project kosong untuk bahasa Rakoda',
    category: 'rakoda',
    tag: 'RPL',
    iconKey: 'rpl',
  },
  {
    id: 'html_empty',
    name: 'Kosong (HTML)',
    description: 'Halaman web HTML dasar dengan CSS',
    category: 'html',
    tag: 'HTML',
    iconKey: 'html',
  },
  {
    id: 'html_bootstrap',
    name: 'Bootstrap (HTML)',
    description: 'Halaman web HTML dengan Bootstrap 5',
    category: 'html',
    tag: 'HTML',
    iconKey: 'html',
  },
  {
    id: 'html_tailwind',
    name: 'Tailwind (HTML)',
    description: 'Halaman web HTML dengan Tailwind CSS',
    category: 'html',
    tag: 'HTML',
    iconKey: 'html',
  },
  {
    id: 'html_bulma',
    name: 'Bulma (HTML)',
    description: 'Halaman web HTML dengan Bulma CSS',
    category: 'html',
    tag: 'HTML',
    iconKey: 'html',
  },
  {
    id: 'html_foundation',
    name: 'Foundation (HTML)',
    description: 'Halaman web HTML dengan Foundation',
    category: 'html',
    tag: 'HTML',
    iconKey: 'html',
  },
  {
    id: 'html_semantic',
    name: 'Semantic UI (HTML)',
    description: 'Halaman web HTML dengan Semantic UI',
    category: 'html',
    tag: 'HTML',
    iconKey: 'html',
  },

  // ── PHP (membutuhkan runtime PHP) ───────────────────────────────
  {
    id: 'php_empty',
    name: 'Kosong (PHP)',
    description: 'File PHP sederhana',
    category: 'php',
    tag: 'PHP',
    iconKey: 'php',
  },
  {
    id: 'php_wordpress',
    name: 'WordPress',
    description: 'CMS WordPress terbaru',
    category: 'php',
    tag: 'PHP',
    iconKey: 'php',
    hasSqliteOption: true,
    downloadUrl: 'https://wordpress.org/latest.zip',
  },
  {
    id: 'php_ci4',
    name: 'CodeIgniter 4',
    description: 'Framework PHP modern (MVC)',
    category: 'php',
    tag: 'PHP',
    iconKey: 'php',
    downloadUrl:
      'https://github.com/codeigniter4/framework/archive/refs/tags/v4.4.7.zip',
  },
  {
    id: 'php_ci3',
    name: 'CodeIgniter 3',
    description: 'Framework PHP klasik',
    category: 'php',
    tag: 'PHP',
    iconKey: 'php',
    downloadUrl:
      'https://github.com/bcit-ci/CodeIgniter/archive/refs/tags/3.1.13.zip',
  },
  {
    id: 'php_laravel12',
    name: 'Laravel 12',
    description: 'Framework PHP full-stack terbaru',
    category: 'php',
    tag: 'PHP',
    iconKey: 'php',
    downloadUrl:
      'https://github.com/laravel/laravel/archive/refs/heads/11.x.zip',
  },
  {
    id: 'php_laravel10',
    name: 'Laravel 10',
    description: 'Framework PHP LTS',
    category: 'php',
    tag: 'PHP',
    iconKey: 'php',
    downloadUrl:
      'https://github.com/laravel/laravel/archive/refs/heads/10.x.zip',
  },

  // ── Node.js (membutuhkan runtime Node) ──────────────────────────
  {
    id: 'node_empty',
    name: 'Kosong (Node.js)',
    description: 'File JavaScript sederhana',
    category: 'node',
    tag: 'JS / TS',
    iconKey: 'js',
  },
  {
    id: 'node_react',
    name: 'React',
    description: 'Library UI dari Meta',
    category: 'node',
    tag: 'JS / TS',
    iconKey: 'js',
    hasJsTsToggle: true,
    cliCommand: 'npx create-react-app .',
  },
  {
    id: 'node_vue',
    name: 'Vue 3',
    description: 'Framework progresif',
    category: 'node',
    tag: 'JS / TS',
    iconKey: 'js',
    hasJsTsToggle: true,
    cliCommand: 'npx create-vue@latest .',
  },
  {
    id: 'node_next',
    name: 'Next.js',
    description: 'React framework full-stack',
    category: 'node',
    tag: 'JS / TS',
    iconKey: 'js',
    hasJsTsToggle: true,
    cliCommand: 'npx create-next-app@latest .',
  },
  {
    id: 'node_express',
    name: 'Express',
    description: 'Backend minimalis',
    category: 'node',
    tag: 'JS / TS',
    iconKey: 'js',
    hasJsTsToggle: true,
  },
  {
    id: 'node_nest',
    name: 'NestJS',
    description: 'Backend enterprise',
    category: 'node',
    tag: 'JS / TS',
    iconKey: 'js',
    hasJsTsToggle: true,
    cliCommand: 'npx @nestjs/cli new .',
  },

  // ── Python (membutuhkan runtime Python) ─────────────────────────
  {
    id: 'python_empty',
    name: 'Kosong (Python)',
    description: 'File Python sederhana',
    category: 'python',
    tag: 'PY',
    iconKey: 'py',
  },

  // ── Java (membutuhkan runtime Java) ─────────────────────────────
  {
    id: 'java_empty',
    name: 'Kosong (Java)',
    description: 'File Java sederhana',
    category: 'java',
    tag: 'JAVA',
    iconKey: 'java',
  },
];

export function isCategoryAvailable(
  categoryId: TemplateCategoryMeta['id'],
  installedRuntimes: string[],
): boolean {
  const meta = TEMPLATE_CATEGORIES.find((c) => c.id === categoryId);
  if (!meta?.runtimeKey) return true;
  return installedRuntimes.includes(meta.runtimeKey);
}
