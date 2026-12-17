// Account help: forgot password and reset password.
import { request, type User } from './api';

export const account = {
  forgotPassword: (email: string) => request<{ message: string }>('POST', '/auth/forgot-password', { email }),
  checkResetLink: (token: string) => request<{ email: string }>('GET', `/auth/reset-password/${encodeURIComponent(token)}`),
  resetPassword: (token: string, password: string) =>
    request<{ token: string; user: User }>('POST', '/auth/reset-password', { token, password }),
};
