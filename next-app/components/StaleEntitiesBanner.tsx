'use client';
import { useEffect, useState } from 'react';
import { Alert, Text } from '@mantine/core';

const STALE_MS = 10 * 60 * 1000;

/**
 * Warns when the Actual entity snapshot the pages render is old or missing:
 * the actual-worker sibling pushes it every few minutes, so a stale timestamp
 * means that process is offline or cannot reach the budget server.
 */
export function StaleEntitiesBanner({ updatedAt }: { updatedAt: number }) {
  // Ticked from a timer so render stays pure (react-hooks/purity);
  // now=0 means "not ticked yet", treated as fresh.
  const [now, setNow] = useState(0);
  useEffect(() => {
    const tick = () => setNow(Date.now());
    const boot = setTimeout(tick, 0);
    const t = setInterval(tick, 60000);
    return () => { clearTimeout(boot); clearInterval(t); };
  }, []);
  if (updatedAt && now && now - updatedAt <= STALE_MS) return null;
  return (
    <Alert color="yellow" title="Budget entities stale">
      <Text size="sm">
        {updatedAt
          ? `Last entity snapshot was ${Math.round((now - updatedAt) / 60000)} min ago.`
          : 'No entity snapshot yet.'}{' '}
        The actual budget worker may be offline or unreachable.
      </Text>
    </Alert>
  );
}