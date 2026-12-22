'use client';
import { useState } from 'react';
import { AppShell, Container, Paper, Title, Text, TextInput, PasswordInput, Button, Stack, Group, Table, Badge, Checkbox, Switch } from '@mantine/core';
import useSWR from 'swr';
import { SiteNav } from '@/components/SiteNav';

type UserRow = { id: string; email: string; is_admin: number; created_at: string };
type SystemFlags = { registration_password: string; registration_oidc: string; password_login: string; oidc_login: string };
type SystemValues = SystemFlags & { oidc_discovery_url: string; oidc_client_id: string; oidc_client_secret: string; oidc_admin_group: string };
type LockedMap = Record<keyof SystemValues, boolean>;

const fetcher = (url: string) => fetch(url).then(r => r.json());

const FLAG_LABELS: { key: keyof SystemFlags; label: string; hint: string }[] = [
  { key: 'password_login', label: 'Password login', hint: 'Email+password sign-in on /login' },
  { key: 'registration_password', label: 'Password registration', hint: 'Public "create account" on /login' },
  { key: 'oidc_login', label: 'OIDC login', hint: 'Allow single sign-on when the provider is configured' },
  { key: 'registration_oidc', label: 'OIDC auto-registration', hint: 'Unknown SSO identities get an account' },
];

const OIDC_FIELDS: { key: keyof SystemValues; label: string; secret?: boolean; hint: string; env?: string }[] = [
  { key: 'oidc_discovery_url', label: 'Discovery URL', env: 'OIDC_DISCOVERY_URL', hint: 'Provider OIDC discovery document, e.g. https://idp.example.com/.well-known/openid-configuration' },
  { key: 'oidc_client_id', label: 'Client ID', env: 'OIDC_CLIENT_ID', hint: 'Confidential client id issued by the provider' },
  { key: 'oidc_client_secret', label: 'Client secret', secret: true, env: 'OIDC_CLIENT_SECRET', hint: 'Sent at token exchange; blank for public clients' },
  { key: 'oidc_admin_group', label: 'Admin group claim', env: 'OIDC_ADMIN_GROUP', hint: 'A groups-claim value that grants the admin role on SSO sign-in' },
];

