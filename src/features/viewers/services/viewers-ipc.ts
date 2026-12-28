import { invokeCommand } from '@/core/ipc';
import type {
  ViewerBinaryResponse,
  ViewerSpreadsheetResponse,
} from '../types/viewers.types';

export function readViewerBinary(path: string): Promise<ViewerBinaryResponse> {
  return invokeCommand<ViewerBinaryResponse, { request: { path: string } }>(
    'viewer_read_binary',
    { request: { path } },
  );
}

export function readViewerSpreadsheet(
  path: string,
): Promise<ViewerSpreadsheetResponse> {
  return invokeCommand<ViewerSpreadsheetResponse, { request: { path: string } }>(
    'viewer_read_spreadsheet',
    { request: { path } },
  );
}
