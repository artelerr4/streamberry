import { Router } from 'express';
import {
  APIError,
  constants,
  createOwnerAccount,
  createProfile,
  deleteProfile,
  isOwnedAuthError,
  JellyfinRepository,
  listDevices,
  listProfiles,
  loginOwnedAccount,
  logoutDevice,
  lookupActivation,
  mintToken,
  OwnedAuthRepository,
  UserRepository,
  pollActivation,
  profileUserId,
  approveActivation,
  renameDevice,
  revokeDevice,
  startActivation,
  switchProfile,
  updateProfile,
  type OwnedSession,
} from '@aiostreams/core';
import { loginRateLimiter } from '../../middlewares/ratelimit.js';
import {
  attachOwnedAuth,
  requireDeviceAuth,
  requireOwnedAuth,
} from '../../middlewares/owned-auth.js';
import { createResponse } from '../../utils/responses.js';
import { z } from 'zod';

const router: Router = Router();

function fail(err: unknown): never {
  if (isOwnedAuthError(err)) {
    throw new APIError(
      constants.ErrorCode.BAD_REQUEST,
      err.status,
      err.message
    );
  }
  throw err;
}

function jellyfinToken(session: OwnedSession): string | null {
  const password = session.account.encryptedPassword;
  if (!password) return null;
  return mintToken({
    u: session.account.configUuid,
    p: password,
    k: session.profile.personaKey || undefined,
    t: session.device?.id,
  });
}

function publicAccount(account: OwnedSession['account']) {
  return {
    id: account.id,
    username: account.username,
    role: account.role,
    configUuid: account.configUuid,
  };
}

async function applyProfileLanguages(session: OwnedSession): Promise<void> {
  const scope = {
    uuid: session.account.configUuid,
    profile: session.profile.personaKey,
  };
  const existing = (await JellyfinRepository.getUserConfiguration(scope)) ?? {};
  await JellyfinRepository.setUserConfiguration(scope, {
    ...existing,
    AudioLanguages: session.profile.audioLanguages,
    AudioLanguagePreference: session.profile.audioLanguages[0] ?? 'eng',
    SubtitleLanguages: session.profile.subtitleLanguages,
    SubtitleLanguagePreference: session.profile.subtitleLanguages[0] ?? 'eng',
    SubtitleMode: session.profile.subtitleMode,
  });
}

const loginBody = z.object({
  username: z.string().min(1),
  password: z.string().min(1),
  deviceName: z.string().max(64).optional(),
  clientType: z.string().max(32).optional(),
  pin: z.string().max(64).optional(),
});

router.post('/login', loginRateLimiter, async (req, res, next) => {
  try {
    const body = loginBody.parse(req.body ?? {});
    const existing = await OwnedAuthRepository.accountByUsername(body.username);
    if (!existing) {
      next();
      return;
    }
    let result;
    try {
      result = await loginOwnedAccount(body);
    } catch (err) {
      if (isOwnedAuthError(err) && err.status === 401) {
        next();
        return;
      }
      throw err;
    }
    const session: OwnedSession = {
      account: result.account,
      profile: result.profile,
      device: result.device,
      profileLock: null,
      source: 'device',
      token: result.token,
    };
    await applyProfileLanguages(session);
    res.status(200).json(
      createResponse({
        success: true,
        data: {
          token: result.token,
          jellyfinToken: jellyfinToken(session),
          userId: profileUserId(
            result.account.configUuid,
            result.profile.personaKey
          ),
          account: {
            id: result.account.id,
            username: result.account.username,
            role: result.account.role,
          },
          profile: result.profile,
          device: result.device,
        },
      })
    );
  } catch (err) {
    if (err instanceof z.ZodError) {
      next();
      return;
    }
    try {
      fail(err);
    } catch (mapped) {
      next(mapped);
    }
  }
});

