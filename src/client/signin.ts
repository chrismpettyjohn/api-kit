import type {Auth} from './auth.js';
import type {AuthResponse, ChangePasswordInput, LoginInput, RegisterInput} from '../contracts/auth.js';

export function createSignIn(auth: Auth) {
  const finish = (r: AuthResponse) => {
    auth.setToken(r.token);
    return r;
  };

  /** Sign in with email and password. Rejects with `ApiError` (401 "Wrong email or password.", 429 too many tries). */
  const signIn = async (input: LoginInput) => finish(await auth.api<AuthResponse>('/auth/login', {body: input}));

  /** Create an account and sign in. Rejects with a 409 when the email is taken. */
  const register = async (input: RegisterInput) => finish(await auth.api<AuthResponse>('/auth/register', {body: input}));

  /** Email a set-password link. Resolves whether or not the account exists. */
  const forgotPassword = async (email: string) => void (await auth.api('/auth/password/forgot', {body: {email}}));

  /** Use the token from a set-password link, then sign in. */
  const resetPassword = async (token: string, password: string) =>
    finish(await auth.api<AuthResponse>('/auth/password/reset', {body: {token, password}}));

  /** Change the password. Every other session is signed out; this one gets a new token. */
  const changePassword = async (input: ChangePasswordInput) => finish(await auth.api<AuthResponse>('/auth/password/change', {body: input}));

  return {signIn, register, forgotPassword, resetPassword, changePassword};
}
