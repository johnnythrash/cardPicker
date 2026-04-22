import { json } from '@sveltejs/kit';
import { getCollection, saveCollection } from '$lib/db.js';
import { parseCollectionCSV } from '$lib/cards.js';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async () => {
  return json(getCollection());
};

export const POST: RequestHandler = async ({ request }) => {
  const contentType = request.headers.get('content-type') || '';

  if (contentType.includes('text/csv') || contentType.includes('text/plain')) {
    const text = await request.text();
    const entries = parseCollectionCSV(text);
    saveCollection(entries);
    return json({ saved: entries.length });
  }

  const body = await request.json();
  saveCollection(body);
  return json({ saved: body.length });
};

export const DELETE: RequestHandler = async () => {
  saveCollection([]);
  return json({ ok: true });
};
