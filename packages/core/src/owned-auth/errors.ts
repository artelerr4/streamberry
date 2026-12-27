export class OwnedAuthError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly code: string
  ) {
    super(message);
    this.name = 'OwnedAuthError';
  }
}

export const ownedAuthErrors = {
  invalidCredentials: () =>
    new OwnedAuthError(401, 'Invalid username or password', 'UNAUTHORIZED'),
  unauthorized: () =>
    new OwnedAuthError(401, 'Sign in required', 'UNAUTHORIZED'),
  forbidden: (message = 'Not allowed') =>
    new OwnedAuthError(403, message, 'FORBIDDEN'),
  notFound: (message: string) => new OwnedAuthError(404, message, 'NOT_FOUND'),
  conflict: (message: string) => new OwnedAuthError(409, message, 'CONFLICT'),
  expired: (message: string) => new OwnedAuthError(410, message, 'EXPIRED'),
  badRequest: (message: string) =>
    new OwnedAuthError(400, message, 'BAD_REQUEST'),
  rateLimited: () =>
    new OwnedAuthError(
      429,
      'Too many tries. Wait a moment, then try again.',
      'RATE_LIMIT'
    ),
  pinRequired: () => new OwnedAuthError(401, 'PIN required', 'PIN_REQUIRED'),
};
