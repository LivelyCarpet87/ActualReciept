import { requireSessionUser } from '@/lib/session';
import AliasesClient from './AliasesClient';


export default async function AliasesPage() {
  await requireSessionUser();
  return <AliasesClient />;
}