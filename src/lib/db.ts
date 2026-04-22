/**
 * Storage layer — JSON file-based for now.
 * To swap to SQLite later: replace the read/write calls with better-sqlite3 queries.
 * The API surface stays identical.
 */

import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'fs';
import { join } from 'path';

const DATA_DIR = join(process.cwd(), 'data');
if (!existsSync(DATA_DIR)) mkdirSync(DATA_DIR, { recursive: true });

function readJSON<T>(filename: string, fallback: T): T {
  const p = join(DATA_DIR, filename);
  if (!existsSync(p)) return fallback;
  try { return JSON.parse(readFileSync(p, 'utf8')); } catch { return fallback; }
}

function writeJSON(filename: string, data: unknown) {
  writeFileSync(join(DATA_DIR, filename), JSON.stringify(data, null, 2));
}

// ── Types ──────────────────────────────────────────────────────────────────────

export interface CollectionEntry {
  name: string;
  edition: string;
  collectorNumber: string;
  foil: boolean;
  count: number;
}

export interface Decklist {
  id: string;
  name: string;
  rawText: string;
  updatedAt: string;
}

export interface ScryfallCacheEntry {
  key: string;       // "set:cn" or "name:cardname"
  data: unknown;
  cachedAt: string;
}

// ── Collection ─────────────────────────────────────────────────────────────────

export function getCollection(): CollectionEntry[] {
  return readJSON<CollectionEntry[]>('collection.json', []);
}

export function saveCollection(entries: CollectionEntry[]) {
  writeJSON('collection.json', entries);
}

// ── Decklists ──────────────────────────────────────────────────────────────────

export function getDecklists(): Decklist[] {
  return readJSON<Decklist[]>('decklists.json', []);
}

export function saveDecklists(decklists: Decklist[]) {
  writeJSON('decklists.json', decklists);
}

export function upsertDecklist(decklist: Omit<Decklist, 'updatedAt'>): Decklist {
  const all = getDecklists();
  const updated = { ...decklist, updatedAt: new Date().toISOString() };
  const idx = all.findIndex(d => d.id === decklist.id);
  if (idx >= 0) all[idx] = updated; else all.push(updated);
  saveDecklists(all);
  return updated;
}

export function deleteDecklist(id: string) {
  saveDecklists(getDecklists().filter(d => d.id !== id));
}

// ── Build Lists ────────────────────────────────────────────────────────────────

export interface BuildListCard {
  name: string;
  quantity: number;
  setCode: string | null;
  cn: string | null;
  imageUrl: string | null;
  price: number | null;
  edhrecRank: number | null;
  typeLine: string | null;
}

export interface BuildList {
  id: string;
  name: string;
  cards: BuildListCard[];
  updatedAt: string;
}

export function getBuildLists(): BuildList[] {
  return readJSON<BuildList[]>('build-lists.json', []);
}

export function upsertBuildList(list: Omit<BuildList, 'updatedAt'>): BuildList {
  const all = getBuildLists();
  const updated = { ...list, updatedAt: new Date().toISOString() };
  const idx = all.findIndex(l => l.id === list.id);
  if (idx >= 0) all[idx] = updated; else all.push(updated);
  writeJSON('build-lists.json', all);
  return updated;
}

export function deleteBuildList(id: string) {
  writeJSON('build-lists.json', getBuildLists().filter(l => l.id !== id));
}

// ── Scryfall cache ─────────────────────────────────────────────────────────────

const CACHE_TTL_HOURS = 24;

export function getCached(key: string): unknown | null {
  const cache = readJSON<Record<string, ScryfallCacheEntry>>('scryfall-cache.json', {});
  const entry = cache[key];
  if (!entry) return null;
  const age = (Date.now() - new Date(entry.cachedAt).getTime()) / 1000 / 3600;
  if (age > CACHE_TTL_HOURS) return null;
  return entry.data;
}

export function setCached(key: string, data: unknown) {
  const cache = readJSON<Record<string, ScryfallCacheEntry>>('scryfall-cache.json', {});
  cache[key] = { key, data, cachedAt: new Date().toISOString() };
  writeJSON('scryfall-cache.json', cache);
}

export function getBulkCached(keys: string[]): Record<string, unknown> {
  const cache = readJSON<Record<string, ScryfallCacheEntry>>('scryfall-cache.json', {});
  const result: Record<string, unknown> = {};
  const now = Date.now();
  for (const key of keys) {
    const entry = cache[key];
    if (!entry) continue;
    const age = (now - new Date(entry.cachedAt).getTime()) / 1000 / 3600;
    if (age <= CACHE_TTL_HOURS) result[key] = entry.data;
  }
  return result;
}

export function setBulkCached(entries: Record<string, unknown>) {
  const cache = readJSON<Record<string, ScryfallCacheEntry>>('scryfall-cache.json', {});
  const now = new Date().toISOString();
  for (const [key, data] of Object.entries(entries)) {
    cache[key] = { key, data, cachedAt: now };
  }
  writeJSON('scryfall-cache.json', cache);
}

export function pruneScryfallCache() {
  const cache = readJSON<Record<string, ScryfallCacheEntry>>('scryfall-cache.json', {});
  const now = Date.now();
  let pruned = 0;
  for (const key of Object.keys(cache)) {
    const age = (now - new Date(cache[key].cachedAt).getTime()) / 1000 / 3600;
    if (age > CACHE_TTL_HOURS) { delete cache[key]; pruned++; }
  }
  if (pruned > 0) writeJSON('scryfall-cache.json', cache);
  return pruned;
}
