import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type { NextFunction, Request, Response } from 'express';
import type { AuditEvent, PersistedSessionRecord } from './types.ts';

const DATA_DIR = path.resolve(process.cwd(), '.data');
const SESSION_KEY_FILE = path.join(DATA_DIR, 'atheer-session.key');

let cachedSessionSecret: string | null = null;

export function getSessionSecret(): string {
  if (process.env.ATHEER_SESSION_SECRET && process.env.ATHEER_SESSION_SECRET.trim().length >= 16) {
    return process.env.ATHEER_SESSION_SECRET.trim();
  }
  if (cachedSessionSecret) return cachedSessionSecret;

  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
  }
  if (fs.existsSync(SESSION_KEY_FILE)) {
    const existing = fs.readFileSync(SESSION_KEY_FILE, 'utf8').trim();
    if (existing.length >= 32) {
      cachedSessionSecret = existing;
      return cachedSessionSecret;
    }
  }
  const generated = crypto.randomBytes(32).toString('hex');
  fs.writeFileSync(SESSION_KEY_FILE, generated, { mode: 0o600 });
  cachedSessionSecret = generated;
  return cachedSessionSecret;
}

export function hashPasscode(passcode: string, saltHex?: string): string {
  const salt = saltHex ?? crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(passcode, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPasscode(passcode: string, storedHash: string): boolean {
  const [salt, expectedHex] = storedHash.split(':');
  if (!salt || !expectedHex) return false;
  const actualBuf = crypto.scryptSync(passcode, salt, 64);
  const expectedBuf = Buffer.from(expectedHex, 'hex');
  if (actualBuf.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(actualBuf, expectedBuf);
}

export function signSessionToken(sessionId: string, secret = getSessionSecret()): string {
  const sig = crypto.createHmac('sha256', secret).update(sessionId).digest('hex');
  return `${sessionId}.${sig}`;
}

export function verifySessionSignature(
  token: string | undefined,
  secret = getSessionSecret()
): string | null {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [sessionId, sig] = parts;
  if (!sessionId || !sig || !/^[0-9a-f]+$/i.test(sig)) return null;
  const expectedSig = crypto.createHmac('sha256', secret).update(sessionId).digest('hex');
  const a = Buffer.from(sig, 'hex');
  const b = Buffer.from(expectedSig, 'hex');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  return sessionId;
}

export interface SessionStoreBacking {
  getSessions(): PersistedSessionRecord[];
  setSessions(sessions: PersistedSessionRecord[]): void;
}

export class PersistentSessionManager {
  private backing: SessionStoreBacking;
  private secret: string;

  constructor(backing: SessionStoreBacking, secret = getSessionSecret()) {
    this.backing = backing;
    this.secret = secret;
    this.pruneExpired();
  }

  public pruneExpired(nowMs = Date.now()): void {
    const active = this.backing.getSessions().filter((s) => s.expiresAtMs > nowMs);
    if (active.length !== this.backing.getSessions().length) {
      this.backing.setSessions(active);
    }
  }

  public issueSession(params: {
    actor: string;
    role?: 'OWNER' | 'OPERATOR';
    device: string;
    ttlMs?: number;
  }): { token: string; session: PersistedSessionRecord } {
    this.pruneExpired();
    const sessionId = `sess-${crypto.randomBytes(8).toString('hex')}`;
    const nowIso = new Date().toISOString();
    const ttlMs = params.ttlMs ?? 12 * 3600_000;
    const session: PersistedSessionRecord = {
      sessionId,
      actor: params.actor,
      role: params.role ?? 'OWNER',
      device: params.device,
      createdAt: nowIso,
      lastActiveAt: nowIso,
      expiresAtMs: Date.now() + ttlMs,
    };
    const next = [session, ...this.backing.getSessions()].slice(0, 20);
    this.backing.setSessions(next);
    return { token: signSessionToken(sessionId, this.secret), session };
  }

  public verifyToken(token: string | undefined): PersistedSessionRecord | null {
    const sessionId = verifySessionSignature(token, this.secret);
    if (!sessionId) return null;
    const nowMs = Date.now();
    const sessions = this.backing.getSessions();
    const found = sessions.find((s) => s.sessionId === sessionId);
    if (!found || nowMs > found.expiresAtMs) {
      if (found) {
        this.backing.setSessions(sessions.filter((s) => s.sessionId !== sessionId));
      }
      return null;
    }
    found.lastActiveAt = new Date(nowMs).toISOString();
    return found;
  }

  public revokeSession(sessionId: string): boolean {
    const before = this.backing.getSessions();
    const after = before.filter((s) => s.sessionId !== sessionId);
    if (after.length !== before.length) {
      this.backing.setSessions(after);
      return true;
    }
    return false;
  }

  public listActiveSessions(): PersistedSessionRecord[] {
    this.pruneExpired();
    return this.backing.getSessions();
  }
}

export function extractBearerToken(req: Pick<Request, 'headers'>): string | undefined {
  const authHeader = req.headers.authorization;
  if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
    return authHeader.slice(7).trim();
  }
  return undefined;
}

export function computeAuditHash(
  event: Omit<AuditEvent, 'hash'>,
  prevHash: string
): string {
  const canonical = JSON.stringify({
    auditId: event.auditId,
    sequence: event.sequence ?? 0,
    timestamp: event.timestamp,
    actor: event.actor,
    domain: event.domain,
    environment: event.environment,
    action: event.action,
    correlationId: event.correlationId,
    summary: event.summary,
    prevHash,
  });
  return crypto.createHash('sha256').update(canonical).digest('hex');
}

export function verifyAuditChain(eventsOldestFirst: AuditEvent[]): {
  valid: boolean;
  checkedCount: number;
  brokenAtAuditId?: string;
} {
  let prevHash = 'GENESIS';
  let checked = 0;
  for (const ev of eventsOldestFirst) {
    if (!ev.hash || !ev.prevHash || ev.prevHash !== prevHash) {
      return { valid: false, checkedCount: checked, brokenAtAuditId: ev.auditId };
    }
    const { hash, ...rest } = ev;
    const expected = computeAuditHash(rest, ev.prevHash);
    if (hash !== expected) {
      return { valid: false, checkedCount: checked, brokenAtAuditId: ev.auditId };
    }
    prevHash = hash;
    checked++;
  }
  return { valid: true, checkedCount: checked };
}

export function createRateLimiter(options: {
  windowMs: number;
  maxRequests: number;
  bucketPrefix: string;
}) {
  const hits = new Map<string, number[]>();

  return (req: Request, res: Response, next: NextFunction): void => {
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    const key = `${options.bucketPrefix}:${ip}`;
    const now = Date.now();
    const cutoff = now - options.windowMs;
    const existing = (hits.get(key) ?? []).filter((ts) => ts > cutoff);

    if (existing.length >= options.maxRequests) {
      const oldest = existing[0] ?? now;
      const retryAfterSec = Math.max(1, Math.ceil((oldest + options.windowMs - now) / 1000));
      res.setHeader('Retry-After', String(retryAfterSec));
      res.status(429).json({
        error: `Rate limit exceeded for ${options.bucketPrefix}. Retry in ${retryAfterSec}s.`,
        code: 'RATE_LIMIT_EXCEEDED',
      });
      return;
    }

    existing.push(now);
    hits.set(key, existing);

    // Opportunistic map cleanup to prevent unbounded memory growth
    if (hits.size > 1000) {
      for (const [k, timestamps] of hits.entries()) {
        if (timestamps.every((ts) => ts <= cutoff)) {
          hits.delete(k);
        }
      }
    }

    next();
  };
}
