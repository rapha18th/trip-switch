// Trip Switch v3: card and appliance data. Pure data, no logic beyond lookups.
// Times are game minutes (1 game minute = 1 real second). kW are per appliance.

export const SOURCES = {
  oven: { id: 'oven', label: 'Oven', kw: 3.0, slots: 1, speed: 1, electric: true },
  plate: { id: 'plate', label: 'Hotplate', kw: 1.5, slots: 2, speed: 1, electric: true },
  kettle: { id: 'kettle', label: 'Kettle', kw: 2.2, slots: 1, speed: 1, electric: true },
  gas: { id: 'gas', label: 'Gas ring', kw: 0, slots: 1, speed: 0.5, electric: false },
  none: { id: 'none', label: 'No power', kw: 0, slots: 99, speed: 1, electric: false },
};

// Each card: id, name, sub (second name or gloss), cuisine (ZW or US: the guest lean code, never shown), slot (welcome, main, side),
// sources: [{ src, min }] where min is the make or cook time on that source (first = default source),
// hold (game min a finished dish stays hot), spoil ('keeps', 'burns', 'dries'), line (one sentence).
// Welcome cards add: tag (Warm or Sweet), base (pull), batch (servings a make), cap (stock cap),
// total (finite servings for the night, null = refills forever), verb (button word).
// Mains add: smell (pull while cooking past half, or Hot).
// want: how a guest names it ("The Mlambos want rice.").
export const CARDS = [
  // Welcome
  { id: 'tea', name: 'Tea', sub: '', cuisine: 'ZW', slot: 'welcome', tag: 'Warm', base: 3,
    sources: [{ src: 'kettle', min: 3 }, { src: 'gas', min: 6 }], batch: 12, cap: 12, total: null,
    verb: 'Boil the kettle', hold: null, spoil: 'keeps', want: 'tea',
    line: 'Twelve cups a pot. Every visit starts here.' },
  { id: 'crush', name: 'Orange crush', sub: '', cuisine: 'ZW', slot: 'welcome', tag: 'Sweet', base: 3,
    sources: [{ src: 'none', min: 2 }], batch: 8, cap: 16, total: 16,
    verb: 'Mix a jug', hold: null, spoil: 'keeps', want: 'orange crush',
    line: 'The orange cordial at every family gathering.' },
  { id: 'cake', name: 'Christmas cake', sub: '', cuisine: 'ZW', slot: 'welcome', tag: 'Sweet', base: 4,
    sources: [{ src: 'none', min: 2 }], batch: 7, cap: 14, total: 14,
    verb: 'Cut the cake', hold: null, spoil: 'keeps', want: 'Christmas cake',
    line: 'Baked weeks ago. No more when it is gone.' },
  { id: 'cocoa', name: 'Hot cocoa', sub: '', cuisine: 'US', slot: 'welcome', tag: 'Warm', base: 3,
    sources: [{ src: 'kettle', min: 3 }, { src: 'gas', min: 6 }], batch: 12, cap: 12, total: null,
    verb: 'Boil the kettle', hold: null, spoil: 'keeps', want: 'hot cocoa',
    line: 'Twelve mugs a pot. Kids first.' },
  { id: 'eggnog', name: 'Eggnog', sub: '', cuisine: 'US', slot: 'welcome', tag: 'Sweet', base: 3,
    sources: [{ src: 'none', min: 2 }], batch: 8, cap: 16, total: 16,
    verb: 'Pour', hold: null, spoil: 'keeps', want: 'eggnog',
    line: 'Cold from the fridge. No refill.' },

  // Mains
  { id: 'chicken', name: 'Roast chicken', sub: '', cuisine: 'ZW', slot: 'main', smell: 2,
    sources: [{ src: 'oven', min: 45 }], hold: 30, spoil: 'dries', want: 'roast chicken',
    line: 'The town Christmas table.' },
  { id: 'roadrunner', name: 'Road-runner stew', sub: 'village chicken', cuisine: 'ZW', slot: 'main', smell: 2,
    sources: [{ src: 'plate', min: 55 }, { src: 'gas', min: 110 }], hold: 40, spoil: 'dries', want: 'road-runner stew',
    line: 'Village chicken. Slow, and worth it. Start it early.' },
  { id: 'ham', name: 'Glazed ham', sub: '', cuisine: 'US', slot: 'main', smell: 2,
    sources: [{ src: 'oven', min: 35 }], hold: 40, spoil: 'dries', want: 'glazed ham',
    line: 'Already cooked. The forgiving main.' },
  { id: 'turkey', name: 'Roast turkey', sub: '', cuisine: 'US', slot: 'main', smell: 3,
    sources: [{ src: 'oven', min: 65 }], hold: 45, spoil: 'dries', want: 'turkey',
    line: 'Start it the moment the door opens.' },

  // Sides
  { id: 'rice', name: 'Rice', sub: 'mupunga', cuisine: 'ZW', slot: 'side',
    sources: [{ src: 'plate', min: 20 }, { src: 'gas', min: 40 }], hold: 15, spoil: 'burns', want: 'rice',
    line: 'Burns if you forget it.' },
  { id: 'sadza', name: 'Sadza', sub: 'maize porridge (isitshwala)', cuisine: 'ZW', slot: 'side',
    sources: [{ src: 'plate', min: 15 }, { src: 'gas', min: 30 }], hold: 15, spoil: 'burns', want: 'sadza',
    line: 'Stir it hard. Burns if you forget it.' },
  { id: 'muriwo', name: 'Muriwo une dovi', sub: 'greens in peanut butter', cuisine: 'ZW', slot: 'side',
    sources: [{ src: 'plate', min: 10 }, { src: 'gas', min: 20 }], hold: 15, spoil: 'burns', want: 'muriwo, greens in peanut butter',
    line: 'Greens in peanut butter. Quick on the plate.' },
  { id: 'coleslaw', name: 'Coleslaw', sub: '', cuisine: 'ZW', slot: 'side',
    sources: [{ src: 'none', min: 0 }], hold: null, spoil: 'keeps', want: 'coleslaw',
    line: 'Made this morning. Keeps all night.' },
  { id: 'mash', name: 'Mashed potatoes', sub: '', cuisine: 'US', slot: 'side',
    sources: [{ src: 'plate', min: 20 }], hold: 20, spoil: 'dries', want: 'mashed potatoes',
    line: 'Dries out if you leave it on.' },
  { id: 'mac', name: 'Mac and cheese', sub: 'baked', cuisine: 'US', slot: 'side',
    sources: [{ src: 'oven', min: 25 }], hold: 20, spoil: 'dries', want: 'mac and cheese',
    line: 'Baked. It needs the oven.' },
  { id: 'gbc', name: 'Green bean casserole', sub: '', cuisine: 'US', slot: 'side',
    sources: [{ src: 'oven', min: 30 }], hold: 20, spoil: 'dries', want: 'green bean casserole',
    line: 'It waits for the oven after the main.' },
  { id: 'cranberry', name: 'Cranberry sauce', sub: '', cuisine: 'US', slot: 'side',
    sources: [{ src: 'none', min: 0 }], hold: null, spoil: 'keeps', want: 'cranberry sauce',
    line: 'From the jar. Keeps all night.' },
];

