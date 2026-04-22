import { getCollection, getBulkCached, setBulkCached } from '$lib/db.js';
import { norm } from '$lib/cards.js';
import { CLAUDE_API_KEY } from '$env/static/private';
import type { RequestHandler } from './$types';

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

function evt(type: string, data: Record<string, unknown> | string) {
  const payload = typeof data === 'string' ? { msg: data } : data;
  return `data: ${JSON.stringify({ type, ...payload })}\n\n`;
}

// ── Scryfall bulk name lookup ──────────────────────────────────────────────────
async function enrichCards(names: string[], send: (t: string, d: Record<string,unknown>|string) => void) {
  const CHUNK = 75;
  const results: Record<string, unknown> = {};
  const totalBatches = Math.ceil(names.length / CHUNK);

  // Check cache first
  const cacheKeys = names.map(n => `name:${n.toLowerCase()}`);
  const cached = getBulkCached(cacheKeys);
  const uncachedNames = names.filter(n => !cached[`name:${n.toLowerCase()}`]);
  
  // Populate results from cache
  for (const n of names) {
    const c = cached[`name:${n.toLowerCase()}`];
    if (c) results[norm(n)] = c;
  }

  if (uncachedNames.length > 0) {
    const toCache: Record<string, unknown> = {};
    const batches = Math.ceil(uncachedNames.length / CHUNK);

    for (let i = 0; i < uncachedNames.length; i += CHUNK) {
      const batchNum = Math.floor(i / CHUNK) + 1;
      const pct = 15 + Math.round((batchNum / totalBatches) * 40);
      send('status', { 
        msg: `Enriching cards: batch ${batchNum}/${batches}…`, 
        pct 
      });

      const identifiers = uncachedNames.slice(i, i + CHUNK).map(n => ({ name: n }));
      try {
        const resp = await fetch('https://api.scryfall.com/cards/collection', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ identifiers }),
        });
        const data = await resp.json() as { data?: Record<string, unknown>[] };
        for (const card of (data.data || [])) {
          const c = card as Record<string, unknown>;
          const key = norm(c.name as string);
          results[key] = c;
          toCache[`name:${(c.name as string).toLowerCase()}`] = c;
        }
      } catch (e) { console.warn('Scryfall error:', e); }

      if (i + CHUNK < uncachedNames.length) await sleep(120);
    }
    setBulkCached(toCache);
  }

  return results;
}

// ── Filter logic ───────────────────────────────────────────────────────────────
function isPlayable(card: Record<string, unknown>): boolean {
  const typeLine = ((card.type_line as string) || '').toLowerCase();
  const oracleText = ((card.oracle_text as string) || '').toLowerCase();
  const price = parseFloat((card.prices as Record<string,string>)?.usd || '0');
  const edhrecRank = card.edhrec_rank as number | null;

  // Always strip basic lands
  if (typeLine.includes('basic land')) return false;

  // Strip vanilla creatures (no rules text, no keywords worth mentioning)
  const keywords = (card.keywords as string[]) || [];
  if (
    typeLine.includes('creature') &&
    !oracleText.trim() &&
    keywords.length === 0
  ) return false;

  // Keep if price signal is meaningful
  if (price >= 0.35) return true;

  // Keep if EDHREC rank exists and is decent (under 15k = someone plays it)
  if (edhrecRank && edhrecRank < 15000) return true;

  // Keep commanders regardless
  if (oracleText.includes('can be your commander')) return true;

  return false;
}

