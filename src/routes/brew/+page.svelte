<script lang="ts">
  import { onMount } from 'svelte';
  import { marked } from 'marked';

  let { data } = $props();

  // ── State ──────────────────────────────────────────────────────────────────
  let analyzing = $state(false);
  let statusMsg = $state('');
  let progress = $state(0);
  let streamedText = $state('');
  let done = $state(false);
  let error = $state('');
  let stats = $state<{ commanderCount: number; playableCount: number } | null>(null);

  // Constraints
  let selectedColors = $state<string[]>([]);
  let budget = $state('');
  let style = $state('');

  const COLOR_OPTIONS = [
    { id: 'W', label: 'White', symbol: '☀️' },
    { id: 'U', label: 'Blue',  symbol: '💧' },
    { id: 'B', label: 'Black', symbol: '💀' },
    { id: 'R', label: 'Red',   symbol: '🔥' },
    { id: 'G', label: 'Green', symbol: '🌲' },
  ];

  const STYLE_OPTIONS = [
    'Combo', 'Aggro', 'Control', 'Midrange', 'Stax', 'Voltron', 'Tokens', 'Reanimator', 'Spellslinger', 'Battlecruiser'
  ];

  // ── Analyze ────────────────────────────────────────────────────────────────
  async function analyze() {
    if (!data.collectionCount) {
      error = 'No collection loaded — upload your Moxfield CSV on the Pick List page first.';
      return;
    }
    analyzing = true; done = false; streamedText = ''; error = ''; stats = null; progress = 5;
    statusMsg = 'Starting analysis…';

    try {
      const resp = await fetch('/api/brew/analyze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          constraints: {
            colors: selectedColors.length ? selectedColors : undefined,
            budget: budget ? parseInt(budget) : undefined,
            style: style || undefined,
          }
        }),
      });

      if (!resp.ok || !resp.body) throw new Error(`Server error: ${resp.status}`);

      const reader = resp.body.getReader();
      const decoder = new TextDecoder();
      let buf = '';
      let streaming = false;

      while (true) {
        const { done: d, value } = await reader.read();
        if (d) break;
        buf += decoder.decode(value, { stream: true });
        const parts = buf.split('\n\n');
        buf = parts.pop() ?? '';

        for (const part of parts) {
          const line = part.trim();
          if (!line.startsWith('data: ')) continue;
          try {
            const ev = JSON.parse(line.slice(6));
            if (ev.type === 'status') {
              statusMsg = ev.msg;
              if (ev.pct != null) progress = ev.pct;
            } else if (ev.type === 'stream_start') {
              streaming = true;
              statusMsg = 'Claude is analyzing…';
            } else if (ev.type === 'token' && streaming) {
              streamedText += ev.text;
            } else if (ev.type === 'stream_end') {
              streaming = false;
            } else if (ev.type === 'done') {
              stats = { commanderCount: ev.commanderCount, playableCount: ev.playableCount };
              done = true;
              analyzing = false;
            } else if (ev.type === 'error') {
              error = ev.msg;
              analyzing = false;
            }
          } catch { /* skip */ }
        }
      }
    } catch (err) {
      error = String(err);
      analyzing = false;
    }
  }

  function toggleColor(id: string) {
    if (selectedColors.includes(id)) selectedColors = selectedColors.filter(c => c !== id);
    else selectedColors = [...selectedColors, id];
  }

  function reset() {
    streamedText = ''; done = false; error = ''; stats = null; statusMsg = ''; progress = 0;
  }

  // Render markdown
  let renderedHtml = $derived(streamedText ? marked.parse(streamedText) as string : '');

  onMount(async () => {
    // Dynamically import marked to avoid SSR issues
  });
</script>

<svelte:head>
  <title>Brew — MTG Pick List</title>
  <link href="https://fonts.googleapis.com/css2?family=DM+Sans:wght@300;400;500;600&family=DM+Mono:wght@400;500&display=swap" rel="stylesheet" />
</svelte:head>

