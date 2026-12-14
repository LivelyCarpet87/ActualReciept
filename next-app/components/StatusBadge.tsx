'use client';
import { Badge } from '@mantine/core';

// One color per receipt lifecycle status so lists scan at a glance.
const STATUS_COLORS: Record<string, string> = {
  uploaded: 'blue',
  parsing: 'yellow',
  parsed: 'green',
  failed: 'red',
  archived: 'gray',
  deleted: 'dark',
};

/** Receipt lifecycle badge; color per status, shared by every page that lists receipts. */
export function StatusBadge({ status }: { status: string }) {
  return <Badge color={STATUS_COLORS[status] ?? 'gray'} variant="light">{status}</Badge>;
}