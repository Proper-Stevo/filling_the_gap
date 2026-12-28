// Account help: signing in (with the 6-digit code for owners and site support),
// turning the code on, backup codes, forgot password and reset password.
import { request, type User } from './api';

export type LoginResult =
  | { token: string; user: User }
  | { codeRequired: true; codeToken: string; resetWaitingUntil?: string };

export const account = {
  login: (b: { email: string; password: string }) => request<LoginResult>('POST', '/auth/login', b),
  loginCode: (codeToken: string, code: string) =>
    request<{ token: string; user: User; backupCodesLeft?: number }>('POST', '/auth/login/code', { codeToken, code }),

  forgotPassword: (email: string) => request<{ message: string }>('POST', '/auth/forgot-password', { email }),
  checkResetLink: (token: string) => request<{ email: string }>('GET', `/auth/reset-password/${encodeURIComponent(token)}`),
  resetPassword: (token: string, password: string) =>
    request<{ token: string; user: User }>('POST', '/auth/reset-password', { token, password }),

  // Confirm your email (new accounts)
  confirmEmail: (token: string) => request<{ email: string }>('POST', '/auth/confirm-email', { token }),
  resendConfirmation: () => request<{ message: string }>('POST', '/auth/confirm-email/resend', {}),

  
  // Family owners: turn on the sign-in code
  codeSetup: () => request<{ secret: string; link: string; qr: string }>('POST', '/auth/code/setup', {}),
  codeEnable: (code: string) =>
    request<{ token: string; user: User; backupCodes: string[] }>('POST', '/auth/code/enable', { code }),
  newBackupCodes: () => request<{ backupCodes: string[] }>('POST', '/auth/code/backup-codes', {}),
  codeDisable: (code: string) => request<{ token: string; user: User }>('POST', '/auth/code/disable', { code }),

  // Lost the phone and the backup codes: email reset with a 48-hour wait
  lostCode: (codeToken: string) => request<{ message: string }>('POST', '/auth/lost-code', { codeToken }),
  confirmLostCode: (token: string) => request<{ takesEffectAt: string }>('POST', '/auth/lost-code/confirm', { token }),
  cancelLostCode: (token: string) => request<{ ok: true }>('POST', '/auth/lost-code/cancel', { token }),
};