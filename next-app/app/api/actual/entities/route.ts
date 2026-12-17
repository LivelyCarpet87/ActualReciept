import { getBudgetContextCached } from '@/lib/actualCache';
import { requireUser, unauthorized } from '@/lib/auth';
import { ensureActualWorker } from '@/lib/actualPool';

export async function GET(req: Request) {
  const user = requireUser(req);
  if (!user) return unauthorized();
  ensureActualWorker(user.id);
  const data = await getBudgetContextCached(user.id);
  return Response.json({
    updatedAt: data.updatedAt,
    payeesCount: data.payees.length,
    accountsCount: data.accounts.length,
    categoriesCount: data.categories.length,
    payees: data.payees,
    accounts: data.accounts,
    categories: data.categories,
  });
}
