import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '@/app';
import { useLayoutStore } from '@/components/layouts';
import * as welcomeIpc from '@/features/welcome/services/welcome-ipc';
import { useWelcomeStore } from '@/features/welcome/store/welcome-store';

describe('Welcome Screen (Flutter UI Parity)', () => {
  beforeEach(() => {
    useLayoutStore.setState({
      activeScreen: 'welcome',
      projectPath: null,
      projectName: null,
    });
    useWelcomeStore.setState({
      recentProjects: [],
      exportingPath: null,
      noticeMessage: null,
      noticeTone: 'info',
    });
  });

  it('renders RPL STUDIO branding, 4 action cards, and recent projects section', () => {
    render(<App />);
    expect(screen.getByText('RPL STUDIO')).toBeInTheDocument();
    expect(screen.getByText('IDE Resmi Rakoda Programming Language')).toBeInTheDocument();
    expect(screen.getByText('Buat Project')).toBeInTheDocument();
    expect(screen.getByText('Buka Project')).toBeInTheDocument();
    expect(screen.getByText('Pengelola Runtime')).toBeInTheDocument();
    expect(screen.getByText('Pengaturan')).toBeInTheDocument();
    expect(screen.getByText('PROJECT TERAKHIR')).toBeInTheDocument();
  });

  it('exports a recent project to ZIP and shows exported filename notice', async () => {
    const exportSpy = vi.spyOn(welcomeIpc, 'exportProjectZip').mockResolvedValue({
      outputPath: '/Users/demo/Documents/demo_123.zip',
      fileName: 'demo_123.zip',
      fileCount: 3,
    });

    useWelcomeStore.setState({
      recentProjects: [{ name: 'demo', path: '/demo', lastOpened: Date.now() }],
    });

    render(<App />);
    const exportBtn = screen.getByRole('button', { name: 'Export demo ke ZIP' });
    await act(async () => {
      fireEvent.click(exportBtn);
    });

    await waitFor(() => {
      expect(exportSpy).toHaveBeenCalledWith('/demo');
      expect(screen.getByText('Berhasil diekspor ke: demo_123.zip')).toBeInTheDocument();
    });
  });

  it('restores persisted recent projects after reinstall and handles Android storage permission banner', async () => {
    localStorage.removeItem('rpl_studio_recent_projects');
    let hasAccess = false;
    const requestSpy = vi.fn(() => {
      hasAccess = true;
      window.dispatchEvent(
        new CustomEvent('rpl-android-storage-changed', {
          detail: { granted: true },
        }),
      );
    });

    const win = window as unknown as {
      __RPL_ANDROID_PICKER__?: {
        hasAllFilesAccess?: () => boolean;
        requestAllFilesAccess?: () => void;
      };
    };
    win.__RPL_ANDROID_PICKER__ = {
      hasAllFilesAccess: () => hasAccess,
      requestAllFilesAccess: requestSpy,
    };

    const loadPersistedSpy = vi
      .spyOn(welcomeIpc, 'loadPersistedRecentProjectsIpc')
      .mockResolvedValue([
        {
          name: 'TokoOnline',
          path: '/storage/emulated/0/Documents/RPLProjects/TokoOnline',
          lastOpened: Date.now() - 60_000,
        },
      ]);

    try {
      render(<App />);

      // Banner visible while All Files Access is not granted
      expect(screen.getByText('Simpan Project & Riwayat Permanen')).toBeInTheDocument();

      // Restored project from persistent file appears even though localStorage was empty
      expect(await screen.findByText('TokoOnline')).toBeInTheDocument();
      expect(loadPersistedSpy).toHaveBeenCalled();

      // Clicking Izinkan triggers Android permission request and hides banner once granted
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Izinkan' }));
      });
      expect(requestSpy).toHaveBeenCalled();
      expect(
        screen.queryByText('Simpan Project & Riwayat Permanen'),
      ).not.toBeInTheDocument();
    } finally {
      delete win.__RPL_ANDROID_PICKER__;
    }
  });
});
