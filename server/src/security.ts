import bcrypt from 'bcryptjs';
import crypto from 'node:crypto';

export const isProd = () => process.env.NODE_ENV === 'production';

/** Passwords the starter seed used in development. Accounts still using them are forced to change on first login. */
export const KNOWN_DEFAULTS: Record<string, string> = { admin: 'admin123', store: 'store123', sales: 'sales123', accounts: 'accounts123' };

const COMMON = new Set(['password', 'password1', 'password123', 'admin123', 'admin1234', 'qwerty123', '12345678', '123456789', '1234567890', 'letmein123', 'welcome123', 'stylo7', 'stylo7123']);

/** Returns an error message, or null when the password is acceptable. */
export function passwordProblem(pw: string, username?: string): string | null {
  if (typeof pw !== 'string' || pw.length < 10) return 'Password must be at least 10 characters';
  if (pw.length > 128) return 'Password is too long (max 128)';
  if (!/[A-Za-z]/.test(pw) || !/\d/.test(pw)) return 'Password must contain both letters and numbers';
  if (COMMON.has(pw.toLowerCase())) return 'That password is too common';
  if (username && pw.toLowerCase().includes(username.toLowerCase()) && username.length >= 4) return 'Password must not contain the username';
  return null;
}

export const hashPassword = (pw: string) => bcrypt.hashSync(pw, 12);

export function randomPassword(len = 16): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
  const bytes = crypto.randomBytes(len);
  let out = ''; for (let i = 0; i < len; i++) out += chars[bytes[i] % chars.length];
  return out + '7';   // guarantee a digit
}

// Lockout policy
export const MAX_FAILED = 5;
export const LOCK_MINUTES = 15;

// A dummy hash so a login for an unknown user costs the same as a real one (no username enumeration by timing)
export const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', 12);