<div class="app">
  <header>
    <a href="/" class="back-btn">
      <svg width="16" height="16" viewBox="0 0 16 16" fill="none"><path d="M10 3L5 8l5 5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>
      Pick List
    </a>
    <span class="logo">Brew <span>/ Deck Builder</span></span>
    <div class="header-right">
      {#if data.collectionCount}
        <span class="collection-pill">📋 {data.collectionCount.toLocaleString()} cards</span>
      {:else}
        <a href="/" class="collection-pill warn">⚠ No collection — upload on Pick List page</a>
      {/if}
    </div>
  </header>

  <div class="body">
    <!-- Sidebar -->
    <aside class="sidebar">
      <div class="sidebar-scroll">

        <section class="panel">
          <div class="panel-label">Color Preference <span class="optional">optional</span></div>
          <div class="color-grid">
            {#each COLOR_OPTIONS as c}
              <button
                class="color-btn {selectedColors.includes(c.id) ? 'selected' : ''}"
                onclick={() => toggleColor(c.id)}
                title={c.label}
              >
                {c.symbol}
              </button>
            {/each}
          </div>
          {#if selectedColors.length}
            <p class="hint">Only suggest decks using these colors</p>
          {/if}
        </section>

        <section class="panel">
          <div class="panel-label">Playstyle <span class="optional">optional</span></div>
          <div class="style-grid">
            {#each STYLE_OPTIONS as s}
              <button
                class="style-btn {style === s ? 'selected' : ''}"
                onclick={() => style = style === s ? '' : s}
              >{s}</button>
            {/each}
          </div>
        </section>

        <section class="panel">
          <div class="panel-label">Missing Card Budget <span class="optional">optional</span></div>
          <div class="budget-row">
            <span class="budget-prefix">$</span>
            <input
              class="budget-input"
              type="number"
              min="0"
              max="500"
              placeholder="e.g. 50"
              bind:value={budget}
            />
          </div>
          <p class="hint">Max spend on cards you'd need to acquire</p>
        </section>

        <section class="panel info-panel">
          <div class="panel-label">How it works</div>
          <p class="info-text">
            Your collection is filtered down to playable cards (price + EDHREC rank signals),
            then Claude analyzes the synergy clusters and suggests the strongest decks
            you can build with what you already own.
          </p>
          <p class="info-text">
            First run fetches data from Scryfall and may take a minute. Subsequent runs use cached data.
          </p>
        </section>

      </div>

      <div class="sidebar-footer">
        {#if done || streamedText}
          <button class="btn btn-sm" onclick={reset} style="width:100%;justify-content:center;margin-bottom:8px">
            ↩ Start over
          </button>
        {/if}
        <button
          class="btn btn-primary btn-analyze"
          onclick={analyze}
          disabled={analyzing || !data.collectionCount}
        >
          {analyzing ? 'Analyzing…' : '✦ Analyze My Collection'}
        </button>
        {#if analyzing}
          <div class="progress-bar"><div class="progress-fill" style="width:{progress}%"></div></div>
          <div class="status-text">{statusMsg}</div>
        {/if}
      </div>
    </aside>

    <!-- Main output -->
    <main class="output">
      {#if error}
        <div class="error-state">
          <div class="error-icon">⚠</div>
          <p>{error}</p>
          <button class="btn" onclick={reset}>Try again</button>
        </div>

      {:else if !streamedText && !analyzing}
        <div class="empty-state">
          <div class="empty-icon">✦</div>
          <h2>Deck Builder</h2>
          <p>
            Tell Claude what you own and it'll find the strongest Commander decks hiding in your collection —
            focusing on cards that actually synergize, not just what you have the most of.
          </p>
          {#if !data.collectionCount}
            <a href="/" class="btn btn-primary" style="margin-top:8px">Upload collection first →</a>
          {:else}
            <button class="btn btn-primary" onclick={analyze} style="margin-top:8px">
              ✦ Analyze My Collection
            </button>
          {/if}
        </div>

      {:else}
        <!-- Stats bar -->
        {#if stats || analyzing}
          <div class="stats-bar">
            {#if stats}
              <span>📊 {stats.playableCount} playable cards · {stats.commanderCount} commanders owned</span>
            {:else}
              <span class="pulsing">{statusMsg}</span>
            {/if}
          </div>
        {/if}

        <!-- Streamed markdown output -->
        <div class="results">
          {@html renderedHtml}
          {#if analyzing && streamedText}
            <span class="cursor">▌</span>
          {/if}
        </div>
      {/if}
    </main>
  </div>
</div>

<style>
  :global(*) { box-sizing: border-box; margin: 0; padding: 0; }
  :global(body) { font-family: 'DM Sans', system-ui, sans-serif; font-size: 14px; background: #f5f5f4; color: #1a1a18; }
  :global(:root) {
    --bg: #f5f5f4; --surface: #fff; --surface2: #fafaf9;
    --border: #e4e4e0; --border2: #d0d0cb;
    --text: #1a1a18; --text2: #6b6b66; --text3: #a8a8a3;
    --accent: #2563eb; --accent-dim: #dbeafe;
    --gold: #b45309; --gold-bg: #fffbeb; --gold-border: #fde68a;
    --r: 6px; --hh: 52px; --sw: 280px;
  }

  .app { display: flex; flex-direction: column; height: 100vh; }
  .body { display: flex; flex: 1; overflow: hidden; }

  /* Header */
  header { height: var(--hh); background: var(--surface); border-bottom: 1px solid var(--border); display: flex; align-items: center; padding: 0 16px; gap: 12px; flex-shrink: 0; }
  .back-btn { display: flex; align-items: center; gap: 4px; font-size: 13px; color: var(--text2); text-decoration: none; padding: 5px 8px; border-radius: var(--r); transition: all .12s; }
  .back-btn:hover { background: var(--surface2); color: var(--text); }
  .logo { font-size: 15px; font-weight: 600; }
  .logo span { color: var(--text2); font-weight: 400; }
  .header-right { margin-left: auto; }
  .collection-pill { font-size: 12px; color: var(--text2); background: var(--surface2); border: 1px solid var(--border); padding: 4px 10px; border-radius: 99px; text-decoration: none; }
  .collection-pill.warn { color: #d97706; border-color: #fde68a; background: #fffbeb; }

  /* Sidebar */
  .sidebar { width: var(--sw); flex-shrink: 0; background: var(--surface); border-right: 1px solid var(--border); display: flex; flex-direction: column; overflow: hidden; }
  .sidebar-scroll { flex: 1; overflow-y: auto; padding: 16px; display: flex; flex-direction: column; gap: 14px; }
  .sidebar-footer { padding: 12px 16px; border-top: 1px solid var(--border); }
  .panel-label { font-size: 11px; font-weight: 600; letter-spacing: .05em; text-transform: uppercase; color: var(--text2); margin-bottom: 8px; display: flex; align-items: center; gap: 6px; }
  .optional { font-size: 10px; font-weight: 400; color: var(--text3); text-transform: none; letter-spacing: 0; }
  .hint { font-size: 11px; color: var(--text3); margin-top: 5px; }
  .info-panel { background: var(--surface2); border: 1px solid var(--border); border-radius: var(--r); padding: 12px; }
  .info-text { font-size: 12px; color: var(--text2); line-height: 1.5; margin-bottom: 6px; }
  .info-text:last-child { margin-bottom: 0; }

  /* Color picker */
  .color-grid { display: flex; gap: 6px; }
  .color-btn { width: 36px; height: 36px; border: 2px solid var(--border2); border-radius: var(--r); background: var(--surface2); cursor: pointer; font-size: 18px; display: flex; align-items: center; justify-content: center; transition: all .12s; }
  .color-btn:hover { border-color: var(--accent); background: var(--accent-dim); }
  .color-btn.selected { border-color: var(--accent); background: var(--accent-dim); box-shadow: 0 0 0 2px #bfdbfe; }

  /* Style picker */
  .style-grid { display: flex; flex-wrap: wrap; gap: 5px; }
  .style-btn { font-size: 11px; font-weight: 500; padding: 4px 9px; border: 1px solid var(--border2); border-radius: 99px; background: var(--surface2); cursor: pointer; color: var(--text2); transition: all .12s; font-family: inherit; }
  .style-btn:hover { border-color: var(--accent); color: var(--accent); }
  .style-btn.selected { background: var(--accent); border-color: var(--accent); color: white; }

  /* Budget */
  .budget-row { display: flex; align-items: center; border: 1px solid var(--border2); border-radius: var(--r); background: var(--surface); overflow: hidden; }
  .budget-prefix { padding: 0 10px; color: var(--text3); font-size: 14px; border-right: 1px solid var(--border); background: var(--surface2); height: 100%; display: flex; align-items: center; }
  .budget-input { border: none; padding: 7px 10px; font-size: 14px; font-family: inherit; width: 100%; background: transparent; }
  .budget-input:focus { outline: none; }

  /* Buttons */
  .btn { display: inline-flex; align-items: center; gap: 6px; padding: 6px 12px; border-radius: var(--r); font-size: 13px; font-weight: 500; cursor: pointer; border: 1px solid var(--border2); background: var(--surface); color: var(--text2); font-family: inherit; transition: all .12s; text-decoration: none; }
  .btn:hover { border-color: var(--text3); color: var(--text); background: var(--surface2); }
  .btn-sm { padding: 5px 10px; font-size: 12px; }
  .btn-primary { background: var(--accent); color: white; border-color: var(--accent); }
  .btn-primary:hover { background: #1d4ed8; color: white; }
  .btn-primary:disabled { opacity: .4; cursor: not-allowed; }
  .btn-analyze { width: 100%; justify-content: center; padding: 10px; font-size: 14px; }
  .progress-bar { height: 3px; background: var(--border); border-radius: 99px; margin-top: 8px; overflow: hidden; }
  .progress-fill { height: 100%; background: var(--accent); transition: width .4s; }
  .status-text { font-size: 11px; color: var(--text3); margin-top: 6px; text-align: center; min-height: 16px; }

  /* Output */
  .output { flex: 1; overflow-y: auto; }

  .empty-state { display: flex; flex-direction: column; align-items: center; justify-content: center; height: 100%; gap: 12px; padding: 40px; text-align: center; max-width: 480px; margin: 0 auto; }
  .empty-icon { font-size: 36px; opacity: .3; }
  .empty-state h2 { font-size: 20px; font-weight: 600; }
  .empty-state p { color: var(--text2); line-height: 1.6; }

  .error-state { display: flex; flex-direction: column; align-items: center; justify-content: center; height: 100%; gap: 12px; padding: 40px; text-align: center; }
  .error-icon { font-size: 32px; }
  .error-state p { color: #dc2626; max-width: 400px; line-height: 1.5; }

  .stats-bar { padding: 10px 24px; background: var(--surface); border-bottom: 1px solid var(--border); font-size: 12px; color: var(--text2); position: sticky; top: 0; z-index: 5; }
  .pulsing { animation: pulse 1.5s ease-in-out infinite; }
  @keyframes pulse { 0%, 100% { opacity: 1; } 50% { opacity: .5; } }

  .results { padding: 28px 32px; max-width: 820px; line-height: 1.7; }
  .cursor { animation: blink .7s step-end infinite; font-weight: 100; color: var(--accent); }
  @keyframes blink { 0%, 100% { opacity: 1; } 50% { opacity: 0; } }

  /* Markdown styles */
  :global(.results h1) { font-size: 22px; font-weight: 700; margin: 28px 0 12px; padding-bottom: 8px; border-bottom: 2px solid var(--border); color: var(--text); }
  :global(.results h2) { font-size: 18px; font-weight: 600; margin: 28px 0 10px; color: var(--text); display: flex; align-items: center; gap: 8px; }
  :global(.results h2::before) { content: '◆'; font-size: 12px; color: var(--accent); }
  :global(.results h3) { font-size: 14px; font-weight: 600; margin: 16px 0 6px; color: var(--text2); text-transform: uppercase; letter-spacing: .04em; font-size: 11px; }
  :global(.results p) { margin-bottom: 10px; color: var(--text); }
  :global(.results ul, .results ol) { margin: 8px 0 12px 20px; }
  :global(.results li) { margin-bottom: 4px; color: var(--text); }
  :global(.results strong) { font-weight: 600; color: var(--text); }
  :global(.results em) { color: var(--text2); }
  :global(.results code) { font-family: 'DM Mono', monospace; font-size: 12px; background: var(--surface2); border: 1px solid var(--border); padding: 1px 5px; border-radius: 4px; }
  :global(.results hr) { border: none; border-top: 1px solid var(--border); margin: 24px 0; }
  :global(.results blockquote) { border-left: 3px solid var(--accent); padding: 8px 16px; margin: 12px 0; background: var(--accent-dim); border-radius: 0 var(--r) var(--r) 0; color: var(--text2); font-style: italic; }

  /* Mobile */
  @media (max-width: 767px) {
    .sidebar { width: 100%; position: fixed; inset: var(--hh) 0 0 0; z-index: 50; transform: translateX(-100%); }
    .results { padding: 16px; }
  }
</style>
