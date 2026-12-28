import { invokeCommand } from '@/core/ipc';
import type {
  ReplaceWorkspaceResponse,
  SearchWorkspaceResponse,
} from '../types/search.types';

export function searchInWorkspace(
  rootPath: string,
  query: string,
): Promise<SearchWorkspaceResponse> {
  return invokeCommand<
    SearchWorkspaceResponse,
    { request: { rootPath: string; query: string } }
  >('search_workspace', {
    request: { rootPath, query },
  });
}

export function replaceInWorkspace(
  rootPath: string,
  query: string,
  replacement: string,
): Promise<ReplaceWorkspaceResponse> {
  return invokeCommand<
    ReplaceWorkspaceResponse,
    { request: { rootPath: string; query: string; replacement: string } }
  >('search_replace_all', {
    request: { rootPath, query, replacement },
  });
}
