import { json } from '@sveltejs/kit';
import { getDecklists, upsertDecklist, deleteDecklist } from '$lib/db.js';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async () => {
  return json(getDecklists());
};

export const POST: RequestHandler = async ({ request }) => {
  const body = await request.json();
  const result = upsertDecklist(body);
  return json(result);
};

export const DELETE: RequestHandler = async ({ request }) => {
  const { id } = await request.json();
  deleteDecklist(id);
  return json({ ok: true });
};
