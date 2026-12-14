'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { AppShell, Group, Title, Text, Badge } from '@mantine/core';

const LINKS = [
  { href: '/', label: 'Receipts' },
  { href: '/aliases', label: 'Aliases' },
  { href: '/settings', label: 'Settings' },
];

/** Site header shared by every page: brand + primary nav, active link highlighted. */
export function SiteNav({ title = 'ActualReciept', status }: { title?: string; status?: string }) {
  const pathname = usePathname();
  const isActive = (href: string) => (href === '/' ? pathname === '/' || pathname.startsWith('/receipts/') : pathname.startsWith(href));
  return (
    <AppShell.Header withBorder>
      <Group h="100%" px="md" className="gap-2 sm:gap-[20px]">
        <Title order={3}>
          <span className="text-lg sm:text-[22px]">{title}</span>
        </Title>
        {status ? <Badge>{status}</Badge> : null}
        <Group gap="xs">
          {LINKS.map((l) => (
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
          ))}
        </Group>
      </Group>
    </AppShell.Header>
  );
}