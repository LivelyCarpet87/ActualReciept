'use client';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Container, Paper, Title, Text, TextInput, PasswordInput, Button, Stack, Group } from '@mantine/core';

type AuthConfig = { password_login: string; registration_password: string; registration_oidc: string; oidc_login: string; sso: boolean };

export default function LoginPage() {
  const router = useRouter();
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(() => {
    if (typeof window === 'undefined') return null;
    const p = new URLSearchParams(window.location.search).get('error');
    if (p === 'oauth') return 'SSO sign-in failed; try password or retry.';
    if (p === 'registration') return 'Registration is disabled; ask an admin to add you.';
    return null;
  });
  const [busy, setBusy] = useState(false);
  const [cfg, setCfg] = useState<AuthConfig | null>(null);

  useEffect(() => {
    fetch('/api/auth/config').then(r => r.json()).then(setCfg).catch(() => {});
  }, []);

  const passwordLoginOn = cfg?.password_login !== 'false';
  const registerOn = cfg?.registration_password !== 'false';

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(mode === 'register' ? '/api/auth/register' : '/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password }),
      });
      if (res.ok) {
        router.replace('/');
        router.refresh();
        return;
      }
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      setError(data.error || `Request failed (${res.status})`);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Container size={420} className="min-h-screen flex items-center">
      <Paper withBorder shadow="md" p="md" w="100%">
        <Title order={2} mb="md">ActualReciept</Title>
        <Stack gap="sm">
          {passwordLoginOn ? (
            <>
              <TextInput label="Email" value={email} onChange={e => setEmail(e.currentTarget.value)} autoComplete="email" />
              <PasswordInput
                label="Password"
                value={password}
                onChange={e => setPassword(e.currentTarget.value)}
                autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
                onKeyDown={e => { if (e.key === 'Enter') submit(); }}
              />
              <Button onClick={submit} loading={busy} disabled={!email || !password}>
                {mode === 'register' ? 'Create account' : 'Sign in'}
              </Button>
              {registerOn ? (
                <Group justify="center">
                  <Text
                    component="button"
                    c="teal"
                    size="sm"
                    style={{ cursor: 'pointer', background: 'none', border: 'none' }}
                    onClick={() => setMode(mode === 'login' ? 'register' : 'login')}
                  >
                    {mode === 'login' ? 'No account? Register' : 'Have an account? Sign in'}
                  </Text>
                </Group>
              ) : null}
            </>
          ) : (
            <Text size="sm" c="dimmed">Password login is disabled; use single sign-on.</Text>
          )}
          {cfg?.sso ? (
            <Button variant="default" component="a" href="/api/auth/oauth/start">
              Sign in with SSO
            </Button>
          ) : null}
          {error ? <Text c="red" size="sm">{error}</Text> : null}
        </Stack>
      </Paper>
    </Container>
  );
}