import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '@/app';
import { useLayoutStore } from '@/components/layouts';
import { eventBus } from '@/core/events';
import * as serverIpc from '@/features/browser/services/server-ipc';
import { useBrowserStore } from '@/features/browser/store/browser-store';
import {
  BROWSER_START_URL,
  resolveBrowserUrl,
} from '@/features/browser/utils/url-resolver';

describe('Browser Workspace, Local HTTP Server & 4-Tab DevTools', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    useBrowserStore.setState({
      currentUrl: BROWSER_START_URL,
      addressInput: '',
      history: [BROWSER_START_URL],
      historyIndex: 0,
      reloadNonce: 0,
      isLoading: false,
      deviceMode: 'desktop',
      isLiveReloadEnabled: true,
      workspaceRoot: '/demo-web',
      activeEditorFile: 'index.html',
      detectedProjectType: 'static-html',
      preferredPort: 8000,
      isPortDialogOpen: false,
      serverStatus: {
        isRunning: false,
        kind: null,
        port: null,
        localUrl: null,
        networkUrl: null,
        rootPath: null,
      },
      isServerBusy: false,
      isDevToolsOpen: false,
      activeDevToolsTab: 'elements',
      pageHtml: '',
      consoleLogs: [],
      networkRequests: [],
      networkFilter: 'all',
      selectedNetworkId: null,
      cookies: {},
      localStorageMap: {},
    });
    useLayoutStore.setState({
      activeScreen: 'project',
      projectPath: '/demo-web',
      projectName: 'demo-web',
      activeSidebarId: 'explorer.tree',
      activeWorkspaceId: null,
      hasOpenedBrowser: false,
      isSidebarOpen: false,
      isPanelOpen: false,
      isExitConfirmOpen: false,
    });
  });

  it('resolves smart URLs matching Flutter rules', () => {
    expect(resolveBrowserUrl('')).toBe('rpl://browser');
    expect(resolveBrowserUrl('rpl://browser')).toBe('rpl://browser');
    expect(resolveBrowserUrl('localhost:8000')).toBe('http://localhost:8000');
    expect(resolveBrowserUrl('127.0.0.1:3000/api')).toBe('http://127.0.0.1:3000/api');
    expect(resolveBrowserUrl('rakoda.dev')).toBe('https://rakoda.dev');
    expect(resolveBrowserUrl('belajar rakoda')).toBe(
      'https://www.google.com/search?q=belajar%20rakoda',
    );
  });

  it('renders Start Page, navigates via address bar, and updates DevTools across all 4 tabs without duplicating Pending network rows', () => {
    useLayoutStore.setState({ activeWorkspaceId: 'browser.workspace' });
    render(<App />);

    expect(screen.getByText('RPL Browser')).toBeInTheDocument();

    const urlInput = screen.getByLabelText('Alamat website');
    fireEvent.change(urlInput, { target: { value: 'localhost:8000' } });
    fireEvent.submit(urlInput.closest('form')!);

    expect(useBrowserStore.getState().currentUrl).toBe('http://localhost:8000');
    expect(screen.getByTitle('RPL Browser Viewport')).toBeInTheDocument();

    // Simulate DevTools postMessage events from served page
    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            source: 'rpl-devtools',
            kind: 'snapshot',
            payload: {
              html: '<html><body><h1 id="title">Halo Web</h1></body></html>',
              cookies: { session_id: 'abc123' },
              localStorage: { theme: 'dark' },
            },
          },
        }),
      );
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            source: 'rpl-devtools',
            kind: 'console',
            payload: { level: 'warn', text: '[WARN] Deprecation warning' },
          },
        }),
      );
      // Pending then resolved with SAME id -> must update in place (1 row, not 2!)
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            source: 'rpl-devtools',
            kind: 'network',
            payload: {
              id: 'net-1',
              url: 'http://localhost:8000/api/users',
              method: 'GET',
              status: 'Pending',
              statusCode: 0,
              contentType: 'fetch',
              payload: '',
              response: '',
              requestHeaders: {},
              responseHeaders: {},
              durationMs: 0,
              resourceType: 'fetch',
            },
          },
        }),
      );
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            source: 'rpl-devtools',
            kind: 'network',
            payload: {
              id: 'net-1',
              url: 'http://localhost:8000/api/users',
              method: 'GET',
              status: '200 OK',
              statusCode: 200,
              contentType: 'application/json',
              payload: '',
              response: '{"ok":true}',
              requestHeaders: {},
              responseHeaders: { 'content-type': 'application/json' },
              durationMs: 14,
              resourceType: 'fetch',
            },
          },
        }),
      );
    });

    // Elements tab
    fireEvent.click(screen.getByRole('tab', { name: 'Elements' }));
    expect(screen.getByText('title')).toBeInTheDocument();

    // Console tab
    fireEvent.click(screen.getByRole('tab', { name: 'Console' }));
    expect(screen.getByText('[WARN] Deprecation warning')).toBeInTheDocument();

    // Network tab: exactly 1 row (no duplicate Pending!)
    fireEvent.click(screen.getByRole('tab', { name: 'Network' }));
    expect(useBrowserStore.getState().networkRequests).toHaveLength(1);
    fireEvent.click(screen.getByText('users'));
    expect(screen.getAllByText('application/json').length).toBeGreaterThanOrEqual(1);
    fireEvent.click(screen.getByRole('button', { name: 'Response' }));
    expect(screen.getByText('{"ok":true}')).toBeInTheDocument();

    // Application tab
    fireEvent.click(screen.getByRole('tab', { name: 'Application' }));
    expect(screen.getByText('session_id')).toBeInTheDocument();
    expect(screen.getByText('abc123')).toBeInTheDocument();
    expect(screen.getByText('theme')).toBeInTheDocument();
  });

  it('configures server port, starts Local Web Server, prints URLs to terminal, and opens Browser workspace', async () => {
    const startSpy = vi.spyOn(serverIpc, 'startStaticServer').mockResolvedValue({
      isRunning: true,
      kind: 'static',
      port: 8085,
      localUrl: 'http://localhost:8085',
      networkUrl: 'http://192.168.1.5:8085',
      rootPath: '/demo-web',
    });
    const termSpy = vi.fn();
    const offTerm = eventBus.on('terminal:write', termSpy);

    render(<App />);

    // Change port to 8085
    fireEvent.click(screen.getByRole('button', { name: 'Atur Port Server' }));
    const portInput = screen.getByLabelText(/Port Local Web Server/i);
    fireEvent.change(portInput, { target: { value: '8085' } });
    fireEvent.click(screen.getByRole('button', { name: 'Simpan Port' }));
    expect(useBrowserStore.getState().preferredPort).toBe(8085);

    // Start local server
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Jalankan Web Server' }));
    });

    await waitFor(() => {
      expect(startSpy).toHaveBeenCalledWith('/demo-web', 8085);
      expect(termSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          text: expect.stringContaining('http://localhost:8085'),
        }),
      );
      expect(useLayoutStore.getState().activeWorkspaceId).toBe('browser.workspace');
      expect(useBrowserStore.getState().currentUrl).toBe('http://localhost:8085/index.html');
    });

    offTerm();
  });

  it('auto-reloads local preview on file:saved, toggles device viewport, and opens native window for external sites', async () => {
    const nativeWinSpy = vi
      .spyOn(serverIpc, 'openNativeBrowserWindow')
      .mockResolvedValue(undefined);

    useLayoutStore.setState({ activeWorkspaceId: 'browser.workspace' });
    useBrowserStore.setState({
      currentUrl: 'http://127.0.0.1:8000',
      addressInput: 'http://127.0.0.1:8000',
      serverStatus: {
        isRunning: true,
        kind: 'static',
        port: 8000,
        localUrl: 'http://127.0.0.1:8000',
        networkUrl: 'http://192.168.1.5:8000',
        rootPath: '/demo-web',
      },
      isLiveReloadEnabled: true,
    });

    render(<App />);

    // Live reload triggers on file:saved
    const nonceBefore = useBrowserStore.getState().reloadNonce;
    act(() => {
      eventBus.emit('file:saved', { path: '/demo-web/index.html' });
    });
    expect(useBrowserStore.getState().reloadNonce).toBe(nonceBefore + 1);

    // Turning off Live Reload stops auto-reload
    fireEvent.click(screen.getByRole('button', { name: 'Toggle Live Reload' }));
    act(() => {
      eventBus.emit('file:saved', { path: '/demo-web/index.html' });
    });
    expect(useBrowserStore.getState().reloadNonce).toBe(nonceBefore + 1);

    // Responsive device viewport switching
    fireEvent.click(screen.getByRole('button', { name: 'Tampilan Mobile' }));
    expect(useBrowserStore.getState().deviceMode).toBe('mobile');
    fireEvent.click(screen.getByRole('button', { name: 'Tampilan Tablet' }));
    expect(useBrowserStore.getState().deviceMode).toBe('tablet');

    // External URL displays X-Frame-Options hint and opens Native Browser Window
    act(() => {
      useBrowserStore.getState().navigate('https://rakoda.dev');
    });
    expect(screen.getByRole('button', { name: 'Jendela Native' })).toBeInTheDocument();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Jendela Native' }));
    });
    expect(nativeWinSpy).toHaveBeenCalledWith('https://rakoda.dev');
  });

  it('syncs native URL updates from embedded child webview without duplicating history', () => {
    useBrowserStore.getState().navigate('https://www.google.com/search?q=rtdr');
    useBrowserStore.getState().syncNativeUrl('https://resitdc.id/');
    expect(useBrowserStore.getState().currentUrl).toBe('https://resitdc.id/');
    expect(useBrowserStore.getState().addressInput).toBe('https://resitdc.id/');
    expect(useBrowserStore.getState().history).toContain('https://resitdc.id/');
  });

  it('keeps the Browser iframe mounted (no blank reload) when switching Browser -> Code -> Browser', () => {
    useLayoutStore.setState({
      activeWorkspaceId: 'browser.workspace',
      hasOpenedBrowser: true,
    });
    useBrowserStore.setState({
      currentUrl: 'http://127.0.0.1:8000',
      addressInput: 'http://127.0.0.1:8000',
    });

    render(<App />);

    const initialIframe = screen.getByTitle('RPL Browser Viewport');
    expect(initialIframe).toBeInTheDocument();

    // Switch back to Code Editor
    act(() => {
      useLayoutStore.getState().setActiveSidebar('explorer.tree');
    });
    expect(useLayoutStore.getState().activeWorkspaceId).toBeNull();

    // Switch back to Browser -> MUST be the exact same iframe DOM element (zero reload/blank)
    act(() => {
      useLayoutStore.getState().setActiveWorkspace('browser.workspace');
    });
    const returnedIframe = screen.getByTitle('RPL Browser Viewport');
    expect(returnedIframe).toBe(initialIframe);
  });
});
