import { Route, Routes } from 'react-router';
import { AuthProvider, RequireAuth } from './auth';
import { CaseDetail } from './pages/admin/CaseDetail';
import { Cases, RequireStaff } from './pages/admin/Cases';
import { AcceptInvite } from './pages/family/AcceptInvite';
import { Claim } from './pages/family/Claim';
import { Secure } from './pages/family/Secure';
import { Welcome } from './pages/family/Welcome';
import { Dashboard } from './pages/family/Dashboard';
import { Manage } from './pages/family/Manage';
import { NewMemorial } from './pages/family/NewMemorial';
import { Preview } from './pages/family/Preview';
import { Home } from './pages/Home';
import { LifePage } from './pages/LifePage';
import { NotFound } from './pages/NotFound';
import { ForgotPassword, ResetPassword } from './pages/PasswordReset';
import { LostCodeCancel, LostCodeConfirm } from './pages/LostCode';
import { QrRedirect } from './pages/QrRedirect';
import { SignIn } from './pages/SignIn';
import { Account } from './pages/family/Account';
import { ConfirmEmail } from './pages/ConfirmEmail';

// Every page on the site.
//
// Visitors (no account needed):
//   /                          home and search
//   /m/:slug                   a life page, e.g. /m/maria-lopez-1948
//   /q/:code                   where the QR code on the headstone leads
//
// Families:
//   /signin, /signup           sign in or create an account
//   /forgot-password           ask for a password reset link
//   /reset-password/:token     choose a new password (from the email)
//   /family                    your memorials
//   /family/new                create a memorial
//   /family/m/:id              edit a memorial
//   /family/m/:id/preview      see it the way visitors will
//   /invite/:token             accept an invitation
//   /family/claim/:slug        a relative asks to help look after a memorial
//   /family/welcome            after sign-up: "are you in charge of a memorial?"
//   /family/secure             owners turn on their 6-digit sign-in code
//   /lost-code/confirm/:token  lost phone and backup codes: start the 48-hour reset
//   /lost-code/cancel/:token   stop that reset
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
        <Route path="/family/account" element={<RequireAuth><Account /></RequireAuth>} />
        <Route path="/signin" element={<SignIn mode="signin" />} />
        <Route path="/signup" element={<SignIn mode="signup" />} />
        <Route path="/forgot-password" element={<ForgotPassword />} />
        <Route path="/reset-password/:token" element={<ResetPassword />} />
        <Route path="/confirm-email/:token" element={<ConfirmEmail />} />
        <Route path="/lost-code/confirm/:token" element={<LostCodeConfirm />} />
        <Route path="/lost-code/cancel/:token" element={<LostCodeCancel />} />
        <Route path="/invite/:token" element={<AcceptInvite />} />
        <Route path="/family" element={<RequireAuth><Dashboard /></RequireAuth>} />
        <Route path="/family/welcome" element={<RequireAuth><Welcome /></RequireAuth>} />
        <Route path="/family/secure" element={<RequireAuth><Secure /></RequireAuth>} />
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