// ── Theme tagging ──────────────────────────────────────────────────────────────
function tagCard(card: Record<string, unknown>): string[] {
  const text = ((card.oracle_text as string) || '').toLowerCase();
  const type = ((card.type_line as string) || '').toLowerCase();
  const keywords = ((card.keywords as string[]) || []).map(k => k.toLowerCase());
  const tags: string[] = [];

  if (text.includes('draw') || text.includes('draws')) tags.push('draw');
  if (text.includes('search your library') || text.includes('tutor')) tags.push('tutor');
  if (text.includes('add {') || text.includes('adds {') || type.includes('land') || text.includes('mana') && text.includes('add')) tags.push('ramp');
  if (text.includes('destroy') || text.includes('exile') || text.includes('counter target') || text.includes('-x/-x')) tags.push('removal');
  if (text.includes('counter target spell') || text.includes('counter target activated') || text.includes('can\'t be countered')) tags.push('counterspell');
  if (text.includes('each opponent') && (text.includes('loses') || text.includes('sacrifice') || text.includes('discard'))) tags.push('group-slug');
  if (text.includes('token') || text.includes('create') && text.includes('/')) tags.push('tokens');
  if (text.includes('sacrifice') || text.includes('dies') || text.includes('graveyard')) tags.push('sacrifice');
  if (text.includes('+1/+1 counter') || text.includes('+1/+1 counters')) tags.push('counters');
  if (text.includes('enchantment') || type.includes('enchantment')) tags.push('enchantments');
  if (type.includes('artifact') || text.includes('artifact')) tags.push('artifacts');
  if (text.includes('whenever') && text.includes('enters')) tags.push('etb');
  if (keywords.includes('storm') || text.includes('cast') && text.includes('spell') && text.includes('whenever')) tags.push('spellslinger');
  if (text.includes('graveyard') && (text.includes('return') || text.includes('cast from'))) tags.push('reanimator');
  if (text.includes('land') && (text.includes('enters') || text.includes('play a land'))) tags.push('landfall');
  if (text.includes('life') && (text.includes('gain') || text.includes('lose'))) tags.push('lifegain');

  return tags;
}

// ── Build prompt ───────────────────────────────────────────────────────────────
function buildPrompt(
  playableCards: Array<{ name: string; colorIdentity: string[]; typeLine: string; tags: string[]; price: number; edhrecRank: number | null }>,
  ownedCommanderNames: string[],
  constraints: { colors?: string[]; budget?: number; style?: string }
): string {
  // Group by color identity for readability
  const byColor: Record<string, string[]> = {};
  for (const card of playableCards) {
    const ci = card.colorIdentity.length === 0 ? 'Colorless' :
               card.colorIdentity.length > 2 ? '3+colors' :
               card.colorIdentity.join('');
    if (!byColor[ci]) byColor[ci] = [];
    byColor[ci].push(`${card.name}${card.tags.length ? ` [${card.tags.join(',')}]` : ''}`);
  }

  const cardSummary = Object.entries(byColor)
    .map(([ci, cards]) => `${ci} (${cards.length}): ${cards.slice(0, 60).join(', ')}${cards.length > 60 ? ` ...+${cards.length - 60} more` : ''}`)
    .join('\n');

  const commanderList = ownedCommanderNames.length > 0
    ? `\nCommanders I own:\n${ownedCommanderNames.slice(0, 80).join(', ')}`
    : '';

  const constraintText = [
    constraints.colors?.length ? `Preferred colors: ${constraints.colors.join(', ')}` : '',
    constraints.budget ? `Budget ceiling for missing cards: ~$${constraints.budget}` : '',
    constraints.style ? `Preferred playstyle: ${constraints.style}` : '',
  ].filter(Boolean).join('\n');

  return `You are an experienced Magic: The Gathering Commander deckbuilder. Analyze this player's collection and suggest the best Commander decks they could build.

THEIR PLAYABLE COLLECTION (${playableCards.length} cards, filtered from bulk — tags indicate archetypes):
${cardSummary}
${commanderList}

${constraintText ? `CONSTRAINTS:\n${constraintText}\n` : ''}
TASK:
Identify 4-6 Commander deck concepts that would be genuinely strong given this collection. For each suggestion:

1. **Commander** — name the commander (from their collection if possible, otherwise suggest one to acquire cheaply)
2. **Gameplan** — 2-3 sentences on the core strategy and win condition
3. **Key synergies from their collection** — list 6-10 specific cards they already own that form the engine. Be specific about WHY these cards work together.
4. **Power level** — estimate 1-10 (6=casual, 7-8=focused, 9-10=cEDH)
5. **Missing pieces** — 3-5 cards not in their collection that would significantly upgrade the deck, with rough prices
6. **Color identity** — the commander's color identity

Prioritize decks where they already own the KEY pieces (the engine cards), not just a lot of the filler. A deck where they own Parallel Lives + Doubling Season + token generators is more valuable to highlight than one where they own 60 generic blue cards.

Be direct and specific. Name actual cards. Explain actual interactions. Don't pad with generic Commander advice.

Format each suggestion clearly with the headers above. After all suggestions, add a brief "Best Bet" paragraph — which single deck would you most recommend they build first and why.`;
}

