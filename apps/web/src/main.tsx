import { FilehubPage } from './modules/filehub/page';
import { QualityPage, SafetyPage, WorkplacesPage } from './modules/operations/pages';
import { lazy, StrictMode, Suspense, useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Link, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { session } from '@portal/contracts';
import '@fontsource-variable/inter/wght.css';
import './styles.css';
import { ApiError, authContext, orgKey, request } from './shared/api';
import { Boundary, Empty, Result } from './shared/ui';
import { Layout } from './shared/layout';
import { Login } from './shared/login';
import { hrRoutes } from './modules/hr/routes';
import { documentRoutes } from './modules/documents/routes';
import { workspaceRoutes } from './modules/workspace/routes';

const FlowPage = lazy(() => import('./modules/flows/page').then(({FlowPage}) => ({default: FlowPage})));
const client = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 15000,
      retry: (n, error) => n < 1 && !(error instanceof ApiError && error.status < 500),
    },
  },
});
function App() {
  const auth = useQuery({
    queryKey: ['auth'],
    queryFn: async () => {
      async function loadSession() {
        const result = await request('/auth/session', session);
        if (result.user) sessionStorage.setItem(orgKey, String(result.user.organizationId));
        else sessionStorage.removeItem(orgKey);
        return result;
      }
      try {
        return await loadSession();
      } catch (error) {
        if (!(error instanceof ApiError && error.status === 403 && sessionStorage.getItem(orgKey)))
          throw error;
        sessionStorage.removeItem(orgKey);
        return loadSession();
      }
    },
  });
  useEffect(() => {
    const expire = () => {
      client.removeQueries({ queryKey: ['portal'] });
      void client.invalidateQueries({ queryKey: ['auth'] });
    };
    window.addEventListener('session-expired', expire);
    return () => window.removeEventListener('session-expired', expire);
  }, []);
  return (
    <Result query={auth}>
      {({ user, demo }) =>
        user ? (
          <authContext.Provider value={user}>
            <Routes>
              <Route element={<Layout />}>
                {workspaceRoutes}
                <Route path="/filehub/*" element={<FilehubPage />} />
                <Route path="/sistem-tanimlari/is-akislari" element={<Suspense fallback={<p role="status">İş akışları yükleniyor…</p>}><FlowPage /></Suspense>} />
                <Route path="/isyerleri" element={<WorkplacesPage />} />
                <Route path="/isg/:id?" element={<SafetyPage />} />
                <Route path="/kalite/:id?" element={<QualityPage />} />
                {hrRoutes}
                {documentRoutes}
                <Route
                  path="*"
                  element={
                    <Empty title="Sayfa bulunamadı">
                      <Link className="text-link" to="/">
                        Genel bakışa dön
                      </Link>
                    </Empty>
                  }
                />
              </Route>
            </Routes>
          </authContext.Provider>
        ) : (
          <Login demo={demo} />
        )
      }
    </Result>
  );
}
const root = document.getElementById('root');
if (!root) throw new Error('Uygulama kökü bulunamadı.');
createRoot(root).render(
  <StrictMode>
    <Boundary>
      <QueryClientProvider client={client}>
        <BrowserRouter>
          <App />
        </BrowserRouter>
      </QueryClientProvider>
    </Boundary>
  </StrictMode>,
);
