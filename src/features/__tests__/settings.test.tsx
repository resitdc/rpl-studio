import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '@/app';
import { useLayoutStore } from '@/components/layouts';
import * as editorIpc from '@/features/editor/services/editor-ipc';
import { useEditorStore } from '@/features/editor/store/editor-store';
import { useIdentityStore } from '@/features/identity/store/identity-store';
import { useSettingsStore } from '@/features/settings/store/settings-store';

describe('Settings Feature (Reactive Settings & Low-End Mode)', () => {
  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem('identity_name', 'Andi');
    localStorage.setItem('identity_avatar', 'Andi');

    useIdentityStore.getState().initIdentity();
    useSettingsStore.getState().initSettings();
    useSettingsStore.getState().closeOverlay();

    useLayoutStore.setState({
      activeScreen: 'welcome',
      projectPath: null,
      projectName: null,
      activeWorkspaceId: null,
    });

    useEditorStore.setState({
      tabs: [],
      activePath: null,
      pendingClosePath: null,
    });
  });

  it('opens Settings overlay from Welcome card and closes with Back button', () => {
    render(<App />);

    fireEvent.click(screen.getByText('Pengaturan'));

    expect(screen.getByRole('dialog', { name: 'Pengaturan' })).toBeInTheDocument();
    expect(screen.getByText('Profil Anda')).toBeInTheDocument();
    expect(screen.getByText('Andi')).toBeInTheDocument();
    expect(screen.getByText('Mode Ringan (Low-End Mode)')).toBeInTheDocument();
    expect(screen.getByText('Auto Save')).toBeInTheDocument();
    expect(screen.getByText('Tema Editor')).toBeInTheDocument();
    expect(screen.getByText('Tinggi Terminal')).toBeInTheDocument();
    expect(screen.getByText('Tentang Aplikasi')).toBeInTheDocument();
    expect(screen.getByLabelText('Versi aplikasi')).toHaveTextContent(/^v\d+\.\d+\.\d+/);

    fireEvent.click(screen.getByRole('button', { name: 'Kembali' }));
    expect(screen.queryByRole('dialog', { name: 'Pengaturan' })).not.toBeInTheDocument();
  });

  it('persists settings and reacts across Editor and Terminal height CSS variable', () => {
    render(<App />);
    fireEvent.click(screen.getByText('Pengaturan'));

    // Toggle Low-End Mode
    fireEvent.click(screen.getByRole('switch', { name: 'Mode Ringan (Low-End Mode)' }));
    expect(localStorage.getItem('setting_low_end_mode')).toBe('true');
    expect(useEditorStore.getState().isLowEndMode).toBe(true);
    expect(document.documentElement.dataset.lowEnd).toBe('true');

    // Toggle Auto Save
    fireEvent.click(screen.getByRole('switch', { name: 'Auto Save' }));
    expect(localStorage.getItem('setting_auto_save')).toBe('true');
    expect(useEditorStore.getState().isAutoSave).toBe(true);

    // Change Editor Theme
    fireEvent.change(screen.getByLabelText('Tema Editor'), {
      target: { value: 'Dracula' },
    });
    expect(localStorage.getItem('setting_editor_theme')).toBe('Dracula');
    expect(useEditorStore.getState().theme).toBe('Dracula');

    // Change Editor Font Size
    fireEvent.change(screen.getByLabelText('Ukuran Font Editor'), {
      target: { value: '18' },
    });
    expect(localStorage.getItem('setting_editor_font_size')).toBe('18');
    expect(useEditorStore.getState().fontSize).toBe(18);

    // Change Terminal Height
    fireEvent.change(screen.getByLabelText('Tinggi Terminal'), {
      target: { value: '260' },
    });
    expect(localStorage.getItem('setting_terminal_height')).toBe('260');
    expect(document.documentElement.style.getPropertyValue('--terminal-height')).toBe('260px');
  });

  it('opens full-screen Settings overlay from Activity Bar while inside a project and closes with Back', () => {
    useLayoutStore.getState().enterProject('/tmp/demo-project');
    render(<App />);

    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    expect(screen.getByRole('dialog', { name: 'Pengaturan' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Pengaturan' })).toBeInTheDocument();
    expect(screen.getByText('Mode Ringan (Low-End Mode)')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Kembali' }));
    expect(screen.queryByRole('dialog', { name: 'Pengaturan' })).not.toBeInTheDocument();
  });

  it('hibernates excess clean tabs in Low-End Mode while keeping all tabs open in tab bar', async () => {
    vi.spyOn(editorIpc, 'readFileContent').mockImplementation(async (path) => {
      const content = `content of ${path}`;
      const fileName = path.split('/').pop() ?? path;
      return { path, fileName, content, sizeBytes: content.length };
    });

    useSettingsStore.getState().setLowEndMode(true);

    await act(async () => {
      await useEditorStore.getState().openFile('/p/a.rpl');
      await useEditorStore.getState().openFile('/p/b.rpl');
      await useEditorStore.getState().openFile('/p/c.rpl');
    });

    const tabs = useEditorStore.getState().tabs;
    expect(tabs.map((t) => t.path)).toEqual(['/p/a.rpl', '/p/b.rpl', '/p/c.rpl']);
    expect(tabs.filter((t) => t.isLoaded).map((t) => t.path)).toEqual([
      '/p/b.rpl',
      '/p/c.rpl',
    ]);
    expect(tabs[0]?.isLoaded).toBe(false);
  });
});
