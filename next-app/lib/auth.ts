/**
 * Password auth for the web runtime: scrypt hashes + opaque DB-backed
 * sessions delivered as an httpOnly cookie. No JWTs, no extra dependencies.
 * Only Next.js route handlers / server components import this; worker
 * processes never do.
 */
import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import db from './db.ts';

export const SESSION_COOKIE = 'session';
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

export type User = { id: string; email: string; is_admin: number };
type UserRow = User & { password_hash: string };

export function hashPassword(password: string): string {
  const salt = randomBytes(16).toString('hex');
  return `${salt}:${scryptSync(password, salt, 64).toString('hex')}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const [salt, hash] = stored.split(':');
  if (!salt || !hash) return false;
  const candidate = scryptSync(password, salt, 64);
  const expected = Buffer.from(hash, 'hex');
  return candidate.length === expected.length && timingSafeEqual(candidate, expected);
}

export function findUserByEmail(email: string): UserRow | null {
  return (db.prepare('SELECT id, email, password_hash, is_admin FROM users WHERE email = ?').get(email) as UserRow) ?? null;
}

export function createUser(email: string, password: string, isAdmin = false): User {
  const id = randomBytes(16).toString('hex');
  db.prepare('INSERT INTO users (id, email, password_hash, is_admin, created_at) VALUES (?, ?, ?, ?, ?)')
    .run(id, email, hashPassword(password), isAdmin ? 1 : 0, new Date().toISOString());
  return { id, email, is_admin: isAdmin ? 1 : 0 };
}

/** True until the first account exists; the first registrant becomes admin. */
export function isFirstUser(): boolean {
  return !db.prepare('SELECT 1 FROM users LIMIT 1').get();
}

export function promoteToAdmin(userId: string): void {
  db.prepare('UPDATE users SET is_admin = 1 WHERE id = ?').run(userId);
}

export function newSession(userId: string): string {
  // Opportunistic cleanup so expired sessions don't accumulate.
  db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(new Date().toISOString());
  const id = randomBytes(32).toString('hex');
  db.prepare('INSERT INTO sessions (id, user_id, expires_at) VALUES (?, ?, ?)')
    .run(id, userId, new Date(Date.now() + SESSION_TTL_MS).toISOString());
  return id;
}

export function deleteSession(id: string) {
  db.prepare('DELETE FROM sessions WHERE id = ?').run(id);
}

export function resolveSession(token: string | null | undefined): User | null {
  if (!token) return null;
  const row = db
    .prepare('SELECT u.id, u.email, u.is_admin FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.id = ? AND s.expires_at > ?')
    .get(token, new Date().toISOString());
  return (row as User) ?? null;
}

/** Set-Cookie value establishing the session. */
export function sessionCookie(token: string): string {
  return `${SESSION_COOKIE}=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}`;
}

/** Set-Cookie value expiring the session (logout). */
export function clearedSessionCookie(): string {
  return `${SESSION_COOKIE}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0`;
}

export function parseCookie(header: string | null, name: string): string | null {
  if (!header) return null;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx < 0) continue;
    if (part.slice(0, idx).trim() === name) return part.slice(idx + 1).trim();
  }
  return null;
}

/** Session user with is_admin=1, else null (route answers 403). */
export function requireAdmin(req: Request): User | null {
  const user = requireUser(req);
  return user && user.is_admin === 1 ? user : null;
}

/** Session user for an incoming request, or null. Routes: `if (!user) return unauthorized()`. */
export function requireUser(req: Request): User | null {
  return resolveSession(parseCookie(req.headers.get('cookie'), SESSION_COOKIE));
}

export function unauthorized(): Response {
  return new Response(JSON.stringify({ error: 'Unauthorized' }), {
    status: 401,
    headers: { 'Content-Type': 'application/json' },
  });
}