<script lang="ts">
  import { onMount } from 'svelte';

  let { data } = $props();

  // ── Types ──────────────────────────────────────────────────────────────────
  type Decklist = { id: string; name: string; rawText: string; updatedAt: string };
  type EnrichedCard = {
    displayName: string; decks: string[]; allDecks?: string[]; deckRow: string | null;
    box: string; type: string;
    cmc: number; cmcBucket: string; price: number | null;
    proxyReason: string | null; inBinder: boolean; notOwned: boolean;
    printingNote: string | null; imageUrl: string | null;
    hasCopy?: boolean;
  };

  // ── State ──────────────────────────────────────────────────────────────────
  let decklists = $state<Decklist[]>(data.decklists || []);
  let collectionCount = $state<number>(data.collectionCount || 0);
  let cards = $state<EnrichedCard[]>([]);
  let notOwned = $state<string[]>([]);
  let notOwnedExpanded = $state(false);
  let checked = $state<Set<string>>(new Set());
  let viewMode = $state<'list' | 'cards'>('list');
  let sidebarOpen = $state(false);
  let generating = $state(false);
  let progress = $state(0);
  let statusMsg = $state('');
  let editingDeckId = $state<string | null>(null);
  let editName = $state('');
  let editText = $state('');
  let showNewDeck = $state(false);
  let newDeckName = $state('');
  let newDeckText = $state('');
  let newDeckUrl = $state('');
  let newDeckInputMode = $state<'url' | 'paste'>('url');

  // ── Filter state ───────────────────────────────────────────────────────────
  let filterDeck = $state<string>('all');       // deck name or 'all'
  let filterSearch = $state('');                // name search
  let filterColors = $state<string[]>([]);      // W U B R G
  let filterMaxCmc = $state<number | null>(null);

  // Derived filtered cards
  let filteredCards = $derived(() => {
    let result = cards;
    if (filterDeck !== 'all') result = result.filter(c => c.decks.includes(filterDeck) || c.deckRow === filterDeck);
    if (filterSearch.trim()) {
      const q = filterSearch.toLowerCase();
      result = result.filter(c => c.displayName.toLowerCase().includes(q));
    }
    if (filterColors.length) result = result.filter(c => filterColors.includes(c.box.charAt(0).toUpperCase()) || (filterColors.includes('A') && c.box === 'colorless') || (filterColors.includes('M') && c.box === 'multi'));
    if (filterMaxCmc !== null) result = result.filter(c => c.cmc <= filterMaxCmc!);
    return result;
  });
  let urlImporting = $state(false);
  let urlError = $state('');

  async function importFromUrl() {
    const urlStr = newDeckUrl.trim();
    if (!urlStr) return;
    urlError = '';

    // Extract deck ID from Moxfield URL
    const match = urlStr.match(/moxfield\.com\/decks\/([a-zA-Z0-9_-]+)/);
    if (!match) { urlError = 'Not a valid Moxfield deck URL'; return; }
    const deckId = match[1];

    urlImporting = true;
    try {
      // Client-side fetch — Moxfield 403s server requests but allows browser requests
      const resp = await fetch(`https://api2.moxfield.com/v3/decks/all/${deckId}`, {
        headers: { 'Accept': 'application/json' }
      });
      if (!resp.ok) throw new Error(`Moxfield returned ${resp.status} — deck may be private`);
      const deck = await resp.json() as {
        name?: string;
        boards?: Record<string, { cards?: Record<string, {
          quantity: number;
          card: { name: string; set: string; collectorNumber: string; };
        }> }>;
      };

      // Use deck name if user hasn't typed one
      if (!newDeckName.trim() && deck.name) newDeckName = deck.name;

      // Convert Moxfield API response to our text format: "1 Name (SET) CN"
      const mainboard = deck.boards?.mainboard?.cards || {};
      const commander = deck.boards?.commanders?.cards || {};
      const allCards = { ...commander, ...mainboard };

      const lines = Object.values(allCards).map(({ quantity, card }) =>
        `${quantity} ${card.name} (${card.set.toUpperCase()}) ${card.collectorNumber}`
      );

      if (!lines.length) throw new Error('No cards found in deck');
      newDeckText = lines.join('\n');
      newDeckInputMode = 'paste'; // flip to paste view so user can see/confirm
    } catch (e) {
      urlError = String(e).replace('Error: ', '');
    }
    urlImporting = false;
  }

  async function reimportEdit() {
    const urlStr = newDeckUrl.trim();
    if (!urlStr) return;
    urlError = '';
    const match = urlStr.match(/moxfield\.com\/decks\/([a-zA-Z0-9_-]+)/);
    if (!match) { urlError = 'Not a valid Moxfield deck URL'; return; }
    urlImporting = true;
    try {
      const resp = await fetch(`https://api2.moxfield.com/v3/decks/all/${match[1]}`, {
        headers: { 'Accept': 'application/json' }
      });
      if (!resp.ok) throw new Error(`Moxfield returned ${resp.status} — deck may be private`);
      const deck = await resp.json() as {
        name?: string;
        boards?: Record<string, { cards?: Record<string, {
          quantity: number;
          card: { name: string; set: string; collectorNumber: string; };
        }> }>;
      };
      const allCards = { ...(deck.boards?.commanders?.cards || {}), ...(deck.boards?.mainboard?.cards || {}) };
      const lines = Object.values(allCards).map(({ quantity, card }) =>
        `${quantity} ${card.name} (${card.set.toUpperCase()}) ${card.collectorNumber}`
      );
      if (!lines.length) throw new Error('No cards found');
      editText = lines.join('\n');
      newDeckUrl = '';
    } catch (e) {
      urlError = String(e).replace('Error: ', '');
    }
    urlImporting = false;
  }
  let uploading = $state(false);
  let expandedImage = $state<string | null>(null);

  // ── Collection upload ──────────────────────────────────────────────────────
  async function handleCollectionUpload(e: Event) {
    const file = (e.target as HTMLInputElement).files?.[0];
    if (!file) return;
    uploading = true;
    const text = await file.text();
    const resp = await fetch('/api/collection', {
      method: 'POST', headers: { 'Content-Type': 'text/csv' }, body: text,
    });
    const result = await resp.json();
    collectionCount = result.saved;
    uploading = false;
    statusMsg = `Collection: ${result.saved.toLocaleString()} cards loaded`;
  }

  // ── Decklists ──────────────────────────────────────────────────────────────
  const genId = () => `dl-${Date.now()}-${Math.random().toString(36).slice(2,7)}`;

  async function saveDecklist(id: string, name: string, rawText: string) {
    const resp = await fetch('/api/decklists', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, name, rawText }),
    });
    const saved = await resp.json();
    const idx = decklists.findIndex(d => d.id === id);
    if (idx >= 0) decklists[idx] = saved; else decklists.push(saved);
    decklists = [...decklists];
  }

  async function removeDecklist(id: string) {
    await fetch('/api/decklists', {
      method: 'DELETE', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id }),
    });
    decklists = decklists.filter(d => d.id !== id);
  }

  async function addDeck() {
    if (!newDeckName.trim() || !newDeckText.trim()) return;
    await saveDecklist(genId(), newDeckName.trim(), newDeckText.trim());
    newDeckName = ''; newDeckText = ''; showNewDeck = false;
  }

  async function updateDeck() {
    if (!editingDeckId) return;
    await saveDecklist(editingDeckId, editName.trim(), editText.trim());
    editingDeckId = null;
  }

  function startEdit(deck: Decklist) {
    editingDeckId = deck.id; editName = deck.name; editText = deck.rawText;
  }

  // ── Generate ───────────────────────────────────────────────────────────────
  async function generate() {
    if (!decklists.length) { statusMsg = 'Add at least one decklist.'; return; }
    generating = true; progress = 5; cards = []; notOwned = []; notOwnedExpanded = false; checked = new Set();
    statusMsg = 'Starting…';

    try {
      const resp = await fetch('/api/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ decklists }),
      });

      if (!resp.ok || !resp.body) throw new Error(`Server error: ${resp.status}`);

      const reader = resp.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        // SSE events are separated by double newlines
        const parts = buffer.split('\n\n');
        buffer = parts.pop() ?? '';

        for (const part of parts) {
          const line = part.trim();
          if (!line.startsWith('data: ')) continue;
          try {
            const event = JSON.parse(line.slice(6));
            if (event.type === 'status') {
              statusMsg = event.msg;
              if (event.pct != null) progress = event.pct;
            } else if (event.type === 'warn') {
              console.warn('[generate]', event.msg);
            } else if (event.type === 'error') {
              statusMsg = `Error: ${event.msg}`;
              generating = false;
            } else if (event.type === 'done') {
              cards = event.cards;
              notOwned = event.notOwned;
              await loadChecklist();
              generating = false;
              if (window.innerWidth < 768) sidebarOpen = false;
            }
          } catch { /* malformed SSE line, skip */ }
        }
      }
    } catch (err) {
      statusMsg = `Failed: ${err}`;
      generating = false;
    }
  }

  // ── Checklist ──────────────────────────────────────────────────────────────

  let saveTimer: ReturnType<typeof setTimeout> | null = null;
  function persistChecklist() {
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      fetch('/api/checklist', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ checked: [...checked] }),
      });
    }, 400);
  }

  async function loadChecklist() {
    try {
      const resp = await fetch('/api/checklist');
      const ids: string[] = await resp.json();
      checked = new Set(ids);
    } catch { /* non-fatal */ }
  }

  function toggleCard(id: string) {
    const next = new Set(checked);
    next.has(id) ? next.delete(id) : next.add(id);
    checked = next;
    persistChecklist();
  }

  function toggleGroup(groupCards: EnrichedCard[]) {
    const ids = groupCards.map(cardId);
    const allOn = ids.every(id => checked.has(id));
    const next = new Set(checked);
    for (const id of ids) allOn ? next.delete(id) : next.add(id);
    checked = next;
    persistChecklist();
  }

  async function resetChecks() {
    checked = new Set();
    await fetch('/api/checklist', { method: 'DELETE' });
  }

  // ── Proxy export ───────────────────────────────────────────────────────────
  function sortKey(name: string): string {
    return name.toLowerCase().replace(/^(a |an |the )/, '');
  }

  function proxyExport() {
    const proxied = cards.filter(c => c.proxyReason);
    if (!proxied.length) return;

    // Collect all deck names from proxy rows
    const allDecks = [...new Set(proxied.flatMap(c => c.decks))].sort((a, b) => a.localeCompare(b));

    // Build per-deck sections
    const sections = allDecks.map(deck => {
      const deckCards = proxied
        .filter(c => c.decks.includes(deck))
        .sort((a, b) => sortKey(a.displayName).localeCompare(sortKey(b.displayName)));
      return { deck, cards: deckCards };
    });

    // Also a combined section for cards that span multiple decks
    const html = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <title>Proxy List</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body { font-family: 'Georgia', serif; font-size: 13px; color: #111; background: #fff; padding: 32px; max-width: 680px; margin: 0 auto; }
    h1 { font-size: 18px; font-weight: 700; margin-bottom: 4px; }
    .meta { font-size: 11px; color: #666; margin-bottom: 28px; font-family: monospace; }
    .deck { margin-bottom: 28px; break-inside: avoid; }
    .deck-name { font-size: 13px; font-weight: 700; text-transform: uppercase; letter-spacing: .08em; color: #333; padding-bottom: 5px; border-bottom: 1.5px solid #111; margin-bottom: 8px; display: flex; justify-content: space-between; }
    .deck-count { font-weight: 400; font-size: 11px; color: #666; letter-spacing: 0; text-transform: none; }
    .card-row { display: flex; align-items: baseline; gap: 8px; padding: 3px 0; border-bottom: 1px dotted #ddd; }
    .card-row:last-child { border-bottom: none; }
    .card-name { flex: 1; font-size: 13px; }
    .card-reason { font-size: 10px; font-family: monospace; color: #999; white-space: nowrap; }
    .card-price { font-size: 11px; font-family: monospace; color: #555; white-space: nowrap; }
    .card-decks { font-size: 10px; color: #aaa; font-style: italic; }
    @media print {
      body { padding: 16px; }
      .deck { break-inside: avoid; }
    }
  </style>
</head>
<body>
  <h1>Proxy List</h1>
  <p class="meta">${proxied.length} cards · generated ${new Date().toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })}</p>
  ${sections.map(({ deck, cards: dc }) => `
  <div class="deck">
    <div class="deck-name">
      <span>${deck}</span>
      <span class="deck-count">${dc.length} card${dc.length !== 1 ? 's' : ''}</span>
    </div>
    ${dc.map(c => `
    <div class="card-row">
      <span class="card-name">${c.displayName}</span>
      ${c.allDecks && c.allDecks.length > 1 ? `<span class="card-decks">also: ${c.allDecks.filter(d => d !== deck).join(', ')}</span>` : ''}
      <span class="card-price">${c.price != null ? `$${c.price.toFixed(2)}` : ''}</span>
      <span class="card-reason">${c.proxyReason === 'price' ? 'price' : 'multi-deck'}</span>
    </div>`).join('')}
  </div>`).join('')}
</body>
</html>`;

    const win = window.open('', '_blank');
    if (!win) return;
    win.document.write(html);
    win.document.close();
    win.focus();
    setTimeout(() => win.print(), 400);
  }

  // ── Grouping ───────────────────────────────────────────────────────────────
  const BOX_ORDER = ['white','blue','black','red','green','multi','colorless','land','binder','_not_owned','unknown'];
  const BOX_META: Record<string, { label: string; color: string }> = {
    white:      { label: 'White Box',               color: '#9ca3af' },
    blue:       { label: 'Blue Box',                color: '#3b82f6' },
    black:      { label: 'Black Box',               color: '#7c3aed' },
    red:        { label: 'Red Box',                 color: '#ef4444' },
    green:      { label: 'Green Box',               color: '#22c55e' },
    multi:      { label: 'Multicolor',              color: '#f59e0b' },
    colorless:  { label: 'Artifacts / Colorless',   color: '#6b7280' },
    land:       { label: 'Lands Box',               color: '#a16207' },
    binder:     { label: 'Binder ($10–$19)',         color: '#7c3aed' },
    _not_owned: { label: 'Not In Collection',        color: '#d97706' },
    unknown:    { label: 'Not Found',               color: '#9ca3af' },
  };
  const TYPE_ORDER = ['Creature','Instant','Sorcery','Enchantment','Aura','Enchantment+','Artifact','Equipment','Vehicle','Land','Other'];

  // cardId includes index within its deck+box+type group to guarantee uniqueness
  function cardId(c: EnrichedCard, idx?: number): string {
    return `${c.displayName}::${c.box}::${c.type}::${c.deckRow ?? c.decks.join('|')}${idx !== undefined ? `::${idx}` : ''}`;
  }

  function grouped(source: EnrichedCard[]) {
    const byBox: Record<string, EnrichedCard[]> = {};
    for (const c of source) {
      const bk = c.notOwned ? '_not_owned' : c.inBinder ? 'binder' : c.box;
      (byBox[bk] ??= []).push(c);
    }
    return BOX_ORDER.filter(bk => byBox[bk]?.length).map(bk => ({
      key: bk,
      meta: BOX_META[bk] ?? { label: bk, color: '#9ca3af' },
      boxCards: byBox[bk],
      types: TYPE_ORDER.filter(t => byBox[bk].some(c => c.type === t)).map(t => {
        const tc = byBox[bk].filter(c => c.type === t);
        const buckets: Record<string, EnrichedCard[]> = {};
        for (const c of tc) (buckets[c.cmcBucket ?? 'All'] ??= []).push(c);
        return {
          type: t,
          buckets: Object.entries(buckets)
            .sort(([a],[b]) => {
              if (a==='All'||a==='?') return -1; if (b==='All'||b==='?') return 1;
              return parseInt(a) - parseInt(b);
            })
            .map(([bkt, cs]) => ({ bucket: bkt, cards: cs.sort((a,b) => a.displayName.localeCompare(b.displayName)) })),
        };
      }),
    }));
  }

  // Per-deck progress
  function deckProgress(deckName: string) {
    const dc = cards.filter(c => c.decks.includes(deckName) || c.deckRow === deckName);
    const total = dc.length;
    const done = dc.filter(c => checked.has(cardId(c))).length;
    return { total, done };
  }

  onMount(() => {
    const setVh = () => document.documentElement.style.setProperty('--vh', `${window.innerHeight * 0.01}px`);
    setVh(); window.addEventListener('resize', setVh);

    // Restore last pick list result if available
    fetch('/api/generate/last').then(r => r.ok ? r.json() : null).then(async last => {
      if (last?.cards?.length) {
        cards = last.cards;
        notOwned = last.notOwned ?? [];
        const proxies = cards.filter((c: EnrichedCard) => c.proxyReason).length;
        const pulls = cards.filter((c: EnrichedCard) => !c.proxyReason && !c.inBinder && !c.notOwned).length;
        statusMsg = `${cards.length} cards · ${pulls} pull · ${proxies} proxy`;
        await loadChecklist();
      }
    }).catch(() => { /* first run */ });

    return () => window.removeEventListener('resize', setVh);
  });
</script>

<svelte:head>
  <title>MTG Pick List</title>
  <meta name="apple-mobile-web-app-capable" content="yes" />
  <meta name="apple-mobile-web-app-status-bar-style" content="default" />
  <meta name="apple-mobile-web-app-title" content="Pick List" />
  <link href="https://fonts.googleapis.com/css2?family=DM+Sans:wght@300;400;500;600&family=DM+Mono:wght@400;500&display=swap" rel="stylesheet" />
</svelte:head>

<div class="app">

  <!-- ── Header ── -->
  <header>
    <button class="icon-btn mob-only" onclick={() => sidebarOpen = !sidebarOpen}>
      <svg width="18" height="18" viewBox="0 0 18 18" fill="none">
        <rect y="3" width="18" height="1.5" rx=".75" fill="currentColor"/>
        <rect y="8.25" width="18" height="1.5" rx=".75" fill="currentColor"/>
        <rect y="13.5" width="18" height="1.5" rx=".75" fill="currentColor"/>
      </svg>
    </button>
    <span class="logo">Pick List <span>/ MTG</span></span>
    <a href="/search" class="brew-link" style="margin-right:4px">⌕ Search</a>
    <a href="/brew" class="brew-link">✦ Brew</a>
    <div class="header-mid">
      {#if statusMsg}<span class="status-pill">{statusMsg}</span>{/if}
    </div>
    <div class="header-actions">
      {#if cards.length}
        <div class="view-toggle">
          <button class="vt-btn {viewMode==='list'?'active':''}" onclick={() => viewMode='list'} title="List view">
            <svg width="14" height="14" viewBox="0 0 14 14" fill="none"><rect y="1" width="14" height="1.5" rx=".75" fill="currentColor"/><rect y="6" width="14" height="1.5" rx=".75" fill="currentColor"/><rect y="11" width="14" height="1.5" rx=".75" fill="currentColor"/></svg>
          </button>
          <button class="vt-btn {viewMode==='cards'?'active':''}" onclick={() => viewMode='cards'} title="Card images">
            <svg width="14" height="14" viewBox="0 0 14 14" fill="none"><rect x="0" y="0" width="6" height="6" rx="1" fill="currentColor"/><rect x="8" y="0" width="6" height="6" rx="1" fill="currentColor"/><rect x="0" y="8" width="6" height="6" rx="1" fill="currentColor"/><rect x="8" y="8" width="6" height="6" rx="1" fill="currentColor"/></svg>
          </button>
        </div>
        <button class="btn btn-sm" onclick={resetChecks}>Reset</button>
        <button class="btn btn-sm no-print" onclick={proxyExport} disabled={!cards.some(c => c.proxyReason)}>Proxy List</button>
        <button class="btn btn-sm no-print" onclick={() => window.print()}>PDF</button>
      {/if}
    </div>
  </header>

  <div class="body">
    {#if sidebarOpen}
      <div class="backdrop" onclick={() => sidebarOpen=false} role="presentation"></div>
    {/if}

    <!-- ── Sidebar ── -->
    <aside class="sidebar {sidebarOpen?'open':''}">
      <div class="sidebar-scroll">

        <section class="panel">
          <div class="panel-label">Collection CSV</div>
          <label class="upload-zone {collectionCount>0?'loaded':''}">
            <input type="file" accept=".csv" onchange={handleCollectionUpload} />
            {#if uploading}
              <span class="uz-text">Loading…</span>
            {:else if collectionCount>0}
              <span class="uz-icon">✓</span>
              <span class="uz-text">{collectionCount.toLocaleString()} cards loaded</span>
            {:else}
              <span class="uz-icon">📋</span>
              <span class="uz-text">Upload Moxfield export CSV</span>
            {/if}
          </label>
        </section>

        <section class="panel">
          <div class="panel-label">Decklists</div>

          {#each decklists as deck (deck.id)}
            {#if editingDeckId === deck.id}
              <div class="deck-editor">
                <input class="input" bind:value={editName} placeholder="Deck name…" />
                <textarea class="textarea" bind:value={editText} rows="10" placeholder="Paste Moxfield export…"></textarea>
                <div class="reimport-row">
                  <input class="input" bind:value={newDeckUrl} placeholder="Re-import from Moxfield URL…" style="font-size:11px" onkeydown={(e) => e.key === 'Enter' && reimportEdit()} />
                  <button class="btn btn-sm" onclick={reimportEdit} disabled={urlImporting || !newDeckUrl.trim()}>
                    {urlImporting ? '…' : '↺'}
                  </button>
                </div>
                {#if urlError}<p class="url-error">{urlError}</p>{/if}
                <div class="row gap-6">
                  <button class="btn btn-sm btn-primary" onclick={updateDeck}>Save</button>
                  <button class="btn btn-sm" onclick={() => { editingDeckId=null; newDeckUrl=''; urlError=''; }}>Cancel</button>
                </div>
              </div>
            {:else}
              <div class="deck-row">
                <div class="deck-row-info">
                  <span class="deck-row-name">{deck.name}</span>
                  <span class="deck-row-meta">{deck.rawText.split('\n').filter(l=>l.trim()&&!l.startsWith('SIDEBOARD')).length} lines</span>
                </div>
                <button class="icon-btn" onclick={() => startEdit(deck)} title="Edit">✏️</button>
                <button class="icon-btn danger" onclick={() => removeDecklist(deck.id)}>✕</button>
              </div>
            {/if}
          {/each}

          {#if showNewDeck}
            <div class="deck-editor">
              <input class="input" bind:value={newDeckName} placeholder="Deck name (auto-filled from Moxfield)…" />
              <div class="import-tabs">
                <button class="import-tab {newDeckInputMode==='url'?'active':''}" onclick={() => newDeckInputMode='url'}>
                  🔗 From URL
                </button>
                <button class="import-tab {newDeckInputMode==='paste'?'active':''}" onclick={() => newDeckInputMode='paste'}>
                  📋 Paste export
                </button>
              </div>

              {#if newDeckInputMode === 'url'}
                <div class="url-import">
                  <input
                    class="input"
                    bind:value={newDeckUrl}
                    placeholder="https://moxfield.com/decks/…"
                    onkeydown={(e) => e.key === 'Enter' && importFromUrl()}
                  />
                  {#if urlError}<p class="url-error">{urlError}</p>{/if}
                  <button class="btn btn-sm btn-primary" onclick={importFromUrl} disabled={urlImporting || !newDeckUrl.trim()}>
                    {urlImporting ? 'Importing…' : 'Import deck'}
                  </button>
                  <p class="url-hint">Deck must be public on Moxfield</p>
                </div>
              {:else}
                <textarea class="textarea" bind:value={newDeckText} rows="10" placeholder="Paste Moxfield export…"></textarea>
              {/if}

              <div class="row gap-6">
                <button class="btn btn-sm btn-primary" onclick={addDeck} disabled={!newDeckName.trim() || !newDeckText.trim()}>
                  Add deck
                </button>
                <button class="btn btn-sm" onclick={() => { showNewDeck=false; newDeckUrl=''; urlError=''; newDeckInputMode='url'; }}>Cancel</button>
              </div>
            </div>
          {:else}
            <button class="btn btn-sm add-deck-btn" onclick={() => showNewDeck=true}>+ Add deck</button>
          {/if}
        </section>
      </div>

      <div class="sidebar-footer">
        <button class="btn btn-primary btn-generate" onclick={generate} disabled={generating||!decklists.length}>
          {generating ? 'Generating…' : 'Generate Pick List'}
        </button>
        {#if generating}
          <div class="progress-bar"><div class="progress-fill" style="width:{progress}%"></div></div>
        {/if}
      </div>
    </aside>

    <!-- ── Output ── -->
    <main class="output">
      {#if !cards.length && !generating}
        <div class="empty-state">
          <svg width="48" height="48" viewBox="0 0 48 48" fill="none" opacity=".15">
            <rect x="8" y="6" width="32" height="36" rx="3" stroke="currentColor" stroke-width="2"/>
            <line x1="14" y1="16" x2="34" y2="16" stroke="currentColor" stroke-width="2"/>
            <line x1="14" y1="22" x2="34" y2="22" stroke="currentColor" stroke-width="2"/>
            <line x1="14" y1="28" x2="28" y2="28" stroke="currentColor" stroke-width="2"/>
          </svg>
          <p>Generate a pick list to get started</p>
        </div>
      {:else}

        {#if notOwned.length}
          {@const PREVIEW = 8}
          <div class="warn-bar">
            <span>
              ⚠ {notOwned.length} card{notOwned.length!==1?'s':''} not in collection:
              {#if notOwnedExpanded}
                {notOwned.join(', ')}
              {:else}
                {notOwned.slice(0, PREVIEW).join(', ')}{notOwned.length > PREVIEW ? ` +${notOwned.length - PREVIEW} more` : ''}
              {/if}
            </span>
            {#if notOwned.length > PREVIEW}
              <button class="warn-expand-btn" onclick={() => notOwnedExpanded = !notOwnedExpanded}>
                {notOwnedExpanded ? 'collapse ▲' : 'show all ▼'}
              </button>
            {/if}
          </div>
        {/if}

        <div class="toolbar">
          <div class="stats">
            <span>{filteredCards().length} card{filteredCards().length!==1?'s':''}{filterDeck!=='all'?` · ${filterDeck}`:''}</span>
            <span class="dot">·</span>
            <span style="color:var(--pull)">{filteredCards().filter(c=>!c.proxyReason&&!c.inBinder&&!c.notOwned).length} pull</span>
            <span class="dot">·</span>
            <span style="color:var(--proxy)">{filteredCards().filter(c=>c.proxyReason).length} proxy</span>
            <span class="dot">·</span>
            <span style="color:var(--binder)">{filteredCards().filter(c=>c.inBinder).length} binder</span>
          </div>
          <div class="legend no-print">
            <span class="leg pull-leg">Pull</span>
            <span class="leg proxy-leg">Proxy</span>
            <span class="leg binder-leg">Binder</span>
            <span class="leg warn-leg">Not owned</span>
          </div>
        </div>

        <!-- Filter bar -->
        <div class="filter-bar no-print">
          <!-- Deck filter -->
          <div class="filter-group">
            <select class="filter-select" bind:value={filterDeck}>
              <option value="all">All decks</option>
              {#each decklists as d}
                <option value={d.name}>{d.name}</option>
              {/each}
            </select>
          </div>

          <!-- Name search -->
          <div class="filter-group filter-search-wrap">
            <svg width="13" height="13" viewBox="0 0 13 13" fill="none"><circle cx="5.5" cy="5.5" r="4" stroke="currentColor" stroke-width="1.3"/><path d="M9 9l2.5 2.5" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg>
            <input class="filter-input" type="text" placeholder="Filter by name…" bind:value={filterSearch} />
            {#if filterSearch}<button class="filter-clear" onclick={() => filterSearch=''}>✕</button>{/if}
          </div>

          <!-- CMC filter -->
          <div class="filter-group">
            <select class="filter-select" bind:value={filterMaxCmc} onchange={(e) => { const v = (e.target as HTMLSelectElement).value; filterMaxCmc = v === '' ? null : parseInt(v); }}>
              <option value="">Any CMC</option>
              {#each [1,2,3,4,5,6,7] as n}
                <option value={n}>≤ {n} CMC</option>
              {/each}
            </select>
          </div>

          <!-- Clear filters -->
          {#if filterDeck !== 'all' || filterSearch || filterMaxCmc !== null}
            <button class="filter-clear-all" onclick={() => { filterDeck='all'; filterSearch=''; filterMaxCmc=null; }}>
              Clear filters
            </button>
          {/if}
        </div>

        <!-- Per-deck progress (show when not filtering by single deck) -->
        {#if filterDeck === 'all' && cards.length && decklists.length > 1}
          <div class="deck-progress-bar no-print">
            {#each decklists as d}
              {@const p = deckProgress(d.name)}
              {@const pct = p.total ? Math.round((p.done / p.total) * 100) : 0}
              <div class="deck-prog">
                <span class="deck-prog-name">{d.name}</span>
                <div class="deck-prog-track">
                  <div class="deck-prog-fill" style="width:{pct}%"></div>
                </div>
                <span class="deck-prog-count">{p.done}/{p.total}</span>
              </div>
            {/each}
          </div>
        {/if}

        <!-- LIST VIEW -->
        {#if viewMode === 'list'}
          {#each grouped(filteredCards()) as box (box.key)}
            <div class="box-section">
              <div class="box-head">
                <div class="box-swatch" style="background:{box.meta.color}"></div>
                <span class="box-name">{box.meta.label}</span>
                <span class="box-count">{box.boxCards.length} cards</span>
              </div>
              {#each box.types as tg (tg.type)}
                <div class="type-group">
                  <div class="type-head">{tg.type}</div>
                  {#each tg.buckets as bg (bg.bucket)}
                    <div class="cmc-group">
                      {#if bg.bucket !== 'All' && bg.bucket !== '?'}
                        <div class="cmc-row">
                          <button
                            class="check-all-box {bg.cards.every(c=>checked.has(cardId(c)))?'all-checked':''}"
                            onclick={() => toggleGroup(bg.cards)}
                          >
                            {#if bg.cards.every(c=>checked.has(cardId(c)))}
                              <svg width="9" height="7" viewBox="0 0 9 7"><path d="M1 3.5l2.5 2.5L8 1" stroke="white" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>
                            {/if}
                          </button>
                          <span class="cmc-label" onclick={() => toggleGroup(bg.cards)} role="button" tabindex="0">{bg.bucket} CMC</span>
                        </div>
                      {/if}
                      {#each bg.cards as card (cardId(card))}
                        {@const cid = cardId(card)}
                        {@const isChecked = checked.has(cid)}
                        <div class="card-row {card.notOwned?'not-owned':card.proxyReason?'is-proxy':card.inBinder?'is-binder':''} {isChecked?'done':''}">
                          <button class="card-check {isChecked?'checked':''}" onclick={() => toggleCard(cid)}></button>
                          <span class="card-name">{card.displayName}</span>
                          {#if card.printingNote}<span class="card-printing">{card.printingNote}</span>{/if}
                          {#if card.imageUrl}
                            <button class="peek-btn no-print" onclick={() => expandedImage=card.imageUrl} title="Preview">
                              <svg width="12" height="12" viewBox="0 0 12 12" fill="none"><circle cx="6" cy="6" r="5" stroke="currentColor"/><circle cx="6" cy="6" r="2" fill="currentColor"/></svg>
                            </button>
                          {/if}
                          {#if card.deckRow}
                            <span class="card-deck-tag">→ {card.deckRow}</span>
                          {:else}
                            <span class="card-decks">→ {card.decks.join(', ')}</span>
                          {/if}
                          <span class="badge {card.notOwned?'badge-warn':card.proxyReason?'badge-proxy':card.inBinder?'badge-binder':'badge-pull'}">
                            {#if card.notOwned}Not owned{card.price!=null?` · $${card.price.toFixed(2)}`:''}
                            {:else if card.proxyReason==='price'}Proxy · ${card.price?.toFixed(2)}
                            {:else if card.proxyReason==='multi-deck'}Proxy · need 2nd copy
                            {:else if card.inBinder}Binder · ${card.price?.toFixed(2)}
                            {:else}Pull{card.price!=null?` · $${card.price.toFixed(2)}`:''}{/if}
                          </span>
                        </div>
                      {/each}
                    </div>
                  {/each}
                </div>
              {/each}
            </div>
          {/each}
        {/if}

        <!-- CARD IMAGE VIEW -->
        {#if viewMode === 'cards'}
          {#each grouped(filteredCards()) as box (box.key)}
            <div class="box-section">
              <div class="box-head">
                <div class="box-swatch" style="background:{box.meta.color}"></div>
                <span class="box-name">{box.meta.label}</span>
                <span class="box-count">{box.boxCards.length} cards</span>
              </div>
              <div class="card-grid">
                {#each box.boxCards.sort((a,b)=>a.displayName.localeCompare(b.displayName)) as card (cardId(card))}
                  {@const cid = cardId(card)}
                  {@const isChecked = checked.has(cid)}
                  <button
                    class="card-thumb {card.notOwned?'status-warn':card.proxyReason?'status-proxy':card.inBinder?'status-binder':'status-pull'} {isChecked?'done':''}"
                    onclick={() => toggleCard(cid)}
                    title="{card.displayName}{card.deckRow ? ' → '+card.deckRow : card.decks.length?' → '+card.decks.join(', '):''}"
                  >
                    {#if card.imageUrl}
                      <img src={card.imageUrl} alt={card.displayName} loading="lazy" />
                    {:else}
                      <div class="thumb-placeholder">{card.displayName}</div>
                    {/if}
                    {#if isChecked}
                      <div class="thumb-overlay">
                        <svg width="22" height="18" viewBox="0 0 22 18"><path d="M2 9l7 7L20 2" stroke="white" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/></svg>
                      </div>
                    {/if}
                    <div class="thumb-badge {card.notOwned?'badge-warn':card.proxyReason?'badge-proxy':card.inBinder?'badge-binder':'badge-pull'}">
                      {card.notOwned ? '?' : card.proxyReason === 'price' ? `P $${card.price?.toFixed(0)}` : card.proxyReason === 'multi-deck' ? 'P×' : card.inBinder ? `B $${card.price?.toFixed(0)}` : '✓'}
                    </div>
                    <!-- full-card expand tap on long press / second tap -->
                    <div class="thumb-expand no-print" onclick={(e) => { e.stopPropagation(); expandedImage=card.imageUrl; }} role="button" tabindex="0" title="Expand">
                      <svg width="10" height="10" viewBox="0 0 10 10" fill="none"><path d="M1 9L9 1M6 1h3v3M1 6V9H4" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"/></svg>
                    </div>
                  </button>
                {/each}
              </div>
            </div>
          {/each}
        {/if}

      {/if}
    </main>
  </div>
</div>

<!-- Lightbox -->
{#if expandedImage}
  <div class="lightbox" onclick={() => expandedImage=null} role="dialog" aria-modal="true">
    <img src={expandedImage} alt="Card" />
  </div>
{/if}

<style>
  :global(*) { box-sizing: border-box; margin: 0; padding: 0; }
  :global(body) { font-family: 'DM Sans', system-ui, sans-serif; font-size: 14px; background: #f5f5f4; color: #1a1a18; overscroll-behavior: none; -webkit-tap-highlight-color: transparent; }
  :global(:root) {
    --bg: #f5f5f4; --surface: #fff; --surface2: #fafaf9;
    --border: #e4e4e0; --border2: #d0d0cb;
    --text: #1a1a18; --text2: #6b6b66; --text3: #a8a8a3;
    --accent: #2563eb;
    --pull: #16a34a; --pull-bg: #f0fdf4; --pull-border: #bbf7d0;
    --proxy: #dc2626; --proxy-bg: #fef2f2; --proxy-border: #fecaca;
    --binder: #7c3aed; --binder-bg: #f5f3ff; --binder-border: #ddd6fe;
    --warn: #d97706; --warn-bg: #fffbeb; --warn-border: #fde68a;
    --r: 6px; --hh: 52px; --sw: 320px; --vh: 1vh;
  }

  .app { display: flex; flex-direction: column; height: calc(var(--vh,1vh)*100); }
  .body { display: flex; flex: 1; overflow: hidden; position: relative; }
  .backdrop { display: none; }

  /* Header */
  header { height: var(--hh); background: var(--surface); border-bottom: 1px solid var(--border); display: flex; align-items: center; padding: 0 16px; gap: 10px; flex-shrink: 0; z-index: 10; }
  .logo { font-size: 15px; font-weight: 600; white-space: nowrap; }
  .logo span { color: var(--text2); font-weight: 400; }
  .brew-link { font-size: 13px; font-weight: 500; color: var(--accent); text-decoration: none; padding: 5px 10px; border: 1px solid #bfdbfe; border-radius: var(--r); background: var(--accent-dim); transition: all .12s; }
  .brew-link:hover { background: var(--accent); color: white; border-color: var(--accent); }
  .header-mid { flex: 1; min-width: 0; }
  .status-pill { font-size: 12px; color: var(--text2); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; display: block; }
  .header-actions { display: flex; gap: 6px; align-items: center; flex-shrink: 0; }
  .view-toggle { display: flex; border: 1px solid var(--border2); border-radius: var(--r); overflow: hidden; }
  .vt-btn { padding: 5px 8px; background: var(--surface); border: none; cursor: pointer; color: var(--text3); display: flex; align-items: center; transition: all .12s; }
  .vt-btn.active { background: var(--accent); color: white; }
  .vt-btn:hover:not(.active) { background: var(--surface2); }

  /* Sidebar */
  .sidebar { width: var(--sw); flex-shrink: 0; background: var(--surface); border-right: 1px solid var(--border); display: flex; flex-direction: column; overflow: hidden; }
  .sidebar-scroll { flex: 1; overflow-y: auto; padding: 16px; display: flex; flex-direction: column; gap: 16px; }
  .sidebar-footer { padding: 12px 16px; border-top: 1px solid var(--border); }
  .panel-label { font-size: 11px; font-weight: 600; letter-spacing: .05em; text-transform: uppercase; color: var(--text2); margin-bottom: 8px; }

  /* Upload */
  .upload-zone { display: flex; flex-direction: column; align-items: center; justify-content: center; border: 1.5px dashed var(--border2); border-radius: var(--r); padding: 14px 12px; text-align: center; cursor: pointer; background: var(--surface2); transition: all .15s; gap: 4px; position: relative; }
  .upload-zone input { position: absolute; inset: 0; opacity: 0; cursor: pointer; width: 100%; }
  .upload-zone:hover { border-color: var(--accent); background: #dbeafe; }
  .upload-zone.loaded { border-style: solid; border-color: var(--pull); background: var(--pull-bg); }
  .uz-icon { font-size: 20px; }
  .uz-text { font-size: 12px; color: var(--text2); }
  .upload-zone.loaded .uz-text { color: var(--pull); font-weight: 500; }

  /* Deck rows */
  .deck-row { display: flex; align-items: center; gap: 6px; padding: 8px 10px; background: var(--surface2); border: 1px solid var(--border); border-radius: var(--r); margin-bottom: 6px; }
  .deck-row-info { flex: 1; min-width: 0; }
  .deck-row-name { font-size: 13px; font-weight: 500; display: block; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .deck-row-meta { font-size: 11px; color: var(--text3); }
  .deck-editor { background: var(--surface2); border: 1px solid var(--border); border-radius: var(--r); padding: 10px; margin-bottom: 8px; display: flex; flex-direction: column; gap: 8px; }
  .input { width: 100%; border: 1px solid var(--border2); border-radius: var(--r); padding: 6px 10px; font-size: 13px; font-family: inherit; }
  .textarea { width: 100%; border: 1px solid var(--border2); border-radius: var(--r); padding: 8px 10px; font-size: 12px; font-family: 'DM Mono', monospace; resize: vertical; min-height: 100px; }
  .import-tabs { display: flex; gap: 4px; margin: 4px 0 2px; }
  .import-tab { flex: 1; font-size: 11px; font-weight: 500; padding: 5px 8px; border: 1px solid var(--border2); border-radius: var(--r); background: var(--surface2); cursor: pointer; font-family: inherit; color: var(--text2); transition: all .12s; }
  .import-tab:hover { border-color: var(--text3); color: var(--text); }
  .import-tab.active { background: var(--accent); border-color: var(--accent); color: white; }
  .url-import { display: flex; flex-direction: column; gap: 6px; }
  .url-error { font-size: 11px; color: #dc2626; }
  .url-hint { font-size: 11px; color: var(--text3); }
  .reimport-row { display: flex; gap: 6px; align-items: center; }
  .add-deck-btn { width: 100%; justify-content: center; margin-top: 4px; }
  .row { display: flex; } .gap-6 { gap: 6px; }

  /* Buttons */
  .btn { display: inline-flex; align-items: center; gap: 6px; padding: 6px 12px; border-radius: var(--r); font-size: 13px; font-weight: 500; cursor: pointer; border: 1px solid var(--border2); background: var(--surface); color: var(--text2); font-family: inherit; transition: all .12s; }
  .btn:hover { border-color: var(--text3); color: var(--text); background: var(--surface2); }
  .btn-sm { padding: 5px 10px; font-size: 12px; }
  .btn-primary { background: var(--accent); color: white; border-color: var(--accent); }
  .btn-primary:hover { background: #1d4ed8; color: white; }
  .btn-primary:disabled { opacity: .4; cursor: not-allowed; }
  .btn-generate { width: 100%; justify-content: center; padding: 10px; font-size: 14px; }
  .icon-btn { background: none; border: none; cursor: pointer; padding: 4px 5px; border-radius: 4px; color: var(--text2); display: flex; align-items: center; font-size: 14px; }
  .icon-btn:hover { background: var(--surface2); }
  .icon-btn.danger:hover { color: var(--proxy); }
  .mob-only { display: none; }
  .progress-bar { height: 3px; background: var(--border); border-radius: 99px; margin-top: 8px; overflow: hidden; }
  .progress-fill { height: 100%; background: var(--accent); transition: width .3s; }

  /* Output */
  .output { flex: 1; overflow-y: auto; padding-bottom: 60px; }
  .empty-state { display: flex; flex-direction: column; align-items: center; justify-content: center; height: 100%; gap: 12px; color: var(--text3); font-size: 14px; }
  .warn-bar { background: var(--warn-bg); border-bottom: 1px solid var(--warn-border); color: var(--warn); padding: 10px 16px; font-size: 13px; display: flex; align-items: baseline; gap: 10px; flex-wrap: wrap; line-height: 1.5; }
  .warn-expand-btn { font-size: 11px; font-weight: 600; background: none; border: none; cursor: pointer; color: var(--warn); text-decoration: underline; padding: 0; font-family: inherit; white-space: nowrap; flex-shrink: 0; }
  .toolbar { display: flex; align-items: center; gap: 10px; padding: 8px 16px; border-bottom: 1px solid var(--border); background: var(--surface); position: sticky; top: 0; z-index: 5; flex-wrap: wrap; }

  .filter-bar { display: flex; align-items: center; gap: 6px; padding: 6px 16px; background: var(--surface2); border-bottom: 1px solid var(--border); flex-wrap: wrap; }
  .filter-group { display: flex; align-items: center; gap: 5px; }
  .filter-select { font-size: 12px; font-family: inherit; border: 1px solid var(--border2); border-radius: var(--r); padding: 4px 8px; background: var(--surface); color: var(--text); cursor: pointer; outline: none; }
  .filter-select:focus { border-color: var(--accent); }
  .filter-search-wrap { position: relative; display: flex; align-items: center; gap: 5px; background: var(--surface); border: 1px solid var(--border2); border-radius: var(--r); padding: 3px 8px; }
  .filter-search-wrap svg { color: var(--text3); flex-shrink: 0; }
  .filter-search-wrap:focus-within { border-color: var(--accent); }
  .filter-input { border: none; background: transparent; font-size: 12px; font-family: inherit; color: var(--text); outline: none; width: 140px; }
  .filter-clear { background: none; border: none; cursor: pointer; color: var(--text3); font-size: 11px; padding: 0; line-height: 1; }
  .filter-clear:hover { color: var(--text); }
  .filter-clear-all { font-size: 11px; font-weight: 500; color: var(--accent); background: none; border: none; cursor: pointer; font-family: inherit; padding: 3px 6px; border-radius: var(--r); }
  .filter-clear-all:hover { background: var(--accent-dim); }

  .deck-progress-bar { display: flex; flex-wrap: wrap; gap: 8px; padding: 8px 16px; background: var(--surface); border-bottom: 1px solid var(--border); }
  .deck-prog { display: flex; align-items: center; gap: 7px; min-width: 160px; flex: 1; }
  .deck-prog-name { font-size: 11px; font-weight: 500; color: var(--text2); white-space: nowrap; min-width: 60px; }
  .deck-prog-track { flex: 1; height: 4px; background: var(--border2); border-radius: 99px; overflow: hidden; }
  .deck-prog-fill { height: 100%; background: var(--pull); border-radius: 99px; transition: width .3s; }
  .deck-prog-count { font-size: 10px; font-family: 'DM Mono', monospace; color: var(--text3); white-space: nowrap; }
  .stats { font-size: 12px; color: var(--text2); display: flex; gap: 5px; align-items: center; flex-wrap: wrap; }
  .dot { color: var(--text3); }
  .legend { display: flex; gap: 5px; margin-left: auto; flex-wrap: wrap; }
  .leg { font-size: 11px; font-weight: 500; padding: 2px 7px; border-radius: 99px; }
  .pull-leg { background: var(--pull-bg); color: var(--pull); }
  .proxy-leg { background: var(--proxy-bg); color: var(--proxy); }
  .binder-leg { background: var(--binder-bg); color: var(--binder); }
  .warn-leg { background: var(--warn-bg); color: var(--warn); }

  /* Box/type/cmc */
  .box-section { margin-bottom: 4px; }
  .box-head { display: flex; align-items: center; gap: 10px; padding: 10px 16px; background: var(--bg); position: sticky; top: 41px; z-index: 4; border-bottom: 1px solid var(--border); }
  .box-swatch { width: 10px; height: 10px; border-radius: 50%; flex-shrink: 0; }
  .box-name { font-size: 13px; font-weight: 600; }
  .box-count { font-size: 12px; color: var(--text3); margin-left: auto; }
  .type-group { padding: 0 16px; }
  .type-head { font-size: 11px; font-weight: 600; letter-spacing: .05em; text-transform: uppercase; color: var(--text2); padding: 10px 0 4px; }
  .cmc-row { display: flex; align-items: center; gap: 6px; padding: 5px 0 3px; }
  .check-all-box { width: 15px; height: 15px; border: 1.5px solid var(--border2); border-radius: 3px; background: var(--surface); cursor: pointer; display: flex; align-items: center; justify-content: center; flex-shrink: 0; transition: all .12s; }
  .check-all-box.all-checked { background: var(--accent); border-color: var(--accent); }
  .cmc-label { font-size: 11px; font-weight: 600; font-family: 'DM Mono', monospace; color: var(--text2); cursor: pointer; letter-spacing: .03em; user-select: none; }

  /* List card rows */
  .card-row { display: flex; align-items: center; gap: 6px; padding: 5px 6px; border-radius: var(--r); border: 1px solid transparent; }
  .card-row:hover { background: var(--surface2); }
  .card-row.done { opacity: .4; }
  .card-row.done .card-name { text-decoration: line-through; }
  .card-row.is-proxy { background: var(--proxy-bg); border-color: var(--proxy-border); }
  .card-row.is-binder { background: var(--binder-bg); border-color: var(--binder-border); }
  .card-row.not-owned { background: var(--warn-bg); border-color: var(--warn-border); }
  .card-check { width: 16px; height: 16px; flex-shrink: 0; border: 1.5px solid var(--border2); border-radius: 3px; background: var(--surface); cursor: pointer; transition: all .12s; }
  .card-check:hover { border-color: var(--accent); }
  .card-check.checked { background: var(--accent); border-color: var(--accent); }
  .card-check.checked::after { content: ''; display: block; width: 9px; height: 6px; border-left: 2px solid white; border-bottom: 2px solid white; transform: rotate(-45deg) translateY(-1px) translateX(2px); }
  .card-name { font-size: 13px; font-weight: 500; flex-shrink: 0; }
  .card-printing { font-size: 11px; color: var(--text3); font-family: 'DM Mono', monospace; flex-shrink: 0; }
  .peek-btn { background: none; border: none; cursor: pointer; color: var(--text3); padding: 2px 3px; border-radius: 3px; display: flex; align-items: center; flex-shrink: 0; }
  .peek-btn:hover { color: var(--accent); background: #dbeafe; }
  .card-decks { font-size: 12px; color: var(--text2); flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .card-deck-tag { font-size: 12px; color: var(--accent); font-weight: 500; flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .badge { font-size: 11px; font-weight: 500; padding: 2px 8px; border-radius: 99px; flex-shrink: 0; white-space: nowrap; }
  .badge-pull { background: var(--pull-bg); color: var(--pull); }
  .badge-proxy { background: var(--proxy-bg); color: var(--proxy); }
  .badge-binder { background: var(--binder-bg); color: var(--binder); }
  .badge-warn { background: var(--warn-bg); color: var(--warn); }

  /* Card grid */
  .card-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(120px, 1fr)); gap: 10px; padding: 12px 16px; }
  .card-thumb { position: relative; border-radius: 9px; overflow: hidden; cursor: pointer; background: #18181b; border: 2.5px solid transparent; transition: all .15s; aspect-ratio: 63/88; display: flex; align-items: stretch; padding: 0; }
  .card-thumb img { width: 100%; height: 100%; object-fit: cover; display: block; border-radius: 6px; }
  .thumb-placeholder { font-size: 10px; color: #888; text-align: center; padding: 10px; display: flex; align-items: center; justify-content: center; width: 100%; }
  .card-thumb.done { opacity: .35; }
  .card-thumb.status-proxy { border-color: var(--proxy); }
  .card-thumb.status-binder { border-color: var(--binder); }
  .card-thumb.status-warn { border-color: var(--warn); }
  .card-thumb.status-pull { border-color: transparent; }
  .card-thumb.status-pull:hover { border-color: #86efac; }
  .thumb-overlay { position: absolute; inset: 0; background: rgba(37,99,235,.45); display: flex; align-items: center; justify-content: center; border-radius: 6px; }
  .thumb-badge { position: absolute; bottom: 5px; left: 5px; font-size: 9px; font-weight: 700; padding: 2px 5px; border-radius: 99px; backdrop-filter: blur(4px); }
  .thumb-expand { position: absolute; top: 5px; right: 5px; background: rgba(0,0,0,.5); border: none; border-radius: 4px; color: white; padding: 3px; cursor: pointer; display: flex; align-items: center; opacity: 0; transition: opacity .15s; }
  .card-thumb:hover .thumb-expand { opacity: 1; }

  /* Lightbox */
  .lightbox { position: fixed; inset: 0; background: rgba(0,0,0,.88); display: flex; align-items: center; justify-content: center; z-index: 1000; cursor: pointer; padding: 20px; }
  .lightbox img { max-height: 90vh; max-width: min(90vw, 400px); border-radius: 14px; box-shadow: 0 32px 80px rgba(0,0,0,.6); }

  /* Mobile */
  @media (max-width: 767px) {
    .mob-only { display: flex !important; }
    .sidebar { position: fixed; top: var(--hh); left: 0; bottom: 0; z-index: 50; transform: translateX(-100%); transition: transform .25s ease; box-shadow: 4px 0 24px rgba(0,0,0,.12); width: min(var(--sw), 90vw); }
    .sidebar.open { transform: translateX(0); }
    .backdrop { display: block; position: fixed; inset: 0; background: rgba(0,0,0,.3); z-index: 49; }
    .card-grid { grid-template-columns: repeat(auto-fill, minmax(90px, 1fr)); gap: 8px; padding: 10px 12px; }
    .legend { display: none; }
    .box-head { top: 41px; }
  }

  /* Print / PDF */
  @media print {
    :global(.no-print) { display: none !important; }
    :global(header), :global(.sidebar), :global(.backdrop) { display: none !important; }
    .app { height: auto; }
    .body { display: block; }
    .output { padding: 0; overflow: visible; }
    .toolbar { position: static; }
    .box-head { position: static; }
    .card-grid { display: none !important; }
    .card-row { border: none !important; background: none !important; padding: 1px 0; break-inside: avoid; }
    .card-row.done { opacity: 1; }
    .card-row.done .card-name { text-decoration: none; }
    .box-section { break-inside: avoid; }
    .badge-proxy { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    .badge-pull { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  }
</style>
