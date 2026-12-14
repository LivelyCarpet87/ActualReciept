'use client';
import Markdown from 'react-markdown';
import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import {
  AppShell,
  Container,
  Paper,
  Button,
  Group,
  Textarea,
  Text,
  Stack,
  ScrollArea,
  Divider,
  Table,
  Accordion,
  Modal,
  Badge,
  Title,
  ActionIcon
} from '@mantine/core';
// Grid layout is done with Tailwind classes (grid-cols) for mobile stacking.
import type { Entity } from '@/lib/types';
import { SiteNav } from '@/components/SiteNav';
import { StatusBadge } from '@/components/StatusBadge';
import { StaleEntitiesBanner } from '@/components/StaleEntitiesBanner';
import { ArrowLeftIcon } from '@heroicons/react/24/outline';

const SUB_COLORS: Record<string, string> = {
  pending: 'gray',
  submitting: 'blue',
  submitted: 'green',
  dry_run_submitted: 'teal',
  error: 'red',
  unknown: 'orange',
  cancelled: 'gray',
};
import { useRouter } from 'next/navigation';
import type { Parsed } from '@/lib/parseCommon';
import useSWR from 'swr';

const fetcher = (url: string) => fetch(url).then(r => r.json());

export default function ReceiptManagePage({ receiptId }: { receiptId: string }) {
  const { data: receipt, mutate } = useSWR(`/api/receipts/${receiptId}`, fetcher, { revalidateOnFocus: true, refreshInterval: 30000 });
  const [actualMap, setActualMap] = useState<{accounts:Record<string,string>,payees:Record<string,string>,categories:Record<string,string>}>({accounts:{},payees:{},categories:{}});
  const [customContext, setCustomContext] = useState('');
  const [corrections, setCorrections] = useState('');
  const router = useRouter();
  const [loading, setLoading] = useState(false);
  const [thoughts, setThoughts] = useState('');
  const [delOpen, setDelOpen] = useState(false);
  const [entitiesAt, setEntitiesAt] = useState(0);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    fetch(`/api/actual/entities`).then(r=>r.json()).then(data=>{
      setEntitiesAt(data.updatedAt || 0);
      const accounts:Record<string,string> = {};
      const payees:Record<string,string> = {};
      const categories:Record<string,string> = {};
      (data.accounts||[]).forEach((a:Entity)=>{ accounts[a.id]=a.name; });
      (data.payees||[]).forEach((p:Entity)=>{ payees[p.id]=p.name; });
      (data.categories||[]).forEach((c:Entity)=>{ categories[c.id]=c.name; });
      setActualMap({accounts,payees,categories});
    });
  }, []);

  const parsed = useMemo(
    () => (receipt?.parsed_data ? (JSON.parse(receipt.parsed_data) as Parsed) : null),
    [receipt],
  );
  const items = useMemo(() => parsed?.items || [], [parsed]);
  const grouped = useMemo(() => {
    const map = new Map<string, { categoryId: string; notes: string[]; total: number }>();
    for (const it of items) {
      const totalItemCents = it.line_total_cents + it.tax_cents - it.discount_cents;
      const unitPriceCentsAfter = Math.round(totalItemCents / it.qty);
      const unitPriceDisplay = `$${(unitPriceCentsAfter/100).toFixed(2)}`;
      const qtySuffix = it.qty > 1 ? `x${it.qty}` : '';
      const note = `${it.item_name} ${unitPriceDisplay}${qtySuffix}${it.discount_note ? ', '+it.discount_note : ''}`;
      const key = it.categoryId;
      if (!map.has(key)) map.set(key, { categoryId: key, notes: [], total: 0 });
      const agg = map.get(key)!;
      agg.notes.push(note);
      agg.total += totalItemCents;
    }
    return Array.from(map.values());
  }, [items]);

  const status = receipt?.status || '';
  const isFirstParse = !parsed && (status === 'uploaded' || status === 'failed' || !status);
  const sectionTitle = isFirstParse ? 'Parsing' : 'Corrections';
  const isParsing = status === 'parsing' || loading;
  const hasParsed = !!parsed;
  // Submitted to Actual = terminal state; no further parse/submit allowed.
  const submitted = status === 'archived';
  const submissions: { id: string; status: string; parent_id: string | null; error: string | null }[] = receipt?.submissions || [];
  const inflightSub = submissions.some(s => s.status === 'pending' || s.status === 'submitting');
  const resolveSubmission = async (subId: string, action: string) => {
    await fetch(`/api/submissions/${subId}/resolve`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action }) });
    mutate();
  };

  const streamParse = useCallback(async (url: string, body: Record<string, string>) => {
    setLoading(true);
    setThoughts('');
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    try {
      const res = await fetch(url, { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify(body), signal: controller.signal });
      if (!res.ok) throw new Error('Parse failed');
      const reader = res.body?.getReader();
      if (!reader) return;
      const decoder = new TextDecoder();
      let buffer = '';
      let eventType = 'data';
      let dataLines: string[] = [];
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() || '';
        for (const line of lines) {
          if (line === '') {
            // Frame boundary: dispatch the collected data lines joined per SSE.
            if (dataLines.length) {
              const data = dataLines.join('\n');
              dataLines = [];
              if (eventType === 'reasoning') setThoughts(t => t + data);
            }
            eventType = 'data';
            continue;
          }
          if (line.startsWith('event: ')) {
            eventType = line.slice(7).trim();
          } else if (line.startsWith('data: ')) {
            dataLines.push(line.slice(6));
          } else {
            dataLines.push(line); // raw continuation of a multi-line payload
          }
        }
      }
    } catch (e) {
      if ((e as Error).name !== 'AbortError') console.error(e);
    } finally {
      setLoading(false);
      abortRef.current = null;
      mutate();
    }
  }, [mutate]);

  // Watch status while a job lifecycle is in flight: the worker claims jobs
  // within a few seconds, and pages opened mid-flight must see the transition.
  useEffect(() => {
    if (status !== 'uploaded' && status !== 'parsing') return;
    const t = setInterval(mutate, 2000);
    return () => clearInterval(t);
  }, [status, mutate]);

  // Any viewer watching a page whose receipt is mid-parse gets live progress:
  // attach to the in-flight job instead of waiting for a local trigger.
  useEffect(() => {
    if (status === 'parsing' && !abortRef.current) streamParse(`/api/receipts/${receiptId}/parse`, {});
  }, [status, streamParse, receiptId]);

  const enqueueParse = () => streamParse(`/api/receipts/${receiptId}/parse`, { customContext });
  const enqueueReparse = () => streamParse(`/api/receipts/${receiptId}/parse`, { corrections });
  const cancelParse = () => {
    abortRef.current?.abort();
    setLoading(false);
    abortRef.current = null;
  };

  const approve = async () => {
    setLoading(true);
    await fetch(`/api/receipts/${receiptId}/approve`, { method:'POST' });
    setLoading(false);
    mutate();
  };
  const confirmDelete = async () => {
    await fetch(`/api/receipts/${receiptId}/delete`, { method:'POST' });
    router.push('/');
  };

  const displayTitle = parsed?.transaction_description || `Receipt #${receiptId.slice(0,8)}`;

  return (
    <AppShell header={{height:60}} padding="md">
      <SiteNav />
      <AppShell.Main>
        <Container size="md" mx="auto">
          <Stack gap="md">
            {/* Page identity lives in the body, not the navbar, so the header stays fixed. */}
            <Group justify="space-between" wrap="nowrap">
              <Group gap="sm" wrap="nowrap" style={{ minWidth: 0 }}>
                <ActionIcon variant="subtle" aria-label="Back to receipt list" onClick={() => router.push('/')}>
                  <ArrowLeftIcon style={{ width: 20, height: 20 }} />
                </ActionIcon>
                <Title order={3} className="truncate">{displayTitle}</Title>
              </Group>
              {status ? <StatusBadge status={status} /> : null}
            </Group>
            <StaleEntitiesBanner updatedAt={entitiesAt} />
            <Paper p="md" withBorder>
              <Stack gap="sm">
                <Text fw={500}>{sectionTitle}</Text>
                {receipt?.last_error ? (
                  <Text c="red" size="sm">Last parse error (attempts {receipt?.last_attempts}): {receipt?.last_error}</Text>
                ) : null}
                {isFirstParse ? (
                  <>
                    <Textarea label="Custom context" placeholder="Optional notes for the model..." value={customContext} onChange={e=>setCustomContext(e.currentTarget.value)} minRows={2} disabled={isParsing} />
                    <Group>
                      <Button onClick={enqueueParse} loading={isParsing} disabled={isParsing || submitted}>
                        {sectionTitle === 'Parsing' ? 'Parse' : 'Re-parse'}
                      </Button>
                      {isParsing && <Button variant="light" color="red" onClick={cancelParse}>Cancel</Button>}
                    </Group>
                  </>
                ) : (
                  <>
                    <Textarea label="User corrections" placeholder="e.g. Item 2 is coffee, not tea..." value={corrections} onChange={e=>setCorrections(e.currentTarget.value)} minRows={2} disabled={isParsing} />
                    <Group>
                      <Button onClick={enqueueReparse} loading={isParsing} disabled={isParsing || submitted}>Re-parse</Button>
                      {isParsing && <Button variant="light" color="red" onClick={cancelParse}>Cancel</Button>}
                    </Group>
                  </>
                )}
              </Stack>
            </Paper>

            <Paper p="md" withBorder>
              <Stack gap="sm">
                <Text fw={500}>Review Transaction</Text>
                <Divider/>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <Paper p="sm" withBorder style={{height:'100%', minHeight:400, overflow:'auto', display:'flex', alignItems:'flex-start', justifyContent:'center'}}>
                      {receipt?.path ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={`/api/receipts/${receiptId}/file`} alt="Receipt" style={{width:'100%', height:'auto', objectFit:'contain'}}/>
                      ) : (
                        <Text c="dimmed">No file</Text>
                      )}
                    </Paper>
                  </div>
                  <div>
                    <Paper p="sm" withBorder style={{height:'100%', minHeight:400, overflow:'auto'}}>
                      {parsed ? (
                        <Stack gap="xs">
                          <Text size="sm"><b>Date:</b> {parsed?.transactionDate || '-'}</Text>
                          <Text size="sm"><b>Account:</b> {actualMap.accounts[parsed.accountId] || '-'}</Text>
                          <Text size="sm"><b>Payee:</b> {(parsed.payeeId && actualMap.payees[parsed.payeeId]) || (parsed.payeeUnknown?'Unknown':'-')}</Text>
                          <div className="overflow-x-auto">
                          <Table striped withTableBorder>
                            <Table.Thead>
                              <Table.Tr>
                                <Table.Th>Note</Table.Th>
                                <Table.Th>Category</Table.Th>
                                <Table.Th>Payment</Table.Th>
                              </Table.Tr>
                            </Table.Thead>
                            <Table.Tbody>
                              {grouped.map((g,i)=>{
                                const category = actualMap.categories[g.categoryId] || '-';
                                return (
                                  <Table.Tr key={i}>
                                    <Table.Td>{g.notes.join('; ')}</Table.Td>
                                    <Table.Td>{category}</Table.Td>
                                    <Table.Td>${(g.total/100).toFixed(2)}</Table.Td>
                                  </Table.Tr>
                                );
                              })}
                              <Table.Tr>
                                <Table.Td colSpan={2} align="right" fw={600}>Total</Table.Td>
                                <Table.Td fw={600}>${(parsed.total_cents/100).toFixed(2)}</Table.Td>
                              </Table.Tr>
                            </Table.Tbody>
                          </Table>
                          </div>
                        </Stack>
                      ) : (
                        <Text c="dimmed">No parsed data</Text>
                      )}
                    </Paper>
                  </div>
                </div>
              </Stack>
            </Paper>

            <Paper p="md" withBorder>
              <Accordion>
                <Accordion.Item value="thoughts">
                  <Accordion.Control>Model thoughts</Accordion.Control>
                  <Accordion.Panel>
                    <ScrollArea h={200}>
                      <div style={{fontSize:13}}>{<Markdown>{thoughts || receipt?.reasoning_content || 'No thoughts yet'}</Markdown>}</div>
                    </ScrollArea>
                  </Accordion.Panel>
                </Accordion.Item>
              </Accordion>
            </Paper>

            {submissions.length > 0 && (
              <Paper p="md" withBorder>
                <Stack gap="sm">
                  <Text fw={500}>Submissions</Text>
                  {submissions.map(s => (
                    <Group key={s.id} justify="apart" wrap="nowrap">
                      <Group gap="xs" wrap="nowrap" style={{ minWidth: 0 }}>
                        <Badge color={SUB_COLORS[s.status] || 'gray'}>{s.status}</Badge>
                        {s.error ? <Text c="red" size="sm" lineClamp={2}>{s.error}</Text> : null}
                        {s.parent_id ? <Text c="dimmed" size="sm">parent {s.parent_id}</Text> : null}
                      </Group>
                      {(s.status === 'unknown' || s.status === 'error') && (
                        <Group gap="xs" wrap="nowrap">
                          <Button size="xs" onClick={() => resolveSubmission(s.id, 'retry')}>Retry</Button>
                          <Button size="xs" variant="light" onClick={() => resolveSubmission(s.id, 'mark_submitted')}>Mark submitted</Button>
                          <Button size="xs" color="red" variant="light" onClick={() => resolveSubmission(s.id, 'cancel')}>Cancel</Button>
                        </Group>
                      )}
                    </Group>
                  ))}
                </Stack>
              </Paper>
            )}
            <Group justify="flex-end" className="max-sm:flex-col">
              <Button color="green" onClick={approve} loading={loading} disabled={!hasParsed || isParsing || submitted || inflightSub}>Submit to Actual</Button>
              <Button color="red" variant="light" onClick={() => setDelOpen(true)} disabled={isParsing}>Delete</Button>
            </Group>
            <Modal opened={delOpen} onClose={() => setDelOpen(false)} title="Delete receipt" centered>
              <Text size="sm">Delete this receipt and its uploaded image? This cannot be undone.</Text>
              <Group justify="flex-end" mt="md">
                <Button variant="light" onClick={() => setDelOpen(false)}>Cancel</Button>
                <Button color="red" onClick={confirmDelete}>Delete</Button>
              </Group>
            </Modal>
          </Stack>
        </Container>
      </AppShell.Main>
    </AppShell>
  );
}
