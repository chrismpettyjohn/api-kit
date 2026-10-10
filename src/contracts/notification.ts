export interface AppNotification {
  title: string;
  body: string;
  url?: string | null;
}

export interface UserNotification extends AppNotification {
  id: string;
  readAt: string | null;
  createdAt: string;
}

export interface NotificationInbox {
  items: UserNotification[];
  unread: number;
}

export interface UnreadCount {
  count: number;
}

export interface DiscordNotificationSettings {
  available: boolean;
  enabled: boolean;
  needsSignIn: boolean;
  blocked: boolean;
}
