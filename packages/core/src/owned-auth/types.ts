export type AppAccountRole = 'owner' | 'member';

export interface AppAccount {
  id: string;
  username: string;
  role: AppAccountRole;
  configUuid: string;
  encryptedPassword: string;
  createdAt: number;
  updatedAt: number;
}

export interface AppProfile {
  id: string;
  accountId: string;
  name: string;
  personaKey: string;
  audioLanguages: string[];
  subtitleLanguages: string[];
  subtitleMode: string;
  avatar: string | null;
  color: string | null;
  hasPin: boolean;
  autoSkipPicker: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface DeviceToken {
  id: string;
  accountId: string;
  deviceName: string;
  clientType: string;
  activeProfileId: string | null;
  unlockedLockTag: string;
  lastSeenAt: number;
  revokedAt: number | null;
  createdAt: number;
}

export interface DeviceActivation {
  id: string;
  code: string;
  deviceName: string;
  clientType: string;
  expiresAt: number;
  consumedAt: number | null;
  approvedAccountId: string | null;
  approvedProfileId: string | null;
  createdAt: number;
}

export interface OwnedSession {
  account: AppAccount;
  profile: AppProfile;
  /** PIN hash of the active owned profile, used as the Jellyfin lock. */
  profileLock: string | null;
  device: DeviceToken | null;
  /** How the request authenticated. */
  source: 'device' | 'legacy';
  token: string | null;
}

export type ActivationPollStatus =
  'pending' | 'approved' | 'expired' | 'consumed' | 'invalid';
