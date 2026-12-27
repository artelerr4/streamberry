import type { NextFunction, Request, Response } from 'express';
import {
  APIError,
  constants,
  extractAuth,
  extractDeviceToken,
  isOwnedAuthError,
  readToken,
  resolveDeviceSession,
  resolveLegacySession,
  validateCredentials,
  config as appConfig,
  type OwnedSession,
} from '@aiostreams/core';
import { readCookie, SESSION_COOKIE } from './auth.js';
import { verifySession } from '@aiostreams/core';

declare global {
  namespace Express {
    interface Request {
      owned?: OwnedSession;
    }
  }
}

function deviceTokenFrom(req: Request): string | null {
  const { token } = extractAuth({
    header: (name) => req.get(name),
    query: req.query as Record<string, unknown>,
  });
  return extractDeviceToken({
    authorization: req.get('authorization'),
    deviceToken: req.get('x-thiatro-device-token') ?? undefined,
    mediaBrowserToken: token,
  });
}

/**
 * Resolves a device token first, then falls back to the existing shared
 * sign-in mapped onto the legacy primary profile (`persona_key = ''`).
 */
export async function attachOwnedAuth(
  req: Request,
  _res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const deviceToken = deviceTokenFrom(req);
    if (deviceToken) {
      const session = await resolveDeviceSession(deviceToken);
      if (!session) {
        next(new APIError(constants.ErrorCode.UNAUTHORIZED));
        return;
      }
      req.owned = session;
      next();
      return;
    }

    if (appConfig.api.legacySharedAuthEnabled === false) {
      next();
      return;
    }

    const { token } = extractAuth({
      header: (name) => req.get(name),
      query: req.query as Record<string, unknown>,
    });
    const payload = token ? readToken(token) : null;
    if (payload?.u) {
      const legacy = await resolveLegacySession({
        configUuid: payload.u,
        personaKey: payload.k ?? '',
      });
      if (legacy) {
        req.owned = legacy;
        next();
        return;
      }
    }

    const cookieSession = verifySession(readCookie(req, SESSION_COOKIE));
    if (cookieSession) {
      req.user = cookieSession;
      const legacy = await resolveLegacySession({
        username: cookieSession.username,
      });
      if (legacy) req.owned = legacy;
    }
    next();
  } catch (error) {
    next(error);
  }
}

export function requireOwnedAuth(
  req: Request,
  _res: Response,
  next: NextFunction
): void {
  if (req.owned) {
    next();
    return;
  }
  next(new APIError(constants.ErrorCode.UNAUTHORIZED));
}

export function sendOwnedError(err: unknown, next: NextFunction): void {
  if (isOwnedAuthError(err)) {
    next(
      new APIError(constants.ErrorCode.BAD_REQUEST, err.status, err.message)
    );
    return;
  }
  next(err);
}

export { validateCredentials };
