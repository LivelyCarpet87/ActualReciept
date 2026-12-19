/**
 * Per-user "memory": one free-form text blob the vision model may append to
 * (via the `remember` tool) and the user can edit on the Aliases page.
 * Gated by the per-user `learning` setting; off = empty string everywhere.
 */
import db from './db.ts';
import { getSetting } from './settings.ts';

export const MEMORY_MAX_CHARS = 8000;

/** Memory is only surfaced when the user enabled the learning flag. */
export function learningEnabled(userId: string | null): boolean {
  return userId !== null && getSetting(userId, 'learning') === 'true';
}

export function getMemory(userId: string | null): string {
  if (!learningEnabled(userId)) return '';
  const row = db.prepare('SELECT content FROM memories WHERE user_id = ?').get(userId) as { content: string } | undefined;
  return row?.content ?? '';
}

/** Append `note` to the user's memory, capped at MEMORY_MAX_CHARS (oldest trimmed). */
export function appendMemory(userId: string | null, note: string): void {
  if (!userId || !note.trim()) return;
  const current = getMemory(userId);
  const next = (current ? current + '\n' : '') + note.trim();
  const trimmed = next.length > MEMORY_MAX_CHARS ? next.slice(next.length - MEMORY_MAX_CHARS) : next;
  db.prepare(
    `INSERT INTO memories (user_id, content, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET content = excluded.content, updated_at = excluded.updated_at`
  ).run(userId, trimmed, new Date().toISOString());
}

export function setMemory(userId: string, content: string): void {
  const trimmed = content.length > MEMORY_MAX_CHARS ? content.slice(0, MEMORY_MAX_CHARS) : content;
  db.prepare(
    `INSERT INTO memories (user_id, content, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET content = excluded.content, updated_at = excluded.updated_at`
  ).run(userId, trimmed, new Date().toISOString());
}