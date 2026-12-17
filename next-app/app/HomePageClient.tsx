'use client';
import { useState } from 'react';
import {
  AppShell,
  Container,
  Title,
  Paper,
  Button,
  Group,
  FileInput,
  Text,
  Stack,
  Table,
  Modal,
  ActionIcon,
  Tooltip,
} from '@mantine/core';
import { ArrowRightIcon, TrashIcon } from '@heroicons/react/24/outline';
import { useRouter } from 'next/navigation';
import { SiteNav } from '@/components/SiteNav';
import { StatusBadge } from '@/components/StatusBadge';
import type { ReceiptListItem } from '@/lib/types';
import useSWR from 'swr';

const fetcher = (url: string) => fetch(url).then(r => r.json());

function formatWhen(s: string): string {
  const t = s.trim();
  const dateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(t);
  if (dateOnly) {
    // Date-only strings parse as UTC midnight; rebuild as local to avoid a day shift.
    return new Date(+dateOnly[1], +dateOnly[2] - 1, +dateOnly[3]).toLocaleDateString();
  }
  const d = new Date(t);
  return Number.isNaN(d.getTime()) ? t : d.toLocaleString();
}

/** Human-scannable row label; falls back to the raw filename until a parse lands. */
function transactionLabel(r: ReceiptListItem): string {
  if (r.total_cents == null && !r.merchant && !r.date) return r.filename;
  const amount =
    r.total_cents != null
      ? `$${(r.total_cents / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
      : 'unknown amount';
  const vendor = r.merchant || 'unknown vendor';
  const when = r.date ? formatWhen(r.date) : 'unknown date';
  return `${amount} transaction at ${vendor} on ${when}`;
}

export default function HomePage() {
  const [file, setFile] = useState<File | null>(null);
  const [status, setStatus] = useState('');
  const [delTarget, setDelTarget] = useState<string | null>(null);
  // Which upload button is in flight, so only that one shows its loader.
  const [uploadMode, setUploadMode] = useState<'' | 'upload' | 'parse'>('');
  const router = useRouter();
  // Live list: the worker flips receipt status in the background while this page is open.
  const { data: rows = [], mutate } = useSWR<ReceiptListItem[]>('/api/receipts', fetcher, { refreshInterval: 30000 });

  // mode 'upload' stores the image only; 'parse' also enqueues a vision-model job.
  const upload = async (mode: 'upload' | 'parse') => {
    if (!file) {
      setStatus('No file selected');
      return;
    }
    const fd = new FormData();
    fd.append('file', file);
    fd.append('parse', mode === 'parse' ? '1' : '0');
    setUploadMode(mode);
    setStatus(mode === 'parse' ? 'Uploading and queueing parse...' : 'Uploading...');
    try {
      const res = await fetch('/api/upload', { method: 'POST', body: fd });
      if (!res.ok) throw new Error(`Upload failed ${res.status}`);
      const data = await res.json();
      setStatus(data.existing ? 'Uploaded (existing)' : 'Uploaded');
      setFile(null);
      mutate();
      if (mode === 'parse') router.push(`/receipts/${data.receiptId}`);
    } catch (e) {
      setStatus('Upload error: ' + (e as Error).message);
    } finally {
      setUploadMode('');
    }
  };

  const confirmDelete = async () => {
    if (!delTarget) return;
    await fetch(`/api/receipts/${delTarget}/delete`, { method: 'POST' });
    setDelTarget(null);
    mutate();
  };

  const openReceipt = (id: string) => router.push(`/receipts/${id}`);
  const delTargetRow = rows.find(r => r.id === delTarget);

  // Row actions shared by the desktop table and the mobile card list.
  const actions = (r: ReceiptListItem) => (
    <Group gap={4}>
      <Tooltip label="Open" withArrow>
        <ActionIcon variant="subtle" aria-label={`Open ${r.filename}`} onClick={() => openReceipt(r.id)}>
          <ArrowRightIcon style={{ width: 18, height: 18 }} />
        </ActionIcon>
      </Tooltip>
      <Tooltip label="Delete" withArrow>
        <ActionIcon color="red" variant="subtle" aria-label={`Delete ${r.filename}`} onClick={() => setDelTarget(r.id)}>
          <TrashIcon style={{ width: 18, height: 18 }} />
        </ActionIcon>
      </Tooltip>
    </Group>
  );

  return (
    <AppShell header={{ height: 60 }} padding="md">
      <SiteNav />

      <AppShell.Main>
        <Container size="lg" mx="auto">
          <Stack gap="md">
            <Paper p="md" withBorder radius="md">
              <Stack gap="md">
                <Title order={5}>Upload new receipt</Title>
                <Group align="flex-end">
                  <FileInput label="Receipt image" accept="image/*" value={file} onChange={setFile} className="w-full sm:flex-1" />
                  <Group gap="xs" className="w-full sm:w-auto">
                    <Button variant="light" onClick={() => upload('upload')} loading={uploadMode === 'upload'} disabled={!!uploadMode || !file} className="w-full sm:w-auto">
                      Upload
                    </Button>
                    <Button onClick={() => upload('parse')} loading={uploadMode === 'parse'} disabled={!!uploadMode || !file} className="w-full sm:w-auto">
                      Parse
                    </Button>
                  </Group>
                </Group>
                {status && <Text size="sm" c="dimmed">{status}</Text>}
              </Stack>
            </Paper>

            <Paper p="md" withBorder radius="md">
              <Title order={5} mb="sm">Receipts</Title>
              {/* Mobile: stacked cards. Desktop: table. */}
              <div className="sm:hidden">
                <Stack gap="sm">
                  {rows.map(r => (
                    <Paper key={r.id} p="sm" withBorder>
                      <Stack gap="xs">
                        <Text fw={500} className="break-words">{transactionLabel(r)}</Text>
                        <Group justify="space-between" gap="xs">
                          <Group gap="xs">
                            <StatusBadge status={r.status} />
                            <Text size="sm" c="dimmed">{new Date(r.uploaded_at).toLocaleString()}</Text>
                          </Group>
                          {actions(r)}
                        </Group>
                      </Stack>
                    </Paper>
                  ))}
                </Stack>
              </div>
              <div className="hidden sm:block">
              <div className="overflow-x-auto">
              <Table striped>
                <Table.Thead>
                  <Table.Tr>
                    <Table.Th>Transactions</Table.Th>
                    <Table.Th>Upload date</Table.Th>
                    <Table.Th>Status</Table.Th>
                    <Table.Th>Actions</Table.Th>
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {rows.map(r => (
                    <Table.Tr key={r.id}>
                      <Table.Td>{transactionLabel(r)}</Table.Td>
                      <Table.Td>{new Date(r.uploaded_at).toLocaleString()}</Table.Td>
                      <Table.Td><StatusBadge status={r.status} /></Table.Td>
                      <Table.Td>{actions(r)}</Table.Td>
                    </Table.Tr>
                  ))}
                </Table.Tbody>
              </Table>
              </div>
              </div>
            </Paper>
          </Stack>
        </Container>
        <Modal opened={delTarget !== null} onClose={() => setDelTarget(null)} title="Delete receipt" centered>
          <Text size="sm">Delete &ldquo;{delTargetRow ? transactionLabel(delTargetRow) : ''}&rdquo; and its uploaded image? This cannot be undone.</Text>
          <Group justify="flex-end" mt="md">
            <Button variant="light" onClick={() => setDelTarget(null)}>Cancel</Button>
            <Button color="red" onClick={confirmDelete}>Delete</Button>
          </Group>
        </Modal>
      </AppShell.Main>
    </AppShell>
  );
}
