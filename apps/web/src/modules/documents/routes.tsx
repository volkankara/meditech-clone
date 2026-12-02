import { Route } from 'react-router-dom';
import { managesDocs } from '@portal/contracts';
import { RoleView } from '../../shared/role-view';
import { DeliveriesPage } from './deliveries';
import { OnlinePage } from './online';
import { DigitalSignaturePage, SignedPage } from './signatures';
import { DocumentPage, DocumentsPage } from './pages';

export const documentRoutes = (
  <>
    <Route path="dokumanlar" element={<DocumentsPage />} />
    <Route path="dokumanlar/cevrimici-arsiv" element={<OnlinePage />} />
    <Route path="dokumanlar/dijital-arsiv" element={<DocumentsPage archived />} />
    <Route path="dokumanlar/dijital-arsiv/:id" element={<DocumentPage archived />} />
    <Route path="dokumanlar/e-imzali" element={<SignedPage />} />
    <Route
      path="dokumanlar/dijital-imza"
      element={
        <RoleView allow={managesDocs}>
          <DigitalSignaturePage />
        </RoleView>
      }
    />
    <Route path="dokumanlar/teslim-edilen" element={<DeliveriesPage />} />
    <Route path="dokumanlar/:id" element={<DocumentPage />} />
  </>
);
