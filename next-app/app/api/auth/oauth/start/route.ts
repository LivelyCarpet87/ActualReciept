import { oidcConfig, endpoints, newState, redirectUriFor } from '@/lib/oidc';
import { getSystemSetting } from '@/lib/settings';

/** Redirects the browser to the provider's authorize endpoint; the state is
 *  double-checked (cookie + query) at the callback. 404 when unconfigured so
 *  the dormant feature leaves no trace. */
export async function GET(req: Request) {
  const cfg = oidcConfig();
  if (!cfg || getSystemSetting('oidc_login') !== 'true') return new Response('OAuth not configured', { status: 404 });
  let eps;
  try {
    eps = await endpoints();
  } catch (e) {
    return new Response(`OIDC discovery failed: ${e instanceof Error ? e.message : String(e)}`, { status: 502 });
  }
  const state = newState();
  const redirectUri = redirectUriFor(req);
  const auth = new URL(eps.authorization_endpoint);
  auth.searchParams.set('response_type', 'code');
  auth.searchParams.set('client_id', cfg.clientId);
  auth.searchParams.set('redirect_uri', redirectUri);
  auth.searchParams.set('state', state);
  auth.searchParams.set('scope', 'openid email profile');
  const secure = req.url.startsWith('https://') ? '; Secure' : '';
  return new Response(null, {
    status: 302,
    headers: { Location: auth.toString(), 'Set-Cookie': `oidc_state=${state}; HttpOnly; SameSite=Lax; Path=/; Max-Age=600${secure}` },
  });
}