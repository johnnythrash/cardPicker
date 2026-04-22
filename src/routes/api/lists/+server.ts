import { json } from '@sveltejs/kit';
import { getBuildLists, upsertBuildList, deleteBuildList } from '$lib/db.js';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async () => {
  return json(getBuildLists());
};

export const POST: RequestHandler = async ({ request }) => {
  const body = await request.json();
  const updated = upsertBuildList(body);
  return json(updated);
};

export const DELETE: RequestHandler = async ({ url }) => {
  const id = url.searchParams.get('id');
  if (!id) return json({ error: 'Missing id' }, { status: 400 });
  deleteBuildList(id);
  return json({ ok: true });
};
