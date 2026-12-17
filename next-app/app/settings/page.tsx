import { requireSessionUser } from '@/lib/session';
import SettingsClient from './SettingsClient';


export default async function SettingsPage() {
  await requireSessionUser();
  return <SettingsClient />;
}