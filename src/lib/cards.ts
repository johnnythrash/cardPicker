export const BOXES = [
  { key: 'white',     label: 'White Box',         color: '#9ca3af' },
  { key: 'blue',      label: 'Blue Box',           color: '#3b82f6' },
  { key: 'black',     label: 'Black Box',          color: '#7c3aed' },
  { key: 'red',       label: 'Red Box',            color: '#ef4444' },
  { key: 'green',     label: 'Green Box',          color: '#22c55e' },
  { key: 'multi',     label: 'Multicolor',         color: '#f59e0b' },
  { key: 'colorless', label: 'Artifacts / Colorless', color: '#6b7280' },
  { key: 'land',      label: 'Lands Box',          color: '#a16207' },
  { key: 'binder',    label: 'Binder ($10–$19)',   color: '#7c3aed' },
  { key: 'unknown',   label: 'Not Found',          color: '#9ca3af' },
] as const;

export type BoxKey = typeof BOXES[number]['key'] | '_not_owned';

export const TYPE_ORDER = [
  'Creature','Instant','Sorcery','Enchantment','Aura',
  'Enchantment+','Artifact','Equipment','Vehicle','Land','Other'
];

export const CMC_BUCKETS: Record<string, Record<string, (number | string)[] | 'all'>> = {
  white:     { Creature:[0,1,2,3,4,'5+'],Instant:[0,1,2,3,4,5,'6+'],Sorcery:[0,1,2,3,4,5,'6+'],Enchantment:[0,1,2,3,4,'5+'],Aura:[0,1,2,3,4,'5+'],'Enchantment+':[0,1,2,3,4,'5+'],Artifact:[0,1,2,3,'4+'],Equipment:[0,1,2,'3+'],Vehicle:[0,1,2,3,4,5,'6+'] },
  blue:      { Creature:[0,1,2,3,4,5,'6+'],Instant:[0,1,2,3,4,'5+'],Sorcery:[0,1,2,3,4,'5+'],Enchantment:'all',Aura:[0,1,2,3,'4+'],'Enchantment+':'all',Artifact:'all',Equipment:'all',Vehicle:'all' },
  black:     { Creature:[0,1,2,3,4,5,'6+'],Instant:[0,1,2,3,4,'5+'],Sorcery:[0,1,2,3,4,5,'6+'],Enchantment:[0,1,2,3,4,5,'6+'],Aura:'all','Enchantment+':[0,1,2,3,4,'5+'],Artifact:'all',Equipment:'all',Vehicle:'all' },
  red:       { Creature:[0,1,2,3,4,5,'6+'],Instant:[0,1,2,3,'4+'],Sorcery:[0,1,2,3,4,'5+'],Enchantment:'all',Aura:[0,1,2,'3+'],'Enchantment+':'all',Artifact:'all',Equipment:'all',Vehicle:'all' },
  green:     { Creature:[0,1,2,3,4,5,'6+'],Instant:[0,1,2,3,'4+'],Sorcery:[0,1,2,3,'4+'],Enchantment:[0,1,2,3,'4+'],Aura:[0,1,2,'3+'],'Enchantment+':'all',Artifact:'all',Equipment:'all',Vehicle:'all' },
  multi:     { Creature:[0,1,2,3,4,5,6,'7+'],Instant:[0,1,2,'3+'],Sorcery:[0,1,2,'3+'],Enchantment:'all',Aura:'all','Enchantment+':'all',Artifact:'all',Equipment:'all',Vehicle:'all' },
  colorless: { Creature:'all',Instant:'all',Sorcery:'all',Enchantment:'all',Aura:'all','Enchantment+':'all',Artifact:[0,1,2,3,'4+'],Equipment:[0,1,2,'3+'],Vehicle:'all' },
};

