import { Route, Routes } from 'react-router';
import { AuthProvider, RequireAuth } from './auth';
import { CaseDetail } from './pages/admin/CaseDetail';
import { Cases, RequireStaff } from './pages/admin/Cases';
import { AcceptInvite } from './pages/family/AcceptInvite';
import { Claim } from './pages/family/Claim';
import { Dashboard } from './pages/family/Dashboard';
import { Manage } from './pages/family/Manage';
import { NewMemorial } from './pages/family/NewMemorial';
import { Preview } from './pages/family/Preview';
import { Home } from './pages/Home';
import { LifePage } from './pages/LifePage';
import { NotFound } from './pages/NotFound';
import { ForgotPassword, ResetPassword } from './pages/PasswordReset';
import { QrRedirect } from './pages/QrRedirect';
import { SignIn } from './pages/SignIn';

// Every page on the site.
//
// Visitors (no account needed):
//   /                          home and search
//   /m/:slug                   a life page, e.g. /m/maria-lopez-1948
//   /q/:code                   where the QR code on the headstone leads
//
// Families:
//   /signin, /signup           sign in or create an account
//   /family                    your memorials
//   /family/new                create a memorial
//   /family/m/:id              edit a memorial
//   /family/m/:id/preview      see it the way visitors will
//   /invite/:token             accept an invitation
//   /family/claim/:slug        a relative asks to help look after a memorial
//
// Site support (the admin):
//   /admin                     the queue of support cases
//   /admin/cases/:caseId       one case
export function App() {
  return (
    <AuthProvider>
      <Routes>
        <Route path="/" element={<Home />} />
        <Route path="/m/:slug" element={<LifePage />} />
        <Route path="/q/:code" element={<QrRedirect />} />

        <Route path="/signin" element={<SignIn mode="signin" />} />
        <Route path="/signup" element={<SignIn mode="signup" />} />
        <Route path="/forgot-password" element={<ForgotPassword />} />
        <Route path="/reset-password/:token" element={<ResetPassword />} />
        <Route path="/invite/:token" element={<AcceptInvite />} />
        <Route path="/family" element={<RequireAuth><Dashboard /></RequireAuth>} />
        <Route path="/family/new" element={<RequireAuth><NewMemorial /></RequireAuth>} />
        <Route path="/family/m/:id" element={<RequireAuth><Manage /></RequireAuth>} />
        <Route path="/family/m/:id/preview" element={<RequireAuth><Preview /></RequireAuth>} />
        <Route path="/family/claim/:slug" element={<RequireAuth><Claim /></RequireAuth>} />

        <Route path="/admin" element={<RequireStaff><Cases /></RequireStaff>} />
        <Route path="/admin/cases/:caseId" element={<RequireStaff><CaseDetail /></RequireStaff>} />

        <Route path="*" element={<NotFound />} />
      </Routes>
    </AuthProvider>
  );
}