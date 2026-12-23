// Gates the hub-connected control app behind a shared PIN (see hub/src/auth.ts).
// Standalone/localStorage mode has no server to protect, so every function here is a
// no-op success in that mode — this only ever engages when VITE_API_BASE_URL is set.
const BASE_URL = import.meta.env.VITE_API_BASE_URL as string | undefined;
export const authGateEnabled = BASE_URL !== undefined;

interface AuthStatus { authenticated: boolean; defaultPin?: boolean; name?: string; byline?: string }

async function fetchAuthStatus(): Promise<AuthStatus> {
  try {
    const res = await fetch(`${BASE_URL}/api/auth/status`, { credentials: 'include' });
    if (!res.ok) return { authenticated: false };
    return (await res.json()) as AuthStatus;
  } catch {
    return { authenticated: false };
  }
}

let byline = '';

export async function checkAuthStatus(): Promise<boolean> {
  if (!authGateEnabled) return true;
  const status = await fetchAuthStatus();
  if (status.name) document.title = status.name;
  byline = status.byline ?? '';
  return status.authenticated;
}

/** This hub's own name (SIGNAGE_NAME), once checkAuthStatus has run — the app waits for that before showing anything. */
export function hubName(): string {
  return document.title;
}

/** The small line under the name (SIGNAGE_BYLINE), or an empty string. */
export function hubByline(): string {
  return byline;
}

export async function login(pin: string): Promise<{ ok: boolean; error?: string }> {
  if (!authGateEnabled) return { ok: true };
  const res = await fetch(`${BASE_URL}/api/auth/login`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ pin }),
  });
  if (res.ok) return { ok: true };
  const body = (await res.json().catch(() => null)) as { error?: string } | null;
  return { ok: false, error: body?.error ?? 'Incorrect PIN' };
}

export async function logout(): Promise<void> {
  if (!authGateEnabled) return;
  await fetch(`${BASE_URL}/api/auth/logout`, { method: 'POST', credentials: 'include' }).catch(() => {});
}

/** True while the hub is still on its built-in default PIN — drives DefaultPinBanner. */
export async function isUsingDefaultPin(): Promise<boolean> {
  if (!authGateEnabled) return false;
  return (await fetchAuthStatus()).defaultPin === true;
}
