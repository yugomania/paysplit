/**
 * Centralized server-side expiration policy for authentication tokens.
 * Used for both database `expiresAt` timestamps and email template copy.
 */
export const EMAIL_VERIFICATION_EXPIRY_MINUTES = 30;
export const EMAIL_VERIFICATION_EXPIRY_MS = EMAIL_VERIFICATION_EXPIRY_MINUTES * 60 * 1000;

export const PASSWORD_RESET_EXPIRY_MINUTES = 15;
export const PASSWORD_RESET_EXPIRY_MS = PASSWORD_RESET_EXPIRY_MINUTES * 60 * 1000;

export function getEmailVerificationExpiresAt(now = Date.now()): Date {
  return new Date(now + EMAIL_VERIFICATION_EXPIRY_MS);
}

export function getPasswordResetExpiresAt(now = Date.now()): Date {
  return new Date(now + PASSWORD_RESET_EXPIRY_MS);
}
