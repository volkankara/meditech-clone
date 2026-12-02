import { Route } from 'react-router-dom';
import { managesHr } from '@portal/contracts';
import { RoleView } from '../../shared/role-view';
import { AttendancePage } from './attendance';
import { AssignmentsPage, BlacklistPage, SgkPage } from './registers';
import {
  EmployeePage,
  EmployeesPage,
  LeavePage,
  LeavesPage,
  OnboardingPage,
  OrganizationPage,
} from './pages';

export const hrRoutes = (
  <>
    <Route
      path="kara-liste"
      element={
        <RoleView allow={managesHr}>
          <BlacklistPage />
        </RoleView>
      }
    />
    <Route path="gorevlendirmeler" element={<AssignmentsPage />} />
    <Route
      path="sgk-sorgula"
      element={
        <RoleView allow={managesHr}>
          <SgkPage />
        </RoleView>
      }
    />
    <Route path="puantaj" element={<AttendancePage />} />
    <Route path="personel" element={<EmployeesPage />} />
    <Route path="personel/:id" element={<EmployeePage />} />
    <Route path="izinler" element={<LeavesPage />} />
    <Route path="izinler/:id" element={<LeavePage />} />
    <Route path="ise-giris" element={<OnboardingPage />} />
    <Route path="organizasyon" element={<OrganizationPage />} />
  </>
);
