import { oidcConfig, exchangeAndIdentify, redirectUriFor } from '@/lib/oidc';
import { createUser, findUserByEmail, isFirstUser, newSession, parseCookie, promoteToAdmin, sessionCookie, type User } from '@/lib/auth';
import { getSystemSetting } from '@/lib/settings';

/** OAuth callback: validates the state cookie, exchanges the code, links or
 *  creates the account by email claim, and establishes a normal session.
 *  Auto-creating unknown OIDC users requires the registration_oidc flag; a
 *  groups claim containing OIDC_ADMIN_GROUP grants the admin role. */
export async function GET(req: Request) {
  const cfg = oidcConfig();
  if (!cfg || getSystemSetting('oidc_login') !== 'true') return new Response('OAuth not configured', { status: 404 });
  const url = new URL(req.url);
  const code = url.searchParams.get('code');
  const state = url.searchParams.get('state');
  const cookieState = parseCookie(req.headers.get('cookie') || '', 'oidc_state');
  const fail = (reason: string) => new Response(null, { status: 302, headers: { Location: `/login?error=${reason}` } });
  if (!code || !state || !cookieState || state !== cookieState) return fail('oauth');

  let identity;
  try {
    identity = await exchangeAndIdentify(cfg, code, redirectUriFor(req));
  } catch (e) {
    const cause = e instanceof Error ? e.cause : undefined;
    const code = cause && typeof cause === 'object' && 'code' in cause ? String(cause.code) : '';
    console.error('[oauth] code exchange failed:', e instanceof Error ? e.message : String(e), code ? `(${code})` : '');
    return fail('oauth');
  }

  let user: User | null = findUserByEmail(identity.email);
  if (!user) {
    if (getSystemSetting('registration_oidc') !== 'true') return fail('registration');
    // First account bootstraps the admin role, same rule as password registration.
    user = createUser(identity.email, Math.random().toString(36).slice(2), isFirstUser());
  }
  const adminGroup = getSystemSetting('oidc_admin_group');
  if (adminGroup && identity.groups.includes(adminGroup) && user.is_admin !== 1) promoteToAdmin(user.id);

  const token = newSession(user.id);
  const secure = req.url.startsWith('https://') ? '; Secure' : '';
  return new Response(null, {
    status: 302,
    headers: {
      Location: '/',
      'Set-Cookie': [sessionCookie(token), `oidc_state=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0${secure}`].join(', '),
    },
  });
}