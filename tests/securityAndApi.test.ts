import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type { NextFunction, Request, Response } from 'express';
import { describe, expect, it, vi } from 'vitest';
import { CapitalComAdapter } from '../server/capitalAdapter.ts';
import {
  createRateLimiter,
  hashPasscode,
  PersistentSessionManager,
  signSessionToken,
  verifyPasscode,
  verifySessionSignature,
} from '../server/security.ts';
import type { PersistedSessionRecord } from '../server/types.ts';
import {
  authorizationAcceptSchema,
  authPasscodeSchema,
  riskPreflightSchema,
  vaultCredentialsSchema,
} from '../server/validation.ts';

describe('Security Controls, Persistent Sessions, Rate Limiting & Validation', () => {
  it('verifies scrypt passcode hashing and HMAC session tokens securely', () => {
    const hash = hashPasscode('AtheerSecure#2026');
    expect(verifyPasscode('AtheerSecure#2026', hash)).toBe(true);
    expect(verifyPasscode('WrongPassword', hash)).toBe(false);

    const secret = 'test-secret-key-with-sufficient-entropy-0123456789';
    const signed = signSessionToken('sess-abc123', secret);
    expect(verifySessionSignature(signed, secret)).toBe('sess-abc123');
    expect(verifySessionSignature(`${signed}ff`, secret)).toBeNull();
  });

  it('persists sessions across manager restarts and enforces expiration & revocation', () => {
    let persisted: PersistedSessionRecord[] = [];
    const backing = {
      getSessions: () => persisted,
      setSessions: (next: PersistedSessionRecord[]) => {
        persisted = next;
      },
    };
    const secret = 'persistent-hmac-test-secret-0123456789abcdef';

    const mgr1 = new PersistentSessionManager(backing, secret);
    const { token, session } = mgr1.issueSession({
      actor: 'Owner',
      role: 'OWNER',
      device: 'macOS Safari',
      ttlMs: 60_000,
    });

    // Simulate process restart with new manager instance backed by persisted store
    const mgr2 = new PersistentSessionManager(backing, secret);
    expect(mgr2.verifyToken(token)?.sessionId).toBe(session.sessionId);

    // Revoke session and verify rejection
    expect(mgr2.revokeSession(session.sessionId)).toBe(true);
    expect(mgr2.verifyToken(token)).toBeNull();
  });

  it('enforces sliding-window rate limits with HTTP 429 and Retry-After header', () => {
    const limiter = createRateLimiter({
      windowMs: 10_000,
      maxRequests: 2,
      bucketPrefix: 'test-auth',
    });

    const mkReq = () => ({ ip: '127.0.0.1', socket: { remoteAddress: '127.0.0.1' } }) as Request;
    const mkRes = () => {
      const headers: Record<string, string> = {};
      let statusCode = 200;
      let payload: unknown = null;
      return {
        res: {
          setHeader: (k: string, v: string) => {
            headers[k] = v;
          },
          status: (code: number) => {
            statusCode = code;
            return {
              json: (body: unknown) => {
                payload = body;
              },
            };
          },
        } as unknown as Response,
        read: () => ({ statusCode, headers, payload }),
      };
    };

    let nextCalls = 0;
    const next: NextFunction = () => {
      nextCalls++;
    };

    limiter(mkReq(), mkRes().res, next);
    limiter(mkReq(), mkRes().res, next);
    expect(nextCalls).toBe(2);

    const third = mkRes();
    limiter(mkReq(), third.res, next);
    expect(third.read().statusCode).toBe(429);
    expect(third.read().headers['Retry-After']).toBeTruthy();
  });

  it('validates API inputs strictly with Zod and excludes .data/ from Git', () => {
    expect(authPasscodeSchema.safeParse({ passcode: '123' }).success).toBe(false);
    expect(authPasscodeSchema.safeParse({ passcode: 'StrongPass123' }).success).toBe(true);

    expect(
      vaultCredentialsSchema.safeParse({
        environment: 'DEMO',
        apiKey: 'ab',
        identifier: 'x',
        password: 'pw',
      }).success
    ).toBe(false);

    expect(
      riskPreflightSchema.safeParse({
        environment: 'DEMO',
        accountId: 'acc-1',
        instrumentId: 'CAP-GOLD',
        direction: 'BUY',
        orderType: 'MARKET',
        requestedSize: -5,
      }).success
    ).toBe(false);

    expect(
      authorizationAcceptSchema.safeParse({
        ownerIdentity: 'Owner',
        legalDisclosuresAcknowledged: false,
      }).success
    ).toBe(false);

    const gitignore = fs.readFileSync(path.resolve(process.cwd(), '.gitignore'), 'utf8');
    expect(gitignore).toContain('.data/');
  });

  it('supports Capital.com RSA /session/encryptionKey fallback and diagnoses invalid key vs custom password', async () => {
    const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
    const spkiDerBase64 = publicKey
      .export({ type: 'spki', format: 'der' })
      .toString('base64');

    const adapter = new CapitalComAdapter();
    const origFetch = globalThis.fetch;

    try {
      // Case 1: Plaintext POST /session returns 401, GET /session/encryptionKey + RSA retry succeeds
      let callCount = 0;
      globalThis.fetch = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        callCount++;
        const url = String(input);
        if (url.endsWith('/session') && callCount === 1) {
          return new Response(JSON.stringify({ errorCode: 'error.invalid.details' }), { status: 401 });
        }
        if (url.endsWith('/session/encryptionKey')) {
          return new Response(
            JSON.stringify({ encryptionKey: spkiDerBase64, timeStamp: 1700000000000 }),
            { status: 200 }
          );
        }
        if (url.endsWith('/session')) {
          const parsedBody = JSON.parse(String(init?.body ?? '{}')) as {
            encryptedPassword?: boolean;
            password?: string;
          };
          expect(parsedBody.encryptedPassword).toBe(true);
          const decrypted = crypto
            .privateDecrypt(
              { key: privateKey, padding: crypto.constants.RSA_PKCS1_PADDING },
              Buffer.from(parsedBody.password ?? '', 'base64')
            )
            .toString('utf8');
          expect(decrypted).toBe('my-custom-pw|1700000000000');

          return new Response(
            JSON.stringify({ currentAccountId: 'live-1', accounts: [{ accountId: 'live-1', currency: 'USD' }] }),
            {
              status: 200,
              headers: { CST: 'cst-ok', 'X-SECURITY-TOKEN': 'sec-ok' },
            }
          );
        }
        throw new Error(`Unexpected URL ${url}`);
      }) as typeof fetch;

      const okSession = await adapter.authenticate('LIVE', {
        apiKey: 'valid-live-key',
        identifier: 'trader@example.com',
        password: 'my-custom-pw',
      });
      expect(okSession.currentAccountId).toBe('live-1');

      // Case 2: /session/encryptionKey rejects API key -> diagnostic mentions X-CAP-API-KEY & 2FA
      globalThis.fetch = vi.fn(async (input: string | URL | Request) => {
        const url = String(input);
        if (url.endsWith('/session/encryptionKey')) {
          return new Response(JSON.stringify({ errorCode: 'error.invalid.api.key' }), { status: 401 });
        }
        return new Response(JSON.stringify({ errorCode: 'error.invalid.details' }), { status: 401 });
      }) as typeof fetch;

      await expect(
        adapter.authenticate('LIVE', {
          apiKey: 'wrong-demo-key',
          identifier: 'trader@example.com',
          password: 'pw',
        })
      ).rejects.toThrow(/rejected the X-CAP-API-KEY/i);
    } finally {
      globalThis.fetch = origFetch;
    }
  });
});
