import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import '@fontsource-variable/inter';
import './index.css';
import { session, type SessionUser } from '@/lib/api';
import { hosted } from '@/lib/deployment';
import Layout from '@/components/Layout';
import Login from '@/pages/Login';
import { StudentDashboard, EnrollmentPage, GradesPage, ScholarshipsPage, AppointmentsPage, GymPage, NotificationsPage, SessionsPage } from '@/pages/Student';
import { TeacherPage, EnrollmentStatusPage, StudentsAdminPage, SectionsAdminPage, PromotionAdminPage, ScholarshipReviewPage, WelfareAgendaPage } from '@/pages/Staff';
import AccountsPage from '@/pages/Accounts';
import ImplementationPage from '@/pages/Implementation';
import { ArchitecturePage, MigrationPage, StressLabPage, MonitoringPage, FaultsPage, EventsPage, SecurityPage } from '@/pages/Infra';
import { GuidedMigrationPage, EnrollmentLabPage, LabResultsPage } from '@/pages/GuidedInfrastructure';

function pagesFor(role: SessionUser['role'] | undefined) {
  if (role === 'student') {
    return (
      <>
        <Route index element={<StudentDashboard />} />
        <Route path="matricula" element={<EnrollmentPage />} />
        <Route path="notas" element={<GradesPage />} />
        <Route path="becas" element={<ScholarshipsPage />} />
        <Route path="citas" element={<AppointmentsPage />} />
        <Route path="gimnasio" element={<GymPage />} />
        <Route path="notificaciones" element={<NotificationsPage />} />
        <Route path="sesiones" element={<SessionsPage />} />
      </>
    );
  }
  if (role === 'teacher') return <Route index element={<TeacherPage />} />;
  if (role === 'academic_admin') {
    return (
      <>
        <Route index element={<EnrollmentStatusPage />} />
        <Route path="estudiantes" element={<StudentsAdminPage />} />
        {hosted && <Route path="cuentas" element={<AccountsPage />} />}
        <Route path="paralelos" element={<SectionsAdminPage />} />
        <Route path="promocion" element={<PromotionAdminPage />} />
        <Route path="becas-revision" element={<ScholarshipReviewPage />} />
      </>
    );
  }
  if (role === 'welfare_staff') {
    return (
      <>
        <Route index element={<WelfareAgendaPage />} />
        <Route path="becas-revision" element={<ScholarshipReviewPage />} />
      </>
    );
  }
  if (role !== 'infra_admin') return null;
  return (
    <>
      <Route index element={hosted ? <ArchitecturePage /> : <GuidedMigrationPage />} />
      <Route path="migracion" element={hosted ? <Navigate to="/" replace /> : <MigrationPage />} />
      {!hosted && (
        <>
          <Route path="stress-lab" element={<StressLabPage />} />
          <Route path="comparacion" element={<Navigate to="/resultados" replace />} />
          <Route path="pruebas-matricula" element={<EnrollmentLabPage />} />
          <Route path="resultados" element={<LabResultsPage />} />
          <Route path="arquitectura" element={<ArchitecturePage />} />
          <Route path="monitoreo" element={<MonitoringPage />} />
          <Route path="fallos" element={<FaultsPage />} />
        </>
      )}
      <Route path="implementacion" element={<ImplementationPage />} />
      <Route path="eventos" element={<EventsPage />} />
      <Route path="seguridad" element={<SecurityPage />} />
    </>
  );
}

function PortalRoutes() {
  const location = useLocation();
  const authenticatedPages = session.token ? pagesFor(session.user?.role) : null;

  return (
    <Routes location={location}>
      <Route path="/login" element={<Login />} />
      {authenticatedPages ? (
        <Route path="/" element={<Layout />}>
          {authenticatedPages}
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      ) : (
        <Route path="*" element={<Navigate to="/login" replace />} />
      )}
    </Routes>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <PortalRoutes />
    </BrowserRouter>
  </StrictMode>,
);
