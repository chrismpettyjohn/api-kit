import type {KitTx} from '../db/database.module.js';
import type {AppNotification} from '../contracts/notification.js';

export interface SignedInUser {
  id: string;
  discordId: string | null;
  username: string | null;
  email: string;
  displayName: string;
  avatar: string | null;
  discordAppInstalled: boolean;
}

/** App-specific reactions to sign-in. Register with `AuthModule.forRoot({hooks: MyHooks})`. */
export interface AuthHooks {
  /** Runs inside the sign-up transaction, e.g. to create a default workspace. */
  onUserCreated?(user: SignedInUser, tx: KitTx): Promise<void>;
  /** Runs after commit on every successful sign-in. */
  onSignIn?(user: SignedInUser, event: {created: boolean; appNewlyInstalled: boolean}): Promise<void>;
}

export interface AuthModuleOptions {
  /** Sent when a user installs the Discord app for the first time (i.e. becomes DM-able). */
  welcome?: AppNotification;
}

export const AUTH_HOOKS = Symbol('AUTH_HOOKS');
export const AUTH_OPTIONS = Symbol('AUTH_OPTIONS');
