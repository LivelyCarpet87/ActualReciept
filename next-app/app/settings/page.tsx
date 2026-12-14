'use client';
import { useState } from 'react';
import useSWR from 'swr';
import { AppShell, Container, Title, Stack, Paper, TextInput, PasswordInput, Select, Button, Group, Text } from '@mantine/core';
import { SiteNav } from '@/components/SiteNav';

const fetcher = (url: string) => fetch(url).then(r => r.json());

const ACTUAL_FIELDS = [
  { key: 'actual_server_url', label: 'Server URL', secret: false },
  { key: 'actual_session_token', label: 'Session token', secret: true },
  { key: 'actual_sync_password', label: 'Sync password', secret: true },
  { key: 'actual_sync_user', label: 'Sync user', secret: false },
];
const PROVIDER_FIELDS = [
  { key: 'openai_base_url', label: 'Provider base URL', secret: false },
  { key: 'openai_api_key', label: 'API key', secret: true },
];
const ACTUAL_SAVE_KEY = ACTUAL_FIELDS.map(f => f.key).join(',');
const PROVIDER_SAVE_KEY = [...PROVIDER_FIELDS.map(f => f.key), 'openai_model'].join(',');

function Field({ field, value, onChange }: { field: { key: string; label: string; secret: boolean }; value: string; onChange: (v: string) => void }) {
  const props = { label: field.label, placeholder: field.label, value, onChange: (e: React.ChangeEvent<HTMLInputElement>) => onChange(e.currentTarget.value), className: 'w-full sm:w-[360px]' };
  return field.secret ? <PasswordInput {...props} /> : <TextInput {...props} />;
}

export default function SettingsPage() {
  const { data: settings } = useSWR<Record<string, string>>('/api/settings', fetcher, { revalidateOnFocus: false });
  const { data: modelsData } = useSWR<{ models: string[]; error?: string }>('/api/settings/models', fetcher, { revalidateOnFocus: false });
  // Unsaved edits layer over the server values; no effect needed to seed.
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [saved, setSaved] = useState('');
  const val = (key: string) => draft[key] ?? settings?.[key] ?? '';
  const set = (key: string, value: string) => setDraft(d => ({ ...d, [key]: value }));

  const save = async (saveKey: string, keys: string[]) => {
    const body: Record<string, string> = {};
    for (const key of keys) body[key] = val(key);
    await fetch('/api/settings', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    setDraft(d => ({ ...d, ...body }));
    setSaved(saveKey);
    setTimeout(() => setSaved(''), 2000);
  };

  const models: string[] = modelsData?.models || [];

  return (
    <AppShell header={{ height: 60 }} padding="md">
      <SiteNav />
      <AppShell.Main>
        <Container size="md">
          <Title order={3} mb="md">Settings</Title>
          <Stack gap="md">
            <Paper p="md" withBorder className="sm:w-fit">
              <Title order={5} mb="sm">Actual Budget connection</Title>
              <Stack gap="sm">
                {ACTUAL_FIELDS.map(f => <Field key={f.key} field={f} value={val(f.key)} onChange={v => set(f.key, v)} />)}
                <Group>
                  <Button onClick={() => save(ACTUAL_SAVE_KEY, ACTUAL_FIELDS.map(f => f.key))}>Save</Button>
                  {saved === ACTUAL_SAVE_KEY ? <Text c="teal" size="sm">Saved; the budget worker restarts with these settings.</Text> : null}
                </Group>
              </Stack>
            </Paper>
            <Paper p="md" withBorder className="sm:w-fit">
              <Title order={5} mb="sm">LLM provider</Title>
              <Stack gap="sm">
                {PROVIDER_FIELDS.map(f => <Field key={f.key} field={f} value={val(f.key)} onChange={v => set(f.key, v)} />)}
                {models.length > 0 ? (
                  <Select label="Model" searchable data={models} value={val('openai_model') || null} onChange={v => set('openai_model', v || '')} className="w-full sm:w-[360px]" placeholder="Select model" />
                ) : (
                  <TextInput label="Model" value={val('openai_model')} onChange={e => set('openai_model', e.currentTarget.value)} className="w-full sm:w-[360px]" placeholder={modelsData?.error ? `Provider unreachable (${modelsData.error}) — type the model id` : 'Model id'} />
                )}
                <Group>
                  <Button onClick={() => save(PROVIDER_SAVE_KEY, [...PROVIDER_FIELDS.map(f => f.key), 'openai_model'])}>Save</Button>
                  {saved === PROVIDER_SAVE_KEY ? <Text c="teal" size="sm">Saved; new parse jobs use these settings.</Text> : null}
                </Group>
              </Stack>
            </Paper>
          </Stack>
        </Container>
      </AppShell.Main>
    </AppShell>
  );
}