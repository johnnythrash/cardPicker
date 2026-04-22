import { getDecklists, getCollection } from '$lib/db.js';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async () => {
  const decklists = getDecklists();
  const collection = getCollection();
  return {
    decklists,
    collectionCount: collection.length,
  };
};
