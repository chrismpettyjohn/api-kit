import type {KitTx} from '../db/database.module.js';
import type {AppNotification} from '../contracts/notification.js';

export interface SignedInUser {
  id: string;
  email: string;
  displayName: string;
}

/** App-specific reactions to sign-in. Register with `AuthModule.forRoot({hooks: MyHooks})`. */
export interface AuthHooks {
  /** Runs inside the sign-up transaction, e.g. to create a default workspace. */
  onUserCreated?(user: SignedInUser, tx: KitTx): Promise<void>;
  /** Runs after commit on every successful sign-in, including registration and password reset. */
  onSignIn?(user: SignedInUser, event: {created: boolean}): Promise<void>;
}

export interface AuthModuleOptions {
  /** Sent to each new user right after registration. */
  welcome?: AppNotification;
  /** Refuses `POST /auth/register` with a 403, e.g. for invite-only apps. */
  signupDisabled?: boolean;
}

export const AUTH_HOOKS = Symbol('AUTH_HOOKS');
export const AUTH_OPTIONS = Symbol('AUTH_OPTIONS');
