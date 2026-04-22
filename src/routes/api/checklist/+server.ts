import { json } from '@sveltejs/kit';
import { readFileSync, writeFileSync, existsSync } from 'fs';
import { join } from 'path';
import type { RequestHandler } from './$types';

const PATH = join(process.cwd(), 'data', 'checklist.json');

function load(): string[] {
  if (!existsSync(PATH)) return [];
  try { return JSON.parse(readFileSync(PATH, 'utf8')); } catch { return []; }
}

function save(ids: string[]) {
  writeFileSync(PATH, JSON.stringify(ids));
}

export const GET: RequestHandler = async () => {
  return json(load());
};

export const POST: RequestHandler = async ({ request }) => {
  const { checked } = await request.json() as { checked: string[] };
  save(checked);
  return json({ ok: true });
};

export const DELETE: RequestHandler = async () => {
  save([]);
  return json({ ok: true });
};
