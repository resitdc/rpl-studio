import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '@/app';
import { useLayoutStore } from '@/components/layouts';
import { eventBus } from '@/core/events';
import * as serverIpc from '@/features/browser/services/server-ipc';
import { useBrowserStore } from '@/features/browser/store/browser-store';
import * as editorIpc from '@/features/editor/services/editor-ipc';
import { useEditorStore } from '@/features/editor/store/editor-store';
import * as runtimeIpc from '@/features/runtime/services/runtime-ipc';
import { useRuntimeStore } from '@/features/runtime/store/runtime-store';
import * as viewersIpc from '@/features/viewers/services/viewers-ipc';

describe('Runtime Manager, Code Executor & Auto-Detect Image Popup', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    useEditorStore.getState().resetAll();
    useRuntimeStore.setState({
      isManagerOpen: false,
      manifest: null,
      isLoadingManifest: false,
      manifestError: null,
      progressById: {},
      pendingDeleteEntry: null,
      activeFilePath: null,
      activeFileName: null,
      serverIsRunning: false,
      serverPort: null,
      detectedWebProjectType: 'none',
      isRunningCode: false,
      versionPicker: null,
      generatedImage: null,
    });
    useLayoutStore.setState({
      activeScreen: 'welcome',
      projectPath: null,
      projectName: null,
      activeSidebarId: 'explorer.tree',
      activeWorkspaceId: null,
      isSidebarOpen: false,
      isPanelOpen: false,
      isExitConfirmOpen: false,
    });
  });

  it('opens Runtime Manager from Welcome, downloads a runtime, and deletes it with confirmation', async () => {
    vi.spyOn(runtimeIpc, 'fetchRuntimeManifest').mockResolvedValue({
      systemInfo: {
        os: 'macos',
        arch: 'arm64',
        distributionMode: 'desktop',
        allowExternalDownloads: true,
      },
      builtInRuntimes: [
        {
          id: 'rakoda@6.0.0',
          name: 'RAKODA',
          version: '6.0.0',
          description: 'Engine native Rakoda',
          languageKey: 'rpl',
        },
      ],
      entries: [
        {
          id: 'php@8.4.0',
          runtimeKey: 'php',
          version: '8.4.0',
          isLatest: true,
          isCompatible: true,
          isInstalled: false,
          installPath: null,
          target: {
            url: 'https://example.com/php-8.4.0.tar.gz',
            sha256: 'abc123',
            size: 10 * 1024 * 1024,
          },
        },
      ],
    });
    const dlSpy = vi
      .spyOn(runtimeIpc, 'downloadRuntimePackage')
      .mockResolvedValue('/app/runtimes/php-8.4.0');
    const delSpy = vi
      .spyOn(runtimeIpc, 'deleteRuntimePackage')
      .mockResolvedValue(undefined);

    render(<App />);

    await act(async () => {
      fireEvent.click(screen.getByText('Pengelola Runtime'));
    });

    expect(await screen.findByText('PHP')).toBeInTheDocument();
    expect(screen.getByText('v8.4.0')).toBeInTheDocument();

    // Download PHP 8.4.0
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Unduh' }));
    });
    expect(dlSpy).toHaveBeenCalledWith({
      runtimeKey: 'php',
      version: '8.4.0',
      url: 'https://example.com/php-8.4.0.tar.gz',
      sha256: 'abc123',
    });

    // Delete with confirmation modal
    fireEvent.click(screen.getByRole('button', { name: 'Hapus PHP v8.4.0' }));
    expect(screen.getByText('Hapus Runtime?')).toBeInTheDocument();

    const confirmBtn = screen.getAllByRole('button', { name: 'Hapus' }).at(-1);
    expect(confirmBtn).toBeDefined();
    await act(async () => {
      fireEvent.click(confirmBtn!);
    });
    expect(delSpy).toHaveBeenCalledWith({ runtimeKey: 'php', version: '8.4.0' });
  });

  it('displays Google Play Store built-in mode notice when external downloads are disabled', async () => {
    vi.spyOn(runtimeIpc, 'fetchRuntimeManifest').mockResolvedValue({
      systemInfo: {
        os: 'android',
        arch: 'arm64',
        distributionMode: 'playstore',
        allowExternalDownloads: false,
      },
      builtInRuntimes: [
        {
          id: 'rakoda@6.0.0',
          name: 'RAKODA',
          version: '6.0.0',
          description: 'Engine native Rakoda',
          languageKey: 'rpl',
        },
      ],
      entries: [],
    });

    render(<App />);
    await act(async () => {
      fireEvent.click(screen.getByText('Pengelola Runtime'));
    });

    expect(await screen.findByText('Mode Google Play Store Aktif')).toBeInTheDocument();
    expect(screen.getByText('RAKODA')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Unduh' })).not.toBeInTheDocument();
  });

  it('runs active Rakoda file from TitleBar, writes to terminal, and shows Output Gambar popup', async () => {
    useLayoutStore.getState().enterProject('/demo');

    vi.spyOn(editorIpc, 'readFileContent').mockResolvedValue({
      path: '/demo/plot.rpl',
      fileName: 'plot.rpl',
      content: 'tampilkan "Grafik selesai"',
      sizeBytes: 26,
    });
    vi.spyOn(runtimeIpc, 'executeCodeWithRuntime').mockResolvedValue({
      output: 'Grafik selesai\n',
      exitCode: 0,
      durationMs: 12,
      timedOut: false,
      generatedImage: {
        path: '/demo/output.png',
        fileName: 'output.png',
        dataUrl: 'data:image/png;base64,iVBORw0KGgo=',
      },
    });

    const termWriteSpy = vi.fn();
    const openFileSpy = vi.fn();
    const offTerm = eventBus.on('terminal:write', termWriteSpy);
    const offOpen = eventBus.on('file:openRequested', openFileSpy);

    render(<App />);

    await act(async () => {
      await useEditorStore.getState().openFile('/demo/plot.rpl');
    });

    const runBtn = await screen.findByRole('button', { name: 'Jalankan Kode' });
    await act(async () => {
      fireEvent.click(runBtn);
    });

    await waitFor(() => {
      expect(termWriteSpy).toHaveBeenCalledWith(
        expect.objectContaining({ text: '\r\n>_ run plot.rpl\r\n', openPanel: true }),
      );
      expect(screen.getByText('Output Gambar')).toBeInTheDocument();
      expect(screen.getByText('output.png')).toBeInTheDocument();
    });

    vi.spyOn(viewersIpc, 'readViewerBinary').mockResolvedValue({
      path: '/demo/output.png',
      fileName: 'output.png',
      mimeType: 'image/png',
      sizeBytes: 128,
      base64: 'iVBORw0KGgo=',
    });

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Buka di Tab' }));
    });
    expect(openFileSpy).toHaveBeenCalledWith({ path: '/demo/output.png' });

    offTerm();
    offOpen();
  });

  it('prompts version picker when multiple runtimes are installed for a language', async () => {
    useLayoutStore.getState().enterProject('/demo');

    vi.spyOn(editorIpc, 'readFileContent').mockResolvedValue({
      path: '/demo/index.php',
      fileName: 'index.php',
      content: '<?php echo "ok";',
      sizeBytes: 16,
    });
    vi.spyOn(runtimeIpc, 'listInstalledRuntimesForLanguage').mockResolvedValue({
      language: 'php',
      options: [
        { label: 'PHP v8.4.0 (RPL Studio)', exePath: '/runtimes/php-8.4.0/bin/php', source: 'managed' },
        { label: 'PHP (Sistem)', exePath: '/usr/bin/php', source: 'system' },
      ],
    });
    const execSpy = vi.spyOn(runtimeIpc, 'executeCodeWithRuntime').mockResolvedValue({
      output: 'ok\n',
      exitCode: 0,
      durationMs: 25,
      timedOut: false,
      generatedImage: null,
    });

    render(<App />);

    await act(async () => {
      await useEditorStore.getState().openFile('/demo/index.php');
    });

    await act(async () => {
      fireEvent.click(await screen.findByRole('button', { name: 'Jalankan Kode' }));
    });

    expect(await screen.findByText('Pilih Versi PHP')).toBeInTheDocument();
    await act(async () => {
      fireEvent.click(screen.getByText('PHP v8.4.0 (RPL Studio)'));
    });

    await waitFor(() => {
      expect(execSpy).toHaveBeenCalledWith({
        filePath: '/demo/index.php',
        content: '<?php echo "ok";',
        exePath: '/runtimes/php-8.4.0/bin/php',
      });
    });
  });

  it('starts Local HTTP Server and opens Browser on the exact HTML file when pressing Play on .html (matching Flutter)', async () => {
    useLayoutStore.getState().enterProject('/demo-html');
    useBrowserStore.setState({
      workspaceRoot: '/demo-html',
      detectedProjectType: 'static-html',
      preferredPort: 8080,
      serverStatus: {
        isRunning: false,
        kind: null,
        port: null,
        localUrl: null,
        networkUrl: null,
        rootPath: null,
      },
    });

    vi.spyOn(editorIpc, 'readFileContent').mockResolvedValue({
      path: '/demo-html/pages/about.html',
      fileName: 'about.html',
      content: '<h1>Halo HTML</h1>',
      sizeBytes: 18,
    });
    const staticServerSpy = vi
      .spyOn(serverIpc, 'startStaticServer')
      .mockResolvedValue({
        isRunning: true,
        kind: 'static',
        port: 8080,
        localUrl: 'http://127.0.0.1:8080',
        networkUrl: 'http://192.168.1.5:8080',
        rootPath: '/demo-html',
      });
    const execSpy = vi.spyOn(runtimeIpc, 'executeCodeWithRuntime');

    render(<App />);

    await act(async () => {
      await useEditorStore.getState().openFile('/demo-html/pages/about.html');
    });

    const playBtn = await screen.findByRole('button', { name: 'Jalankan Kode' });
    await act(async () => {
      fireEvent.click(playBtn);
    });

    await waitFor(() => {
      expect(staticServerSpy).toHaveBeenCalledWith('/demo-html', 8080);
      expect(execSpy).not.toHaveBeenCalled();
      expect(useLayoutStore.getState().activeWorkspaceId).toBe('browser.workspace');
      expect(useBrowserStore.getState().currentUrl).toBe(
        'http://127.0.0.1:8080/pages/about.html',
      );
    });
  });
});
