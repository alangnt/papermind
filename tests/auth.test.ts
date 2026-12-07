import jwt from 'jsonwebtoken';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  createAccessToken,
  createRefreshToken,
  readCredentials,
  verifyAccessToken,
  verifyRefreshToken,
} from '@/lib/auth';

/**
 * lib/auth reads its keys at call time, so the suite can use its own rather
 * than whatever .env.local holds — and runs the same on a machine without one.
 */
const TEST_SECRET = 'test-secret-not-used-anywhere-else';
const saved = {
  SECRET_KEY: process.env.SECRET_KEY,
  REFRESH_SECRET_KEY: process.env.REFRESH_SECRET_KEY,
};

beforeEach(() => {
  process.env.SECRET_KEY = TEST_SECRET;
  delete process.env.REFRESH_SECRET_KEY;
});

afterEach(() => {
  for (const [key, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

/** Signs an arbitrary payload with the key lib/auth verifies against. */
function forge(payload: object): string {
  const algorithm = (process.env.ALGORITHM || 'HS256') as jwt.Algorithm;
  return jwt.sign(payload, TEST_SECRET, { algorithm, expiresIn: 60 });
}

describe('verifyAccessToken', () => {
  it('returns the payload of a token it issued', () => {
    const token = createAccessToken({ sub: 'alice', tokenVersion: 2 });
    expect(verifyAccessToken(token)).toEqual({ sub: 'alice', type: 'access', tokenVersion: 2 });
  });

  it('rejects a query operator as the subject', () => {
    // withAuth puts `sub` into findOne({ username }); this would match any user.
    const token = forge({ sub: { $ne: '' }, type: 'access', tokenVersion: 0 });
    expect(() => verifyAccessToken(token)).toThrow(/subject/);
  });

  it('rejects a missing or empty subject', () => {
    expect(() => verifyAccessToken(forge({ type: 'access' }))).toThrow(/subject/);
    expect(() => verifyAccessToken(forge({ sub: '', type: 'access' }))).toThrow(/subject/);
  });

  it('rejects a non-numeric token version', () => {
    const token = forge({ sub: 'alice', type: 'access', tokenVersion: { $gt: -1 } });
    expect(() => verifyAccessToken(token)).toThrow(/version/);
  });

  it('accepts a token issued before versions existed', () => {
    expect(verifyAccessToken(forge({ sub: 'alice', type: 'access' }))).toEqual({
      sub: 'alice',
      type: 'access',
      tokenVersion: undefined,
    });
  });

  it('rejects a refresh token', () => {
    const token = createRefreshToken({ sub: 'alice', tokenVersion: 0 });
    expect(() => verifyAccessToken(token)).toThrow(/type/);
  });
});

describe('verifyRefreshToken', () => {
  it('returns the payload of a token it issued', () => {
    const token = createRefreshToken({ sub: 'alice', tokenVersion: 0 });
    expect(verifyRefreshToken(token)).toEqual({ sub: 'alice', type: 'refresh', tokenVersion: 0 });
  });

  it('rejects a query operator as the subject', () => {
    const token = forge({ sub: { $regex: '.*' }, type: 'refresh' });
    expect(() => verifyRefreshToken(token)).toThrow(/subject/);
  });
});

describe('readCredentials', () => {
  function form(fields: Record<string, string | Blob>): FormData {
    const data = new FormData();
    for (const [key, value] of Object.entries(fields)) data.append(key, value);
    return data;
  }

  it('returns both fields as text', () => {
    expect(readCredentials(form({ username: 'alice', password: 'hunter2' }))).toEqual({
      username: 'alice',
      password: 'hunter2',
    });
  });

  it('rejects a file in place of the username', () => {
    // Sign-in passes the username to findOne; a File there is an object, not text.
    const file = new File(['x'], 'username.txt');
    expect(readCredentials(form({ username: file, password: 'hunter2' }))).toBeNull();
  });

  it('rejects a file in place of the password', () => {
    const file = new File(['x'], 'password.txt');
    expect(readCredentials(form({ username: 'alice', password: file }))).toBeNull();
  });

  it('rejects missing or empty fields', () => {
    expect(readCredentials(form({ password: 'hunter2' }))).toBeNull();
    expect(readCredentials(form({ username: '', password: 'hunter2' }))).toBeNull();
    expect(readCredentials(form({ username: 'alice' }))).toBeNull();
  });
});
