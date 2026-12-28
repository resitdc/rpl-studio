import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '@/app';
import { useLayoutStore } from '@/components/layouts';
import * as httpIpc from '@/features/http/services/http-ipc';
import { useHttpStore } from '@/features/http/store/http-store';
import {
  createKvRow,
  extractPathVariableNames,
  formatResponseSize,
  substitutePathVariables,
} from '@/features/http/utils/url-params';

describe('HTTP Client Workspace (Postman-like)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    useHttpStore.setState({
      method: 'GET',
      url: 'https://jsonplaceholder.typicode.com/todos/1',
      activeRequestTab: 'params',
      activeResponseTab: 'body',
      queryParams: [],
      pathVariables: {},
      headers: [createKvRow('Accept', 'application/json', true)],
      bodyType: 'none',
      jsonBody: '{\n  \n}',
      formFields: [createKvRow('', '', true)],
      isSending: false,
      response: null,
      errorMessage: null,
      toastMessage: null,
    });
    useLayoutStore.setState({
      activeScreen: 'project',
      projectPath: '/demo-api',
      projectName: 'demo-api',
      activeSidebarId: 'explorer.tree',
      activeWorkspaceId: 'http.workspace',
      isSidebarOpen: false,
      isPanelOpen: false,
      isExitConfirmOpen: false,
    });
  });

  it('extracts pathname :param variables without mistaking port numbers like :8080', () => {
    const url = 'http://127.0.0.1:8080/users/:id/posts/:slug?page=1';
    expect(extractPathVariableNames(url)).toEqual(['id', 'slug']);

    const resolved = substitutePathVariables(url, {
      id: '42',
      slug: 'hello world',
    });
    expect(resolved).toBe('http://127.0.0.1:8080/users/42/posts/hello%20world?page=1');

    expect(formatResponseSize(512)).toBe('512 B');
    expect(formatResponseSize(2048)).toBe('2.0 KB');
  });

  it('keeps URL query string and Query Params table synced two-way and extracts path variables in UI', () => {
    render(<App />);

    const urlInput = screen.getByLabelText('URL Request');
    fireEvent.change(urlInput, {
      target: { value: 'http://127.0.0.1:8080/users/:id?page=2&sort=asc' },
    });

    // Query params parsed from URL
    expect(useHttpStore.getState().queryParams).toHaveLength(2);
    expect(useHttpStore.getState().queryParams[0]?.key).toBe('page');
    expect(useHttpStore.getState().queryParams[0]?.value).toBe('2');

    // Path variable `:id` shown, `:8080` ignored
    expect(screen.getByText(':id')).toBeInTheDocument();
    expect(screen.queryByText(':8080')).not.toBeInTheDocument();

    // Unchecking `page` param updates URL immediately
    const pageCheckbox = screen.getByLabelText('Aktifkan page');
    fireEvent.click(pageCheckbox);
    expect(useHttpStore.getState().url).toBe('http://127.0.0.1:8080/users/:id?sort=asc');

    // Adding a new param and typing updates URL
    fireEvent.click(screen.getByRole('button', { name: /Tambah Query Param/i }));
    const keyInputs = screen.getAllByPlaceholderText('Key');
    const valInputs = screen.getAllByPlaceholderText('Value');
    fireEvent.change(keyInputs[keyInputs.length - 1]!, { target: { value: 'limit' } });
    fireEvent.change(valInputs[valInputs.length - 1]!, { target: { value: '10' } });
    expect(useHttpStore.getState().url).toBe(
      'http://127.0.0.1:8080/users/:id?sort=asc&limit=10',
    );
  });

  it('auto-adds Content-Type header when switching Body to JSON and displays None empty hint', () => {
    render(<App />);

    fireEvent.click(
      within(screen.getByLabelText('Request Panel')).getByRole('tab', { name: 'Body' }),
    );
    expect(screen.getByText('Request ini gapunya body')).toBeInTheDocument();

    fireEvent.click(screen.getByLabelText('JSON'));
    expect(screen.getByLabelText('JSON Body')).toBeInTheDocument();

    const headers = useHttpStore.getState().headers;
    expect(
      headers.some(
        (h) =>
          h.key.toLowerCase() === 'content-type' && h.value === 'application/json',
      ),
    ).toBe(true);

    // Switch back to None
    fireEvent.click(screen.getByLabelText('None'));
    expect(screen.getByText('Request ini gapunya body')).toBeInTheDocument();
  });

  it('sends HTTP request with substituted path variables, displays highlighted JSON response, headers tab, and copies response', async () => {
    const sendSpy = vi.spyOn(httpIpc, 'sendHttpRequestIpc').mockResolvedValue({
      statusCode: 200,
      statusText: 'OK',
      durationMs: 48,
      sizeBytes: 42,
      headers: {
        'content-type': 'application/json; charset=utf-8',
        'x-powered-by': 'rpl-studio',
      },
      body: '{\n  "id": 7,\n  "title": "Belajar HTTP",\n  "ok": true\n}',
      isJson: true,
    });

    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });

    render(<App />);

    // Set POST method + URL with port & path variable
    fireEvent.change(screen.getByLabelText('HTTP Method'), {
      target: { value: 'POST' },
    });
    fireEvent.change(screen.getByLabelText('URL Request'), {
      target: { value: 'http://127.0.0.1:8080/items/:itemId' },
    });
    fireEvent.change(screen.getByLabelText('Path variable itemId'), {
      target: { value: '7' },
    });

    // Set JSON body
    fireEvent.click(
      within(screen.getByLabelText('Request Panel')).getByRole('tab', { name: 'Body' }),
    );
    fireEvent.click(screen.getByLabelText('JSON'));
    fireEvent.change(screen.getByLabelText('JSON Body'), {
      target: { value: '{"name":"buku"}' },
    });

    // Click Kirim
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Kirim/i }));
    });

    await waitFor(() => {
      expect(sendSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          method: 'POST',
          url: 'http://127.0.0.1:8080/items/7',
          bodyType: 'json',
          rawBody: '{"name":"buku"}',
        }),
      );
      expect(screen.getByText('Status: 200')).toBeInTheDocument();
      expect(screen.getByText('Time: 48 ms')).toBeInTheDocument();
      expect(screen.getByText('Size: 42 B')).toBeInTheDocument();
      expect(screen.getByText('"Belajar HTTP"')).toBeInTheDocument();
    });

    // Copy response
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Salin Response' }));
    });
    expect(writeText).toHaveBeenCalledWith(
      '{\n  "id": 7,\n  "title": "Belajar HTTP",\n  "ok": true\n}',
    );
    expect(screen.getByText('Response disalin ke clipboard')).toBeInTheDocument();

    // Switch to response Headers tab
    fireEvent.click(
      within(screen.getByLabelText('Response Panel')).getByRole('tab', {
        name: 'Headers',
      }),
    );
    expect(screen.getByText('x-powered-by')).toBeInTheDocument();
    expect(screen.getByText('rpl-studio')).toBeInTheDocument();
  });
});
