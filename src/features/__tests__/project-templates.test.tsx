import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '@/app';
import { useLayoutStore } from '@/components/layouts';
import { ALL_PROJECT_TEMPLATES } from '@/features/project_templates/data/templates-catalog';
import * as templatesIpc from '@/features/project_templates/services/templates-ipc';
import { useProjectTemplatesStore } from '@/features/project_templates/store/templates-store';

describe('Project Templates Feature (2-Step Wizard & 21 Templates)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    useLayoutStore.setState({
      activeScreen: 'welcome',
      projectPath: null,
      projectName: null,
      activeWorkspaceId: null,
    });
    useProjectTemplatesStore.setState({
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
    });
  });

  it('defines all 21 Flutter-parity templates in catalog', () => {
    expect(ALL_PROJECT_TEMPLATES).toHaveLength(21);
  });

  it('gates runtime-dependent categories when no optional runtimes are installed', async () => {
    vi.spyOn(templatesIpc, 'getDefaultProjectsDir').mockResolvedValue('/Users/dev/Documents/RPLProjects');
    vi.spyOn(templatesIpc, 'detectInstalledRuntimes').mockResolvedValue([]);

    render(<App />);
    await act(async () => {
      fireEvent.click(screen.getByText('Buat Project'));
    });

    await waitFor(() => {
      expect(screen.getByRole('dialog', { name: 'Buat Project Baru' })).toBeInTheDocument();
      expect(screen.getByText('Kosong (Rakoda)')).toBeInTheDocument();
      expect(screen.getByText('Bootstrap (HTML)')).toBeInTheDocument();
      expect(screen.getByText('Semantic UI (HTML)')).toBeInTheDocument();
    });

    // Optional runtime categories & templates are hidden
    expect(screen.queryByRole('tab', { name: 'PHP' })).not.toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: 'Node.js' })).not.toBeInTheDocument();
    expect(screen.queryByText('WordPress')).not.toBeInTheDocument();
    expect(screen.queryByText('Express')).not.toBeInTheDocument();

    // Search filters visible templates
    fireEvent.change(screen.getByPlaceholderText('Cari template...'), {
      target: { value: 'Tailwind' },
    });
    expect(screen.getByText('Tailwind (HTML)')).toBeInTheDocument();
    expect(screen.queryByText('Bootstrap (HTML)')).not.toBeInTheDocument();
  });

  it('shows all categories when runtimes exist and supports WordPress SQLite + Express TS creation', async () => {
    vi.spyOn(templatesIpc, 'getDefaultProjectsDir').mockResolvedValue('/Users/dev/Documents/RPLProjects');
    vi.spyOn(templatesIpc, 'detectInstalledRuntimes').mockResolvedValue([
      'php',
      'node',
      'python',
      'java',
    ]);
    const createSpy = vi
      .spyOn(templatesIpc, 'createProjectFromTemplate')
      .mockResolvedValue({
        name: 'api_toko',
        path: '/Users/dev/Documents/RPLProjects/api_toko',
        templateId: 'node_express',
      });

    render(<App />);
    await act(async () => {
      fireEvent.click(screen.getByText('Buat Project'));
    });

    await waitFor(() => {
      expect(screen.getByRole('tab', { name: 'PHP' })).toBeInTheDocument();
      expect(screen.getByRole('tab', { name: 'Node.js' })).toBeInTheDocument();
      expect(screen.getByRole('tab', { name: 'Python' })).toBeInTheDocument();
      expect(screen.getByRole('tab', { name: 'Java' })).toBeInTheDocument();
    });

    // Check WordPress SQLite toggle in Step 2
    fireEvent.click(screen.getByText('WordPress'));
    expect(screen.getByRole('button', { name: 'MySQL' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'SQLite' }));
    expect(
      screen.getByText('Tidak membutuhkan konfigurasi MySQL Server.'),
    ).toBeInTheDocument();

    // Go back to Step 1 and pick Express
    fireEvent.click(screen.getByRole('button', { name: 'Kembali ke pilih template' }));
    fireEvent.click(screen.getByRole('tab', { name: 'Node.js' }));
    fireEvent.click(screen.getByText('Express'));

    // Submitting empty project name shows validation error
    const submitBtn = screen.getByRole('button', { name: 'Buat Project' });
    await act(async () => {
      fireEvent.click(submitBtn);
    });
    expect(screen.getByText('Nama project tidak boleh kosong.')).toBeInTheDocument();

    // Fill name, choose TypeScript, and submit
    fireEvent.change(screen.getByLabelText('Nama Project'), {
      target: { value: 'api_toko' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'TypeScript' }));

    await act(async () => {
      fireEvent.click(submitBtn);
    });

    await waitFor(() => {
      expect(createSpy).toHaveBeenCalledWith({
        name: 'api_toko',
        parentPath: '/Users/dev/Documents/RPLProjects',
        templateId: 'node_express',
        useTypeScript: true,
        useSqlite: false,
      });
      expect(useLayoutStore.getState().activeScreen).toBe('project');
      expect(useLayoutStore.getState().projectPath).toBe(
        '/Users/dev/Documents/RPLProjects/api_toko',
      );
    });
  });
});
