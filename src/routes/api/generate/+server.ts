import { getCollection, getBulkCached, setBulkCached } from '$lib/db.js';
import {
  parseMoxfield, getBoxKey, getCardType, getCMCBucket,
  getCardPrice, getCardImage, norm
} from '$lib/cards.js';
import { writeFileSync, mkdirSync, existsSync } from 'fs';
import { join } from 'path';
import type { RequestHandler } from './$types';

const DATA_DIR = join(process.cwd(), 'data');
if (!existsSync(DATA_DIR)) mkdirSync(DATA_DIR, { recursive: true });

function saveLastResult(cards: unknown[], notOwned: string[]) {
  writeFileSync(join(DATA_DIR, 'last-result.json'), JSON.stringify({ cards, notOwned }));
}

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

function evt(type: string, data: Record<string, unknown> | string) {
  const payload = typeof data === 'string' ? { msg: data } : data;
  return `data: ${JSON.stringify({ type, ...payload })}\n\n`;
}

export const POST: RequestHandler = async ({ request }) => {
  const { decklists } = await request.json() as { decklists: { id: string; name: string; rawText: string }[] };

  const stream = new ReadableStream({
    async start(controller) {
      const enc = new TextEncoder();
      const send = (type: string, data: Record<string, unknown> | string) =>
        controller.enqueue(enc.encode(evt(type, data)));

      try {
        // ── 1. Parse ─────────────────────────────────────────────────────────
        send('status', { msg: 'Parsing decklists…', pct: 5 });

        const collectionEntries = getCollection();
        const collectionByName: Record<string, typeof collectionEntries> = {};
        const collectionByCN: Record<string, typeof collectionEntries> = {};
        const collectionLoaded = collectionEntries.length > 0;

        for (const entry of collectionEntries) {
          const addByName = (key: string) => {
            const k = norm(key);
            if (!collectionByName[k]) collectionByName[k] = [];
            collectionByName[k].push(entry);
          };
          addByName(entry.name);
          if (entry.name.includes(' // ')) addByName(entry.name.split(' // ')[0]);
          const cnKey = `${entry.edition}:${entry.collectorNumber}`;
          if (!collectionByCN[cnKey]) collectionByCN[cnKey] = [];
          collectionByCN[cnKey].push(entry);
        }

        const registry: Record<string, {
          displayName: string; lookupName: string;
          setCode: string | null; cn: string | null; foil: boolean; decks: string[];
        }> = {};

        for (const deck of decklists) {
          for (const card of parseMoxfield(deck.rawText)) {
            const key = card.setCode && card.cn
              ? `${card.setCode}:${card.cn}`
              : card.name.toLowerCase();
            if (!registry[key]) {
              registry[key] = { displayName: card.name, lookupName: card.lookupName, setCode: card.setCode, cn: card.cn, foil: card.foil, decks: [] };
            }
            if (!registry[key].decks.includes(deck.name)) registry[key].decks.push(deck.name);
          }
        }

        const allCards = Object.values(registry);
        send('status', {
          msg: `${allCards.length} unique cards across ${decklists.length} deck${decklists.length !== 1 ? 's' : ''}`,
          pct: 10
        });

        // ── 2. Identifiers + cache check ──────────────────────────────────────
        const identifierSet = new Map<string, object>();
        const lookupInfo: Record<string, {
          owned: boolean;
          printings: typeof collectionEntries;
          exactPrinting: { set: string; cn: string; foil: boolean } | null;
        }> = {};

        for (const card of allCards) {
          const key = card.setCode && card.cn
            ? `${card.setCode}:${card.cn}`
            : card.displayName.toLowerCase();

          if (card.setCode && card.cn) {
            // Try exact printing first, then fall back to name match (catches different-set same-card)
            const ownedByCN = collectionByCN[`${card.setCode}:${card.cn}`] || null;
            const ownedByName = collectionByName[norm(card.displayName)] || collectionByName[norm(card.lookupName)] || null;
            const owned = ownedByCN || ownedByName || null;
            lookupInfo[key] = { owned: !!(owned?.length), printings: owned || [], exactPrinting: { set: card.setCode, cn: card.cn, foil: card.foil } };
            identifierSet.set(`${card.setCode}:${card.cn}`, { set: card.setCode, collector_number: card.cn });
            if (owned?.length) {
              for (const p of owned) identifierSet.set(`${p.edition}:${p.collectorNumber}`, { set: p.edition, collector_number: p.collectorNumber });
            }
          } else {
            const owned = collectionByName[norm(card.displayName)] || collectionByName[norm(card.lookupName)] || null;
            lookupInfo[key] = { owned: !!(owned?.length), printings: owned || [], exactPrinting: null };
            identifierSet.set(`name:${card.lookupName}`, { name: card.lookupName });
            if (owned?.length) {
              for (const p of owned) identifierSet.set(`${p.edition}:${p.collectorNumber}`, { set: p.edition, collector_number: p.collectorNumber });
            }
          }
        }

        const allKeys = [...identifierSet.keys()];
        const cached = getBulkCached(allKeys);
        const sf: Record<string, unknown> = { ...cached };
        const uncached = [...identifierSet.entries()].filter(([k]) => !cached[k]).map(([, v]) => v);
        const cachedCount = allKeys.length - uncached.length;

        send('status', {
          msg: cachedCount > 0
            ? `${cachedCount}/${allKeys.length} cached · fetching ${uncached.length} from Scryfall…`
            : `Fetching ${uncached.length} cards from Scryfall…`,
          pct: 15
        });

        // ── 3. Scryfall fetches ───────────────────────────────────────────────
        if (uncached.length > 0) {
          const CHUNK = 75;
          const totalBatches = Math.ceil(uncached.length / CHUNK);
          const toCache: Record<string, unknown> = {};

          for (let i = 0; i < uncached.length; i += CHUNK) {
            const batchNum = Math.floor(i / CHUNK) + 1;
            const fetched = Math.min(i + CHUNK, uncached.length);
            const pct = 15 + Math.round((batchNum / totalBatches) * 65);

            send('status', {
              msg: totalBatches > 1
                ? `Scryfall batch ${batchNum}/${totalBatches} · ${fetched}/${uncached.length} cards…`
                : `Fetching from Scryfall… (${fetched} cards)`,
              pct
            });

            try {
              const resp = await fetch('https://api.scryfall.com/cards/collection', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ identifiers: uncached.slice(i, i + CHUNK) }),
              });
              const data = await resp.json() as { data?: Record<string, unknown>[]; not_found?: unknown[] };

              for (const c of (data.data || [])) {
                const card = c as Record<string, unknown>;
                const sk = `${card.set}:${card.collector_number}`;
                sf[sk] = card; toCache[sk] = card;
                const nk = (card.name as string).toLowerCase();
                if (!sf[nk]) { sf[nk] = card; toCache[nk] = card; }
                const faces = card.card_faces as Record<string, unknown>[] | undefined;
                if (faces?.[0]) {
                  const fk = (faces[0].name as string).toLowerCase();
                  if (!sf[fk]) { sf[fk] = card; toCache[fk] = card; }
                }
              }
            } catch (e) {
              send('warn', { msg: `Batch ${batchNum} failed: ${e}` });
            }

            if (i + CHUNK < uncached.length) await sleep(120);
          }

          setBulkCached(toCache);
        } else {
          send('status', { msg: 'All cards served from cache ⚡', pct: 80 });
        }

        // ── 4. Enrich ─────────────────────────────────────────────────────────
        send('status', { msg: 'Building pick list…', pct: 88 });

        const enriched = [];
        const notOwned: string[] = [];

        for (const card of allCards) {
          const key = card.setCode && card.cn
            ? `${card.setCode}:${card.cn}`
            : card.displayName.toLowerCase();
          const info = lookupInfo[key];
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          let sfCard: any = null;
          let price: number | null = null;
          let printingNote: string | null = null;
          let imageUrl: string | null = null;

          if (card.setCode && card.cn) {
            sfCard = sf[`${card.setCode}:${card.cn}`] || sf[card.lookupName.toLowerCase()];
            if (info.owned && info.printings.length > 0) {
              let cheapest = Infinity, cheapSf = null, cheapP = null;
              for (const p of info.printings) {
                // eslint-disable-next-line @typescript-eslint/no-explicit-any
                const c: any = sf[`${p.edition}:${p.collectorNumber}`] || sfCard;
                if (c) { const pr = getCardPrice(c, p.foil); if (pr !== null && pr < cheapest) { cheapest = pr; cheapSf = c; cheapP = p; } }
              }
              if (cheapSf && cheapP) { price = cheapest; printingNote = `${cheapP.edition.toUpperCase()} #${cheapP.collectorNumber}${cheapP.foil ? ' ♦' : ''}`; }
              else { price = getCardPrice(sfCard, card.foil); printingNote = `${card.setCode.toUpperCase()} #${card.cn}${card.foil ? ' ♦' : ''}`; }
            } else if (!collectionLoaded) {
              price = getCardPrice(sfCard, card.foil);
              printingNote = `${card.setCode.toUpperCase()} #${card.cn}${card.foil ? ' ♦' : ''}`;
            } else {
              price = getCardPrice(sfCard, card.foil);
              printingNote = `${card.setCode.toUpperCase()} #${card.cn}`;
              notOwned.push(card.displayName);
            }
          } else {
            if (info.owned) {
              let cheapest = Infinity, cheapSf = null, cheapP = null;
              for (const p of info.printings) {
                // eslint-disable-next-line @typescript-eslint/no-explicit-any
                const c: any = sf[`${p.edition}:${p.collectorNumber}`];
                if (c) { const pr = getCardPrice(c, p.foil); if (pr !== null && pr < cheapest) { cheapest = pr; cheapSf = c; cheapP = p; } }
              }
              if (cheapSf && cheapP) { sfCard = cheapSf; price = cheapest; printingNote = `${cheapP.edition.toUpperCase()} #${cheapP.collectorNumber}${cheapP.foil ? ' ♦' : ''}`; }
              else { sfCard = sf[card.displayName.toLowerCase()] || sf[card.lookupName.toLowerCase()]; price = sfCard ? getCardPrice(sfCard, false) : null; }
            } else {
              sfCard = sf[card.displayName.toLowerCase()] || sf[card.lookupName.toLowerCase()];
              price = sfCard ? getCardPrice(sfCard, false) : null;
              if (collectionLoaded) notOwned.push(card.displayName);
            }
          }

          if (!sfCard) {
            enriched.push({ displayName: card.displayName, decks: card.decks, box: 'unknown', type: 'Other', cmc: 0, cmcBucket: '?', price: null, proxyReason: null, inBinder: false, notOwned: !info.owned && collectionLoaded, printingNote: null, imageUrl: null, deckRow: null });
            continue;
          }

          imageUrl = getCardImage(sfCard);
          const box = getBoxKey(sfCard);
          const type = getCardType(sfCard);
          const cmc = Math.floor(sfCard.cmc || 0);
          const cmcBucket = getCMCBucket(box, type, cmc);
          const inBinder = price !== null && price >= 10 && price < 20;
          const ownedCopies = info.printings.reduce((sum, p) => sum + (p.count || 1), 0);
          const isMultiDeck = card.decks.length > 1;

          if (isMultiDeck) {
            // Rule: multi-deck cards always need proxies — you keep one real copy in the
            // proxy swap box. So owned copies cover decks 0..N-1, but deck N always proxies.
            // Additionally, always need one proxy-box copy → all decks get a proxy row,
            // and pull rows are for the physical copies you're assigning to specific decks.
            card.decks.forEach((deck, i) => {
              const hasCopy = i < ownedCopies;
              // Price proxy overrides everything; otherwise multi-deck always proxies
              const proxyReason: string | null = price !== null && price >= 20
                ? 'price'
                : 'multi-deck';
              const rowInBinder = hasCopy && price !== null && price >= 10 && price < 20;
              enriched.push({
                displayName: card.displayName,
                decks: [deck],
                allDecks: card.decks,
                deckRow: deck,
                box, type, cmc, cmcBucket, price, proxyReason,
                inBinder: rowInBinder,
                notOwned: !info.owned && collectionLoaded,
                printingNote, imageUrl,
                // Track whether this copy has a real card backing it
                hasCopy,
              });
            });
          } else {
            const proxyReason = price !== null && price >= 20 ? 'price' : null;
            enriched.push({
              displayName: card.displayName,
              decks: card.decks,
              allDecks: card.decks,
              deckRow: null,
              box, type, cmc, cmcBucket, price, proxyReason,
              inBinder,
              notOwned: !info.owned && collectionLoaded,
              printingNote, imageUrl,
              hasCopy: info.owned,
            });
          }
        }

        // ── 5. Done ───────────────────────────────────────────────────────────
        const proxies = enriched.filter(c => c.proxyReason).length;
        const pulls = enriched.filter(c => !c.proxyReason && !c.inBinder && !c.notOwned).length;
        saveLastResult(enriched, notOwned);
        send('status', { msg: `${enriched.length} cards · ${pulls} pull · ${proxies} proxy`, pct: 100 });
        send('done', { cards: enriched, notOwned });

      } catch (err) {
        send('error', { msg: String(err) });
      } finally {
        controller.close();
      }
    }
  });

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      'Connection': 'keep-alive',
    },
  });
};
