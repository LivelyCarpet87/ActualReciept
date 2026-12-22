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

type SyncState = {
  last_sync_ok_at: string | null;
  last_error: string | null;
  last_error_at: string | null;
  commands: { id: string; kind: string; status: string; error: string | null; updated_at: string }[];
};

function Field({ field, value, onChange }: { field: { key: string; label: string; secret: boolean }; value: string; onChange: (v: string) => void }) {
  const props = { label: field.label, placeholder: field.label, value, onChange: (e: React.ChangeEvent<HTMLInputElement>) => onChange(e.currentTarget.value), className: 'w-full' };
  return field.secret ? <PasswordInput {...props} /> : <TextInput {...props} />;
}

export default function SettingsPage() {
  const { data: settings } = useSWR<Record<string, string>>('/api/settings', fetcher, { revalidateOnFocus: false });
  const { data: modelsData } = useSWR<{ models: string[]; error?: string }>('/api/settings/models', fetcher, { revalidateOnFocus: false });
  // Unsaved edits layer over the server values; no effect needed to seed.
  const [draft, setDraft] = useState<Record<string, string>>({});
  const val = (key: string) => draft[key] ?? settings?.[key] ?? '';
  const set = (key: string, value: string) => setDraft(d => ({ ...d, [key]: value }));

  // Autosave: each control PUTs its own key; no save buttons anywhere.
  const put = async (body: Record<string, string>) => {
    setDraft(d => ({ ...d, ...body }));
    await fetch('/api/settings', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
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
            <Paper p="md" withBorder className="w-full">
              <Title order={5} mb="sm">Actual Budget connection</Title>
              <Text size="xs" c="dimmed" mb="sm" className="break-words">Credentials for the budget worker; it reconnects with these on change.</Text>
              <Stack gap="sm">
                {ACTUAL_FIELDS.map(f => <Field key={f.key} field={f} value={val(f.key)} onChange={v => put({ [f.key]: v })} />)}
              </Stack>
            </Paper>
            <Paper p="md" withBorder className="w-full">
              <Title order={5} mb="sm">Budget worker</Title>
              <Stack gap="sm">
                <Text size="sm" className="break-words">Last successful sync: {syncState?.last_sync_ok_at ? new Date(syncState.last_sync_ok_at).toLocaleString() : 'never'}</Text>
                {showSyncError ? (
                  <Text size="sm" c="red" className="break-words">Last sync error{syncState?.last_error_at ? ` (${new Date(syncState.last_error_at).toLocaleString()})` : ''}: {syncState?.last_error}</Text>
                ) : null}
                {syncState?.commands?.length ? (
                  <Text size="sm" c="dimmed" className="break-words">Last command: {syncState.commands[0].kind} — {syncState.commands[0].status}{syncState.commands[0].error ? `: ${syncState.commands[0].error}` : ''}</Text>
                ) : null}
                <Group>
                  <Button variant="light" onClick={() => sendSyncCommand('resync')}>Resync</Button>
                  <Button variant="light" color="red" onClick={() => setConfirmReset(true)}>Reset local from server</Button>
                </Group>
                <NumberInput
                  label="Scheduled sync interval (minutes; 0 disables)"
                  description="The budget worker syncs with the Actual server on this interval."
                  value={val('sync_interval_minutes') === '' ? undefined : parseInt(val('sync_interval_minutes'), 10)}
                  onChange={v => put({ sync_interval_minutes: v === null || v === '' ? '' : String(v) })}
                  min={0}
                  className="w-full sm:w-[320px]"
                />
                <Text size="xs" c="dimmed" className="break-words">Resync reconciles the local cache with the server. Reset discards the local cache and re-downloads from the server, which is authoritative.</Text>
              </Stack>
              <Modal opened={confirmReset} onClose={() => setConfirmReset(false)} title="Reset local cache?">
                <Text size="sm">This deletes the local budget cache and re-downloads it from the Actual server. Local-only changes will be lost.</Text>
                <Group justify="flex-end" mt="md">
                  <Button variant="default" onClick={() => setConfirmReset(false)}>Cancel</Button>
                  <Button color="red" onClick={() => { setConfirmReset(false); sendSyncCommand('reset'); }}>Reset</Button>
                </Group>
              </Modal>
            </Paper>
            <Paper p="md" withBorder className="w-full">
              <Title order={5} mb="sm">Processing</Title>
              <Text size="xs" c="dimmed" mb="sm" className="break-words">Behavior toggles; the budget worker and parse workers pick changes up on the next job.</Text>
              <Stack gap="sm">
                <Switch
                  label="Dry run"
                  description="Validate imports without writing to Actual."
                  checked={val('dry_run') === 'true'}
                  onChange={e => put({ dry_run: e.currentTarget.checked ? 'true' : 'false' })}
                />
                <Switch
                  label="Model learning"
                  description="Let the model remember corrections (aliases + memory notes) across parses."
                  checked={val('learning') === 'true'}
                  onChange={e => put({ learning: e.currentTarget.checked ? 'true' : 'false' })}
                />
                <Text size="xs" c="dimmed" className="break-words">
                  With learning on, the model may call its <code>remember</code> tool to store an alias or a short
                  memory note after parsing. Notes are capped and shown on the Aliases page, where you can edit or
                  delete them.
                </Text>
              </Stack>
            </Paper>
            <Paper p="md" withBorder className="w-full">
              <Title order={5} mb="sm">LLM provider</Title>
              <Stack gap="sm">
                {PROVIDER_FIELDS.map(f => <Field key={f.key} field={f} value={val(f.key)} onChange={v => put({ [f.key]: v })} />)}
                {models.length > 0 ? (
                  <Select label="Model" searchable data={models} value={val('openai_model') || null} onChange={v => put({ openai_model: v || '' })} className="w-full" placeholder="Select model" />
                ) : (
                  <TextInput label="Model" value={val('openai_model')} onChange={e => set('openai_model', e.currentTarget.value)} onBlur={() => put({ openai_model: val('openai_model') })} className="w-full" placeholder={modelsData?.error ? `Provider unreachable (${modelsData.error}) — type the model id` : 'Model id'} />
                )}
              </Stack>
            </Paper>
          </Stack>
        </Container>
      </AppShell.Main>
    </AppShell>
  );
}