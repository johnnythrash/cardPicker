import { json } from '@sveltejs/kit';
import { getCollection } from '$lib/db.js';
import { norm } from '$lib/cards.js';
import type { RequestHandler } from './$types';

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

export const GET: RequestHandler = async ({ url }) => {
  const q = url.searchParams.get('q')?.trim();
  const ownedOnly = url.searchParams.get('owned') !== 'false'; // default true
  const order = url.searchParams.get('order') || 'edhrec';

  if (!q) return json({ cards: [], total: 0, error: null });

  // Build collection lookup (name → count)
  const collection = getCollection();
  const owned = new Map<string, number>();
  const ownedByCN = new Map<string, number>();
  for (const e of collection) {
    const k = norm(e.name);
    owned.set(k, (owned.get(k) || 0) + (e.count || 1));
    if (e.edition && e.collectorNumber) {
      ownedByCN.set(`${e.edition}:${e.collectorNumber}`, (e.count || 1));
    }
    // Also index front face of split cards
    if (e.name.includes(' // ')) {
      const front = norm(e.name.split(' // ')[0]);
      owned.set(front, (owned.get(front) || 0) + (e.count || 1));
    }
  }

  // Fetch all pages from Scryfall search
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const allCards: any[] = [];
  let nextUrl: string | null =
    `https://api.scryfall.com/cards/search?q=${encodeURIComponent(q)}&order=${order}&unique=cards&page=1`;
  let pages = 0;

  while (nextUrl && pages < 10) { // cap at 10 pages = 750 cards
    try {
      const resp = await fetch(nextUrl, {
        headers: { 'User-Agent': 'MTGPickList/1.0' }
      });
      if (!resp.ok) {
        const err = await resp.json() as { details?: string; object?: string };
        if (err.object === 'error') {
          return json({ cards: [], total: 0, error: err.details || 'Scryfall error' });
        }
        break;
      }
      const data = await resp.json() as {
        data: unknown[]; has_more: boolean; next_page?: string; total_cards: number;
      };
      allCards.push(...data.data);
      nextUrl = data.has_more ? (data.next_page || null) : null;
      pages++;
      if (nextUrl) await sleep(100);
    } catch (e) {
      return json({ cards: [], total: 0, error: String(e) });
    }
  }

  // Annotate with owned count and filter
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const annotated = allCards.map((card: any) => {
    const nk = norm(card.name);
    const cnk = card.set && card.collector_number ? `${card.set}:${card.collector_number}` : null;
    const copies = (cnk ? ownedByCN.get(cnk) : null) ?? owned.get(nk) ?? 0;

    // Front face of DFC
    const faces = card.card_faces as { name?: string; image_uris?: { normal?: string } }[] | undefined;
    const imageUrl = card.image_uris?.normal
      || faces?.[0]?.image_uris?.normal
      || null;

    const price = parseFloat(card.prices?.usd || card.prices?.usd_foil || '0') || null;

    return {
      name: card.name as string,
      setCode: (card.set as string) || null,
      cn: (card.collector_number as string) || null,
      typeLine: (card.type_line as string) || null,
      manaCost: (card.mana_cost as string) || null,
      cmc: (card.cmc as number) || 0,
      colorIdentity: (card.color_identity as string[]) || [],
      oracleText: (card.oracle_text as string) || '',
      edhrecRank: (card.edhrec_rank as number) || null,
      price,
      imageUrl,
      copies, // how many you own
      rarity: (card.rarity as string) || null,
      scryfallUri: (card.scryfall_uri as string) || null,
    };
  }).filter(c => !ownedOnly || c.copies > 0);

  // Re-sort by requested order (Scryfall already sorted, but we may have filtered)
  if (order === 'edhrec') {
    annotated.sort((a, b) => {
      if (a.edhrecRank === null && b.edhrecRank === null) return 0;
      if (a.edhrecRank === null) return 1;
      if (b.edhrecRank === null) return -1;
      return a.edhrecRank - b.edhrecRank;
    });
  }

  return json({ cards: annotated, total: annotated.length, error: null });
};
