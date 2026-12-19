/** Shapes the cached ActualBudget entity lists into the prompt/harness context. */
import { getBudgetContextCached } from './actualCache.ts';
import { getMemory } from './memory.ts';

export async function getBudgetContext(userId: string | null) {
  const data = await getBudgetContextCached(userId);
  return {
    payees: data.payees,
    accounts: data.accounts,
    categories: data.categories,
    aliases: data.aliases,
    memory: getMemory(userId)
  };
}
