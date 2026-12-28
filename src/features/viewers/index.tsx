import type { FeatureModule } from '@/core/registry';
import { ImageViewer } from './components/ImageViewer';
import { PdfViewer } from './components/PdfViewer';
import { SpreadsheetViewer } from './components/SpreadsheetViewer';

export const viewersFeature: FeatureModule = {
  id: 'viewers',
  name: 'File Viewers (Image, PDF, Spreadsheet)',
  fileViewers: [
    {
      id: 'viewers.image',
      extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'ico', 'svg'],
      label: 'Image',
      order: 10,
      component: ImageViewer,
    },
    {
      id: 'viewers.pdf',
      extensions: ['pdf'],
      label: 'PDF',
      order: 20,
      component: PdfViewer,
    },
    {
      id: 'viewers.spreadsheet',
      extensions: ['csv', 'xls', 'xlsx', 'ods'],
      label: 'Spreadsheet',
      order: 30,
      component: SpreadsheetViewer,
    },
  ],
};