export const CARD = Object.fromEntries(CARDS.map((c) => [c.id, c]));

export const PRESETS = {
  zw: { id: 'zw', name: 'Roast chicken dinner', cards: ['tea', 'chicken', 'rice', 'coleslaw'] },
  us: { id: 'us', name: 'Glazed ham dinner', cards: ['cocoa', 'ham', 'mash', 'cranberry'] },
};

// Work units a card needs: its default source time at full speed (gas runs at half speed).
export const need = (c) => c.sources[0].min * SOURCES[c.sources[0].src].speed;
export const hasSource = (c, src) => c.sources.some((s) => s.src === src);
export const isKeeps = (c) => c.slot !== 'welcome' && c.spoil === 'keeps';
export const isPoweredWelcome = (c) => c.slot === 'welcome' && c.total === null;

// The public card list for the client (no functions).
export function cardList() {
  return CARDS.map((c) => ({
    id: c.id, name: c.name, sub: c.sub, cuisine: c.cuisine, slot: c.slot,
    sources: c.sources.map((s) => ({ src: s.src, kw: SOURCES[s.src].kw, min: s.min })),
    hold: c.hold, spoil: c.spoil, line: c.line,
    ...(c.slot === 'welcome' ? { tag: c.tag, base: c.base, batch: c.batch, cap: c.cap, total: c.total, verb: c.verb } : {}),
    ...(c.slot === 'main' ? { smell: c.smell } : {}),
  }));
}
