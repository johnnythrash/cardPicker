import { json } from '@sveltejs/kit';
import { readFileSync, existsSync } from 'fs';
import { join } from 'path';
import type { RequestHandler } from './$types';

const PATH = join(process.cwd(), 'data', 'last-result.json');

export const GET: RequestHandler = async () => {
  if (!existsSync(PATH)) return json(null);
  try {
    return json(JSON.parse(readFileSync(PATH, 'utf8')));
  } catch {
    return json(null);
  }
};
