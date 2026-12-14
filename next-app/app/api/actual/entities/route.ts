import { getBudgetContextCached } from '@/lib/actualCache';

export async function GET() {
  const data = await getBudgetContextCached();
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