// Parse mana cost string into color set — ignores rules text, handles devoid correctly
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function getManaCostColors(card: any): string[] {
  const manaCost: string = card.mana_cost || card.card_faces?.[0]?.mana_cost || '';
  const colors = new Set<string>();
  const pipRegex = /\{([^}]+)\}/g;
  let m;
  while ((m = pipRegex.exec(manaCost)) !== null) {
    const pip = m[1].toUpperCase();
    if (pip === 'W') colors.add('W');
    else if (pip === 'U') colors.add('U');
    else if (pip === 'B') colors.add('B');
    else if (pip === 'R') colors.add('R');
    else if (pip === 'G') colors.add('G');
    // Hybrid pips like {W/U} — extract both colors
    else if (pip.includes('/')) {
      for (const part of pip.split('/')) {
        if (['W','U','B','R','G'].includes(part)) colors.add(part);
      }
    }
  }
  return [...colors];
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function getCardType(card: any): string {
  const t = (card.type_line || '').toLowerCase();
  if (t.includes('vehicle')) return 'Vehicle';
  if (t.includes('equipment')) return 'Equipment';
  if (t.includes('enchantment') && t.includes('aura')) return 'Aura';
  if (t.includes('enchantment')) {
    for (const ep of ['saga','class','room','case','shrine','background','curse']) {
      if (t.includes(ep)) return 'Enchantment+';
    }
    if (t.includes('creature')) return 'Creature';
    return 'Enchantment';
  }
  if (t.includes('artifact') && t.includes('creature')) return 'Creature';
  if (t.includes('artifact')) return 'Artifact';
  if (t.includes('creature')) return 'Creature';
  if (t.includes('instant')) return 'Instant';
  if (t.includes('sorcery')) return 'Sorcery';
  if (t.includes('land')) return 'Land';
  if (t.includes('planeswalker')) return 'Enchantment+';
  return 'Other';
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function getBoxKey(card: any): string {
  // Lands always go to land box regardless of color
  if ((card.type_line || '').toLowerCase().includes('land')) return 'land';

  const pipColors = getManaCostColors(card);

  if (pipColors.length === 0) return 'colorless';
  if (pipColors.length === 1) {
    return ({ W:'white', U:'blue', B:'black', R:'red', G:'green' } as Record<string,string>)[pipColors[0]] || 'colorless';
  }
  return 'multi';
}

export function getCMCBucket(boxKey: string, type: string, cmc: number): string {
  const tb = CMC_BUCKETS[boxKey]?.[type];
  if (!tb || tb === 'all') return 'All';
  const nums = (tb as (number|string)[]).filter(b => typeof b === 'number') as number[];
  const overflow = (tb as (number|string)[]).find(b => typeof b === 'string') as string | undefined;
  if (nums.includes(cmc)) return String(cmc);
  if (overflow && cmc >= parseInt(overflow)) return overflow;
  return String(cmc);
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function getCardPrice(card: any, foil: boolean): number | null {
  if (!card) return null;
  const p = foil
    ? (card.prices?.usd_foil || card.prices?.usd)
    : (card.prices?.usd || card.prices?.usd_foil);
  return p ? parseFloat(p) : null;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function getCardImage(card: any): string | null {
  if (!card) return null;
  if (card.image_uris?.normal) return card.image_uris.normal;
  if (card.image_uris?.small) return card.image_uris.small;
  if (card.card_faces?.[0]?.image_uris?.normal) return card.card_faces[0].image_uris.normal;
  if (card.card_faces?.[0]?.image_uris?.small) return card.card_faces[0].image_uris.small;
  return null;
}

export const norm = (s: string) =>
  String(s)
    .replace(/[\u2018\u2019\u02bc\u2032\u0060\u00b4]/g, "'")
    .replace(/\u2013|\u2014/g, '-')
    .toLowerCase().trim();

export function parseMoxfield(text: string) {
  const cards: Array<{
    qty: number; name: string; lookupName: string;
    setCode: string | null; cn: string | null; foil: boolean;
  }> = [];

  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (!line || line.startsWith('//') || line.startsWith('#') || line.startsWith('SIDEBOARD')) continue;
    const m = line.match(/^(\d+)x?\s+(.+?)(?:\s+\(([A-Z0-9]+)\)\s+([^\s*]+)(?:[★\s]+)?(?:\*[A-Z]+\*)?)?$/i);
    if (!m) continue;
    const name = m[2].trim();
    cards.push({
      qty: parseInt(m[1]),
      name,
      lookupName: name.split(' // ')[0].trim(),
      setCode: m[3]?.toLowerCase() || null,
      cn: m[4] || null,
      foil: /\*F\*/i.test(line),
    });
  }
  return cards;
}

export function parseCollectionCSV(text: string) {
  const lines = text.split(/\r?\n/).filter(l => l.trim());
  const hdrs = lines[0].split(',').map(h => h.replace(/"/g,'').trim().toLowerCase());
  const ix = (n: string) => hdrs.indexOf(n);
  const iN=ix('name'), iE=ix('edition'), iC=ix('collector number'), iF=ix('foil'), iQ=ix('count');
  if (iN < 0) throw new Error('No "Name" column in CSV');

  function parseCSVLine(line: string): string[] {
    const r: string[] = []; let cur = ''; let q = false;
    for (let i = 0; i < line.length; i++) {
      const c = line[i];
      if (c === '"') { if (q && line[i+1] === '"') { cur += '"'; i++; } else q = !q; }
      else if (c === ',' && !q) { r.push(cur); cur = ''; }
      else cur += c;
    }
    r.push(cur); return r;
  }

  const entries = [];
  for (let i = 1; i < lines.length; i++) {
    const cols = parseCSVLine(lines[i]);
    const name = cols[iN]?.trim();
    if (!name) continue;
    entries.push({
      name,
      edition: cols[iE]?.trim().toLowerCase() || '',
      collectorNumber: cols[iC]?.trim() || '',
      foil: (cols[iF]?.trim().toLowerCase() || '') === 'foil',
      count: parseInt(cols[iQ] || '1') || 1,
    });
  }
  return entries;
}
