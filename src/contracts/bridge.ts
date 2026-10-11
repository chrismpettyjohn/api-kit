export interface Bridge {
  id: string;
  hostname: string | null;
  version: number | null;
  createdAt: string;
  lastSeenAt: string | null;
}

export interface CreatedBridge {
  bridge: Bridge;
  install: {unix: string; windows: string};
}
