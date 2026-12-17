import {z} from 'zod';

export const PASSWORD_MIN = 10;
export const PASSWORD_MAX = 200;

const Email = z.string().trim().toLowerCase().email().max(254);
const Password = z
  .string()
  .min(PASSWORD_MIN, `Use at least ${PASSWORD_MIN} characters.`)
  .max(PASSWORD_MAX, `Use at most ${PASSWORD_MAX} characters.`);

export const RegisterInput = z.object({email: Email, displayName: z.string().trim().min(1).max(80), password: Password});
export type RegisterInput = z.infer<typeof RegisterInput>;

/** Any non-empty password is accepted here, so older or shorter ones still get the generic error. */
export const LoginInput = z.object({email: Email, password: z.string().min(1).max(PASSWORD_MAX)});
export type LoginInput = z.infer<typeof LoginInput>;

export const ForgotPasswordInput = z.object({email: Email});
export type ForgotPasswordInput = z.infer<typeof ForgotPasswordInput>;

export const ResetPasswordInput = z.object({token: z.string().min(16).max(200), password: Password});
export type ResetPasswordInput = z.infer<typeof ResetPasswordInput>;

export const ChangePasswordInput = z.object({current: z.string().min(1).max(PASSWORD_MAX), password: Password});
export type ChangePasswordInput = z.infer<typeof ChangePasswordInput>;

export interface User {
  id: string;
  email: string;
  displayName: string;
}

export interface Me extends User {
  hasPassword: boolean;
}

export interface AuthResponse {
  token: string;
  user: Me;
}
