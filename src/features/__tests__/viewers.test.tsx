import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '@/app';
import { useLayoutStore } from '@/components/layouts';
import { eventBus } from '@/core/events';
import * as editorIpc from '@/features/editor/services/editor-ipc';
import { useEditorStore } from '@/features/editor/store/editor-store';
import * as viewersIpc from '@/features/viewers/services/viewers-ipc';

describe('File Viewers Feature (Image, Spreadsheet & PDF)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    useEditorStore.getState().resetAll();
    useLayoutStore.setState({
      activeScreen: 'project',
      projectPath: '/demo',
      projectName: 'demo',
      activeSidebarId: 'explorer.tree',
      activeWorkspaceId: null,
      isSidebarOpen: false,
      isPanelOpen: false,
      isExitConfirmOpen: false,
    });
  });

  it('opens PNG files in ImageViewer with zoom controls without calling text editor IPC', async () => {
    const textReadSpy = vi.spyOn(editorIpc, 'readFileContent');
    vi.spyOn(viewersIpc, 'readViewerBinary').mockResolvedValue({
      path: '/demo/logo.png',
      fileName: 'logo.png',
      mimeType: 'image/png',
      sizeBytes: 2048,
      base64: 'iVBORw0KGgo=',
    });

    render(<App />);

    await act(async () => {
      eventBus.emit('file:openRequested', { path: '/demo/logo.png' });
    });

    expect(await screen.findByAltText('logo.png')).toBeInTheDocument();
    expect(textReadSpy).not.toHaveBeenCalled();
    expect(screen.getByText('100%')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Perbesar gambar' }));
    expect(screen.getByText('125%')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Reset zoom' }));
    expect(screen.getByText('100%')).toBeInTheDocument();
  });

  it('opens XLSX files in SpreadsheetViewer with multi-sheet switching and row filter', async () => {
    vi.spyOn(viewersIpc, 'readViewerSpreadsheet').mockResolvedValue({
      path: '/demo/laporan.xlsx',
      fileName: 'laporan.xlsx',
      sheets: [
        {
          name: 'Penjualan',
          headers: ['Produk', 'Harga'],
          rows: [
            ['Kopi', '15000'],
            ['Teh', '8000'],
          ],
          totalRows: 2,
          truncated: false,
        },
        {
          name: 'Stok',
          headers: ['Item', 'Qty'],
          rows: [['Gula', '40']],
          totalRows: 1,
          truncated: false,
        },
      ],
    });

    render(<App />);

    await act(async () => {
      eventBus.emit('file:openRequested', { path: '/demo/laporan.xlsx' });
    });

    expect(await screen.findByText('Kopi')).toBeInTheDocument();
    expect(screen.getByText('Teh')).toBeInTheDocument();

    // Filter rows
    fireEvent.change(screen.getByLabelText('Filter spreadsheet'), {
      target: { value: 'Kopi' },
    });
    expect(screen.getByText('Kopi')).toBeInTheDocument();
    expect(screen.queryByText('Teh')).not.toBeInTheDocument();

    // Switch sheet tab
    fireEvent.click(screen.getByRole('tab', { name: 'Stok' }));
    expect(screen.getByText('Gula')).toBeInTheDocument();
  });

  it('opens PDF files in lazy PdfViewer and navigates between pages', async () => {
    vi.spyOn(viewersIpc, 'readViewerBinary').mockResolvedValue({
      path: '/demo/modul.pdf',
      fileName: 'modul.pdf',
      mimeType: 'application/pdf',
      sizeBytes: 4096,
      base64: 'JVBERi0xLjQ=',
    });

    render(<App />);

    await act(async () => {
      eventBus.emit('file:openRequested', { path: '/demo/modul.pdf' });
    });

    await waitFor(() => {
      expect(screen.getByText('Halaman 1 dari 3')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Halaman Berikutnya' }));
    expect(screen.getByText('Halaman 2 dari 3')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Halaman Sebelumnya' }));
    expect(screen.getByText('Halaman 1 dari 3')).toBeInTheDocument();
  });

  it('ignores unsupported binary extensions gracefully without opening a tab', async () => {
    const textReadSpy = vi.spyOn(editorIpc, 'readFileContent');
    render(<App />);

    await act(async () => {
      eventBus.emit('file:openRequested', { path: '/demo/archive.zip' });
    });

    expect(textReadSpy).not.toHaveBeenCalled();
    expect(useEditorStore.getState().tabs).toHaveLength(0);
  });
});
