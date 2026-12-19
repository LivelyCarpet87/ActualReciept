/**
 * Server-component session gate. Next 16 middleware runs on the Edge runtime
 * (no better-sqlite3), so pages gate themselves here instead of middleware.ts.
 */
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { resolveSession, type User } from './auth.ts';

/** Returns the session user or redirects anonymous visitors to /login. */
export async function requireSessionUser(): Promise<User> {
  const store = await cookies();
  const user = resolveSession(store.get('session')?.value);
  if (!user) redirect('/login');
  return user;
}