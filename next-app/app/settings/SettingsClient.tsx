'use client';
import { useState } from 'react';
import useSWR from 'swr';
import { AppShell, Container, Title, Stack, Paper, TextInput, PasswordInput, Select, Button, Group, Text, Switch, Modal, NumberInput } from '@mantine/core';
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

type SyncState = {
  last_sync_ok_at: string | null;
  last_error: string | null;
  last_error_at: string | null;
  commands: { id: string; kind: string; status: string; error: string | null; updated_at: string }[];
};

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
  const { data: syncState, mutate: mutateSync } = useSWR<SyncState>('/api/actual/sync', fetcher, { revalidateOnFocus: false, refreshInterval: 30000 });
  const [confirmReset, setConfirmReset] = useState(false);
  const sendSyncCommand = async (action: 'resync' | 'reset') => {
    await fetch('/api/actual/sync', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action }) });
    mutateSync();
  };
  // ISO timestamps compare lexicographically; an error newer than the last
  // successful sync is stale noise once a later sync has worked.
  const showSyncError = !!syncState?.last_error && (!syncState.last_sync_ok_at || (syncState.last_error_at ?? '') > syncState.last_sync_ok_at);

  return (
    <AppShell header={{ height: 60 }} padding="md">
      <SiteNav />
      <AppShell.Main>
        <Container size="md">
          <Title order={3} mb="md">Settings</Title>
          <Stack gap="md">
            <Paper p="md" withBorder className="w-full sm:w-[480px]">
              <Title order={5} mb="sm">Actual Budget connection</Title>
              <Stack gap="sm">
                {ACTUAL_FIELDS.map(f => <Field key={f.key} field={f} value={val(f.key)} onChange={v => set(f.key, v)} />)}
                <Group>
                  <Button onClick={() => save(ACTUAL_SAVE_KEY, ACTUAL_FIELDS.map(f => f.key))}>Save</Button>
                  {saved === ACTUAL_SAVE_KEY ? <Text c="teal" size="sm">Saved; the budget worker reconnects with these settings.</Text> : null}
                </Group>
              </Stack>
            </Paper>
            <Paper p="md" withBorder className="w-full sm:w-[480px]">
              <Title order={5} mb="sm">Budget worker sync</Title>
              <Stack gap="xs">
                <Text size="sm">Last successful sync: {syncState?.last_sync_ok_at ? new Date(syncState.last_sync_ok_at).toLocaleString() : 'never'}</Text>
                {showSyncError ? (
                  <Text size="sm" c="red">Last sync error{syncState?.last_error_at ? ` (${new Date(syncState.last_error_at).toLocaleString()})` : ''}: {syncState?.last_error}</Text>
                ) : null}
                {syncState?.commands?.length ? (
                  <Text size="sm" c="dimmed">Last command: {syncState.commands[0].kind} — {syncState.commands[0].status}{syncState.commands[0].error ? `: ${syncState.commands[0].error}` : ''}</Text>
                ) : null}
                <Group>
                  <Button variant="light" onClick={() => sendSyncCommand('resync')}>Resync</Button>
                  <Button variant="light" color="red" onClick={() => setConfirmReset(true)}>Reset local from server</Button>
                </Group>
                <Group align="flex-end">
                  <NumberInput
                    label="Scheduled sync interval (minutes; 0 disables)"
                    value={val('sync_interval_minutes') === '' ? undefined : parseInt(val('sync_interval_minutes'), 10)}
                    onChange={v => set('sync_interval_minutes', v === null || v === '' ? '' : String(v))}
                    min={0}
                    className="w-full sm:w-[240px]"
                  />
                  <Button onClick={() => save('SYNC_INTERVAL_SAVE_KEY', ['sync_interval_minutes'])}>Save</Button>
                  {saved === 'SYNC_INTERVAL_SAVE_KEY' ? <Text c="teal" size="sm">Saved; the budget worker applies it.</Text> : null}
                </Group>
                <Text size="xs" c="dimmed">Resync reconciles the local cache with the server. Reset discards the local cache and re-downloads from the server, which is authoritative.</Text>
              </Stack>
              <Modal opened={confirmReset} onClose={() => setConfirmReset(false)} title="Reset local cache?">
                <Text size="sm">This deletes the local budget cache and re-downloads it from the Actual server. Local-only changes will be lost.</Text>
                <Group justify="flex-end" mt="md">
                  <Button variant="default" onClick={() => setConfirmReset(false)}>Cancel</Button>
                  <Button color="red" onClick={() => { setConfirmReset(false); sendSyncCommand('reset'); }}>Reset</Button>
                </Group>
              </Modal>
            </Paper>
            <Paper p="md" withBorder className="w-full sm:w-[480px]">
              <Title order={5} mb="sm">Submission mode</Title>
              <Switch
                label="Dry run: validate imports without writing to Actual"
                checked={val('dry_run') === 'true'}
                onChange={e => set('dry_run', e.currentTarget.checked ? 'true' : 'false')}
              />
              <Group mt="sm">
                <Button onClick={() => save('DRY_SAVE_KEY', ['dry_run'])}>Save</Button>
                {saved === 'DRY_SAVE_KEY' ? <Text c="teal" size="sm">Saved; the budget worker applies it.</Text> : null}
              </Group>
            </Paper>
            <Paper p="md" withBorder className="w-full sm:w-[480px]">
              <Title order={5} mb="sm">Model learning</Title>
              <Switch
                label="Let the model remember corrections (aliases + memory notes) across parses"
                checked={val('learning') === 'true'}
                onChange={e => set('learning', e.currentTarget.checked ? 'true' : 'false')}
              />
              <Group mt="sm">
                <Button onClick={() => save('LEARNING_SAVE_KEY', ['learning'])}>Save</Button>
                {saved === 'LEARNING_SAVE_KEY' ? <Text c="teal" size="sm">Saved; new parse jobs use this setting.</Text> : null}
              </Group>
              <Text size="xs" c="dimmed" mt="xs">
                When on, the model may call its <code>remember</code> tool to store an alias or a short memory note
                after parsing. Notes are capped and shown on the Aliases page, where you can edit or delete them.
              </Text>
            </Paper>
            <Paper p="md" withBorder className="w-full sm:w-[480px]">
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