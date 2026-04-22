import { getCollection, getBuildLists } from '$lib/db.js';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async () => {
  return {
    collectionCount: getCollection().length,
    buildLists: getBuildLists(),
  };
};
