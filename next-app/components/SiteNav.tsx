'use client';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { AppShell, Group, Title, Text, Badge, ActionIcon, Tooltip } from '@mantine/core';
import useSWR from 'swr';
import { ArrowPathIcon, ArrowRightOnRectangleIcon } from '@heroicons/react/24/outline';

const LINKS = [
  { href: '/', label: 'Receipts' },
  { href: '/aliases', label: 'Aliases' },
  { href: '/settings', label: 'Settings' },
];

type SyncState = {
  last_sync_ok_at: string | null;
  last_error: string | null;
  last_error_at: string | null;
  commands: { status: string }[];
};
const fetcher = (url: string) => fetch(url).then(r => r.json());

/** Navbar sync indicator: status badge + icon-only resync trigger, on every page. */
function SyncControl() {
  const { data, mutate } = useSWR<SyncState>('/api/actual/sync', fetcher, { revalidateOnFocus: false, refreshInterval: 30000 });
  const pending = !!data?.commands?.some(c => c.status === 'pending' || c.status === 'running');
  // An error newer than the last successful sync is the live state; an older
  // one is stale noise (the settings page hides it the same way).
  const errorLive = !!data?.last_error && (!data.last_sync_ok_at || (data.last_error_at ?? '') > data.last_sync_ok_at);
  const synced = !!data?.last_sync_ok_at;
  const label = pending ? 'syncing…' : errorLive ? 'sync error' : synced ? 'synced' : 'never synced';
  const color = pending ? 'blue' : errorLive ? 'red' : synced ? 'teal' : 'gray';
  const resync = async () => {
    await fetch('/api/actual/sync', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'resync' }) });
    mutate();
  };
  return (
    <Group gap="xs" className="ml-auto">
      <Tooltip label={errorLive && data?.last_error ? `${label} (${data.last_error})` : synced ? `Last sync ${new Date(data!.last_sync_ok_at!).toLocaleString()}` : label}>
        <Badge color={color} variant="light" style={{ cursor: 'default' }}>{label}</Badge>
      </Tooltip>
      <Tooltip label="Resync with the ActualBudget server">
        <ActionIcon variant="subtle" onClick={resync} aria-label="Resync with the ActualBudget server">
          <ArrowPathIcon width={18} height={18} />
        </ActionIcon>
      </Tooltip>
    </Group>
  );
}

/** Site header shared by every page: brand + primary nav, active link highlighted.
 * Constant on every page (page-specific identity belongs in the page body) so
 * nav controls never shift between routes. */
export function SiteNav() {
  const pathname = usePathname();
  const router = useRouter();
  const { data: me } = useSWR<{ is_admin: number }>('/api/auth/me', fetcher, { revalidateOnFocus: false });
  const links = me?.is_admin === 1 ? [...LINKS, { href: '/admin', label: 'Admin' }] : LINKS;
  const signOut = async () => {
    await fetch('/api/auth/logout', { method: 'POST' });
    router.replace('/login');
    router.refresh();
  };
  const isActive = (href: string) => (href === '/' ? pathname === '/' || pathname.startsWith('/receipts/') : pathname.startsWith(href));
  return (
    <AppShell.Header withBorder>
      <Group h="100%" px="md" className="gap-2 sm:gap-[20px]">
        <Title order={3}>
          <span className="text-lg sm:text-[22px]">ActualReciept</span>
        </Title>
        <Group gap="xs">
          {links.map((l) => (
            <Text
              key={l.href}
              component={Link}
              href={l.href}
              size="sm"
              fw={isActive(l.href) ? 600 : 400}
              c={isActive(l.href) ? 'teal' : 'dimmed'}
            >
              {l.label}
            </Text>
          )          )}
        </Group>
        <SyncControl />
        <Tooltip label="Sign out">
          <ActionIcon variant="subtle" onClick={signOut} aria-label="Sign out">
            <ArrowRightOnRectangleIcon width={18} height={18} />
          </ActionIcon>
        </Tooltip>
      </Group>
    </AppShell.Header>
  );
}