import { getCollection } from '$lib/db.js';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async () => {
  const collection = getCollection();
  return { collectionCount: collection.length };
};