router.post('/setup', loginRateLimiter, async (req, res, next) => {
  try {
    const body = z
      .object({
        username: z.string().min(1),
        password: z.string().min(6),
        configUuid: z.string().min(1),
        configPassword: z.string().min(1),
        profileName: z.string().optional(),
      })
      .parse(req.body ?? {});
    if ((await OwnedAuthRepository.countAccounts()) > 0) {
      throw new APIError(
        constants.ErrorCode.FORBIDDEN,
        403,
        'An owner account already exists'
      );
    }
    try {
      await UserRepository.getUser(body.configUuid, body.configPassword);
    } catch {
      throw new APIError(
        constants.ErrorCode.UNAUTHORIZED,
        401,
        'Invalid configuration credentials'
      );
    }
    const created = await createOwnerAccount(body);
    res.status(201).json(
      createResponse({
        success: true,
        data: {
          account: publicAccount(created.account),
          profile: created.profile,
        },
      })
    );
  } catch (err) {
    try {
      fail(err);
    } catch (mapped) {
      next(mapped);
    }
  }
});

router.use(attachOwnedAuth);

router.post('/logout', async (req, res, next) => {
  try {
    await logoutDevice(req.owned?.token ?? null);
    next();
  } catch (err) {
    next(err);
  }
});

router.get('/me', async (req, res, next) => {
  if (!req.owned || req.owned.source !== 'device') {
    next();
    return;
  }
  try {
    const session = req.owned!;
    res.status(200).json(
      createResponse({
        success: true,
        data: {
          username: session.account.username,
          role: session.account.role,
          source: session.source,
          account: publicAccount(session.account),
          profile: session.profile,
          device: session.device,
          jellyfinToken: jellyfinToken(session),
          userId: profileUserId(
            session.account.configUuid,
            session.profile.personaKey
          ),
        },
      })
    );
  } catch (err) {
    next(err);
  }
});

export const ownedAuthApi = router;

const profiles: Router = Router();
profiles.use(attachOwnedAuth);

profiles.get('/', async (req, res, next) => {
  if (!req.owned || req.owned.source !== 'device') {
    next();
    return;
  }
  try {
    const list = await listProfiles(req.owned.account.id);
    res.status(200).json(
      createResponse({
        success: true,
        data: {
          profiles: list.map((profile) => ({
            ...profile,
            userId: profileUserId(
              req.owned!.account.configUuid,
              profile.personaKey
            ),
          })),
        },
      })
    );
  } catch (err) {
    next(err);
  }
});

profiles.post('/', async (req, res, next) => {
  if (!req.owned || req.owned.source !== 'device') {
    next();
    return;
  }
  try {
    if (req.owned!.account.role !== 'owner') {
      throw new APIError(
        constants.ErrorCode.FORBIDDEN,
        403,
        'Only the owner can add profiles'
      );
    }
    const profile = await createProfile(req.owned!.account.id, req.body ?? {});
    res.status(201).json(createResponse({ success: true, data: { profile } }));
  } catch (err) {
    try {
      fail(err);
    } catch (mapped) {
      next(mapped);
    }
  }
});

profiles.patch('/:id', async (req, res, next) => {
  if (!req.owned || req.owned.source !== 'device') {
    next();
    return;
  }
  try {
    const profile = await updateProfile(
      req.owned!.account.id,
      String(req.params.id),
      req.body ?? {},
      { role: req.owned!.account.role, profileId: req.owned!.profile.id }
    );
    res.status(200).json(createResponse({ success: true, data: { profile } }));
  } catch (err) {
    try {
      fail(err);
    } catch (mapped) {
      next(mapped);
    }
  }
});

profiles.delete('/:id', async (req, res, next) => {
  if (!req.owned || req.owned.source !== 'device') {
    next();
    return;
  }
  try {
    await deleteProfile(
      req.owned!.account.id,
      String(req.params.id),
      req.owned!.account.role
    );
    res
      .status(200)
      .json(createResponse({ success: true, data: { deleted: true } }));
  } catch (err) {
    try {
      fail(err);
    } catch (mapped) {
      next(mapped);
    }
  }
});

profiles.post(
  '/:id/switch',
  loginRateLimiter,
  requireDeviceAuth,
  async (req, res, next) => {
    try {
      const profile = await switchProfile({
        session: req.owned!,
        profileId: String(req.params.id),
        pin: typeof req.body?.pin === 'string' ? req.body.pin : undefined,
      });
      const session: OwnedSession = { ...req.owned!, profile };
      await applyProfileLanguages(session);
      res.status(200).json(
        createResponse({
          success: true,
          data: {
            profile,
            jellyfinToken: jellyfinToken(session),
            userId: profileUserId(
              session.account.configUuid,
              profile.personaKey
            ),
          },
        })
      );
    } catch (err) {
      try {
        fail(err);
      } catch (mapped) {
        next(mapped);
      }
    }
  }
);

