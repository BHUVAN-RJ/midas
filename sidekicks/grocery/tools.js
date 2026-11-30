// Groceries tools: every action a person can take in this Sidekick, as functions jess (and later
// any outside agent) can call (jess router, founder 2026-10-21). manifest.json "agent" describes
// each tool; this file does the work. The shell runs it in JavaScriptCore and writes the ops it
// returns; nothing here touches the store.
//
// The block between "copied from index.html" markers is the page's own code, character for
// character: the deploy gate refuses this file when it no longer appears in index.html, so an
// item added by voice is written exactly as the page writes it. Change the page, then copy the
// block here again.
//
// A plain script: one global (MidasSidekickTools), a CommonJS export at the end for Node.
var MidasSidekickTools = (function createGroceryTools() {
  'use strict';

  /* copied from index.html: begin */
var GroceryLogic = (function createGroceryLogic() {
  'use strict';

  /* ---------- Keys and constants (docs/primitives/grocery/records.md) ---------- */

  const ITEM_PREFIX = 'item:';
  const KNOWN_PREFIX = 'known:';
  const TAKEN_PREFIX = 'taken:';
  const HANDOFF_PREFIX = 'grocery-add:';
  // The recipes Sidekick's hand-off, read by its $type through the shell's read op (manifest reads)
  const HANDOFF_TYPE = 'recipes.groceryAdd';
  const SETTINGS_KEY = 'settings:self';
  const WIDGET_KEY = 'widget:list';
  const WIDGET_VERSION = 1;
  const MAIN_LIST = 'main';
  const DAY_MS = 86400000;
  // Clear Cart "after the shop": the cart empties 2 hours after the last tick (GR-CART-03)
  const TRIP_MS = 2 * 3600000;
  // Clear Cart "next day": at 04:00 the day after the last tick
  const NEXT_DAY_HOUR = 4;
  const NAME_MAX = 200;
  const NOTE_MAX = 500;
  const ALSO_MAX = 10;
  const FROM_MAX = 50;
  const HANDOFF_ITEMS_MAX = 200;

  const AISLES = [
    { id: 'produce', name: 'Produce', emoji: '🥬' },
    { id: 'bakery', name: 'Bakery', emoji: '🥖' },
    { id: 'meat', name: 'Meat & Fish', emoji: '🍗' },
    { id: 'dairy', name: 'Dairy & Eggs', emoji: '🥛' },
    { id: 'frozen', name: 'Frozen', emoji: '🧊' },
    { id: 'pantry', name: 'Pantry', emoji: '🥫' },
    { id: 'snacks', name: 'Snacks', emoji: '🍪' },
    { id: 'drinks', name: 'Drinks', emoji: '🧃' },
    { id: 'household', name: 'Household', emoji: '🧻' },
    { id: 'personal', name: 'Personal Care', emoji: '🧴' },
    { id: 'other', name: 'Other', emoji: '🛒' }
  ];

  // Words that place a new item in an aisle when the person has never placed it (GR-LIST-02).
  // A wrong pick is one move away, and the move is remembered in known:.
  const AISLE_WORDS = {
    produce: 'apple banana spinach lettuce tomato onion garlic potato carrot lemon lime avocado cucumber pepper broccoli berry strawberry blueberry raspberry grape orange basil cilantro coriander parsley mint ginger mushroom zucchini courgette kale celery pear mango herb salad cabbage cauliflower leek shallot chilli chili squash pumpkin melon watermelon peach plum cherry kiwi pineapple scallion asparagus',
    bakery: 'bread sourdough bagel bun roll croissant tortilla pita baguette muffin wrap naan brioche',
    meat: 'chicken beef pork mince steak bacon sausage salmon fish shrimp prawn turkey lamb ham tuna thigh breast cod chorizo',
    dairy: 'milk egg butter cheese cheddar mozzarella yogurt yoghurt cream parmesan feta halloumi ricotta',
    frozen: 'frozen ice pea pizza',
    pantry: 'rice pasta flour sugar salt oil vinegar sauce bean lentil chickpea cereal oat honey spice stock noodle jam coffee tea spaghetti lasagne quinoa couscous ketchup mayo mustard cumin paprika cinnamon yeast cocoa syrup',
    snacks: 'chip crisp cookie biscuit chocolate cracker nut almond popcorn candy',
    drinks: 'water juice soda cola beer wine sparkling kombucha lemonade',
    household: 'paper towel toilet detergent soap dish sponge trash bin foil bleach battery bulb',
    personal: 'toothpaste toothbrush shampoo conditioner deodorant razor floss lotion sunscreen tissue'
  };

  const UNIT_ALIASES = {
    g: 'g', gr: 'g', gram: 'g', grams: 'g', kg: 'kg', kgs: 'kg', kilo: 'kg', kilos: 'kg',
    ml: 'ml', l: 'l', litre: 'l', liter: 'l', litres: 'l', liters: 'l',
    tsp: 'tsp', teaspoon: 'tsp', teaspoons: 'tsp', tbsp: 'tbsp', tablespoon: 'tbsp', tablespoons: 'tbsp',
    cup: 'cup', cups: 'cup', oz: 'oz', lb: 'lb', lbs: 'lb', pound: 'lb', pounds: 'lb',
    pack: 'pack', packs: 'pack', can: 'can', cans: 'can', tin: 'can', tins: 'can', bunch: 'bunch', bunches: 'bunch',
    bottle: 'bottle', bottles: 'bottle', bag: 'bag', bags: 'bag', clove: 'clove', cloves: 'clove'
  };
  const UNITS = ['', 'g', 'kg', 'ml', 'l', 'pack', 'can', 'bunch', 'bottle', 'bag', 'clove', 'tsp', 'tbsp', 'cup', 'oz', 'lb'];
  const PLURAL_UNITS = ['can', 'pack', 'bottle', 'bag', 'clove', 'cup'];
  // Unit families: amounts in one family are converted and added; across families never
  // (records.md section 1; Grocy's "300 pieces of tomato" is what this avoids).
  const UNIT_FAMILY = {
    g: ['mass', 1], kg: ['mass', 1000], ml: ['vol', 1], l: ['vol', 1000],
    tsp: ['spoon', 1], tbsp: ['spoon', 3], cup: ['spoon', 48], oz: ['imp', 1], lb: ['imp', 16]
  };
  const BIG_UNIT = { mass: 'kg', vol: 'l', imp: 'lb' };
  const SMALL_UNIT = { mass: 'g', vol: 'ml', imp: 'oz' };
  const FRACTIONS = { '½': 0.5, '¼': 0.25, '¾': 0.75, '⅓': 0.33, '⅔': 0.67 };
  const REPEATS = ['week', '2weeks', 'month'];
  const REPEAT_LABELS = { week: 'Weekly', '2weeks': 'Every 2 Weeks', month: 'Monthly' };

  /* ---------- Settings (records.md section 6) ---------- */

  function defaultAisleOrder() {
    const ids = [];
    for (const aisle of AISLES) {
      ids.push(aisle.id);
    }
    return ids;
  }

  const BASIC = {
    look: 'clean', theme: 'auto', accent: '#30A46C', textSize: 'm', group: 'aisle',
    qtyStyle: 'before', showSources: true, doneGoes: 'cart', clearCart: 'manual', tickSound: 'off',
    add: 'bar', suggest: true, swipeRight: 'cart', swipeLeft: 'delete'
  };
  const PRESETS = {
    basic: {},
    paper: { look: 'paper', qtyStyle: 'after', tickSound: 'pop' },
    store: { textSize: 'xl', doneGoes: 'strike', clearCart: 'trip', swipeLeft: 'none' },
    cook: { group: 'recipe', showSources: true, qtyStyle: 'before' }
  };
  // The founder's pick (2026-11-28): the Cook preset with the Paper look
  const START = { preset: 'custom', look: 'paper', group: 'recipe', showSources: true, qtyStyle: 'before' };
  const CHOICES = {
    look: ['clean', 'paper', 'cards'],
    theme: ['auto', 'light', 'dark'],
    accent: ['#30A46C', '#2F6FEB', '#E5484D', '#F76B15', '#8E4EC6'],
    textSize: ['m', 's', 'l', 'xl'],
    group: ['aisle', 'added', 'az', 'recipe'],
    qtyStyle: ['before', 'after'],
    showSources: [true, false],
    doneGoes: ['cart', 'strike', 'hide'],
    clearCart: ['manual', 'trip', 'day'],
    tickSound: ['off', 'pop', 'ding'],
    add: ['bar', 'fab'],
    suggest: [true, false],
    swipeRight: ['cart', 'none'],
    swipeLeft: ['delete', 'none'],
    preset: ['basic', 'paper', 'store', 'cook', 'custom']
  };

  /* ---------- Small helpers ---------- */

  function copyJson(value) {
    if (value === null || value === undefined) {
      return null;
    }
    return JSON.parse(JSON.stringify(value));
  }

  function isPlainObject(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
  }

  function pad2(number) {
    return number < 10 ? '0' + number : String(number);
  }

  function roundQty(qty) {
    return Math.round(qty * 100) / 100;
  }

  function setOp(key, value) {
    return { op: 'set', key: key, value: value };
  }

  function deleteOp(key) {
    return { op: 'delete', key: key };
  }

  function recordValue(records, key) {
    for (const record of records) {
      if (record.key === key) {
        return record.value;
      }
    }
    return null;
  }

  function recordsWithPrefix(records, prefix) {
    const found = [];
    for (const record of records) {
      if (record.key.indexOf(prefix) === 0) {
        found.push(record);
      }
    }
    return found;
  }

  // The local calendar day of an instant, YYYY-MM-DD
  function localDateKey(milliseconds) {
    const date = new Date(milliseconds);
    return date.getFullYear() + '-' + pad2(date.getMonth() + 1) + '-' + pad2(date.getDate());
  }

  function dateFromKey(dateKey) {
    const parts = dateKey.split('-');
    return new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]), 12, 0, 0);
  }

  function addDaysToDate(dateKey, days) {
    const date = dateFromKey(dateKey);
    date.setDate(date.getDate() + days);
    return localDateKey(date.getTime());
  }

  // One month on; the 31st becomes the last day of a shorter month
  function addMonthToDate(dateKey) {
    const date = dateFromKey(dateKey);
    const day = date.getDate();
    date.setDate(1);
    date.setMonth(date.getMonth() + 1);
    const lastDay = new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate();
    date.setDate(Math.min(day, lastDay));
    return localDateKey(date.getTime());
  }

  function backOnAfter(dateKey, repeat) {
    if (repeat === 'week') {
      return addDaysToDate(dateKey, 7);
    }
    if (repeat === '2weeks') {
      return addDaysToDate(dateKey, 14);
    }
    return addMonthToDate(dateKey);
  }

  /* ---------- Settings ---------- */

  function settingsFrom(value) {
    const settings = copyJson(BASIC);
    const start = value === null || value === undefined ? START : value;
    for (const field of Object.keys(CHOICES)) {
      if (start[field] !== undefined && CHOICES[field].indexOf(start[field]) !== -1) {
        settings[field] = start[field];
      }
    }
    if (typeof start.accent === 'string' && /^#[0-9A-Fa-f]{6}$/.test(start.accent)) {
      settings.accent = start.accent;
    }
    settings.aisleOrder = aisleOrderFrom(start.aisleOrder);
    if (!settings.preset) {
      settings.preset = 'custom';
    }
    return settings;
  }

  // A saved order keeps known aisles once each; any aisle it lacks goes at the end
  function aisleOrderFrom(saved) {
    const order = [];
    if (Array.isArray(saved)) {
      for (const id of saved) {
        if (aisleById(id) !== null && order.indexOf(id) === -1) {
          order.push(id);
        }
      }
    }
    for (const id of defaultAisleOrder()) {
      if (order.indexOf(id) === -1) {
        order.push(id);
      }
    }
    return order;
  }

  function settingsRecord(settings) {
    const value = {};
    for (const field of Object.keys(CHOICES)) {
      value[field] = settings[field];
    }
    value.accent = settings.accent;
    value.aisleOrder = settings.aisleOrder.slice();
    return value;
  }

  function isChoice(field, value) {
    if (field === 'accent') {
      return typeof value === 'string' && /^#[0-9A-Fa-f]{6}$/.test(value);
    }
    return Object.prototype.hasOwnProperty.call(CHOICES, field) && CHOICES[field].indexOf(value) !== -1;
  }

  // One option changed (Make It Yours, or jess): a preset sets only its own fields on top of Basic
  function settingsAfterChange(settings, field, value) {
    const next = copyJson(settings);
    if (field === 'preset') {
      const base = copyJson(BASIC);
      const preset = PRESETS[value] || {};
      for (const presetField of Object.keys(preset)) {
        base[presetField] = preset[presetField];
      }
      base.preset = value;
      base.aisleOrder = next.aisleOrder;
      return base;
    }
    next[field] = value;
    next.preset = 'custom';
    return next;
  }

  /* ---------- Words → name and amount (GR-ADD-02) ---------- */

  function capitalise(text) {
    const trimmed = String(text).trim();
    if (!trimmed) {
      return trimmed;
    }
    return trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
  }

  function readNumber(text) {
    if (FRACTIONS[text] !== undefined) {
      return FRACTIONS[text];
    }
    if (text.indexOf('/') > 0) {
      const parts = text.split('/');
      return Number(parts[0]) / Number(parts[1]);
    }
    return Number(text.replace(',', '.'));
  }

  function parseEntry(raw) {
    const text = String(raw).trim().replace(/\s+/g, ' ');
    // A leading amount: "2 milk", "200g flour", "1.5 kg rice", "2 cans tomatoes", "½ lemon".
    // A number glued to letters that are not a unit ("7up") or followed by "%" ("2% milk") is a name.
    const lead = text.match(/^(\d+(?:[.,]\d+)?|\d+\/\d+|[½¼¾⅓⅔])\s*([a-zA-Z]+)?\s+(.+)$/);
    if (lead) {
      const unitWord = lead[2] ? lead[2].toLowerCase() : '';
      const glued = lead[2] && text.charAt(lead[1].length) !== ' ';
      const qty = readNumber(lead[1]);
      if (qty > 0 && !unitWord) {
        return { name: capitalise(lead[3]), qty: qty };
      }
      if (qty > 0 && UNIT_ALIASES[unitWord]) {
        return { name: capitalise(lead[3].replace(/^of\s+/i, '')), qty: qty, unit: UNIT_ALIASES[unitWord] };
      }
      if (qty > 0 && !glued) {
        return { name: capitalise(lead[2] + ' ' + lead[3]), qty: qty };
      }
    }
    // A trailing amount: "milk x2", "eggs ×12", "eggs 12"
    const tail = text.match(/^(.+?)\s+(?:x|×)?\s*(\d+(?:[.,]\d+)?)$/i);
    if (tail && readNumber(tail[2]) > 0) {
      return { name: capitalise(tail[1]), qty: readNumber(tail[2]) };
    }
    return { name: capitalise(text) };
  }

  // "eggs, bread, 2 butter" or pasted lines: one entry each (GR-ADD-04)
  function splitEntries(raw) {
    const pieces = String(raw).split(/\s*[,\n]\s*/);
    const entries = [];
    for (const piece of pieces) {
      const trimmed = piece.trim();
      if (trimmed) {
        entries.push(parseEntry(trimmed));
      }
    }
    return entries;
  }

  /* ---------- Names and aisles ---------- */

  function slugOf(name) {
    let slug = String(name).toLowerCase().trim().replace(/\s+/g, ' ');
    // A simple singular, so "Eggs" and "egg" are the same item
    if (slug.length > 3 && slug.slice(-3) === 'ies') {
      slug = slug.slice(0, -3) + 'y';
    } else if (slug.length > 3 && slug.slice(-3) === 'oes') {
      slug = slug.slice(0, -2);
    } else if (slug.length > 2 && slug.slice(-1) === 's' && slug.slice(-2) !== 'ss') {
      slug = slug.slice(0, -1);
    }
    return slug;
  }

  function knownKey(name) {
    return KNOWN_PREFIX + slugOf(name).replace(/[^a-z0-9 -]/g, '').replace(/ /g, '-').slice(0, 80);
  }

  function aisleById(id) {
    for (const aisle of AISLES) {
      if (aisle.id === id) {
        return aisle;
      }
    }
    return null;
  }

  function guessAisle(name, unit, known) {
    if (known && aisleById(known.aisle) !== null) {
      return known.aisle;
    }
    // Tins live in the pantry whatever is in them ("2 cans chopped tomatoes")
    if (unit === 'can') {
      return 'pantry';
    }
    const words = slugOf(name).split(' ');
    for (const aisleId of Object.keys(AISLE_WORDS)) {
      const list = AISLE_WORDS[aisleId].split(' ');
      for (const word of words) {
        if (list.indexOf(word) !== -1 || list.indexOf(slugOf(word)) !== -1) {
          return aisleId;
        }
      }
    }
    return 'other';
  }

  /* ---------- Amounts (records.md section 1) ---------- */

  function familyOf(unit) {
    if (!unit) {
      return 'count';
    }
    if (UNIT_FAMILY[unit]) {
      return UNIT_FAMILY[unit][0];
    }
    return 'u:' + unit;
  }

  function toBase(qty, unit) {
    if (unit && UNIT_FAMILY[unit]) {
      return qty * UNIT_FAMILY[unit][1];
    }
    return qty;
  }

  // After adding in base units, the larger unit once it reaches 1 (1,200 g is 1.2 kg)
  function fromBase(total, family, unit) {
    if (BIG_UNIT[family] && total >= UNIT_FAMILY[BIG_UNIT[family]][1]) {
      return { qty: roundQty(total / UNIT_FAMILY[BIG_UNIT[family]][1]), unit: BIG_UNIT[family] };
    }
    if (SMALL_UNIT[family]) {
      return { qty: roundQty(total), unit: SMALL_UNIT[family] };
    }
    const factor = UNIT_FAMILY[unit] ? UNIT_FAMILY[unit][1] : 1;
    return { qty: roundQty(total / factor), unit: unit };
  }

  function amountPart(qty, unit) {
    const part = { qty: roundQty(qty) };
    if (unit) {
      part.unit = unit;
    }
    return part;
  }

  // Adds qty/unit to an item value in place: to qty/unit when the family matches, else to also[]
  function addAmount(item, qty, unit) {
    if (typeof qty !== 'number' || !(qty > 0)) {
      return;
    }
    if (typeof item.qty !== 'number') {
      const first = amountPart(qty, unit);
      item.qty = first.qty;
      if (first.unit) {
        item.unit = first.unit;
      } else {
        delete item.unit;
      }
      return;
    }
    const family = familyOf(unit);
    if (familyOf(item.unit) === family) {
      const shown = fromBase(toBase(item.qty, item.unit) + toBase(qty, unit), family, item.unit || unit);
      item.qty = shown.qty;
      if (shown.unit) {
        item.unit = shown.unit;
      }
      return;
    }
    const also = Array.isArray(item.also) ? item.also : [];
    for (const part of also) {
      if (familyOf(part.unit) === family) {
        const shown = fromBase(toBase(part.qty, part.unit) + toBase(qty, unit), family, part.unit || unit);
        part.qty = shown.qty;
        if (shown.unit) {
          part.unit = shown.unit;
        }
        item.also = also;
        return;
      }
    }
    if (also.length < ALSO_MAX) {
      also.push(amountPart(qty, unit));
    }
    item.also = also;
  }

  // Takes an amount back off (a recipe's share removed); amounts at or under 0 go
  function subtractAmount(item, qty, unit) {
    if (typeof qty !== 'number' || !(qty > 0)) {
      return;
    }
    const family = familyOf(unit);
    if (typeof item.qty === 'number' && familyOf(item.unit) === family) {
      const left = toBase(item.qty, item.unit) - toBase(qty, unit);
      if (left <= 0.001) {
        delete item.qty;
        delete item.unit;
        promoteAlso(item);
      } else {
        const shown = fromBase(left, family, item.unit);
        item.qty = shown.qty;
        if (shown.unit) {
          item.unit = shown.unit;
        }
      }
      return;
    }
    if (!Array.isArray(item.also)) {
      return;
    }
    const kept = [];
    for (const part of item.also) {
      if (familyOf(part.unit) !== family) {
        kept.push(part);
        continue;
      }
      const left = toBase(part.qty, part.unit) - toBase(qty, unit);
      if (left > 0.001) {
        const shown = fromBase(left, family, part.unit);
        kept.push(amountPart(shown.qty, shown.unit));
      }
    }
    if (kept.length) {
      item.also = kept;
    } else {
      delete item.also;
    }
  }

  function promoteAlso(item) {
    if (!Array.isArray(item.also) || !item.also.length) {
      delete item.also;
      return;
    }
    const first = item.also.shift();
    item.qty = first.qty;
    if (first.unit) {
      item.unit = first.unit;
    }
    if (!item.also.length) {
      delete item.also;
    }
  }

  function formatNumber(qty) {
    return roundQty(qty).toLocaleString('en-US');
  }

  function formatOne(qty, unit) {
    if (!unit) {
      return formatNumber(qty);
    }
    if (unit === 'bunch' && qty > 1) {
      return formatNumber(qty) + ' bunches';
    }
    if (PLURAL_UNITS.indexOf(unit) !== -1 && qty > 1) {
      return formatNumber(qty) + ' ' + unit + 's';
    }
    return formatNumber(qty) + ' ' + unit;
  }

  function formatAmount(item) {
    const parts = [];
    if (typeof item.qty === 'number') {
      parts.push(formatOne(item.qty, item.unit));
    }
    if (Array.isArray(item.also)) {
      for (const part of item.also) {
        parts.push(formatOne(part.qty, part.unit));
      }
    }
    return parts.join(' + ');
  }

  // The amount's step in the item card: 50 g, 100 ml, half a kilo or litre, else 1
  function stepFor(unit) {
    const steps = { g: 50, ml: 100, kg: 0.5, l: 0.5, oz: 4, lb: 0.5 };
    return steps[unit] || 1;
  }

  /* ---------- Reading items ---------- */

  function listOf(value) {
    return value && value.list ? value.list : MAIN_LIST;
  }

  function isOpen(value) {
    return !value.done && !value.waiting;
  }

  // The item a new add merges into: an open one of the same name in the list, else one in the
  // cart, else a waiting repeat item (it comes back early)
  function findMatch(records, name, list) {
    const slug = slugOf(name);
    let cartMatch = null;
    let waitingMatch = null;
    for (const record of recordsWithPrefix(records, ITEM_PREFIX)) {
      const value = record.value;
      if (slugOf(value.name) !== slug || listOf(value) !== list) {
        continue;
      }
      if (isOpen(value)) {
        return record;
      }
      if (value.done && cartMatch === null) {
        cartMatch = record;
      } else if (value.waiting && waitingMatch === null) {
        waitingMatch = record;
      }
    }
    return cartMatch || waitingMatch;
  }

  // Finds an item by the words a person said (jess): same name first, then names that start with
  // them. Returns { record } or { matches: n }.
  function findByWords(records, words, wantDone) {
    const slug = slugOf(words);
    const exact = [];
    const starts = [];
    for (const record of recordsWithPrefix(records, ITEM_PREFIX)) {
      const value = record.value;
      if (wantDone === true && !value.done) {
        continue;
      }
      if (wantDone === false && !isOpen(value)) {
        continue;
      }
      const itemSlug = slugOf(value.name);
      if (itemSlug === slug) {
        exact.push(record);
      } else if (itemSlug.indexOf(slug) === 0 || itemSlug.indexOf(' ' + slug) !== -1) {
        starts.push(record);
      }
    }
    const found = exact.length ? exact : starts;
    if (found.length === 1) {
      return { record: found[0] };
    }
    return { matches: found.length };
  }

  /* ---------- Writing (every function returns ops; nothing is written here) ---------- */

  function knownAfter(records, item, nowIso, counted) {
    const key = knownKey(item.name);
    const existing = recordValue(records, key);
    const value = { name: item.name, aisle: item.aisle, count: existing && typeof existing.count === 'number' ? existing.count : 0, lastAt: nowIso };
    if (counted) {
      value.count += 1;
    }
    if (item.unit) {
      value.unit = item.unit;
    }
    return setOp(key, value);
  }

  function cleanText(text, limit) {
    if (typeof text !== 'string') {
      return '';
    }
    return text.trim().slice(0, limit);
  }

  /*
    The one add (page, jess, the recipes hand-off). input: { name, qty?, unit?, note?, aisle? };
    source: { kind, id, title } or null when the person added it. Returns { ops, key, merged,
    revived, item }.
  */
  function planAdd(records, input, source, list, nowIso, newKey) {
    const name = capitalise(cleanText(input.name, NAME_MAX));
    if (!name) {
      return null;
    }
    const target = list || MAIN_LIST;
    const match = findMatch(records, name, target);
    let key;
    let item;
    let merged = false;
    let revived = false;
    if (match) {
      key = match.key;
      item = copyJson(match.value);
      merged = true;
      if (item.done || item.waiting) {
        // Bought before: back on the list with the new amount only
        revived = true;
        item.done = false;
        item.waiting = false;
        delete item.doneAt;
        delete item.doneBy;
        delete item.backOn;
        if (typeof input.qty === 'number') {
          delete item.qty;
          delete item.unit;
          delete item.also;
        }
      }
    } else {
      key = newKey;
      const known = recordValue(records, knownKey(name));
      item = { name: name, list: target, done: false, waiting: false, createdAt: nowIso, order: Date.parse(nowIso) };
      item.aisle = aisleById(input.aisle) !== null ? input.aisle : guessAisle(name, input.unit, known);
    }
    const unit = typeof input.unit === 'string' && input.unit ? input.unit.slice(0, 20) : undefined;
    addAmount(item, input.qty, unit);
    const note = cleanText(input.note, NOTE_MAX);
    if (note) {
      item.note = note;
    }
    if (source) {
      addSource(item, source, input.qty, unit);
    } else {
      item.mine = true;
    }
    const ops = [setOp(key, item), knownAfter(records, item, nowIso, false)];
    return { ops: ops, key: key, merged: merged, revived: revived, item: item };
  }

  function addSource(item, source, qty, unit) {
    const from = Array.isArray(item.from) ? item.from : [];
    let entry = null;
    for (const existing of from) {
      if (existing.id === source.id) {
        entry = existing;
      }
    }
    if (entry === null) {
      if (from.length >= FROM_MAX) {
        return;
      }
      entry = { kind: source.kind, id: source.id, title: cleanText(source.title, NAME_MAX) || 'Recipe' };
      from.push(entry);
    }
    if (typeof qty === 'number' && qty > 0 && typeof entry.qty !== 'number') {
      const first = amountPart(qty, unit);
      entry.qty = first.qty;
      if (first.unit) {
        entry.unit = first.unit;
      }
    } else if (typeof qty === 'number' && qty > 0 && familyOf(entry.unit) === familyOf(unit)) {
      const shown = fromBase(toBase(entry.qty || 0, entry.unit) + toBase(qty, unit), familyOf(unit), entry.unit || unit);
      entry.qty = shown.qty;
      if (shown.unit) {
        entry.unit = shown.unit;
      }
    }
    item.from = from;
  }

  // Several adds in a row, each seeing the ones before (several at once, a recipe hand-off)
  function planAddMany(records, inputs, source, list, nowIso, keyMaker) {
    let working = records.slice();
    const ops = [];
    const keys = [];
    let added = 0;
    let merged = 0;
    for (let index = 0; index < inputs.length; index += 1) {
      const plan = planAdd(working, inputs[index], source, list, nowIso, keyMaker(index));
      if (plan === null) {
        continue;
      }
      working = applyOps(working, plan.ops);
      for (const op of plan.ops) {
        ops.push(op);
      }
      keys.push(plan.key);
      if (plan.merged) {
        merged += 1;
      } else {
        added += 1;
      }
    }
    return { ops: collapseOps(ops), keys: keys, added: added, merged: merged, records: working };
  }

  // Only the last op per key is kept, in first-seen order
  function collapseOps(ops) {
    const lastByKey = {};
    const order = [];
    for (const op of ops) {
      if (!Object.prototype.hasOwnProperty.call(lastByKey, op.key)) {
        order.push(op.key);
      }
      lastByKey[op.key] = op;
    }
    const collapsed = [];
    for (const key of order) {
      collapsed.push(lastByKey[key]);
    }
    return collapsed;
  }

  // The records after ops, for planning the next step and for the page's own copy
  function applyOps(records, ops) {
    const byKey = {};
    const order = [];
    for (const record of records) {
      byKey[record.key] = record.value;
      order.push(record.key);
    }
    for (const op of ops) {
      if (op.op === 'delete') {
        delete byKey[op.key];
      } else {
        if (!Object.prototype.hasOwnProperty.call(byKey, op.key)) {
          order.push(op.key);
        }
        byKey[op.key] = op.value;
      }
    }
    const next = [];
    for (const key of order) {
      if (Object.prototype.hasOwnProperty.call(byKey, key) && byKey[key] !== undefined) {
        next.push({ key: key, value: byKey[key] });
        delete byKey[key];
      }
    }
    return next;
  }

  function planTick(records, key, nowIso, done) {
    const existing = recordValue(records, key);
    if (existing === null) {
      return null;
    }
    const item = copyJson(existing);
    item.done = done;
    item.waiting = false;
    delete item.backOn;
    if (done) {
      item.doneAt = nowIso;
    } else {
      delete item.doneAt;
      delete item.doneBy;
    }
    const ops = [setOp(key, item)];
    if (done) {
      ops.push(knownAfter(records, item, nowIso, true));
    }
    return { ops: ops, item: item };
  }

  // A repeat item leaves the cart to wait for its day; any other item is deleted
  function clearedOps(records, record, nowMs) {
    const value = record.value;
    if (REPEATS.indexOf(value.repeat) === -1) {
      return [deleteOp(record.key)];
    }
    const item = copyJson(value);
    const doneDay = localDateKey(typeof item.doneAt === 'string' ? Date.parse(item.doneAt) : nowMs);
    item.done = false;
    item.waiting = true;
    item.backOn = backOnAfter(doneDay, item.repeat);
    delete item.doneAt;
    delete item.doneBy;
    return [setOp(record.key, item)];
  }

  function planClearCart(records, list, nowMs) {
    const ops = [];
    let count = 0;
    for (const record of recordsWithPrefix(records, ITEM_PREFIX)) {
      if (record.value.done && listOf(record.value) === (list || MAIN_LIST)) {
        for (const op of clearedOps(records, record, nowMs)) {
          ops.push(op);
        }
        count += 1;
      }
    }
    return { ops: ops, count: count };
  }

  // Clear Cart after the shop (2 h after the last tick) or the next day at 04:00 (GR-CART-03)
  function planAutoClear(records, settings, nowMs) {
    if (settings.clearCart === 'manual') {
      return { ops: [], count: 0 };
    }
    let lastTick = 0;
    for (const record of recordsWithPrefix(records, ITEM_PREFIX)) {
      if (record.value.done && typeof record.value.doneAt === 'string') {
        lastTick = Math.max(lastTick, Date.parse(record.value.doneAt));
      }
    }
    if (lastTick === 0) {
      return { ops: [], count: 0 };
    }
    let clearAt = lastTick + TRIP_MS;
    if (settings.clearCart === 'day') {
      const next = dateFromKey(addDaysToDate(localDateKey(lastTick), 1));
      next.setHours(NEXT_DAY_HOUR, 0, 0, 0);
      clearAt = next.getTime();
    }
    if (nowMs < clearAt) {
      return { ops: [], count: 0 };
    }
    const ops = [];
    let count = 0;
    for (const record of recordsWithPrefix(records, ITEM_PREFIX)) {
      if (record.value.done) {
        for (const op of clearedOps(records, record, nowMs)) {
          ops.push(op);
        }
        count += 1;
      }
    }
    return { ops: ops, count: count };
  }

  // Waiting repeat items whose day has come go back on the list (GR-ITEM-04)
  function planReturnRepeats(records, nowMs) {
    const today = localDateKey(nowMs);
    const ops = [];
    for (const record of recordsWithPrefix(records, ITEM_PREFIX)) {
      const value = record.value;
      if (value.waiting && typeof value.backOn === 'string' && value.backOn <= today) {
        const item = copyJson(value);
        item.waiting = false;
        item.done = false;
        delete item.backOn;
        ops.push(setOp(record.key, item));
      }
    }
    return ops;
  }

  function planBringBack(records, key) {
    const existing = recordValue(records, key);
    if (existing === null) {
      return null;
    }
    const item = copyJson(existing);
    item.waiting = false;
    item.done = false;
    delete item.backOn;
    return [setOp(key, item)];
  }

  // A widget tick writes only done: true; the page gives it its time when it next opens
  function planFillDoneAt(records, nowIso) {
    const ops = [];
    for (const record of recordsWithPrefix(records, ITEM_PREFIX)) {
      if (record.value.done && typeof record.value.doneAt !== 'string') {
        const item = copyJson(record.value);
        item.doneAt = nowIso;
        item.waiting = false;
        ops.push(setOp(record.key, item));
      }
    }
    return ops;
  }

  // Removes one recipe's share from every item; an item nobody else asked for goes (GR-RCP-03)
  function planRemoveRecipe(records, recipeId) {
    const ops = [];
    let title = '';
    let count = 0;
    for (const record of recordsWithPrefix(records, ITEM_PREFIX)) {
      const value = record.value;
      if (!Array.isArray(value.from)) {
        continue;
      }
      let touched = false;
      const item = copyJson(value);
      const kept = [];
      for (const entry of item.from) {
        if (entry.id === recipeId) {
          touched = true;
          title = entry.title;
          subtractAmount(item, entry.qty, entry.unit);
        } else {
          kept.push(entry);
        }
      }
      if (!touched) {
        continue;
      }
      count += 1;
      if (kept.length) {
        item.from = kept;
      } else {
        delete item.from;
      }
      if (!item.from && !item.mine) {
        ops.push(deleteOp(record.key));
      } else {
        ops.push(setOp(record.key, item));
      }
    }
    return { ops: ops, title: title, count: count };
  }

  // Recipes in the list, newest first, for jess ("take the lasagna off")
  function recipesOnList(records) {
    const seen = {};
    const recipes = [];
    for (const record of recordsWithPrefix(records, ITEM_PREFIX)) {
      if (!Array.isArray(record.value.from)) {
        continue;
      }
      for (const entry of record.value.from) {
        if (!seen[entry.id]) {
          seen[entry.id] = true;
          recipes.push({ id: entry.id, title: entry.title });
        }
      }
    }
    return recipes;
  }

  function planEdit(records, key, patch, nowIso) {
    const existing = recordValue(records, key);
    if (existing === null) {
      return null;
    }
    const item = copyJson(existing);
    const ops = [];
    if (typeof patch.name === 'string' && cleanText(patch.name, NAME_MAX)) {
      item.name = capitalise(cleanText(patch.name, NAME_MAX));
    }
    if (patch.qty === 0) {
      delete item.qty;
      delete item.unit;
    } else if (typeof patch.qty === 'number' && patch.qty > 0) {
      item.qty = roundQty(patch.qty);
    }
    if (typeof patch.unit === 'string') {
      if (patch.unit) {
        item.unit = patch.unit.slice(0, 20);
      } else {
        delete item.unit;
      }
    }
    if (typeof patch.note === 'string') {
      const note = cleanText(patch.note, NOTE_MAX);
      if (note) {
        item.note = note;
      } else {
        delete item.note;
      }
    }
    if (typeof patch.repeat === 'string') {
      if (REPEATS.indexOf(patch.repeat) !== -1) {
        item.repeat = patch.repeat;
      } else {
        delete item.repeat;
        if (item.waiting) {
          // Stopped while waiting: it has nothing to come back for
          ops.push(deleteOp(key));
          return ops;
        }
      }
    }
    const moved = typeof patch.aisle === 'string' && aisleById(patch.aisle) !== null;
    if (moved) {
      item.aisle = patch.aisle;
    }
    ops.push(setOp(key, item));
    if (moved) {
      // Moving an item teaches known:, so the next add lands in the same aisle (GR-LIST-02)
      ops.push(knownAfter(records, item, nowIso, false));
    }
    return ops;
  }

  /* ---------- The recipes hand-off (records.md section 5) ---------- */

  // One taken: per hand-off. Two Recipes copies can both hold "grocery-add:abc", so the key
  // carries the Sidekick it came from when the shell names one.
  function takenKeyFor(handoffKey, sidekick) {
    const key = String(handoffKey);
    const id = key.indexOf(HANDOFF_PREFIX) === 0 ? key.slice(HANDOFF_PREFIX.length) : key;
    if (typeof sidekick === 'string' && sidekick) {
      return TAKEN_PREFIX + sidekick + ':' + id;
    }
    return TAKEN_PREFIX + id;
  }

  function handoffItems(value) {
    const inputs = [];
    if (!isPlainObject(value) || !Array.isArray(value.items)) {
      return inputs;
    }
    for (const entry of value.items.slice(0, HANDOFF_ITEMS_MAX)) {
      if (!isPlainObject(entry) || typeof entry.name !== 'string' || !entry.name.trim()) {
        continue;
      }
      const input = { name: entry.name };
      if (typeof entry.qty === 'number' && entry.qty > 0) {
        input.qty = entry.qty;
      }
      if (typeof entry.unit === 'string' && entry.unit) {
        input.unit = UNIT_ALIASES[entry.unit.toLowerCase()] || entry.unit.slice(0, 20);
      }
      if (typeof entry.note === 'string') {
        input.note = entry.note;
      }
      if (typeof entry.aisle === 'string') {
        input.aisle = entry.aisle;
      }
      inputs.push(input);
    }
    return inputs;
  }

  function handoffSource(value) {
    const source = isPlainObject(value) && isPlainObject(value.source) ? value.source : {};
    return {
      kind: typeof source.kind === 'string' ? source.kind.slice(0, 40) : 'recipe',
      id: typeof source.id === 'string' ? source.id.slice(0, 120) : 'recipe:unknown',
      title: typeof source.title === 'string' && source.title.trim() ? source.title.trim().slice(0, NAME_MAX) : 'Recipe'
    };
  }

  // Every hand-off not yet taken, added in order; each gets its taken: record
  function planTakeHandoffs(records, handoffs, nowIso, keyMaker) {
    let working = records.slice();
    const ops = [];
    const results = [];
    for (const handoff of handoffs) {
      const takenKey = takenKeyFor(handoff.key, handoff.sidekick);
      if (recordValue(working, takenKey) !== null) {
        continue;
      }
      const source = handoffSource(handoff.value);
      const plan = planAddMany(working, handoffItems(handoff.value), source, MAIN_LIST, nowIso, keyMaker);
      const takenOp = setOp(takenKey, { at: nowIso, added: plan.added, merged: plan.merged, list: MAIN_LIST });
      working = applyOps(plan.records, [takenOp]);
      for (const op of plan.ops) {
        ops.push(op);
      }
      ops.push(takenOp);
      results.push({ title: source.title, id: source.id, added: plan.added, merged: plan.merged });
    }
    return { ops: ops, results: results };
  }

  /* ---------- Showing ---------- */

  function repeatLabel(repeat) {
    return REPEAT_LABELS[repeat] || '';
  }

  // "Mon 7 Dec" for a waiting item's day
  function shortDay(dateKey) {
    const date = dateFromKey(dateKey);
    const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    return days[date.getDay()] + ' ' + date.getDate() + ' ' + months[date.getMonth()];
  }

  function compareByOrder(first, second) {
    return (first.value.order || 0) - (second.value.order || 0);
  }

  function compareByName(first, second) {
    return first.value.name.localeCompare(second.value.name);
  }

  function compareGroups(first, second) {
    return first.rank - second.rank;
  }

  function groupFor(value, settings) {
    if (settings.group === 'aisle') {
      const aisle = aisleById(value.aisle) || aisleById('other');
      const index = settings.aisleOrder.indexOf(aisle.id);
      return { id: aisle.id, title: aisle.emoji + '  ' + aisle.name, rank: index === -1 ? 999 : index };
    }
    if (settings.group === 'recipe') {
      const first = Array.isArray(value.from) && value.from.length ? value.from[0] : null;
      if (first) {
        return { id: 'r:' + first.id, title: first.title, rank: 0 };
      }
      return { id: 'other', title: 'Other', rank: 1 };
    }
    return { id: 'all', title: '', rank: 0 };
  }

  // The list on screen: groups of open items (and struck ones with doneGoes strike), the cart,
  // and the repeat items waiting to come back
  function listView(records, settings, list) {
    const groupsById = {};
    const groups = [];
    const cart = [];
    const waiting = [];
    let open = 0;
    for (const record of recordsWithPrefix(records, ITEM_PREFIX)) {
      const value = record.value;
      if (listOf(value) !== (list || MAIN_LIST)) {
        continue;
      }
      if (value.waiting) {
        waiting.push(record);
        continue;
      }
      if (value.done && settings.doneGoes !== 'strike') {
        cart.push(record);
        continue;
      }
      if (!value.done) {
        open += 1;
      }
      const group = groupFor(value, settings);
      if (!groupsById[group.id]) {
        groupsById[group.id] = { id: group.id, title: group.title, rank: group.rank, items: [], open: 0 };
        groups.push(groupsById[group.id]);
      }
      groupsById[group.id].items.push(record);
      if (!value.done) {
        groupsById[group.id].open += 1;
      }
    }
    groups.sort(compareGroups);
    // Grouped by recipe with no recipe on the list: one plain list, no "Other" header
    if (settings.group === 'recipe' && groups.length === 1 && groups[0].id === 'other') {
      groups[0].title = '';
    }
    for (const group of groups) {
      if (settings.group === 'az') {
        group.items.sort(compareByName);
      } else {
        group.items.sort(compareByOrder);
      }
    }
    cart.sort(compareDoneAt);
    waiting.sort(compareBackOn);
    return { groups: groups, cart: cart, waiting: waiting, open: open };
  }

  function compareDoneAt(first, second) {
    return String(second.value.doneAt || '').localeCompare(String(first.value.doneAt || ''));
  }

  function compareBackOn(first, second) {
    return String(first.value.backOn || '').localeCompare(String(second.value.backOn || ''));
  }

  function compareKnown(first, second) {
    return (second.value.count || 0) - (first.value.count || 0);
  }

  // Buy Again and suggestions as you type: things bought before, most bought first, not on the
  // list now (GR-ADD-03). A suggestion never adds itself.
  function suggestions(records, typed, limit) {
    const onList = {};
    for (const record of recordsWithPrefix(records, ITEM_PREFIX)) {
      if (!record.value.waiting) {
        onList[slugOf(record.value.name)] = true;
      }
    }
    const known = recordsWithPrefix(records, KNOWN_PREFIX);
    known.sort(compareKnown);
    const needle = typed ? slugOf(parseEntry(typed).name) : '';
    const names = [];
    for (const record of known) {
      if (names.length >= limit) {
        break;
      }
      const slug = slugOf(record.value.name);
      if (onList[slug] || (needle && (slug === needle || slug.indexOf(needle) !== 0))) {
        continue;
      }
      if (!needle && !(record.value.count > 0)) {
        continue;
      }
      names.push(record.value.name);
    }
    return names;
  }

  /* ---------- The Home Screen widget (recipe.md section 6) ---------- */

  const WIDGET_PAPER = { light: '#FBF8F1', dark: '#1B1913' };
  const WIDGET_INK = { light: '#2B2620', dark: '#F1ECE2' };
  const WIDGET_INK_SECONDARY = { light: '#6E655A', dark: '#B4AC9F' };

  function accentPair(accent) {
    return { light: accent, dark: accent };
  }

  function widgetRow(withTick, colours) {
    const pieces = [];
    if (withTick) {
      pieces.push({ tick: '$item' });
    }
    pieces.push({ text: '$item.name', style: 'body', lines: 1, color: colours ? WIDGET_INK : 'primary' });
    return { hstack: pieces, spacing: 8 };
  }

  function widgetTitle(colours, accent) {
    return {
      hstack: [
        { symbol: 'cart.fill', size: 14, color: colours ? accentPair(accent) : 'accent' },
        { text: '$list.count to Buy', style: 'headline', if: '$list.count', color: colours ? WIDGET_INK : 'primary' },
        { text: 'Groceries', style: 'headline', unless: '$list.count', color: colours ? WIDGET_INK : 'primary' }
      ],
      spacing: 6
    };
  }

  function widgetSize(limit, withTick, colours, accent) {
    return {
      vstack: [
        widgetTitle(colours, accent),
        {
          list: '$list.items', limit: limit, row: widgetRow(withTick, colours), empty: 'Nothing to Buy',
          more: '+$more more'
        },
        { spacer: true }
      ],
      spacing: 6,
      align: 'leading'
    };
  }

  // The widget, and a plain one (no light/dark pairs) for an app build that refuses pairs
  function widgetRecords(settings) {
    const sources = { list: { records: ITEM_PREFIX, where: { done: false, waiting: false, list: MAIN_LIST }, limit: 12 } };
    const value = {
      version: WIDGET_VERSION, name: 'Groceries', tint: settings.accent, background: WIDGET_PAPER, sources: sources,
      small: widgetSize(3, false, true, settings.accent),
      medium: widgetSize(4, true, true, settings.accent),
      large: widgetSize(10, true, true, settings.accent)
    };
    const plain = {
      version: WIDGET_VERSION, name: 'Groceries', tint: settings.accent, sources: sources,
      small: widgetSize(3, false, false, settings.accent),
      medium: widgetSize(4, true, false, settings.accent),
      large: widgetSize(10, true, false, settings.accent)
    };
    return { key: WIDGET_KEY, value: value, plain: plain };
  }

  function stableJson(value) {
    if (Array.isArray(value)) {
      const parts = [];
      for (const entry of value) {
        parts.push(stableJson(entry));
      }
      return '[' + parts.join(',') + ']';
    }
    if (isPlainObject(value)) {
      const keys = Object.keys(value);
      keys.sort();
      const parts = [];
      for (const key of keys) {
        if (key !== '$type') {
          parts.push(JSON.stringify(key) + ':' + stableJson(value[key]));
        }
      }
      return '{' + parts.join(',') + '}';
    }
    return JSON.stringify(value);
  }

  function sameWidget(existing, value) {
    return existing !== null && existing !== undefined && stableJson(existing) === stableJson(value);
  }

  return {
    ITEM_PREFIX: ITEM_PREFIX,
    KNOWN_PREFIX: KNOWN_PREFIX,
    TAKEN_PREFIX: TAKEN_PREFIX,
    HANDOFF_PREFIX: HANDOFF_PREFIX,
    HANDOFF_TYPE: HANDOFF_TYPE,
    SETTINGS_KEY: SETTINGS_KEY,
    WIDGET_KEY: WIDGET_KEY,
    MAIN_LIST: MAIN_LIST,
    AISLES: AISLES,
    UNITS: UNITS,
    REPEATS: REPEATS,
    CHOICES: CHOICES,
    PRESETS: PRESETS,
    BASIC: BASIC,
    START: START,
    copyJson: copyJson,
    recordValue: recordValue,
    recordsWithPrefix: recordsWithPrefix,
    localDateKey: localDateKey,
    addDaysToDate: addDaysToDate,
    addMonthToDate: addMonthToDate,
    backOnAfter: backOnAfter,
    settingsFrom: settingsFrom,
    settingsRecord: settingsRecord,
    settingsAfterChange: settingsAfterChange,
    isChoice: isChoice,
    capitalise: capitalise,
    parseEntry: parseEntry,
    splitEntries: splitEntries,
    slugOf: slugOf,
    knownKey: knownKey,
    aisleById: aisleById,
    guessAisle: guessAisle,
    addAmount: addAmount,
    subtractAmount: subtractAmount,
    formatOne: formatOne,
    formatAmount: formatAmount,
    formatNumber: formatNumber,
    stepFor: stepFor,
    isOpen: isOpen,
    findMatch: findMatch,
    findByWords: findByWords,
    planAdd: planAdd,
    planAddMany: planAddMany,
    applyOps: applyOps,
    planTick: planTick,
    planClearCart: planClearCart,
    planAutoClear: planAutoClear,
    planReturnRepeats: planReturnRepeats,
    planBringBack: planBringBack,
    planFillDoneAt: planFillDoneAt,
    planRemoveRecipe: planRemoveRecipe,
    recipesOnList: recipesOnList,
    planEdit: planEdit,
    takenKeyFor: takenKeyFor,
    planTakeHandoffs: planTakeHandoffs,
    repeatLabel: repeatLabel,
    shortDay: shortDay,
    listView: listView,
    suggestions: suggestions,
    widgetRecords: widgetRecords,
    sameWidget: sameWidget
  };
})();
/* copied from index.html: end */

  const Logic = GroceryLogic;

  /* ======================================================================
     The tools. Each handler is (input, records, now) → { ops, result } or { refused, result }:
     input is the tool's arguments as manifest.json "agent" describes them; records are this
     Sidekick's records as [{ key, value }]; now is an ISO instant. Nothing is written here.
     ====================================================================== */

  function done(ops, text, extra) {
    const result = { text: text };
    if (extra) {
      for (const field of Object.keys(extra)) {
        result[field] = extra[field];
      }
    }
    return { ops: ops, result: result };
  }

  function refuse(reason, text) {
    return { refused: reason, result: { text: text } };
  }

  // New item keys: the time of the call, the position in it and a random tail, so two calls in
  // the same millisecond or two items in one call never share a key
  function keyMakerFor(now) {
    const stamp = Date.parse(now).toString(36);
    const tail = Math.floor(Math.random() * 1e6).toString(36);
    function makeKey(index) {
      return 'item:' + stamp + index.toString(36) + tail;
    }
    return makeKey;
  }

  function settingsOf(records) {
    return Logic.settingsFrom(Logic.recordValue(records, Logic.SETTINGS_KEY));
  }

  // The item the words name, or a refusal saying why not
  function itemNamed(records, words, wantDone) {
    if (typeof words !== 'string' || !words.trim()) {
      return { refusal: refuse('no-item', 'Which item?') };
    }
    const found = Logic.findByWords(records, words, wantDone);
    if (found.record) {
      return { record: found.record };
    }
    if (found.matches > 1) {
      return { refusal: refuse('ambiguous', 'More than one item fits “' + words.trim() + '”') };
    }
    if (wantDone === true) {
      return { refusal: refuse('not-in-cart', Logic.capitalise(words.trim()) + ' isn’t in the cart') };
    }
    return { refusal: refuse('not-on-list', Logic.capitalise(words.trim()) + ' isn’t on the list') };
  }

  function amountText(value) {
    const amount = Logic.formatAmount(value);
    return amount ? amount + ' ' + value.name : value.name;
  }

  /* ---------- Handlers ---------- */

  function addItems(input, records, now) {
    const entries = [];
    const items = Array.isArray(input.items) ? input.items : [];
    for (const entry of items) {
      if (!entry || typeof entry.name !== 'string' || !entry.name.trim()) {
        continue;
      }
      const clean = { name: entry.name };
      if (typeof entry.qty === 'number' && entry.qty > 0) {
        clean.qty = entry.qty;
      }
      if (typeof entry.unit === 'string' && entry.unit) {
        clean.unit = entry.unit;
      }
      if (typeof entry.note === 'string' && entry.note.trim()) {
        clean.note = entry.note;
      }
      entries.push(clean);
    }
    if (!entries.length) {
      return refuse('no-item', 'What should I add?');
    }
    const plan = Logic.planAddMany(records, entries, null, Logic.MAIN_LIST, now, keyMakerFor(now));
    const names = [];
    for (const key of plan.keys) {
      names.push(amountText(Logic.recordValue(plan.records, key)));
    }
    return done(plan.ops, 'Added ' + names.join(', '), { added: plan.added, merged: plan.merged });
  }

  function checkItem(input, records, now) {
    const named = itemNamed(records, input.name, false);
    if (named.refusal) {
      return named.refusal;
    }
    const plan = Logic.planTick(records, named.record.key, now, true);
    return done(plan.ops, plan.item.name + ' in Cart');
  }

  function uncheckItem(input, records, now) {
    const named = itemNamed(records, input.name, true);
    if (named.refusal) {
      return named.refusal;
    }
    const plan = Logic.planTick(records, named.record.key, now, false);
    return done(plan.ops, plan.item.name + ' Back on List');
  }

  function editItem(input, records, now) {
    const named = itemNamed(records, input.name, null);
    if (named.refusal) {
      return named.refusal;
    }
    const patch = {};
    if (typeof input.newName === 'string' && input.newName.trim()) {
      patch.name = input.newName;
    }
    if (typeof input.qty === 'number' && input.qty >= 0) {
      patch.qty = input.qty;
    }
    if (typeof input.unit === 'string') {
      patch.unit = input.unit;
    }
    if (typeof input.note === 'string') {
      patch.note = input.note;
    }
    if (typeof input.aisle === 'string' && Logic.aisleById(input.aisle) !== null) {
      patch.aisle = input.aisle;
    }
    if (typeof input.repeat === 'string') {
      patch.repeat = input.repeat;
    }
    if (!Object.keys(patch).length) {
      return refuse('nothing-to-change', 'What should change on ' + named.record.value.name + '?');
    }
    const ops = Logic.planEdit(records, named.record.key, patch, now);
    const after = Logic.applyOps(records, ops);
    const value = Logic.recordValue(after, named.record.key);
    if (value === null) {
      return done(ops, 'Stopped ' + named.record.value.name);
    }
    let text = 'Changed ' + amountText(value);
    if (patch.aisle) {
      text += ', ' + Logic.aisleById(value.aisle).name;
    }
    if (typeof patch.repeat === 'string') {
      text += value.repeat ? ', ' + Logic.repeatLabel(value.repeat) : ', not repeating';
    }
    return done(ops, text);
  }

  function removeItem(input, records) {
    const named = itemNamed(records, input.name, null);
    if (named.refusal) {
      return named.refusal;
    }
    return done([{ op: 'delete', key: named.record.key }], 'Deleted ' + named.record.value.name);
  }

  function removeRecipe(input, records) {
    const words = typeof input.recipe === 'string' ? Logic.slugOf(input.recipe) : '';
    const fits = [];
    for (const recipe of Logic.recipesOnList(records)) {
      const title = Logic.slugOf(recipe.title);
      if (words && (title === words || title.indexOf(words) !== -1 || words.indexOf(title) !== -1)) {
        fits.push(recipe);
      }
    }
    if (fits.length !== 1) {
      return refuse(fits.length ? 'ambiguous' : 'no-recipe', fits.length ? 'More than one recipe fits' : 'No recipe like that on the list');
    }
    const plan = Logic.planRemoveRecipe(records, fits[0].id);
    return done(plan.ops, 'Removed ' + plan.title, { items: plan.count });
  }

  function clearCart(input, records, now) {
    const plan = Logic.planClearCart(records, Logic.MAIN_LIST, Date.parse(now));
    if (!plan.count) {
      return refuse('cart-empty', 'Cart is empty');
    }
    return done(plan.ops, 'Cleared ' + plan.count);
  }

  function listItems(input, records) {
    const context = buildContext(records);
    let text = context.toBuy.length ? context.toBuy.length + ' to buy: ' + context.toBuy.join(', ') : 'Nothing to buy';
    if (context.inCart.length) {
      text += '. In cart: ' + context.inCart.join(', ');
    }
    return done([], text, { toBuy: context.toBuy, inCart: context.inCart });
  }

  function setSetting(input, records) {
    const settings = settingsOf(records);
    if (!Logic.isChoice(input.field, input.value) || input.field === 'preset' && input.value === 'custom') {
      return refuse('not-offered', 'That option isn’t offered');
    }
    if (input.field !== 'preset' && settings[input.field] === input.value) {
      return refuse('nothing-to-change', 'Already set');
    }
    const next = Logic.settingsAfterChange(settings, input.field, input.value);
    return done([{ op: 'set', key: Logic.SETTINGS_KEY, value: Logic.settingsRecord(next) }], 'Changed ' + input.field);
  }

  /* ---------- What jess is told about this Sidekick's records ---------- */

  function buildContext(records) {
    const toBuy = [];
    const inCart = [];
    const comingBack = [];
    for (const record of Logic.recordsWithPrefix(records, Logic.ITEM_PREFIX)) {
      const value = record.value;
      if (value.waiting) {
        comingBack.push(value.name + ' (' + value.backOn + ')');
      } else if (value.done) {
        inCart.push(value.name);
      } else {
        toBuy.push(amountText(value));
      }
    }
    const recipes = [];
    for (const recipe of Logic.recipesOnList(records)) {
      recipes.push(recipe.title);
    }
    const settings = settingsOf(records);
    return {
      toBuy: toBuy,
      inCart: inCart,
      comingBack: comingBack,
      recipes: recipes,
      groupedBy: settings.group,
      look: settings.look
    };
  }

  return {
    context: buildContext,
    handlers: {
      add: addItems,
      check: checkItem,
      uncheck: uncheckItem,
      edit: editItem,
      remove: removeItem,
      remove_recipe: removeRecipe,
      clear_cart: clearCart,
      list: listItems,
      set_setting: setSetting
    }
  };
})();

if (typeof module !== 'undefined' && module.exports) {
  module.exports = MidasSidekickTools;
}
