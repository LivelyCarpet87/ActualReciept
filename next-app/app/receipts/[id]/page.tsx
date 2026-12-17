import ReceiptManageClient from './ReceiptManageClient';
import { requireSessionUser } from '@/lib/session';
import { Suspense } from 'react';


export default function ReceiptManagePage({ params }: { params: Promise<{ id: string }> }) {
  return (
    <Suspense fallback={<div>Loading receipt…</div>}>
      <ReceiptManagePageContent params={params} />
    </Suspense>
  );
}

async function ReceiptManagePageContent({ params }: { params: Promise<{ id: string }> }) {
  await requireSessionUser();
  const { id } = await params;
  return <ReceiptManageClient receiptId={id} />;
}
