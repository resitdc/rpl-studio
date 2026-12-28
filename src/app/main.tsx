import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@shared/styles/global.scss';
import { bootstrapFeatures } from './bootstrap';
import { App } from './App';

bootstrapFeatures();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
