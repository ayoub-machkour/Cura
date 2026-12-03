import './styles.css';
import './lib/zod-locale';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { RouterProvider } from 'react-router';
import { installNewVersionRecovery } from './app/new-version';
import { createRouter } from './app/router';
import { ApiProvider } from './lib/api/provider';

installNewVersionRecovery();
const router = createRouter();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ApiProvider>
      <RouterProvider router={router} />
    </ApiProvider>
  </StrictMode>,
);
