'use client';
import { useState } from 'react';
import { Container, Paper, Title, Text, TextInput, PasswordInput, Button, Stack, Group, Table, Badge, Checkbox, Switch } from '@mantine/core';
import useSWR from 'swr';

type UserRow = { id: string; email: string; is_admin: number; created_at: string };
type SystemFlags = { registration_password: string; registration_oidc: string; password_login: string; oidc_login: string };

const fetcher = (url: string) => fetch(url).then(r => r.json());

const FLAG_LABELS: { key: keyof SystemFlags; label: string; hint: string }[] = [
  { key: 'password_login', label: 'Password login', hint: 'Email+password sign-in on /login' },
  { key: 'registration_password', label: 'Password registration', hint: 'Public "create account" on /login' },
  { key: 'oidc_login', label: 'OIDC login', hint: 'Allow single sign-on when the provider is configured' },
  { key: 'registration_oidc', label: 'OIDC auto-registration', hint: 'Unknown SSO identities get an account' },
];

/** Admin console: user directory, admin-provisioned accounts, system flags. */
export default function AdminClient() {
  const { data, mutate } = useSWR<{ users: UserRow[] }>('/api/admin/users', fetcher, { revalidateOnFocus: false });
  const { data: flags, mutate: mutateFlags } = useSWR<SystemFlags>('/api/admin/settings', fetcher, { revalidateOnFocus: false });
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [asAdmin, setAsAdmin] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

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
    const next = { ...flags, [key]: on ? 'true' : 'false' } as SystemFlags;
    mutateFlags(next, { revalidate: false });
    await fetch('/api/admin/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ [key]: on }),
    });
    mutateFlags();
  };

  return (
    <Container size={720} py="md">
      <Stack gap="md">
        <Title order={2}>Admin</Title>
        {flags ? (
          <Paper withBorder p="md">
            <Title order={4} mb="sm">Access</Title>
            <Stack gap="sm">
              {FLAG_LABELS.map(f => (
                <Group key={f.key} justify="space-between">
                  <div>
                    <Text size="sm" fw={500}>{f.label}</Text>
                    <Text size="xs" c="dimmed">{f.hint}</Text>
                  </div>
                  <Switch checked={flags[f.key] === 'true'} onChange={e => setFlag(f.key, e.currentTarget.checked)} />
                </Group>
              ))}
            </Stack>
          </Paper>
        ) : null}
        <Paper withBorder p="md">
          <Title order={4} mb="sm">Add user</Title>
          <Stack gap="sm">
            <TextInput label="Email" value={email} onChange={e => setEmail(e.currentTarget.value)} autoComplete="off" />
            <PasswordInput label="Password" value={password} onChange={e => setPassword(e.currentTarget.value)} autoComplete="new-password" />
            <Checkbox label="Grant admin" checked={asAdmin} onChange={e => setAsAdmin(e.currentTarget.checked)} />
            {error ? <Text c="red" size="sm">{error}</Text> : null}
            <Group>
              <Button onClick={addUser} loading={busy} disabled={!email || password.length < 8}>Create</Button>
            </Group>
          </Stack>
        </Paper>
        <Paper withBorder p="md">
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
                  <Table.Td>{u.email}</Table.Td>
                  <Table.Td>{u.is_admin === 1 ? <Badge color="teal">admin</Badge> : <Badge color="gray">user</Badge>}</Table.Td>
                  <Table.Td>{new Date(u.created_at).toLocaleString()}</Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </Paper>
      </Stack>
    </Container>
  );
}