/**
 * Generic OIDC authorization-code sign-in, dormant unless OIDC_DISCOVERY_URL and
 * OIDC_CLIENT_ID are set (then /login offers an SSO button). The discovery URL
 * points at the provider's /.well-known/openid-configuration document; all other
 * endpoints are derived from it. Only the confidential-client flow is implemented:
 * the client secret is sent at token exchange; public clients would need PKCE
 * (out of scope). Identity comes from the userinfo endpoint's `email` claim;
 * accounts are linked to password accounts by email.
 */
import { randomBytes } from 'crypto';
import { z } from 'zod';
import { getSystemSetting } from './settings';

export type OidcConfig = { discoveryUrl: string; clientId: string; clientSecret: string };

const EndpointsSchema = z.object({
  authorization_endpoint: z.string(),
  token_endpoint: z.string(),
  userinfo_endpoint: z.string().optional(),
});
const TokenResponseSchema = z.object({ access_token: z.string().optional() });
const UserinfoSchema = z.object({
  email: z.string().optional(),
  // Providers vary: JSON array or space-separated string.
  groups: z.union([z.array(z.string()), z.string()]).optional(),
});

type Endpoints = z.infer<typeof EndpointsSchema>;

export function oidcConfig(): OidcConfig | null {
  // Env vars lock the provider config when set; otherwise the admin-configured
  // system settings supply it (see lib/settings.ts OIDC_ENV_LOCKS).
  const discoveryUrl = (process.env.OIDC_DISCOVERY_URL || getSystemSetting('oidc_discovery_url'))?.trim();
  const clientId = process.env.OIDC_CLIENT_ID || getSystemSetting('oidc_client_id');
  if (!discoveryUrl || !clientId) return null;
  const clientSecret = process.env.OIDC_CLIENT_SECRET || getSystemSetting('oidc_client_secret');
  return { discoveryUrl, clientId, clientSecret };
}

let discovered: Endpoints | null = null;

/** Provider endpoints, cached after the first discovery. */
export async function endpoints(): Promise<Endpoints> {
  const cfg = oidcConfig();
  if (!cfg) throw new Error('OAuth not configured');
  if (discovered) return discovered;
  const res = await fetch(cfg.discoveryUrl);
  if (!res.ok) throw new Error(`OIDC discovery failed (${res.status})`);
  discovered = EndpointsSchema.parse(await res.json());
  return discovered;
}

export function newState(): string {
  return randomBytes(16).toString('hex');
}

/** Absolute callback URL the provider must redirect to. Taken from the request
 *  Host header (a reverse proxy may rewrite it; behind a proxy send
 *  X-Forwarded-Proto) so port mappings work without extra config. */
export function redirectUriFor(req: Request): string {
  const host = req.headers.get('host') || new URL(req.url).host;
  const proto = req.headers.get('x-forwarded-proto')?.split(',')[0].trim() || 'http';
  return `${proto}://${host}/api/auth/oauth/callback`;
}

export type OidcIdentity = { email: string; groups: string[] };

/** Exchange the code, read the email + groups claims. Throws on any protocol failure. */
export async function exchangeAndIdentify(cfg: OidcConfig, code: string, redirectUri: string): Promise<OidcIdentity> {
  const eps = await endpoints();
  const body = new URLSearchParams({
    grant_type: 'authorization_code',
    code,
    redirect_uri: redirectUri,
    client_id: cfg.clientId,
  });
  if (cfg.clientSecret) body.set('client_secret', cfg.clientSecret);
  const tok = await fetch(eps.token_endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  });
  if (!tok.ok) throw new Error(`token exchange failed (${tok.status})`);
  const accessToken = TokenResponseSchema.parse(await tok.json()).access_token;
  if (!accessToken) throw new Error('token response had no access_token');
  if (!eps.userinfo_endpoint) throw new Error('discovery document does not advertise userinfo_endpoint');
  const ui = await fetch(eps.userinfo_endpoint, { headers: { Authorization: `Bearer ${accessToken}` } });
  if (!ui.ok) throw new Error(`userinfo failed (${ui.status})`);
  const claims = UserinfoSchema.parse(await ui.json());
  if (!claims.email) throw new Error('userinfo had no email');
  const groups = Array.isArray(claims.groups)
    ? claims.groups
    : typeof claims.groups === 'string'
      ? claims.groups.split(/\s+/).filter(Boolean)
      : [];
  return { email: claims.email, groups };
}