// ── Handler ────────────────────────────────────────────────────────────────────
export const POST: RequestHandler = async ({ request }) => {
  const body = await request.json() as {
    constraints?: { colors?: string[]; budget?: number; style?: string }
  };
  const constraints = body.constraints || {};

  const stream = new ReadableStream({
    async start(controller) {
      const enc = new TextEncoder();
      const send = (type: string, data: Record<string, unknown> | string) =>
        controller.enqueue(enc.encode(evt(type, data)));

      try {
        // ── 1. Load + deduplicate collection ───────────────────────────────
        send('status', { msg: 'Loading collection…', pct: 5 });
        const entries = getCollection();
        if (!entries.length) {
          send('error', { msg: 'No collection loaded. Upload your Moxfield CSV on the Pick List page first.' });
          controller.close(); return;
        }

        // Deduplicate by name (we just need one entry per unique card name)
        const uniqueNames = [...new Set(entries.map(e => e.name))];
        send('status', { msg: `${uniqueNames.length} unique cards in collection, enriching…`, pct: 10 });

        // ── 2. Enrich with Scryfall ────────────────────────────────────────
        const sfData = await enrichCards(uniqueNames, send);
        send('status', { msg: 'Filtering bulk…', pct: 57 });

        // ── 3. Filter to playable cards ────────────────────────────────────
        const playable: Array<{
          name: string; colorIdentity: string[]; typeLine: string;
          tags: string[]; price: number; edhrecRank: number | null;
        }> = [];
        const commanders: string[] = [];

        for (const name of uniqueNames) {
          const card = sfData[norm(name)] as Record<string, unknown> | undefined;
          if (!card) continue;
          if (!isPlayable(card)) continue;

          const typeLine = (card.type_line as string) || '';
          const colorIdentity = (card.color_identity as string[]) || [];
          const price = parseFloat((card.prices as Record<string,string>)?.usd || '0');
          const edhrecRank = (card.edhrec_rank as number) || null;
          const tags = tagCard(card);

          playable.push({ name, colorIdentity, typeLine, tags, price, edhrecRank });

          // Identify commanders they own
          const oracle = ((card.oracle_text as string) || '').toLowerCase();
          if (
            typeLine.toLowerCase().includes('legendary creature') ||
            typeLine.toLowerCase().includes('legendary planeswalker') ||
            oracle.includes('can be your commander')
          ) {
            commanders.push(name);
          }
        }

        send('status', { 
          msg: `${playable.length} playable cards found (${uniqueNames.length - playable.length} bulk stripped) · ${commanders.length} commanders owned · Asking Claude…`, 
          pct: 62 
        });

        // ── 4. Stream Claude analysis ──────────────────────────────────────
        const prompt = buildPrompt(playable, commanders, constraints);

        const claudeResp = await fetch('https://api.anthropic.com/v1/messages', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-api-key': CLAUDE_API_KEY ?? (() => { throw new Error('CLAUDE_API_KEY not set'); })(),
            'anthropic-version': '2023-06-01',
          },
          body: JSON.stringify({
            model: 'claude-sonnet-4-20250514',
            max_tokens: 4000,
            stream: true,
            messages: [{ role: 'user', content: prompt }],
          }),
        });

        if (!claudeResp.ok) {
          const err = await claudeResp.text();
          send('error', { msg: `Claude API error: ${err}` });
          controller.close(); return;
        }

        send('status', { msg: 'Claude is analyzing your collection…', pct: 65 });
        send('stream_start', {});

        // Stream Claude's response token by token
        const reader = claudeResp.body!.getReader();
        const decoder = new TextDecoder();
        let buffer = '';

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });

          const lines = buffer.split('\n');
          buffer = lines.pop() ?? '';

          for (const line of lines) {
            if (!line.startsWith('data: ')) continue;
            const raw = line.slice(6).trim();
            if (raw === '[DONE]') continue;
            try {
              const msg = JSON.parse(raw);
              if (msg.type === 'content_block_delta' && msg.delta?.type === 'text_delta') {
                send('token', { text: msg.delta.text });
              }
            } catch { /* skip malformed */ }
          }
        }

        send('stream_end', {});
        send('status', { msg: 'Done', pct: 100 });
        send('done', { commanderCount: commanders.length, playableCount: playable.length });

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
