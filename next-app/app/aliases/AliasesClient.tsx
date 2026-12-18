'use client';
import { useMemo, useState } from 'react';
import useSWR from 'swr';
import { AppShell, Container, Title, Stack, Select, TextInput, Button, Group, Table, Badge, ActionIcon, Text, Paper, Textarea } from '@mantine/core';

import type { AliasRow, Entity } from '@/lib/types';
import { SiteNav } from '@/components/SiteNav';
import { StaleEntitiesBanner } from '@/components/StaleEntitiesBanner';

const fetcher = (url: string) => fetch(url).then(r => r.json());

const TYPES = ['payee', 'account', 'category'] as const;
const TYPE_COLORS: Record<string, string> = { payee: 'blue', account: 'teal', category: 'grape' };
const TYPE_ENTITY_FIELD: Record<string, 'payees' | 'accounts' | 'categories'> = {
  payee: 'payees',
  account: 'accounts',
  category: 'categories',
};

export default function AliasesPage() {
  const [entityType, setEntityType] = useState<(typeof TYPES)[number]>('payee');
  const [entityId, setEntityId] = useState('');
  const [alias, setAlias] = useState('');
  const [saving, setSaving] = useState(false);

  // Shared SWR keys poll each endpoint while this page is open.
  const { data, mutate } = useSWR('/api/aliases', fetcher, { refreshInterval: 30000 });
  const { data: entities } = useSWR<{ payees: Entity[]; accounts: Entity[]; categories: Entity[]; updatedAt: number }>('/api/actual/entities', fetcher, { refreshInterval: 60000 });

  // Off-budget entities are not part of the budget; hide them from the picker.
  // Actual mirrors every account into the payee list as a transfer payee, so
  // drop payees whose name duplicates an account to cut that overlap.
  const accountNames = useMemo(() => new Set((entities?.accounts || []).map(a => a.name.toLowerCase())), [entities]);
  const entityOptions = useMemo(() => {
    const list: Entity[] = entities?.[TYPE_ENTITY_FIELD[entityType]] || [];
    return list
      .filter(e => !e.offbudget)
      .filter(e => !(entityType === 'payee' && accountNames.has(e.name.toLowerCase())))
      .map(e => ({ value: e.id, label: e.name }));
  }, [entities, entityType, accountNames]);

  const nameOf = useMemo(() => {
    const byId = new Map<string, string>();
    for (const type of TYPES) for (const e of entities?.[TYPE_ENTITY_FIELD[type]] || []) byId.set(e.id, e.name);
    return (id: string) => byId.get(id) || id;
  }, [entities]);

  const items = useMemo<AliasRow[]>(() => {
    const out: AliasRow[] = [];
    for (const type of TYPES) {
      const map = data?.[type] || {};
      for (const id of Object.keys(map)) for (const a of map[id]) out.push({ entity_type: type, entity_id: id, alias: a });
    }
    return out;
  }, [data]);

  const add = async () => {
    if (!entityId || !alias) return;
    setSaving(true);
    await fetch('/api/aliases', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ entity_type: entityType, entity_id: entityId, alias }) });
    setEntityId(''); setAlias('');
    await mutate();
    setSaving(false);
  };

  const remove = async (row: AliasRow) => {
    await fetch(`/api/aliases?entity_type=${row.entity_type}&entity_id=${row.entity_id}&alias=${encodeURIComponent(row.alias)}`, { method: 'DELETE' });
    await mutate();
  };

  // Model memory: one free-form text per user, written by the model's
  // `remember` tool and editable here. Empty means the model never noted
  // anything (or learning is off).
  const { data: memData, mutate: mutateMem } = useSWR<{ memory: string; max_chars: number }>('/api/memory', fetcher, { refreshInterval: 30000 });
  const [memDraft, setMemDraft] = useState<string | null>(null);
  const memory = memDraft ?? memData?.memory ?? '';
  const saveMemory = async () => {
    await fetch('/api/memory', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ memory }) });
    setMemDraft(null);
    await mutateMem();
  };

  return (
    <AppShell header={{ height: 60 }} padding="md">
      <SiteNav />
      <AppShell.Main>
        <Container size="md">
          <Title order={3} mb="md">Aliases</Title>
          <Stack gap="md">
            <StaleEntitiesBanner updatedAt={entities?.updatedAt || 0} />
            <Paper p="md" withBorder>
              <Group gap="xs">
                <Select
                  className="w-full sm:w-[130px]"
                  data={[...TYPES]}
                  value={entityType}
                  onChange={v => { setEntityType((v || 'payee') as (typeof TYPES)[number]); setEntityId(''); }}
                />
                <Select className="w-full sm:w-[300px]" searchable placeholder="Entity" data={entityOptions} value={entityId || null} onChange={v => setEntityId(v || '')} />
                <TextInput className="w-full sm:w-[240px]" placeholder="Alias" value={alias} onChange={e => setAlias(e.currentTarget.value)} />
                <Button className="w-full sm:w-auto" onClick={add} loading={saving} disabled={!entityId || !alias}>Add</Button>
              </Group>
            </Paper>
            {items.length === 0 ? (
              <Text c="dimmed" size="sm">No aliases yet. Add one above to give an Actual Budget entity a short name the model should prefer.</Text>
            ) : (
              <div className="overflow-x-auto">
              <Table withRowBorders>
                <Table.Thead>
                  <Table.Tr><Table.Th w={110}>Type</Table.Th><Table.Th>Entity</Table.Th><Table.Th>Alias</Table.Th><Table.Th w={48} /></Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {items.map((r, i) => (
                    <Table.Tr key={i}>
                      <Table.Td><Badge color={TYPE_COLORS[r.entity_type] ?? 'gray'} variant="light">{r.entity_type}</Badge></Table.Td>
                      <Table.Td>{nameOf(r.entity_id)}</Table.Td>
                      <Table.Td>{r.alias}</Table.Td>
                      <Table.Td><ActionIcon color="red" variant="subtle" onClick={() => remove(r)} aria-label={`Delete ${r.alias}`}>X</ActionIcon></Table.Td>
                    </Table.Tr>
                  ))}
                </Table.Tbody>
              </Table>
              </div>
            )}
            <Paper p="md" withBorder>
              <Title order={5} mb="xs">Model memory</Title>
              <Text size="sm" c="dimmed" mb="sm">
                Notes the model keeps about your preferences (written via its <code>remember</code> tool when it thinks
                they will improve future parses). Edit freely; this text is included in every parse prompt
                {memData?.max_chars ? ` (capped at ${memData.max_chars} characters)` : ''}.
              </Text>
              <Textarea
                value={memory}
                onChange={e => setMemDraft(e.currentTarget.value)}
                minRows={4}
                autosize
                placeholder="(empty — the model has not recorded any memories yet)"
              />
              <Group mt="sm">
                <Button onClick={saveMemory} disabled={memDraft === null}>Save memory</Button>
                {memDraft !== null ? <Text size="sm" c="dimmed">Unsaved edits</Text> : null}
              </Group>
            </Paper>
          </Stack>
        </Container>
      </AppShell.Main>
    </AppShell>
  );
}