export const ownedProfilesApi = profiles;

const activate: Router = Router();

activate.post('/start', loginRateLimiter, async (req, res, next) => {
  try {
    const started = await startActivation({
      deviceName: req.body?.deviceName,
      clientType: req.body?.clientType,
    });
    res.status(200).json(createResponse({ success: true, data: started }));
  } catch (err) {
    try {
      fail(err);
    } catch (mapped) {
      next(mapped);
    }
  }
});

activate.get('/poll', async (req, res, next) => {
  try {
    const secret = String(req.query.secret ?? req.query.pollSecret ?? '');
    const result = await pollActivation(secret);
    if (result.status === 'invalid') {
      throw new APIError(
        constants.ErrorCode.BAD_REQUEST,
        404,
        'Unknown activation'
      );
    }
    if (result.status === 'expired') {
      throw new APIError(
        constants.ErrorCode.BAD_REQUEST,
        410,
        'That code has expired'
      );
    }
    if (result.status === 'consumed') {
      throw new APIError(
        constants.ErrorCode.BAD_REQUEST,
        409,
        'That code has already been used'
      );
    }
    let jellyfin: string | null = null;
    let userId: string | null = null;
    if (result.status === 'approved' && result.token) {
      const session = await (
        await import('@aiostreams/core')
      ).resolveDeviceSession(result.token);
      if (session) {
        jellyfin = jellyfinToken(session);
        userId = profileUserId(
          session.account.configUuid,
          session.profile.personaKey
        );
        await applyProfileLanguages(session);
      }
    }
    res.status(200).json(
      createResponse({
        success: true,
        data: { ...result, jellyfinToken: jellyfin, userId },
      })
    );
  } catch (err) {
    next(err);
  }
});

activate.get('/lookup', async (req, res, next) => {
  try {
    const result = await lookupActivation(String(req.query.code ?? ''));
    res.status(200).json(createResponse({ success: true, data: result }));
  } catch (err) {
    next(err);
  }
});

activate.post(
  '/approve',
  loginRateLimiter,
  attachOwnedAuth,
  requireDeviceAuth,
  async (req, res, next) => {
    try {
      const result = await approveActivation({
        session: req.owned!,
        code: String(req.body?.code ?? ''),
        profileId: req.body?.profileId,
        pin: typeof req.body?.pin === 'string' ? req.body.pin : undefined,
        deviceName: req.body?.deviceName,
        attemptKey: req.requestIp || req.ip,
      });
      res.status(200).json(createResponse({ success: true, data: result }));
    } catch (err) {
      try {
        fail(err);
      } catch (mapped) {
        next(mapped);
      }
    }
  }
);

export const activateApi = activate;

const devices: Router = Router();
devices.use(attachOwnedAuth);
devices.use(requireDeviceAuth);

devices.get('/', async (req, res, next) => {
  try {
    const list = await listDevices(req.owned!.account.id);
    res.status(200).json(
      createResponse({
        success: true,
        data: {
          devices: list,
          currentDeviceId: req.owned!.device?.id ?? null,
        },
      })
    );
  } catch (err) {
    next(err);
  }
});

devices.patch('/:id', async (req, res, next) => {
  try {
    const device = await renameDevice(
      req.owned!.account.id,
      String(req.params.id),
      String(req.body?.name ?? req.body?.deviceName ?? '')
    );
    res.status(200).json(createResponse({ success: true, data: { device } }));
  } catch (err) {
    try {
      fail(err);
    } catch (mapped) {
      next(mapped);
    }
  }
});

devices.delete('/:id', async (req, res, next) => {
  try {
    await revokeDevice(req.owned!.account.id, String(req.params.id));
    res
      .status(200)
      .json(createResponse({ success: true, data: { revoked: true } }));
  } catch (err) {
    try {
      fail(err);
    } catch (mapped) {
      next(mapped);
    }
  }
});

export const devicesApi = devices;
