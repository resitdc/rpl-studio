export interface ViewerBinaryResponse {
  path: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  base64: string;
}

export interface SpreadsheetSheet {
  name: string;
  headers: string[];
  rows: string[][];
  totalRows: number;
  truncated: boolean;
}

export interface ViewerSpreadsheetResponse {
  path: string;
  fileName: string;
  sheets: SpreadsheetSheet[];
}
