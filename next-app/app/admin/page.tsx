import { redirect } from 'next/navigation';
import { requireSessionUser } from '@/lib/session';
import AdminClient from './AdminClient';

/** Admin console: server-gated on is_admin so non-admins never fetch the client. */
export default async function AdminPage() {
  const user = await requireSessionUser();
  if (user.is_admin !== 1) redirect('/');
  return <AdminClient />;
}