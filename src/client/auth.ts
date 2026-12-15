import {create} from 'zustand';
import {storage} from './storage.js';
import type {Me} from '../contracts/auth.js';

export interface AuthState {
  token: string | null;
  /** Undefined until `/auth/me` answers, or when signed out. */
  me: Me | undefined;
}

export interface ApiInit {
  /** Defaults to POST when there is a body, else GET. */
  method?: string;
  body?: unknown;
}

/** A non-2xx response. `message` is the server's message when it sent one. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

function messageOf(data: unknown, fallback: string): string {
  const m = (data as {message?: unknown} | null)?.message;
  if (typeof m === 'string') return m;
  const fields = (m as {fieldErrors?: unknown} | null)?.fieldErrors;
  return fields ? JSON.stringify(fields) : fallback;
}

export function createAuth(apiUrl: string, tokenKey: string, onResponse: (res: Response) => void) {
  const useAuth = create<AuthState>(() => ({token: storage.get(tokenKey), me: undefined}));

  const token = () => useAuth.getState().token;

  function setToken(t: string | null) {
    storage.set(tokenKey, t);
    useAuth.setState({token: t, me: undefined});
  }

  async function api<T = unknown>(path: string, init: ApiInit = {}): Promise<T> {
    const t = token();
    const hasBody = init.body !== undefined;
    const res = await fetch(`${apiUrl}${path}`, {
      method: init.method ?? (hasBody ? 'POST' : 'GET'),
      headers: {
        ...(hasBody ? {'Content-Type': 'application/json'} : {}),
        ...(t ? {Authorization: `Bearer ${t}`} : {}),
      },
      body: hasBody ? JSON.stringify(init.body) : undefined,
    });
    onResponse(res);
    if (res.status === 401 && t && token() === t) setToken(null);
    const data: unknown = await res.json().catch(() => ({}));
    if (!res.ok) throw new ApiError(res.status, messageOf(data, res.statusText));
    return data as T;
  }

  async function loadMe(t: string | null) {
    if (!t) return;
    const me = await api<Me>('/auth/me').catch(() => undefined);
    if (token() === t) useAuth.setState({me});
  }

  void loadMe(token());
  useAuth.subscribe((s, prev) => s.token !== prev.token && void loadMe(s.token));

  return {useAuth, token, setToken, logout: () => setToken(null), api};
}

export type Auth = ReturnType<typeof createAuth>;