/** Admin console: user directory, admin-provisioned accounts, system flags. */
export default function AdminClient() {
  const { data, mutate } = useSWR<{ users: UserRow[] }>('/api/admin/users', fetcher, { revalidateOnFocus: false });
  const { data: cfg, mutate: mutateCfg } = useSWR<{ values: SystemValues; locked: LockedMap }>('/api/admin/settings', fetcher, { revalidateOnFocus: false });
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [asAdmin, setAsAdmin] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Local edits to OIDC text fields; flushed on blur (no save button).
  const [oidcDraft, setOidcDraft] = useState<Partial<Record<keyof SystemValues, string>>>({});

  const values = cfg?.values;
  const locked = cfg?.locked;

  const addUser = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/admin/users', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password, is_admin: asAdmin }),
      });
      if (!res.ok) throw new Error((await res.json().catch(() => ({})))?.error || `Request failed (${res.status})`);
      setEmail('');
      setPassword('');
      setAsAdmin(false);
      mutate();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const setFlag = async (key: keyof SystemFlags, on: boolean) => {
    const next = { ...values, [key]: on ? 'true' : 'false' } as SystemValues;
    mutateCfg({ values: next, locked: locked as LockedMap }, { revalidate: false });
    await fetch('/api/admin/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ [key]: on }),
    });
    mutateCfg();
  };

  const putOidc = async (key: keyof SystemValues, value: string) => {
    setOidcDraft(d => ({ ...d, [key]: value }));
    await fetch('/api/admin/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ [key]: value }),
    });
    mutateCfg();
  };

  return (
    <AppShell header={{ height: 60 }} padding="md">
      <SiteNav />
      <AppShell.Main>
        <Container size={720} py="md">
          <Stack gap="md">
            <Title order={2}>Admin</Title>
          {values ? (
            <Paper withBorder p="md" className="w-full">
              <Title order={4} mb="sm">Access</Title>
              <Stack gap="sm">
                {FLAG_LABELS.map(f => (
                  <Group key={f.key} justify="space-between" wrap="nowrap" className="min-w-0">
                    <div className="min-w-0">
                      <Text size="sm" fw={500} className="break-words">{f.label}</Text>
                      <Text size="xs" c="dimmed" className="break-words">{f.hint}</Text>
                    </div>
                    <Switch checked={values[f.key] === 'true'} onChange={e => setFlag(f.key, e.currentTarget.checked)} />
                  </Group>
                ))}
              </Stack>
            </Paper>
          ) : null}
          {values ? (
            <Paper withBorder p="md" className="w-full">
              <Title order={4} mb="sm">Single sign-on (OIDC)</Title>
              <Text size="xs" c="dimmed" mb="sm" className="break-words">
                Fields locked by an environment variable show a lock badge and cannot be changed here —
                unset the env var to edit them from the UI.
              </Text>
              <Stack gap="sm">
                {OIDC_FIELDS.map(f => {
                  const isLocked = !!locked?.[f.key];
                  const value = oidcDraft[f.key] ?? values[f.key] ?? '';
                  const props = {
                    label: f.label,
                    placeholder: f.hint,
                    value,
                    disabled: isLocked,
                    onChange: (e: React.ChangeEvent<HTMLInputElement>) => setOidcDraft(d => ({ ...d, [f.key]: e.currentTarget.value })),
                    onBlur: () => { if (!isLocked && (oidcDraft[f.key] ?? '') !== (values[f.key] ?? '')) putOidc(f.key, oidcDraft[f.key] ?? ''); },
                    className: 'w-full',
                  };
                  return (
                    <div key={f.key} className="min-w-0">
                      {f.secret ? <PasswordInput {...props} autoComplete="off" /> : <TextInput {...props} autoComplete="off" />}
                      <Text size="xs" c={isLocked ? 'orange' : 'dimmed'} className="break-words">
                        {isLocked ? `Locked by env (${f.env})` : f.hint}
                      </Text>
                    </div>
                  );
                })}
                {locked?.oidc_discovery_url && locked.oidc_client_id ? (
                  <Text size="xs" c="teal" className="break-words">OIDC sign-in is active; the SSO button appears on /login while the OIDC login flag is on.</Text>
                ) : null}
              </Stack>
            </Paper>
          ) : null}
          <Paper withBorder p="md" className="w-full">
            <Title order={4} mb="sm">Add user</Title>
            <Stack gap="sm">
              <TextInput label="Email" value={email} onChange={e => setEmail(e.currentTarget.value)} autoComplete="off" className="w-full" />
              <PasswordInput label="Password" value={password} onChange={e => setPassword(e.currentTarget.value)} autoComplete="new-password" className="w-full" />
              <Checkbox label="Grant admin" checked={asAdmin} onChange={e => setAsAdmin(e.currentTarget.checked)} />
              {error ? <Text c="red" size="sm" className="break-words">{error}</Text> : null}
              <Group>
                <Button onClick={addUser} loading={busy} disabled={!email || password.length < 8}>Create</Button>
              </Group>
            </Stack>
          </Paper>
          <Paper withBorder p="md" className="w-full overflow-x-auto">
            <Title order={4} mb="sm">Users</Title>
            <Table>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>Email</Table.Th>
                  <Table.Th>Role</Table.Th>
                  <Table.Th>Created</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {(data?.users ?? []).map(u => (
                  <Table.Tr key={u.id}>
                    <Table.Td className="break-all">{u.email}</Table.Td>
                    <Table.Td>{u.is_admin === 1 ? <Badge color="teal">admin</Badge> : <Badge color="gray">user</Badge>}</Table.Td>
                    <Table.Td className="whitespace-nowrap">{new Date(u.created_at).toLocaleString()}</Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          </Paper>
          </Stack>
        </Container>
      </AppShell.Main>
    </AppShell>
  );
}