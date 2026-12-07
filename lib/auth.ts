import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';

// Environment variables - validated at runtime
function getSecretKey(): string {
  const key = process.env.SECRET_KEY;
  if (!key) throw new Error('SECRET_KEY is not defined in environment variables');
  return key;
}

function getRefreshSecretKey(): string {
  return process.env.REFRESH_SECRET_KEY || getSecretKey();
}

const ALGORITHM = (process.env.ALGORITHM || 'HS256') as jwt.Algorithm;
const REFRESH_ALGORITHM = (process.env.REFRESH_ALGORITHM || 'HS256') as jwt.Algorithm;
const ACCESS_TOKEN_EXPIRE_MINUTES = parseInt(process.env.ACCESS_TOKEN_EXPIRE_MINUTES || '30', 10);
const REFRESH_TOKEN_EXPIRE_MINUTES = parseInt(
  process.env.REFRESH_TOKEN_EXPIRE_MINUTES || '43200',
  10
);
/**
 * Decoded JWT payload. `tokenVersion` is optional so tokens issued before
 * version tracking existed still parse; treat a missing value as 0.
 */
export interface TokenPayload {
  sub: string;
  type: string;
  tokenVersion?: number;
}

/**
 * Sessions are invalidated by bumping the user's `tokenVersion`. A token is
 * only current if its version matches the one stored on the user record.
 */
export function isTokenVersionCurrent(
  payload: TokenPayload,
  storedVersion: number | undefined
): boolean {
  return (payload.tokenVersion ?? 0) === (storedVersion ?? 0);
}

/**
 * Hash a password using bcrypt
 */
export async function hashPassword(password: string): Promise<string> {
  const salt = await bcrypt.genSalt(10);
  return bcrypt.hash(password, salt);
}

/**
 * Verify a password against a hash
 */
export async function verifyPassword(password: string, hash: string): Promise<boolean> {
  return bcrypt.compare(password, hash);
}

/**
 * Create an access token
 */
export function createAccessToken(
  data: { sub: string; tokenVersion: number },
  expiresInMinutes: number = ACCESS_TOKEN_EXPIRE_MINUTES
): string {
  const expiresIn = expiresInMinutes * 60; // Convert to seconds
  return jwt.sign({ ...data, type: 'access' }, getSecretKey(), { algorithm: ALGORITHM, expiresIn });
}

/**
 * Create a refresh token
 */
export function createRefreshToken(
  data: { sub: string; tokenVersion: number },
  expiresInMinutes: number = REFRESH_TOKEN_EXPIRE_MINUTES
): string {
  const expiresIn = expiresInMinutes * 60; // Convert to seconds
  return jwt.sign({ ...data, type: 'refresh' }, getRefreshSecretKey(), {
    algorithm: REFRESH_ALGORITHM,
    expiresIn,
  });
}

/**
 * Checks the shape of a verified payload rather than trusting the cast.
 *
 * `sub` goes straight into a `findOne({ username })` in withAuth and the
 * refresh route, so it must be a string: an object such as `{ $ne: '' }` there
 * is a query operator, and would match whichever user the database returns
 * first. A valid signature makes that unlikely, not impossible — it only takes
 * the signing key leaking, or a token minted by other code with the same key.
 */
function toTokenPayload(
  decoded: string | jwt.JwtPayload,
  type: 'access' | 'refresh'
): TokenPayload {
  if (typeof decoded !== 'object' || decoded === null) {
    throw new Error('Invalid token payload');
  }

  const { sub, tokenVersion } = decoded;

  if (decoded.type !== type) {
    throw new Error('Invalid token type');
  }

  if (typeof sub !== 'string' || sub.length === 0) {
    throw new Error('Invalid token subject');
  }

  if (tokenVersion !== undefined && typeof tokenVersion !== 'number') {
    throw new Error('Invalid token version');
  }

  return { sub, type, tokenVersion };
}

/**
 * Verify an access token and return the payload
 */
export function verifyAccessToken(token: string): TokenPayload {
  return toTokenPayload(jwt.verify(token, getSecretKey(), { algorithms: [ALGORITHM] }), 'access');
}

/**
 * Verify a refresh token and return the payload
 */
export function verifyRefreshToken(token: string): TokenPayload {
  return toTokenPayload(
    jwt.verify(token, getRefreshSecretKey(), { algorithms: [REFRESH_ALGORITHM] }),
    'refresh'
  );
}

/**
 * The sign-in form's two fields, or null if either is missing or not text.
 *
 * `FormData.get` returns `string | File | null`, and the username goes into a
 * `findOne`, so a cast is not enough: a file upload in that field would be
 * handed to the query as an object.
 */
export function readCredentials(form: FormData): { username: string; password: string } | null {
  const username = form.get('username');
  const password = form.get('password');

  if (typeof username !== 'string' || typeof password !== 'string') return null;
  if (!username || !password) return null;

  return { username, password };
}
