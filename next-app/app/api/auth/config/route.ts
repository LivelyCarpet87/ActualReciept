import { oidcConfig } from '@/lib/oidc';
import { getSystemSetting, systemSettings } from '@/lib/settings';

/** Public auth configuration for the /login page: which registration paths
 *  and login methods are enabled. Open by design (the login page must know
 *  before a session exists). */
export async function GET() {
  const sso = oidcConfig() !== null && getSystemSetting('oidc_login') === 'true';
  return Response.json({ ...systemSettings(), sso });
}