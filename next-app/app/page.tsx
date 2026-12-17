import { requireSessionUser } from '@/lib/session';
import HomePageClient from './HomePageClient';


export default async function HomePage() {
  await requireSessionUser();
  return <HomePageClient />;
}