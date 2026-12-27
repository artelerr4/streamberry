import { storage } from '@/lib/storage';

const TOKEN_KEY = 'thiatro-device-token';
const PROFILE_KEY = 'thiatro-active-profile';

export interface OwnedProfile {
  id: string;
  name: string;
  personaKey: string;
  userId?: string;
  audioLanguages: string[];
  subtitleLanguages: string[];
  subtitleMode: string;
  avatar: string | null;
  color: string | null;
  hasPin: boolean;
  autoSkipPicker: boolean;
}

export interface OwnedDevice {
  id: string;
  deviceName: string;
  clientType: string;
  activeProfileId: string | null;
  lastSeenAt: number;
  createdAt: number;
}

interface ApiEnvelope<T> {
  success: boolean;
  data: T | null;
  error: { message: string } | null;
  detail: string | null;
}

export function ownedApiRoot(jellyfinBase: string): string {
  return jellyfinBase.replace(/\/jellyfin\/?$/i, '') + '/api/v1';
}

function tokenKey(base?: string): string {
  return base ? `${TOKEN_KEY}:${base}` : TOKEN_KEY;
}

export function readDeviceToken(base?: string): string | null {
  return (
    (base ? storage.get<string>(tokenKey(base)) : null) ??
    storage.get<string>(TOKEN_KEY)
  );
}

export function saveDeviceToken(token: string, base?: string): void {
  storage.set(tokenKey(base), token);
  if (base) storage.remove(TOKEN_KEY);
}

export function clearDeviceToken(base?: string): void {
  if (base) storage.remove(tokenKey(base));
  storage.remove(TOKEN_KEY);
  storage.remove(PROFILE_KEY);
}

export function readActiveProfileId(): string | null {
  return storage.get<string>(PROFILE_KEY);
}

export function saveActiveProfileId(id: string): void {
  storage.set(PROFILE_KEY, id);
}

async function ownedFetch<T>(
  jellyfinBase: string,
  path: string,
  init: { method?: string; body?: unknown; token?: string | null } = {}
): Promise<T> {
  const token =
    init.token === undefined ? readDeviceToken(jellyfinBase) : init.token;
  const headers: Record<string, string> = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (init.body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${ownedApiRoot(jellyfinBase)}${path}`, {
    method: init.method ?? (init.body !== undefined ? 'POST' : 'GET'),
    headers,
    credentials: 'include',
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
  const payload = (await res.json().catch(() => null)) as ApiEnvelope<T> | null;
  if (!res.ok || !payload?.success) {
    const message =
      payload?.error?.message ||
      payload?.detail ||
      `Request failed (${res.status})`;
    const error = new Error(message) as Error & { status: number };
    error.status = res.status;
    throw error;
  }
  return payload.data as T;
}

export function loginOwned(
  jellyfinBase: string,
  body: {
    username: string;
    password: string;
    deviceName: string;
    clientType: string;
    pin?: string;
  }
) {
  return ownedFetch<{
    token: string;
    jellyfinToken: string | null;
    userId: string;
    profile: OwnedProfile;
  }>(jellyfinBase, '/auth/login', { body, token: null });
}

export function fetchOwnedMe(jellyfinBase: string) {
  return ownedFetch<{
    profile: OwnedProfile;
    device: OwnedDevice | null;
    jellyfinToken: string | null;
    userId: string;
  }>(jellyfinBase, '/auth/me');
}

export function listOwnedProfiles(jellyfinBase: string) {
  return ownedFetch<{ profiles: OwnedProfile[] }>(jellyfinBase, '/profiles');
}

export function switchOwnedProfile(
  jellyfinBase: string,
  id: string,
  pin?: string
) {
  return ownedFetch<{
    profile: OwnedProfile;
    jellyfinToken: string | null;
    userId: string;
  }>(jellyfinBase, `/profiles/${id}/switch`, { body: { pin } });
}

export function startActivation(
  jellyfinBase: string,
  body: { deviceName: string; clientType: string }
) {
  return ownedFetch<{
    code: string;
    pollSecret: string;
    expiresAt: number;
    expiresInSeconds: number;
  }>(jellyfinBase, '/activate/start', { body, token: null });
}

export function pollActivation(jellyfinBase: string, secret: string) {
  return ownedFetch<{
    status: string;
    token?: string;
    jellyfinToken?: string | null;
    userId?: string | null;
    deviceName?: string;
  }>(jellyfinBase, `/activate/poll?secret=${encodeURIComponent(secret)}`, {
    token: null,
  });
}

export function lookupActivation(jellyfinBase: string, code: string) {
  return ownedFetch<{
    status: string;
    deviceName?: string;
    clientType?: string;
    expiresAt?: number;
  }>(jellyfinBase, `/activate/lookup?code=${encodeURIComponent(code)}`, {
    token: null,
  });
}

export function approveActivation(
  jellyfinBase: string,
  body: { code: string; profileId?: string; deviceName?: string; pin?: string }
) {
  return ownedFetch<{ deviceName: string; profile: OwnedProfile }>(
    jellyfinBase,
    '/activate/approve',
    { body }
  );
}

export function listOwnedDevices(jellyfinBase: string) {
  return ownedFetch<{ devices: OwnedDevice[]; currentDeviceId: string | null }>(
    jellyfinBase,
    '/devices'
  );
}

export function renameOwnedDevice(
  jellyfinBase: string,
  id: string,
  name: string
) {
  return ownedFetch<{ device: OwnedDevice }>(jellyfinBase, `/devices/${id}`, {
    method: 'PATCH',
    body: { name },
  });
}

export function revokeOwnedDevice(jellyfinBase: string, id: string) {
  return ownedFetch<{ revoked: boolean }>(jellyfinBase, `/devices/${id}`, {
    method: 'DELETE',
  });
}

export function logoutOwned(jellyfinBase: string) {
  return ownedFetch<unknown>(jellyfinBase, '/auth/logout', { body: {} }).catch(
    () => undefined
  );
}
