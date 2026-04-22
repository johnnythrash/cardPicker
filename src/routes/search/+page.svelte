<script lang="ts">
  import { onMount } from 'svelte';

  let { data } = $props();

  // ── Types ──────────────────────────────────────────────────────────────────
  type SearchCard = {
    name: string; setCode: string | null; cn: string | null;
    typeLine: string | null; manaCost: string | null; cmc: number;
    colorIdentity: string[]; oracleText: string;
    edhrecRank: number | null; price: number | null;
    imageUrl: string | null; copies: number; rarity: string | null;
    scryfallUri: string | null;
  };

  type BuildListCard = {
    name: string; quantity: number; setCode: string | null; cn: string | null;
    imageUrl: string | null; price: number | null; edhrecRank: number | null;
    typeLine: string | null;
  };

  type BuildList = {
    id: string; name: string; cards: BuildListCard[]; updatedAt: string;
  };

  // ── State ──────────────────────────────────────────────────────────────────
  let query = $state('');
  let ownedOnly = $state(true);
  let loading = $state(false);
  let results = $state<SearchCard[]>([]);
  let error = $state('');
  let total = $state(0);
  let searched = $state(false);
  let hoveredCard = $state<SearchCard | null>(null);
  let hoverTimer: ReturnType<typeof setTimeout> | null = null;
  let expandedImage = $state<string | null>(null);

  // List builder
  let lists = $state<BuildList[]>(data.buildLists || []);
  let activeListId = $state<string | null>(lists[0]?.id || null);
  let showNewList = $state(false);
  let newListName = $state('');
  let listSaveTimer: ReturnType<typeof setTimeout> | null = null;
  let copyFeedback = $state('');
  let listPanelOpen = $state(true);

  let activeList = $derived(lists.find(l => l.id === activeListId) || null);

  // ── Archetype presets ─────────────────────────────────────────────────────
  const PRESETS = [
    { label: 'Commanders', q: 'is:commander f:edh' },
    { label: 'Ramp', q: 't:instant OR t:sorcery OR t:enchantment o:"add {" f:edh' },
    { label: 'Draw', q: 'o:"draw a card" OR o:"draw two" OR o:"draw three" f:edh' },
    { label: 'Removal', q: '(o:"destroy target" OR o:"exile target") f:edh' },
    { label: 'Board Wipes', q: 'o:"destroy all" OR o:"exile all creatures" f:edh' },
    { label: 'Counterspells', q: 't:instant o:"counter target spell" f:edh' },
    { label: 'Tutors', q: 'o:"search your library" o:"put it into your hand" f:edh' },
    { label: 'Tokens', q: 'o:"create" o:"token" f:edh' },
    { label: 'Sacrifice', q: 'o:"sacrifice a creature" f:edh' },
    { label: 'Reanimator', q: 'o:"return" o:"from your graveyard" o:"to the battlefield" f:edh' },
    { label: 'Spellslinger', q: 'o:"whenever you cast" o:"instant or sorcery" f:edh' },
    { label: 'Landfall', q: 'o:"landfall" f:edh' },
    { label: '+1/+1', q: 'o:"+1/+1 counter" t:creature f:edh' },
    { label: 'Voltron', q: 't:equipment o:"equipped creature" f:edh' },
    { label: 'Stax', q: '(o:"each player can\'t" OR o:"players can\'t") f:edh' },
    { label: 'Enchantress', q: 't:enchantment o:"whenever you cast" f:edh' },
  ];

  const COLOR_NAMES: Record<string, string> = { W:'White', U:'Blue', B:'Black', R:'Red', G:'Green' };
  const COLOR_PIPS: Record<string, string> = { W:'☀️', U:'💧', B:'💀', R:'🔥', G:'🌲' };

  // ── Search ─────────────────────────────────────────────────────────────────
  let searchTimer: ReturnType<typeof setTimeout> | null = null;

  async function search(q: string = query) {
    if (!q.trim()) return;
    loading = true; error = ''; results = []; searched = true;
    try {
      const resp = await fetch(`/api/search?q=${encodeURIComponent(q)}&owned=${ownedOnly}&order=edhrec`);
      const data = await resp.json();
      if (data.error) { error = data.error; results = []; }
      else { results = data.cards; total = data.total; }
    } catch (e) { error = String(e); }
    loading = false;
  }

  function handleKey(e: KeyboardEvent) {
    if (e.key === 'Enter') search();
  }

  function applyPreset(q: string) {
    query = q;
    search(q);
  }

  // ── List builder ───────────────────────────────────────────────────────────
  function createList() {
    if (!newListName.trim()) return;
    const id = crypto.randomUUID();
    const list: BuildList = { id, name: newListName.trim(), cards: [], updatedAt: new Date().toISOString() };
    lists = [...lists, list];
    activeListId = id;
    newListName = '';
    showNewList = false;
    persistList(list);
  }

  function addToList(card: SearchCard) {
    if (!activeListId) {
      // auto-create a default list
      const id = crypto.randomUUID();
      const list: BuildList = { id, name: 'New List', cards: [], updatedAt: new Date().toISOString() };
      lists = [...lists, list];
      activeListId = id;
      persistList(list);
    }
    lists = lists.map(l => {
      if (l.id !== activeListId) return l;
      const existing = l.cards.find(c => c.name === card.name);
      const updated = existing
        ? { ...l, cards: l.cards.map(c => c.name === card.name ? { ...c, quantity: c.quantity + 1 } : c) }
        : { ...l, cards: [...l.cards, { name: card.name, quantity: 1, setCode: card.setCode, cn: card.cn, imageUrl: card.imageUrl, price: card.price, edhrecRank: card.edhrecRank, typeLine: card.typeLine }] };
      persistList(updated);
      return updated;
    });
  }

  function removeFromList(name: string) {
    lists = lists.map(l => {
      if (l.id !== activeListId) return l;
      const updated = { ...l, cards: l.cards.filter(c => c.name !== name) };
      persistList(updated);
      return updated;
    });
  }

  function updateQty(name: string, delta: number) {
    lists = lists.map(l => {
      if (l.id !== activeListId) return l;
      const updated = {
        ...l,
        cards: l.cards.flatMap(c => {
          if (c.name !== name) return [c];
          const q = c.quantity + delta;
          return q <= 0 ? [] : [{ ...c, quantity: q }];
        })
      };
      persistList(updated);
      return updated;
    });
  }

  function deleteList(id: string) {
    lists = lists.filter(l => l.id !== id);
    if (activeListId === id) activeListId = lists[0]?.id || null;
    fetch(`/api/lists?id=${id}`, { method: 'DELETE' });
  }

  function persistList(list: BuildList) {
    if (listSaveTimer) clearTimeout(listSaveTimer);
    listSaveTimer = setTimeout(() => {
      fetch('/api/lists', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(list) });
    }, 400);
  }

  function exportList(list: BuildList) {
    const text = list.cards.map(c => `${c.quantity} ${c.name}`).join('\n');
    navigator.clipboard.writeText(text);
    copyFeedback = 'Copied!';
    setTimeout(() => copyFeedback = '', 2000);
  }

  function isInList(name: string): boolean {
    return activeList?.cards.some(c => c.name === name) || false;
  }

  function listCount(name: string): number {
    return activeList?.cards.find(c => c.name === name)?.quantity || 0;
  }

  // ── Hover preview ──────────────────────────────────────────────────────────
  function startHover(card: SearchCard) {
    if (hoverTimer) clearTimeout(hoverTimer);
    hoverTimer = setTimeout(() => { hoveredCard = card; }, 300);
  }

  function endHover() {
    if (hoverTimer) clearTimeout(hoverTimer);
    hoveredCard = null;
  }

  // ── Helpers ────────────────────────────────────────────────────────────────
  function rankLabel(rank: number | null): string {
    if (rank === null) return '—';
    if (rank <= 500) return `#${rank} 🔥`;
    if (rank <= 2000) return `#${rank}`;
    return `#${rank}`;
  }

  function rankClass(rank: number | null): string {
    if (rank === null) return 'rank-none';
    if (rank <= 500) return 'rank-hot';
    if (rank <= 2000) return 'rank-high';
    if (rank <= 8000) return 'rank-mid';
    return 'rank-low';
  }

  onMount(() => {
    // keyboard shortcut: / to focus search
    const handler = (e: KeyboardEvent) => {
      if (e.key === '/' && !(e.target instanceof HTMLInputElement) && !(e.target instanceof HTMLTextAreaElement)) {
        e.preventDefault();
        document.querySelector<HTMLInputElement>('.search-input')?.focus();
      }
      if (e.key === 'Escape') { expandedImage = null; hoveredCard = null; }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  });
</script>

<svelte:head>
  <title>Search — MTG Pick List</title>
  <link href="https://fonts.googleapis.com/css2?family=DM+Sans:ital,wght@0,300;0,400;0,500;0,600;1,400&family=DM+Mono:wght@400;500&display=swap" rel="stylesheet" />
</svelte:head>

<!-- Lightbox -->
{#if expandedImage}
  <div class="lightbox" onclick={() => expandedImage = null} role="dialog">
    <img src={expandedImage} alt="Card preview" />
  </div>
{/if}

<div class="app">
  <!-- Header -->
  <header>
    <a href="/" class="back-btn">
      <svg width="14" height="14" viewBox="0 0 14 14" fill="none"><path d="M9 2L4 7l5 5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>
      Pick List
    </a>
    <div class="header-center">
      <span class="logo">Search <span>/ Collection</span></span>
      {#if data.collectionCount}
        <span class="collection-pill">{data.collectionCount.toLocaleString()} cards</span>
      {/if}
    </div>
    <div class="header-right">
      <a href="/brew" class="nav-link">✦ Brew</a>
      <button class="list-toggle {listPanelOpen ? 'active' : ''}" onclick={() => listPanelOpen = !listPanelOpen}>
        📋 Lists {activeList ? `· ${activeList.cards.length}` : ''}
      </button>
    </div>
  </header>

  <!-- Search bar -->
  <div class="search-bar">
    <div class="search-wrap">
      <svg class="search-icon" width="16" height="16" viewBox="0 0 16 16" fill="none">
        <circle cx="6.5" cy="6.5" r="4.5" stroke="currentColor" stroke-width="1.5"/>
        <path d="M10 10l3.5 3.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>
      </svg>
      <input
        class="search-input"
        type="text"
        placeholder="Scryfall syntax: id<=UR o:&quot;whenever you cast&quot; t:instant … press / to focus"
        bind:value={query}
        onkeydown={handleKey}
      />
      <label class="owned-toggle">
        <input type="checkbox" bind:checked={ownedOnly} onchange={() => { if (searched) search(); }} />
        <span>Owned only</span>
      </label>
      <button class="btn btn-search" onclick={() => search()} disabled={loading || !query.trim()}>
        {loading ? '…' : 'Search'}
      </button>
    </div>

    <!-- Presets -->
    <div class="presets">
      {#each PRESETS as p}
        <button class="preset-btn {query === p.q ? 'active' : ''}" onclick={() => applyPreset(p.q)}>
          {p.label}
        </button>
      {/each}
    </div>
  </div>

  <div class="body">
    <!-- Results -->
    <main class="results-panel">
      {#if error}
        <div class="state-msg error">
          <strong>Scryfall error:</strong> {error}
          <p class="hint">Check your query syntax at <a href="https://scryfall.com/docs/syntax" target="_blank">scryfall.com/docs/syntax</a></p>
        </div>

      {:else if loading}
        <div class="state-msg">
          <div class="spinner"></div>
          <span>Searching Scryfall…</span>
        </div>

      {:else if !searched}
        <div class="empty">
          <div class="empty-icon">⌕</div>
          <h2>Search your collection</h2>
          <p>Use full Scryfall syntax to find cards, then sort by EDHREC rank to see what's actually played.</p>
          <div class="example-queries">
            <span>Try:</span>
            {#each ['id<=UR t:instant', 'o:"whenever you cast" o:"instant or sorcery"', 't:equipment o:"equipped creature gets"', 'o:"+1/+1 counter" t:creature c:g'] as ex}
              <button class="example-q" onclick={() => applyPreset(ex)}>{ex}</button>
            {/each}
          </div>
        </div>

      {:else if results.length === 0}
        <div class="state-msg">
          <span>No {ownedOnly ? 'owned ' : ''}cards match <code>{query}</code></span>
          {#if ownedOnly}
            <button class="btn btn-sm" onclick={() => { ownedOnly = false; search(); }}>Search all of Scryfall instead</button>
          {/if}
        </div>

      {:else}
        <div class="results-header">
          <span class="results-count">{total} card{total !== 1 ? 's' : ''} · sorted by EDHREC rank</span>
          <span class="results-hint">Hover to preview · click + to add to list</span>
        </div>

        <div class="card-table">
          <div class="table-head">
            <span class="col-rank">Rank</span>
            <span class="col-name">Card</span>
            <span class="col-type">Type</span>
            <span class="col-ci">Colors</span>
            <span class="col-price">Price</span>
            <span class="col-owned">Owned</span>
            <span class="col-action"></span>
          </div>

          {#each results as card (card.name + (card.setCode || ''))}
            {@const inList = isInList(card.name)}
            {@const qty = listCount(card.name)}
            <div
              class="table-row {inList ? 'in-list' : ''}"
              onmouseenter={() => startHover(card)}
              onmouseleave={endHover}
            >
              <span class="col-rank">
                <span class="rank-badge {rankClass(card.edhrecRank)}">{rankLabel(card.edhrecRank)}</span>
              </span>

              <span class="col-name">
                <button class="card-name-btn" onclick={() => expandedImage = card.imageUrl} disabled={!card.imageUrl}>
                  {card.name}
                </button>
                {#if card.scryfallUri}
                  <a class="sf-link" href={card.scryfallUri} target="_blank" title="Open on Scryfall">↗</a>
                {/if}
              </span>

              <span class="col-type">{card.typeLine?.replace('—', '·') || '—'}</span>

              <span class="col-ci">
                {#if card.colorIdentity.length === 0}
                  <span class="ci-pip colorless" title="Colorless">◆</span>
                {:else}
                  {#each card.colorIdentity as c}
                    <span class="ci-pip ci-{c.toLowerCase()}" title={COLOR_NAMES[c]}>{COLOR_PIPS[c]}</span>
                  {/each}
                {/if}
              </span>

              <span class="col-price">
                {card.price != null ? `$${card.price.toFixed(2)}` : '—'}
              </span>

              <span class="col-owned">
                <span class="copies-badge {card.copies > 0 ? 'owned' : 'unowned'}">
                  {card.copies > 0 ? `×${card.copies}` : '—'}
                </span>
              </span>

              <span class="col-action">
                {#if qty > 0}
                  <span class="qty-controls">
                    <button class="qty-btn" onclick={() => updateQty(card.name, -1)}>−</button>
                    <span class="qty-num">{qty}</span>
                    <button class="qty-btn" onclick={() => updateQty(card.name, 1)}>+</button>
                  </span>
                {:else}
                  <button class="add-btn" onclick={() => addToList(card)} title="Add to list">
                    <svg width="13" height="13" viewBox="0 0 13 13" fill="none">
                      <path d="M6.5 1v11M1 6.5h11" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>
                    </svg>
                  </button>
                {/if}
              </span>
            </div>
          {/each}
        </div>
      {/if}
    </main>

    <!-- List builder panel -->
    {#if listPanelOpen}
      <aside class="list-panel">
        <!-- List selector -->
        <div class="list-header">
          <div class="list-tabs">
            {#each lists as l}
              <button
                class="list-tab {l.id === activeListId ? 'active' : ''}"
                onclick={() => activeListId = l.id}
              >{l.name}</button>
            {/each}
            <button class="list-tab new-tab" onclick={() => showNewList = !showNewList}>+</button>
          </div>

          {#if showNewList}
            <div class="new-list-row">
              <input
                class="new-list-input"
                placeholder="List name…"
                bind:value={newListName}
                onkeydown={(e) => e.key === 'Enter' && createList()}
                autofocus
              />
              <button class="btn btn-sm btn-primary" onclick={createList} disabled={!newListName.trim()}>Create</button>
              <button class="btn btn-sm" onclick={() => showNewList = false}>✕</button>
            </div>
          {/if}
        </div>

        <!-- Active list content -->
        {#if !activeList}
          <div class="list-empty">
            <p>No lists yet.</p>
            <button class="btn btn-sm btn-primary" onclick={() => showNewList = true}>+ New list</button>
          </div>
        {:else}
          <div class="list-meta">
            <span>{activeList.cards.length} cards · {activeList.cards.reduce((s, c) => s + c.quantity, 0)} total</span>
            {#if activeList.cards.length}
              <span class="list-price">
                ~${activeList.cards.reduce((s, c) => s + (c.price || 0) * c.quantity, 0).toFixed(2)}
              </span>
            {/if}
          </div>

          <div class="list-cards">
            {#if activeList.cards.length === 0}
              <p class="list-hint">Click <strong>+</strong> on any search result to add cards here.</p>
            {:else}
              {#each activeList.cards as card (card.name)}
                <div class="list-card-row">
                  {#if card.imageUrl}
                    <img class="list-thumb" src={card.imageUrl} alt={card.name}
                      onclick={() => expandedImage = card.imageUrl} />
                  {/if}
                  <div class="list-card-info">
                    <span class="list-card-name">{card.name}</span>
                    <span class="list-card-type">{card.typeLine?.split('—')[0].trim() || ''}</span>
                  </div>
                  <div class="list-card-controls">
                    <span class="list-price-sm">{card.price != null ? `$${card.price.toFixed(2)}` : ''}</span>
                    <div class="qty-controls">
                      <button class="qty-btn" onclick={() => updateQty(card.name, -1)}>−</button>
                      <span class="qty-num">{card.quantity}</span>
                      <button class="qty-btn" onclick={() => updateQty(card.name, 1)}>+</button>
                    </div>
                    <button class="remove-btn" onclick={() => removeFromList(card.name)} title="Remove">✕</button>
                  </div>
                </div>
              {/each}
            {/if}
          </div>

          {#if activeList.cards.length > 0}
            <div class="list-footer">
              <button class="btn btn-primary" onclick={() => exportList(activeList!)}>
                {copyFeedback || '⎘ Copy for Moxfield'}
              </button>
              <button class="btn btn-danger" onclick={() => deleteList(activeList!.id)}>Delete list</button>
            </div>
          {/if}
        {/if}
      </aside>
    {/if}
  </div>
</div>

<!-- Hover card preview -->
{#if hoveredCard?.imageUrl}
  <div class="hover-preview">
    <img src={hoveredCard.imageUrl} alt={hoveredCard.name} />
  </div>
{/if}

<style>
  :global(*) { box-sizing: border-box; margin: 0; padding: 0; }
  :global(body) { font-family: 'DM Sans', system-ui, sans-serif; font-size: 14px; background: #f0f0ee; color: #1a1a18; }
  :global(:root) {
    --bg: #f0f0ee; --surface: #fff; --surface2: #f7f7f5; --surface3: #f0f0ee;
    --border: #e4e4e0; --border2: #d4d4cf;
    --text: #1a1a18; --text2: #5a5a56; --text3: #9a9a96;
    --accent: #2563eb; --accent-dim: #eff6ff; --accent-mid: #93c5fd;
    --green: #16a34a; --green-bg: #f0fdf4;
    --r: 5px; --hh: 50px; --sw: 340px;
  }

  .app { display: flex; flex-direction: column; height: 100vh; overflow: hidden; }
  .body { display: flex; flex: 1; overflow: hidden; }

  /* ── Header ── */
  header { height: var(--hh); background: var(--surface); border-bottom: 1px solid var(--border); display: flex; align-items: center; padding: 0 16px; gap: 12px; flex-shrink: 0; }
  .back-btn { display: flex; align-items: center; gap: 4px; font-size: 13px; color: var(--text2); text-decoration: none; padding: 4px 8px; border-radius: var(--r); }
  .back-btn:hover { background: var(--surface2); color: var(--text); }
  .header-center { display: flex; align-items: center; gap: 10px; }
  .logo { font-size: 15px; font-weight: 600; }
  .logo span { color: var(--text2); font-weight: 400; }
  .collection-pill { font-size: 11px; color: var(--text3); background: var(--surface2); border: 1px solid var(--border); padding: 2px 8px; border-radius: 99px; }
  .header-right { margin-left: auto; display: flex; align-items: center; gap: 8px; }
  .nav-link { font-size: 13px; font-weight: 500; color: var(--accent); text-decoration: none; padding: 4px 10px; border: 1px solid var(--accent-mid); border-radius: var(--r); background: var(--accent-dim); }
  .nav-link:hover { background: var(--accent); color: white; }
  .list-toggle { font-size: 13px; font-weight: 500; padding: 5px 12px; border: 1px solid var(--border2); border-radius: var(--r); background: var(--surface); cursor: pointer; font-family: inherit; color: var(--text2); transition: all .12s; }
  .list-toggle:hover, .list-toggle.active { background: var(--surface2); color: var(--text); border-color: var(--text3); }

  /* ── Search bar ── */
  .search-bar { background: var(--surface); border-bottom: 1px solid var(--border); padding: 10px 16px 8px; flex-shrink: 0; }
  .search-wrap { display: flex; align-items: center; gap: 8px; margin-bottom: 8px; }
  .search-icon { color: var(--text3); flex-shrink: 0; }
  .search-input { flex: 1; border: 1px solid var(--border2); border-radius: var(--r); padding: 7px 12px; font-size: 13px; font-family: 'DM Mono', monospace; background: var(--surface2); color: var(--text); outline: none; transition: border-color .12s; }
  .search-input:focus { border-color: var(--accent); background: var(--surface); }
  .owned-toggle { display: flex; align-items: center; gap: 5px; font-size: 12px; color: var(--text2); cursor: pointer; white-space: nowrap; flex-shrink: 0; }
  .owned-toggle input { cursor: pointer; accent-color: var(--accent); }
  .btn { display: inline-flex; align-items: center; gap: 5px; padding: 6px 12px; border-radius: var(--r); font-size: 13px; font-weight: 500; cursor: pointer; border: 1px solid var(--border2); background: var(--surface); color: var(--text2); font-family: inherit; transition: all .12s; text-decoration: none; white-space: nowrap; }
  .btn:hover:not(:disabled) { border-color: var(--text3); color: var(--text); background: var(--surface2); }
  .btn:disabled { opacity: .4; cursor: not-allowed; }
  .btn-sm { padding: 4px 9px; font-size: 12px; }
  .btn-primary { background: var(--accent); color: white; border-color: var(--accent); }
  .btn-primary:hover:not(:disabled) { background: #1d4ed8; color: white; }
  .btn-danger { background: #fef2f2; color: #dc2626; border-color: #fecaca; }
  .btn-danger:hover { background: #dc2626; color: white; border-color: #dc2626; }
  .btn-search { background: var(--accent); color: white; border-color: var(--accent); padding: 7px 18px; }
  .btn-search:hover:not(:disabled) { background: #1d4ed8; }

  .presets { display: flex; flex-wrap: wrap; gap: 5px; }
  .preset-btn { font-size: 11px; font-weight: 500; padding: 3px 9px; border: 1px solid var(--border2); border-radius: 99px; background: var(--surface2); cursor: pointer; color: var(--text2); transition: all .12s; font-family: inherit; }
  .preset-btn:hover { border-color: var(--accent); color: var(--accent); background: var(--accent-dim); }
  .preset-btn.active { background: var(--accent); border-color: var(--accent); color: white; }

  /* ── Results ── */
  .results-panel { flex: 1; overflow-y: auto; }
  .state-msg { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 10px; padding: 60px 24px; color: var(--text2); text-align: center; }
  .state-msg.error { color: #dc2626; }
  .state-msg .hint { font-size: 12px; color: var(--text3); }
  .state-msg .hint a { color: var(--accent); }
  .spinner { width: 20px; height: 20px; border: 2px solid var(--border2); border-top-color: var(--accent); border-radius: 50%; animation: spin .7s linear infinite; }
  @keyframes spin { to { transform: rotate(360deg); } }

  .empty { display: flex; flex-direction: column; align-items: center; justify-content: center; height: 100%; gap: 12px; padding: 40px; text-align: center; max-width: 520px; margin: 0 auto; }
  .empty-icon { font-size: 48px; color: var(--text3); font-family: 'DM Mono', monospace; }
  .empty h2 { font-size: 18px; font-weight: 600; }
  .empty p { color: var(--text2); line-height: 1.6; }
  .example-queries { display: flex; flex-wrap: wrap; gap: 6px; justify-content: center; margin-top: 4px; align-items: center; }
  .example-queries span { font-size: 12px; color: var(--text3); }
  .example-q { font-size: 11px; font-family: 'DM Mono', monospace; padding: 3px 8px; border: 1px solid var(--border2); border-radius: var(--r); background: var(--surface); cursor: pointer; color: var(--text2); }
  .example-q:hover { border-color: var(--accent); color: var(--accent); }

  .results-header { display: flex; justify-content: space-between; align-items: center; padding: 10px 16px 6px; border-bottom: 1px solid var(--border); background: var(--surface); position: sticky; top: 0; z-index: 4; }
  .results-count { font-size: 12px; font-weight: 600; color: var(--text2); }
  .results-hint { font-size: 11px; color: var(--text3); }

  /* ── Table ── */
  .card-table { width: 100%; }
  .table-head { display: grid; grid-template-columns: 80px 1fr 180px 80px 65px 60px 80px; gap: 8px; padding: 7px 16px; background: var(--surface2); border-bottom: 1px solid var(--border); font-size: 10px; font-weight: 600; text-transform: uppercase; letter-spacing: .06em; color: var(--text3); position: sticky; top: 41px; z-index: 3; }
  .table-row { display: grid; grid-template-columns: 80px 1fr 180px 80px 65px 60px 80px; gap: 8px; padding: 8px 16px; border-bottom: 1px solid var(--border); align-items: center; transition: background .1s; }
  .table-row:hover { background: var(--surface2); }
  .table-row.in-list { background: #f0fdf4; }
  .table-row.in-list:hover { background: #dcfce7; }

  .col-rank { display: flex; align-items: center; }
  .rank-badge { font-size: 11px; font-family: 'DM Mono', monospace; font-weight: 500; padding: 2px 6px; border-radius: 4px; }
  .rank-hot { background: #fef3c7; color: #b45309; }
  .rank-high { background: #f0fdf4; color: #16a34a; }
  .rank-mid { background: var(--surface2); color: var(--text2); }
  .rank-low { color: var(--text3); }
  .rank-none { color: var(--text3); }

  .col-name { display: flex; align-items: center; gap: 5px; min-width: 0; }
  .card-name-btn { background: none; border: none; padding: 0; cursor: pointer; font-size: 13px; font-weight: 500; color: var(--text); text-align: left; font-family: inherit; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .card-name-btn:disabled { cursor: default; }
  .card-name-btn:not(:disabled):hover { color: var(--accent); text-decoration: underline; }
  .sf-link { font-size: 11px; color: var(--text3); text-decoration: none; flex-shrink: 0; }
  .sf-link:hover { color: var(--accent); }

  .col-type { font-size: 11px; color: var(--text2); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .col-ci { display: flex; align-items: center; gap: 2px; }
  .ci-pip { font-size: 13px; line-height: 1; }
  .colorless { font-size: 11px; color: var(--text3); }
  .col-price { font-size: 12px; font-family: 'DM Mono', monospace; color: var(--text2); }
  .col-owned { display: flex; align-items: center; }
  .copies-badge { font-size: 11px; font-weight: 600; padding: 1px 6px; border-radius: 4px; }
  .copies-badge.owned { background: var(--green-bg); color: var(--green); }
  .copies-badge.unowned { color: var(--text3); }

  .col-action { display: flex; align-items: center; justify-content: flex-end; gap: 4px; }
  .add-btn { width: 26px; height: 26px; border-radius: 50%; border: 1px solid var(--border2); background: var(--surface); cursor: pointer; display: flex; align-items: center; justify-content: center; color: var(--text2); transition: all .12s; }
  .add-btn:hover { background: var(--accent); color: white; border-color: var(--accent); }
  .qty-controls { display: flex; align-items: center; gap: 4px; }
  .qty-btn { width: 22px; height: 22px; border-radius: 4px; border: 1px solid var(--border2); background: var(--surface); cursor: pointer; font-size: 14px; display: flex; align-items: center; justify-content: center; color: var(--text2); transition: all .1s; font-family: inherit; }
  .qty-btn:hover { background: var(--surface2); border-color: var(--text3); }
  .qty-num { font-size: 12px; font-weight: 600; min-width: 16px; text-align: center; font-family: 'DM Mono', monospace; }

  /* ── List panel ── */
  .list-panel { width: var(--sw); flex-shrink: 0; background: var(--surface); border-left: 1px solid var(--border); display: flex; flex-direction: column; overflow: hidden; }
  .list-header { padding: 10px 12px 0; border-bottom: 1px solid var(--border); }
  .list-tabs { display: flex; flex-wrap: wrap; gap: 4px; padding-bottom: 10px; }
  .list-tab { font-size: 12px; font-weight: 500; padding: 4px 10px; border: 1px solid var(--border2); border-radius: var(--r); background: var(--surface2); cursor: pointer; font-family: inherit; color: var(--text2); transition: all .12s; }
  .list-tab:hover { border-color: var(--text3); color: var(--text); }
  .list-tab.active { background: var(--accent); border-color: var(--accent); color: white; }
  .new-tab { border-style: dashed; }
  .new-list-row { display: flex; gap: 6px; padding-bottom: 10px; }
  .new-list-input { flex: 1; border: 1px solid var(--border2); border-radius: var(--r); padding: 5px 9px; font-size: 13px; font-family: inherit; outline: none; }
  .new-list-input:focus { border-color: var(--accent); }
  .list-meta { padding: 8px 12px; font-size: 11px; color: var(--text3); display: flex; justify-content: space-between; border-bottom: 1px solid var(--border); }
  .list-price { font-family: 'DM Mono', monospace; font-weight: 500; color: var(--text2); }
  .list-empty { display: flex; flex-direction: column; align-items: center; justify-content: center; flex: 1; gap: 10px; padding: 24px; color: var(--text2); text-align: center; font-size: 13px; }
  .list-hint { padding: 16px; font-size: 12px; color: var(--text3); text-align: center; }
  .list-cards { flex: 1; overflow-y: auto; }
  .list-card-row { display: flex; align-items: center; gap: 8px; padding: 6px 10px; border-bottom: 1px solid var(--border); }
  .list-card-row:hover { background: var(--surface2); }
  .list-thumb { width: 30px; height: 42px; object-fit: cover; border-radius: 3px; cursor: pointer; flex-shrink: 0; }
  .list-card-info { flex: 1; min-width: 0; }
  .list-card-name { display: block; font-size: 12px; font-weight: 500; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .list-card-type { display: block; font-size: 10px; color: var(--text3); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .list-card-controls { display: flex; align-items: center; gap: 5px; flex-shrink: 0; }
  .list-price-sm { font-size: 10px; font-family: 'DM Mono', monospace; color: var(--text3); min-width: 32px; text-align: right; }
  .remove-btn { width: 18px; height: 18px; border: none; background: none; cursor: pointer; color: var(--text3); font-size: 10px; display: flex; align-items: center; justify-content: center; border-radius: 3px; transition: all .1s; }
  .remove-btn:hover { background: #fef2f2; color: #dc2626; }
  .list-footer { padding: 10px 12px; border-top: 1px solid var(--border); display: flex; gap: 8px; }
  .list-footer .btn { flex: 1; justify-content: center; }

  /* ── Hover preview ── */
  .hover-preview { position: fixed; bottom: 20px; left: 20px; z-index: 100; pointer-events: none; }
  .hover-preview img { width: 180px; border-radius: 8px; box-shadow: 0 8px 32px rgba(0,0,0,.3); }

  /* ── Lightbox ── */
  .lightbox { position: fixed; inset: 0; z-index: 200; background: rgba(0,0,0,.8); display: flex; align-items: center; justify-content: center; cursor: zoom-out; }
  .lightbox img { max-height: 80vh; border-radius: 12px; box-shadow: 0 24px 64px rgba(0,0,0,.5); }

  /* ── Mobile ── */
  @media (max-width: 900px) {
    .table-head, .table-row { grid-template-columns: 70px 1fr 60px 50px 60px; }
    .col-type, .col-ci { display: none; }
    .list-panel { position: fixed; right: 0; top: var(--hh); bottom: 0; z-index: 50; box-shadow: -4px 0 16px rgba(0,0,0,.1); }
  }
</style>
