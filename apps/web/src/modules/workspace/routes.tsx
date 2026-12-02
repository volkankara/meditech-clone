import { Route } from 'react-router-dom';
import { ApprovalsPage, OverviewPage } from './pages';

export const workspaceRoutes = (
  <>
    <Route index element={<OverviewPage />} />
    <Route path="onaylar" element={<ApprovalsPage />} />
  </>
);
