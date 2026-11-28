// Recipes tools: every action a person can take in this Sidekick, as functions jess (and later any
// outside agent) can call (jess router, founder 2026-10-21). manifest.json "agent" describes each
// tool; this file does the work. The shell runs it in JavaScriptCore and writes the ops it returns
// through RecordWriter; nothing here touches the store.
//
// The block between "copied from index.html" markers is the page's own code, character for
// character: the deploy gate refuses this file when it no longer appears in index.html, so a
// recipe saved by voice is written exactly as the page writes it. Change the page, then copy the
// block here again.
//
// A plain script: one global (MidasSidekickTools), a CommonJS export at the end for Node.
var MidasSidekickTools = (function createRecipesTools() {
  'use strict';

  /* copied from index.html: begin */
var RecipesLogic = (function createRecipesLogic() {
  'use strict';

  // Record keys (docs/primitives/recipes/records.md)
  const RECIPE_PREFIX = 'recipe:';
  const GROCERY_PREFIX = 'grocery-add:';
  const TIMER_PREFIX = 'reminder:timer-';
  const RECENT_KEY = 'recent:main';
  const WIDGET_KEY = 'widget:main';
  const WIDGET_VERSION = 1;
  const TRASH_DAYS = 30;
  const DAY_MS = 86400000;
  const MINUTE_MS = 60000;
  // A finished timer stays visible for an hour, then the page removes its record
  const TIMER_KEEP_MS = 3600000;
  const RECENT_LIMIT = 3;
  const NOTES_LIMIT = 120;
  // Agreed with the grocery agent, 2026-11-28 (grocery primitive records.md section 5)
  const GROCERY_UNITS = ['g', 'kg', 'ml', 'l', 'tsp', 'tbsp', 'cup', 'oz', 'lb', 'pack', 'can', 'bunch'];
  const GROCERY_ITEM_LIMIT = 200;
  // Unticked when Add to Groceries opens (RC-GROC-02); salt-and-pepper lines count as staples
  const STAPLES = ['salt', 'pepper', 'black pepper', 'olive oil', 'oil', 'water'];
  const FRACTIONS = { '½': 0.5, '⅓': 1 / 3, '⅔': 2 / 3, '¼': 0.25, '¾': 0.75, '⅛': 0.125, '⅜': 0.375, '⅝': 0.625, '⅞': 0.875, '⅕': 0.2 };
  const FRACTION_CHARS = '½⅓⅔¼¾⅛⅜⅝⅞⅕';
  const NICE_FRACTIONS = [[0.25, '¼'], [1 / 3, '⅓'], [0.5, '½'], [2 / 3, '⅔'], [0.75, '¾']];
  const UNIT_ALIASES = {
    cup: 'cup', cups: 'cup', c: 'cup',
    tablespoon: 'tbsp', tablespoons: 'tbsp', tbsp: 'tbsp', tbs: 'tbsp', tbl: 'tbsp',
    teaspoon: 'tsp', teaspoons: 'tsp', tsp: 'tsp',
    g: 'g', gram: 'g', grams: 'g', kg: 'kg', kilogram: 'kg', kilograms: 'kg',
    ml: 'ml', milliliter: 'ml', milliliters: 'ml', millilitre: 'ml', millilitres: 'ml',
    l: 'l', liter: 'l', liters: 'l', litre: 'l', litres: 'l',
    oz: 'oz', ounce: 'oz', ounces: 'oz', lb: 'lb', lbs: 'lb', pound: 'lb', pounds: 'lb',
    clove: 'clove', cloves: 'clove', can: 'can', cans: 'can', pinch: 'pinch', dash: 'dash',
    bunch: 'bunch', bunches: 'bunch', slice: 'slice', slices: 'slice', stick: 'stick', sticks: 'stick',
    pack: 'pack', packs: 'pack', packet: 'pack', packets: 'pack', sprig: 'sprig', sprigs: 'sprig'
  };
  // Counted things round to the nearest half when scaled ("1.33 eggs" is never shown)
  const COUNT_UNITS = ['', 'clove', 'can', 'slice', 'stick', 'bunch', 'pack', 'sprig'];
  const PLURAL_UNITS = ['cup', 'clove', 'can', 'slice', 'stick', 'pack', 'sprig', 'bunch'];
  const NEVER_SCALE_PATTERN = /\b(to taste|pinch|dash|for serving|for the pan|for greasing|as needed|for dusting|for garnish)\b/i;
  const TRAILING_NOTE_PATTERN = /\s+(to taste|for serving|for the pan|for greasing|for dusting|for garnish|as needed)\b/i;
  const NUMBER_SOURCE = '(\\d+\\s+\\d+\\/\\d+|\\d*\\s*[' + FRACTION_CHARS + ']|\\d+\\/\\d+|\\d+(?:\\.\\d+)?)';
  const LINE_PATTERN = new RegExp('^\\s*' + NUMBER_SOURCE + '(?:\\s*(?:-|–|to)\\s*' + NUMBER_SOURCE + ')?\\s*(.*)$', 'i');
  const STARTS_WITH_NUMBER = new RegExp('^' + NUMBER_SOURCE);
  // "bake 25-30 minutes", "1 hour", "45 sec": the lower end of a range is the timer
  const TIME_PATTERN = /(\d+)(?:\s*(?:-|–|to)\s*\d+)?\s*(minutes?|mins?|hours?|hrs?|seconds?|secs?)\b/gi;
  const INGREDIENT_HEADERS = /^(ingredients?)\s*:?$/i;
  const STEP_HEADERS = /^(method|directions|instructions|steps|preparation)\s*:?$/i;
  const WIDGET_TINT = '#E8553D';

  /* ---------- Small helpers ---------- */

  function copyJson(value) {
    if (value === null || value === undefined) {
      return value;
    }
    return JSON.parse(JSON.stringify(value));
  }

  function normalise(text) {
    const lower = String(text || '').toLowerCase();
    const decomposed = lower.normalize('NFD');
    return decomposed.replace(/[̀-ͯ]/g, '').trim();
  }

  function capitalise(text) {
    const value = String(text || '').trim();
    return value ? value.charAt(0).toUpperCase() + value.slice(1) : value;
  }

  function cleanLines(lines) {
    const kept = [];
    for (const line of Array.isArray(lines) ? lines : []) {
      const text = String(line === null || line === undefined ? '' : line).trim();
      if (text) {
        kept.push(text);
      }
    }
    return kept;
  }

  /* ---------- Ingredient lines (TECH.md 4) ---------- */

  function parseNumber(token) {
    const clean = String(token).trim();
    const mixed = clean.match(/^(\d+)\s+(\d+)\/(\d+)$/);
    if (mixed) {
      return Number(mixed[1]) + Number(mixed[2]) / Number(mixed[3]);
    }
    const unicode = clean.match(/^(\d*)\s*([½⅓⅔¼¾⅛⅜⅝⅞⅕])$/);
    if (unicode) {
      const whole = unicode[1] ? Number(unicode[1]) : 0;
      return whole + FRACTIONS[unicode[2]];
    }
    const fraction = clean.match(/^(\d+)\/(\d+)$/);
    if (fraction) {
      return Number(fraction[1]) / Number(fraction[2]);
    }
    const plain = Number(clean);
    return isNaN(plain) ? null : plain;
  }

  // "2-3 cloves garlic, minced" -> { line, qty: 2, qtyMax: 3, unit: 'clove', name: 'garlic', note: 'minced' }
  function parseIngredient(line) {
    const text = String(line || '').trim();
    const result = { line: text };
    if (NEVER_SCALE_PATTERN.test(text)) {
      result.scale = false;
    }
    let rest = text;
    const numbered = text.match(LINE_PATTERN);
    if (numbered) {
      const qty = parseNumber(numbered[1]);
      if (qty !== null && qty > 0) {
        result.qty = qty;
      }
      if (numbered[2]) {
        const qtyMax = parseNumber(numbered[2]);
        if (qtyMax !== null && qtyMax > (result.qty || 0)) {
          result.qtyMax = qtyMax;
        }
      }
      rest = numbered[3];
      // "1 (14 oz) can tomatoes": the size in brackets is a note, the can is the unit
      const sized = rest.match(/^\(([^)]+)\)\s*(.*)$/);
      if (sized) {
        result.note = sized[1].trim();
        rest = sized[2];
      }
      const withUnit = rest.match(/^([A-Za-z]+)\.?\s+(.*)$/);
      if (withUnit && UNIT_ALIASES[withUnit[1].toLowerCase()]) {
        result.unit = UNIT_ALIASES[withUnit[1].toLowerCase()];
        rest = withUnit[2];
      }
      rest = rest.replace(/^of\s+/i, '');
    } else {
      // "Pinch of salt": the unit comes first, with no number
      const leading = rest.match(/^(pinch|dash)\s+of\s+(.*)$/i);
      if (leading) {
        result.unit = leading[1].toLowerCase();
        rest = leading[2];
      }
    }
    const commaAt = rest.indexOf(',');
    let name = commaAt >= 0 ? rest.slice(0, commaAt) : rest;
    let note = commaAt >= 0 ? rest.slice(commaAt + 1).trim() : '';
    const trailingAt = name.search(TRAILING_NOTE_PATTERN);
    if (trailingAt > 0) {
      const trailing = name.slice(trailingAt).trim();
      note = note ? trailing + ', ' + note : trailing;
      name = name.slice(0, trailingAt);
    }
    name = name.trim();
    if (name) {
      result.name = name;
    }
    if (note) {
      result.note = result.note ? result.note + ', ' + note : note;
    }
    return result;
  }

  function formatNumber(value) {
    const whole = Math.floor(value + 1e-9);
    const part = value - whole;
    if (part < 0.04) {
      return String(whole);
    }
    if (part > 0.96) {
      return String(whole + 1);
    }
    for (const nice of NICE_FRACTIONS) {
      if (Math.abs(part - nice[0]) < 0.04) {
        return (whole ? String(whole) : '') + nice[1];
      }
    }
    return String(Math.round(value * 10) / 10);
  }

  function roundCount(value) {
    const halves = Math.round(value * 2) / 2;
    return halves < 0.5 ? 0.5 : halves;
  }

  function unitLabel(unit, qty) {
    if (!unit) {
      return '';
    }
    const plural = qty > 1 && PLURAL_UNITS.indexOf(unit) !== -1;
    if (!plural) {
      return unit;
    }
    return unit === 'bunch' ? 'bunches' : unit + 's';
  }

  // The amount and the rest of the line at a scale factor. Units stay as written (founder,
  // 2026-11-28: metric and US conversion is a repair on request, blocks/recipe.md RC-REC-03).
  function shownIngredient(ingredient, factor) {
    const restText = ingredient.name ? ingredient.name + (ingredient.note ? ', ' + ingredient.note : '') : ingredient.line;
    if (typeof ingredient.qty !== 'number') {
      if (ingredient.unit === 'pinch' || ingredient.unit === 'dash') {
        return { amount: ingredient.unit, text: restText };
      }
      return { amount: '', text: ingredient.line };
    }
    const useFactor = ingredient.scale === false ? 1 : factor;
    const unit = ingredient.unit || '';
    let qty = ingredient.qty * useFactor;
    let qtyMax = typeof ingredient.qtyMax === 'number' ? ingredient.qtyMax * useFactor : null;
    if (useFactor !== 1 && COUNT_UNITS.indexOf(unit) !== -1) {
      qty = roundCount(qty);
      qtyMax = qtyMax === null ? null : roundCount(qtyMax);
    }
    const range = qtyMax === null ? formatNumber(qty) : formatNumber(qty) + '–' + formatNumber(qtyMax);
    const label = unitLabel(unit, qtyMax === null ? qty : qtyMax);
    return { amount: label ? range + ' ' + label : range, text: restText, qty: qty, qtyMax: qtyMax, unit: unit };
  }

  /* ---------- Step timers (RC-COOK-03) ---------- */

  function minutesFrom(value, unitWord) {
    const word = unitWord.toLowerCase();
    if (word.charAt(0) === 'h') {
      return value * 60;
    }
    if (word.charAt(0) === 's') {
      return Math.max(1, Math.round(value / 60));
    }
    return value;
  }

  // Every time said in a step: [{ minutes, said }]
  function stepTimes(text) {
    const times = [];
    const pattern = new RegExp(TIME_PATTERN.source, 'gi');
    let found = pattern.exec(String(text || ''));
    while (found !== null) {
      const minutes = minutesFrom(Number(found[1]), found[2]);
      if (minutes > 0 && minutes <= 24 * 60) {
        times.push({ minutes: minutes, said: found[0] });
      }
      found = pattern.exec(String(text || ''));
    }
    return times;
  }

  function timerLabel(minutes) {
    if (minutes < 60) {
      return minutes + ' min';
    }
    const hours = Math.floor(minutes / 60);
    const rest = minutes % 60;
    return hours + ' h' + (rest ? ' ' + rest + ' min' : '');
  }

  // The first word of the step, as the alarm's title: "Bake: Banana Bread"
  function timerTitle(recipeTitle, stepText) {
    const firstWord = String(stepText || '').trim().split(/[\s,;.]+/)[0] || 'Timer';
    return capitalise(firstWord.toLowerCase()) + ': ' + recipeTitle;
  }

  // The engine's reminder: record for a step timer (docs/NOTIFICATIONS.md 4.2). An alarm rings
  // through Silent and Focus (reminderType "alarm"; a Time Sensitive notification without AlarmKit).
  function timerRecord(recipeKey, recipe, stepIndex, minutes, nowMs, timeZone) {
    const step = recipe.steps[stepIndex];
    const notes = String(step.text).slice(0, NOTES_LIMIT);
    return {
      at: new Date(nowMs + minutes * MINUTE_MS).toISOString(),
      title: timerTitle(recipe.title, step.text).slice(0, 200),
      notes: notes,
      timeZone: timeZone,
      reminderType: 'alarm',
      recipe: recipeKey,
      step: step.id,
      minutes: minutes,
      createdAt: new Date(nowMs).toISOString()
    };
  }

  function timerKeyFor(recipeKey, stepId) {
    const recipeId = recipeKey.slice(RECIPE_PREFIX.length);
    return TIMER_PREFIX + recipeId + '-' + stepId;
  }

  // Timers done ringing more than an hour ago, and stopped ones, go
  function staleTimerKeys(timerRecords, nowMs) {
    const stale = [];
    for (const record of timerRecords) {
      const atMs = Date.parse(record.value.at);
      if (record.value.done === true || isNaN(atMs) || atMs + TIMER_KEEP_MS < nowMs) {
        stale.push(record.key);
      }
    }
    return stale;
  }

  /* ---------- Recipes ---------- */

  function makeId(nowMs, salt) {
    const random = Math.floor(Math.random() * 1e9).toString(36);
    return nowMs.toString(36) + (salt || '') + random;
  }

  function ingredientsFrom(lines, nowMs) {
    const ingredients = [];
    let section = null;
    let index = 0;
    for (const raw of cleanLines(lines)) {
      // A line ending in ":" ("For the sauce:") heads the lines under it
      if (/:$/.test(raw) && !STARTS_WITH_NUMBER.test(raw)) {
        section = raw.slice(0, -1).trim();
        continue;
      }
      const parsed = parseIngredient(raw);
      parsed.id = 'i' + makeId(nowMs, String(index));
      if (section) {
        parsed.section = section;
      }
      ingredients.push(parsed);
      index += 1;
    }
    return ingredients;
  }

  function stepsFrom(lines, nowMs) {
    const steps = [];
    let index = 0;
    for (const raw of cleanLines(lines)) {
      const text = raw.replace(/^\d+[.)]\s*/, '');
      steps.push({ id: 's' + makeId(nowMs, String(index)), text: text });
      index += 1;
    }
    return steps;
  }

  // A new recipe record from its parts; empty parts are left out (schemas refuse null)
  function newRecipe(parts, nowMs) {
    const nowIso = new Date(nowMs).toISOString();
    const recipe = {
      title: capitalise(parts.title) || 'Untitled',
      ingredients: ingredientsFrom(parts.ingredients, nowMs),
      steps: stepsFrom(parts.steps, nowMs),
      cookedCount: 0,
      createdAt: nowIso,
      updatedAt: nowIso
    };
    if (typeof parts.servings === 'number' && parts.servings >= 1) {
      recipe.servings = Math.round(parts.servings);
    }
    if (parts.notes && String(parts.notes).trim()) {
      recipe.notes = String(parts.notes).trim();
    }
    if (parts.source && parts.source.url) {
      recipe.source = { url: parts.source.url, site: parts.source.site || hostOf(parts.source.url) };
    }
    if (typeof parts.totalMin === 'number' && parts.totalMin > 0) {
      recipe.totalMin = Math.round(parts.totalMin);
    }
    recipe.importedFrom = parts.importedFrom || 'typed';
    return recipe;
  }

  function hostOf(url) {
    const withoutScheme = String(url).replace(/^https?:\/\//, '');
    return withoutScheme.split('/')[0].replace(/^www\./, '');
  }

  // Pasted text: the first line is the title; "Ingredients" and "Method" headers split the rest.
  // Without headers, a short line starting with a number or fraction is an ingredient.
  function splitPastedText(text) {
    const parts = { title: '', ingredients: [], steps: [], servings: null };
    let mode = null;
    for (const raw of String(text || '').split('\n')) {
      const line = raw.trim();
      if (!line) {
        continue;
      }
      if (!parts.title) {
        parts.title = line;
        continue;
      }
      if (INGREDIENT_HEADERS.test(line)) {
        mode = 'ingredients';
        continue;
      }
      if (STEP_HEADERS.test(line)) {
        mode = 'steps';
        continue;
      }
      const servingsLine = line.match(/^(serves|servings|makes)\s*:?\s*(\d+)/i);
      if (servingsLine && parts.servings === null) {
        parts.servings = Number(servingsLine[2]);
        continue;
      }
      const looksLikeIngredient = STARTS_WITH_NUMBER.test(line) && line.length < 70 && !/^\d+[.)]\s/.test(line);
      if (mode === 'ingredients' || (mode === null && looksLikeIngredient)) {
        parts.ingredients.push(line);
      } else {
        parts.steps.push(line);
      }
    }
    return parts;
  }

  function isLive(recipe) {
    return recipe && !recipe.deletedAt;
  }

  // Every recipe not in the Trash, cooked lately first, then newest first (RC-LIB-02)
  function liveRecipes(recipeRecords) {
    const live = [];
    for (const record of recipeRecords) {
      if (isLive(record.value)) {
        live.push(record);
      }
    }
    live.sort(compareCookedLately);
    return live;
  }

  function compareCookedLately(left, right) {
    const leftCooked = Date.parse(left.value.lastCookedAt || '') || 0;
    const rightCooked = Date.parse(right.value.lastCookedAt || '') || 0;
    if (leftCooked !== rightCooked) {
      return rightCooked - leftCooked;
    }
    const leftMade = Date.parse(left.value.createdAt || '') || 0;
    const rightMade = Date.parse(right.value.createdAt || '') || 0;
    return rightMade - leftMade;
  }

  function trashedRecipes(recipeRecords) {
    const trashed = [];
    for (const record of recipeRecords) {
      if (record.value && record.value.deletedAt) {
        trashed.push(record);
      }
    }
    return trashed;
  }

  // In the Trash for more than 30 days: removed when the page opens
  function expiredTrashKeys(recipeRecords, nowMs) {
    const expired = [];
    for (const record of trashedRecipes(recipeRecords)) {
      const deletedMs = Date.parse(record.value.deletedAt);
      if (!isNaN(deletedMs) && deletedMs + TRASH_DAYS * DAY_MS < nowMs) {
        expired.push(record.key);
      }
    }
    return expired;
  }

  // Search over title, site, notes and every ingredient line (RC-LIB-03)
  function matchesSearch(recipe, query) {
    const wanted = normalise(query);
    if (!wanted) {
      return true;
    }
    const haystack = [recipe.title, recipe.source ? recipe.source.site : '', recipe.notes || ''];
    for (const ingredient of recipe.ingredients || []) {
      haystack.push(ingredient.line);
    }
    return normalise(haystack.join(' ')).indexOf(wanted) !== -1;
  }

  function searchRecipes(recipeRecords, query) {
    const found = [];
    for (const record of liveRecipes(recipeRecords)) {
      if (matchesSearch(record.value, query)) {
        found.push(record);
      }
    }
    return found;
  }

  // The one recipe a title names: an exact title first, else the only title containing it
  function recipeNamed(recipeRecords, title) {
    const wanted = normalise(title);
    if (!wanted) {
      return { problem: 'no-title' };
    }
    const containing = [];
    for (const record of recipeRecords) {
      const have = normalise(record.value.title);
      if (have === wanted) {
        return { record: record };
      }
      if (have.indexOf(wanted) !== -1) {
        containing.push(record);
      }
    }
    if (containing.length === 1) {
      return { record: containing[0] };
    }
    return { problem: containing.length === 0 ? 'not-found' : 'ambiguous', matches: containing };
  }

  function sameSource(left, right) {
    return Boolean(left.source && right.source && left.source.url && left.source.url === right.source.url);
  }

  // A saved recipe with the same link or title (RC-ADD-08)
  function duplicateOf(recipeRecords, recipe) {
    for (const record of liveRecipes(recipeRecords)) {
      if (sameSource(record.value, recipe) || normalise(record.value.title) === normalise(recipe.title)) {
        return record;
      }
    }
    return null;
  }

  function scaleFactor(recipe, servingsShown) {
    if (typeof recipe.servings !== 'number' || recipe.servings < 1 || typeof servingsShown !== 'number') {
      return 1;
    }
    return servingsShown / recipe.servings;
  }

  function servingsLabel(recipe, count) {
    if (recipe.yieldText) {
      return count + ' ' + recipe.yieldText;
    }
    return count === 1 ? '1 serving' : count + ' servings';
  }

  function afterCooked(recipe, nowIso) {
    const updated = copyJson(recipe);
    updated.cookedCount = (typeof recipe.cookedCount === 'number' ? recipe.cookedCount : 0) + 1;
    updated.lastCookedAt = nowIso;
    updated.updatedAt = nowIso;
    return updated;
  }

  function afterDelete(recipe, nowIso) {
    const updated = copyJson(recipe);
    updated.deletedAt = nowIso;
    return updated;
  }

  function afterRestore(recipe, nowIso) {
    const updated = copyJson(recipe);
    delete updated.deletedAt;
    updated.updatedAt = nowIso;
    return updated;
  }

  function metaText(recipe) {
    const parts = [];
    if (recipe.source && recipe.source.site) {
      parts.push(recipe.source.site);
    }
    if (typeof recipe.totalMin === 'number') {
      parts.push(timerLabel(recipe.totalMin));
    }
    if (recipe.cookedCount) {
      parts.push(recipe.cookedCount === 1 ? 'Cooked once' : 'Cooked ' + recipe.cookedCount + ' times');
    }
    return parts.join(' · ');
  }

  /* ---------- Add to Groceries (RC-GROC) ---------- */

  function singular(word) {
    return word.replace(/(es|s)$/i, '');
  }

  function isStaple(ingredient) {
    const name = normalise(ingredient.name || ingredient.line);
    const parts = name.split(/\s+and\s+|\s*&\s*/);
    for (const part of parts) {
      let matched = false;
      for (const staple of STAPLES) {
        if (part === staple || singular(part) === singular(staple)) {
          matched = true;
        }
      }
      if (!matched) {
        return false;
      }
    }
    return true;
  }

  // Canned and jarred tomato things are pantry, not produce: checked first
  const AISLES = [
    ['pantry', /\b(crushed tomatoes|diced tomatoes|canned tomatoes|tomato sauce|tomato paste|tinned|canned)\b/i],
    ['produce', /\b(onions?|garlic|lemons?|limes?|tomato(es)?|basil|bananas?|cilantro|parsley|ginger|spinach|potato(es)?|peppers?|cabbage|apples?|carrots?|celery|herbs?|avocados?|lettuce|cucumbers?|mushrooms?|scallions?|shallots?)\b/i],
    ['dairy', /\b(milk|butter|cheese|ricotta|eggs?|cream|yogurt|yoghurt|parmesan|mozzarella|ghee|cheddar|feta)\b/i],
    ['meat', /\b(chicken|beef|pork|sausages?|bacon|fish|salmon|turkey|lamb|shrimp|prawns?|tuna)\b/i],
    ['bakery', /\b(bread|tortillas?|buns?|pita|baguette)\b/i],
    ['frozen', /\bfrozen\b/i],
    ['pantry', /\b(flour|sugar|salt|oil|rice|pasta|spaghetti|noodles|oats|raisins|vanilla|baking|cumin|paprika|oregano|masala|chili|flakes|powder|stock|broth|vinegar|honey|beans|lentils|soy sauce|crushed tomatoes|tomato sauce|tomato paste|nuts?|seeds?)\b/i]
  ];

  function aisleFor(name) {
    for (const aisle of AISLES) {
      if (aisle[1].test(name)) {
        return aisle[0];
      }
    }
    return 'other';
  }

  // One grocery item as agreed: name first, the amount scaled, ranges as their upper bound,
  // the original line kept
  function groceryItem(ingredient, factor) {
    const shown = shownIngredient(ingredient, factor);
    const item = { name: capitalise(ingredient.name || ingredient.line).slice(0, 200) };
    if (typeof shown.qty === 'number') {
      const qty = shown.qtyMax === null || shown.qtyMax === undefined ? shown.qty : shown.qtyMax;
      item.qty = Math.round(qty * 100) / 100;
      if (shown.unit) {
        item.unit = GROCERY_UNITS.indexOf(shown.unit) !== -1 ? shown.unit : shown.unit.slice(0, 20);
      }
    } else if (ingredient.unit === 'pinch' || ingredient.unit === 'dash') {
      item.unit = ingredient.unit;
    }
    if (ingredient.note) {
      item.note = String(ingredient.note).slice(0, 500);
    }
    item.line = ingredient.line;
    item.aisle = aisleFor(ingredient.name || ingredient.line);
    return item;
  }

  // Which ingredients start ticked: all but the staples
  function startingTicks(recipe) {
    const ticks = {};
    for (const ingredient of recipe.ingredients || []) {
      ticks[ingredient.id] = !isStaple(ingredient);
    }
    return ticks;
  }

  // The hand-off record Grocery reads (records.md 2), or null when nothing is ticked
  function groceryAddRecord(recipeKey, recipe, ticks, factor, nowIso) {
    const items = [];
    for (const ingredient of recipe.ingredients || []) {
      if (ticks[ingredient.id] && items.length < GROCERY_ITEM_LIMIT) {
        items.push(groceryItem(ingredient, factor));
      }
    }
    if (items.length === 0) {
      return null;
    }
    return {
      items: items,
      source: { kind: 'recipe', id: recipeKey, title: recipe.title },
      createdAt: nowIso
    };
  }

  // Ticks for a tool call: everything except the names said to skip and the staples
  function ticksSkipping(recipe, skipNames) {
    const ticks = startingTicks(recipe);
    const skips = [];
    for (const name of Array.isArray(skipNames) ? skipNames : []) {
      skips.push(singular(normalise(name)));
    }
    for (const ingredient of recipe.ingredients || []) {
      const have = singular(normalise(ingredient.name || ingredient.line));
      for (const skip of skips) {
        if (skip && (have === skip || have.indexOf(skip) !== -1)) {
          ticks[ingredient.id] = false;
        }
      }
    }
    return ticks;
  }

  /* ---------- Widget (recipe.md 5) ---------- */

  // Up to three recipes cooked lately, for the widget's resting look
  function recentRecord(recipeRecords) {
    const items = [];
    for (const record of liveRecipes(recipeRecords)) {
      if (items.length >= RECENT_LIMIT) {
        break;
      }
      items.push({ title: record.value.title });
    }
    return { items: items };
  }

  // One glance: "how long is left on my timer?", else the recipes cooked lately
  function widgetRecord() {
    const header = function headerFor(symbol, words) {
      return { hstack: [{ symbol: symbol, color: 'accent', size: 13 }, { text: words, style: 'caption', color: 'secondary' }], spacing: 4 };
    };
    const timerLook = function timerLookFor(lines) {
      return {
        vstack: [header('timer', 'Timer'), { timer: '$timers.next.at', style: 'countdown', font: 'number' }, { text: '$timers.next.title', style: 'caption', lines: lines }],
        align: 'leading', spacing: 4, if: '$timers.next'
      };
    };
    const restingLook = function restingLookFor(limit) {
      return {
        vstack: [header('fork.knife', 'Recipes'), { list: '$recent.items', limit: limit, row: { text: '$item.title', style: 'body', lines: 1 }, empty: 'No Recipes' }],
        align: 'leading', spacing: 6, unless: '$timers.next'
      };
    };
    return {
      version: WIDGET_VERSION,
      name: 'Recipes',
      tint: WIDGET_TINT,
      sources: {
        timers: { records: 'reminder:', when: 'today', where: { $type: 'recipes.timer' } },
        recent: { record: RECENT_KEY }
      },
      small: { vstack: [timerLook(2), restingLook(3)], align: 'leading' },
      medium: { vstack: [timerLook(1), restingLook(3)], align: 'leading' }
    };
  }

  function sameWidget(existing, wanted) {
    return Boolean(existing) && existing.version === wanted.version;
  }

  return {
    RECIPE_PREFIX: RECIPE_PREFIX,
    GROCERY_PREFIX: GROCERY_PREFIX,
    TIMER_PREFIX: TIMER_PREFIX,
    RECENT_KEY: RECENT_KEY,
    WIDGET_KEY: WIDGET_KEY,
    STAPLES: STAPLES,
    copyJson: copyJson,
    normalise: normalise,
    parseIngredient: parseIngredient,
    formatNumber: formatNumber,
    shownIngredient: shownIngredient,
    stepTimes: stepTimes,
    timerLabel: timerLabel,
    timerRecord: timerRecord,
    timerKeyFor: timerKeyFor,
    staleTimerKeys: staleTimerKeys,
    makeId: makeId,
    newRecipe: newRecipe,
    ingredientsFrom: ingredientsFrom,
    stepsFrom: stepsFrom,
    splitPastedText: splitPastedText,
    liveRecipes: liveRecipes,
    trashedRecipes: trashedRecipes,
    expiredTrashKeys: expiredTrashKeys,
    searchRecipes: searchRecipes,
    recipeNamed: recipeNamed,
    duplicateOf: duplicateOf,
    scaleFactor: scaleFactor,
    servingsLabel: servingsLabel,
    afterCooked: afterCooked,
    afterDelete: afterDelete,
    afterRestore: afterRestore,
    metaText: metaText,
    isStaple: isStaple,
    aisleFor: aisleFor,
    groceryItem: groceryItem,
    startingTicks: startingTicks,
    groceryAddRecord: groceryAddRecord,
    ticksSkipping: ticksSkipping,
    recentRecord: recentRecord,
    widgetRecord: widgetRecord,
    sameWidget: sameWidget
  };
})();
/* copied from index.html: end */

  const Logic = RecipesLogic;
  const DELETE_MARK = 'delete';

  /* ======================================================================
     The tools. Each handler is (input, records, now) → { ops, result } or { refused, result }:
     input is the tool's arguments as manifest.json "agent" describes them; records are this
     Sidekick's records as [{ key, value }]; now is an ISO instant. ops are whole records to set
     (and, for a stopped timer, a record to delete); nothing is written by a handler. A refusal
     changes nothing.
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

  function setOp(key, value) {
    return { op: 'set', key: key, value: value };
  }

  function deleteOp(key) {
    return { op: DELETE_MARK, key: key };
  }

  function deviceTimeZone() {
    const options = Intl.DateTimeFormat().resolvedOptions();
    return options.timeZone || 'UTC';
  }

  /* ---------- Reading the records ---------- */

  function recordsWithPrefix(records, prefix) {
    const found = [];
    for (const record of records) {
      if (record.key.indexOf(prefix) === 0) {
        found.push(record);
      }
    }
    return found;
  }

  function liveOf(records) {
    return Logic.liveRecipes(recordsWithPrefix(records, Logic.RECIPE_PREFIX));
  }

  function trashOf(records) {
    return Logic.trashedRecipes(recordsWithPrefix(records, Logic.RECIPE_PREFIX));
  }

  // The one recipe the user named, or a refusal saying why not
  function namedRecipe(candidates, title) {
    const found = Logic.recipeNamed(candidates, title);
    if (found.record) {
      return found;
    }
    if (found.problem === 'ambiguous') {
      const titles = [];
      for (const record of found.matches.slice(0, 5)) {
        titles.push(record.value.title);
      }
      return { refusal: refuse('ambiguous', 'Which one: ' + titles.join(', ') + '?') };
    }
    return { refusal: refuse('not-found', 'No recipe called ' + String(title || '').trim()) };
  }

  // The page's servings stepper: never below 1; a recipe without servings is not scaled
  function factorFor(recipe, servings) {
    if (typeof servings !== 'number' || servings < 1) {
      return 1;
    }
    return Logic.scaleFactor(recipe, Math.round(servings));
  }

  function ingredientLines(recipe, factor) {
    const lines = [];
    for (const ingredient of recipe.ingredients || []) {
      const shown = Logic.shownIngredient(ingredient, factor);
      lines.push(shown.amount ? shown.amount + ' ' + shown.text : shown.text);
    }
    return lines;
  }

  function stepLines(recipe) {
    const lines = [];
    const steps = recipe.steps || [];
    for (let index = 0; index < steps.length; index += 1) {
      lines.push((index + 1) + '. ' + steps[index].text);
    }
    return lines;
  }

  function stepAt(recipe, stepNumber) {
    const steps = recipe.steps || [];
    if (typeof stepNumber !== 'number' || stepNumber < 1 || stepNumber > steps.length) {
      return null;
    }
    return Math.floor(stepNumber) - 1;
  }

  /* ---------- Handlers ---------- */

  // The page's Paste Text / Type It and Save (save-draft)
  function addRecipe(input, records, now) {
    const nowMs = Date.parse(now);
    const title = String(input.title || '').trim();
    if (!title) {
      return refuse('no-title', 'Say the recipe’s name');
    }
    const parts = {
      title: title,
      ingredients: input.ingredients,
      steps: input.steps,
      servings: input.servings,
      notes: input.notes,
      importedFrom: 'agent'
    };
    const value = Logic.newRecipe(parts, nowMs);
    const key = Logic.RECIPE_PREFIX + Logic.makeId(nowMs, '');
    const ops = [setOp(key, value)];
    const recipeRecords = recordsWithPrefix(records, Logic.RECIPE_PREFIX).concat([{ key: key, value: value }]);
    ops.push(setOp(Logic.RECENT_KEY, Logic.recentRecord(recipeRecords)));
    return done(ops, 'Saved ' + value.title, { key: key });
  }

  // The page's search box
  function findRecipes(input, records) {
    const found = Logic.searchRecipes(recordsWithPrefix(records, Logic.RECIPE_PREFIX), input.query);
    const titles = [];
    for (const record of found) {
      titles.push(record.value.title);
    }
    if (titles.length === 0) {
      return done([], 'No Matches', { titles: titles });
    }
    return done([], titles.join(', '), { titles: titles });
  }

  // Opening a recipe and the servings stepper
  function showRecipe(input, records) {
    const named = namedRecipe(liveOf(records), input.title);
    if (named.refusal) {
      return named.refusal;
    }
    const recipe = named.record.value;
    const factor = factorFor(recipe, input.servings);
    const ingredients = ingredientLines(recipe, factor);
    const steps = stepLines(recipe);
    const servings = factor === 1 ? recipe.servings : Math.round(input.servings);
    const text = recipe.title + '\n' + ingredients.join('\n') + '\n\n' + steps.join('\n');
    return done([], text, { title: recipe.title, servings: servings === undefined ? null : servings, ingredients: ingredients, steps: steps });
  }

  // The page's Edit → Save; ingredient and step ids are kept by position, as on the page
  function editRecipe(input, records, now) {
    const nowMs = Date.parse(now);
    const named = namedRecipe(liveOf(records), input.title);
    if (named.refusal) {
      return named.refusal;
    }
    const value = Logic.copyJson(named.record.value);
    if (typeof input.newTitle === 'string' && input.newTitle.trim()) {
      value.title = input.newTitle.trim().slice(0, 200);
    }
    if (typeof input.servings === 'number' && input.servings >= 1) {
      value.servings = Math.round(input.servings);
    }
    if (typeof input.notes === 'string') {
      if (input.notes.trim()) {
        value.notes = input.notes.trim();
      } else {
        delete value.notes;
      }
    }
    if (Array.isArray(input.ingredients)) {
      const fresh = Logic.ingredientsFrom(input.ingredients, nowMs);
      for (let index = 0; index < fresh.length; index += 1) {
        const before = (value.ingredients || [])[index];
        if (before && before.id) {
          fresh[index].id = before.id;
        }
      }
      value.ingredients = fresh;
    }
    if (Array.isArray(input.steps)) {
      const fresh = Logic.stepsFrom(input.steps, nowMs);
      for (let index = 0; index < fresh.length; index += 1) {
        const before = (value.steps || [])[index];
        if (before && before.id) {
          fresh[index].id = before.id;
        }
      }
      value.steps = fresh;
    }
    value.updatedAt = new Date(nowMs).toISOString();
    const recipeRecords = replaced(recordsWithPrefix(records, Logic.RECIPE_PREFIX), named.record.key, value);
    return done([setOp(named.record.key, value), setOp(Logic.RECENT_KEY, Logic.recentRecord(recipeRecords))], 'Changed ' + value.title);
  }

  function replaced(recipeRecords, key, value) {
    const updated = [];
    for (const record of recipeRecords) {
      updated.push(record.key === key ? { key: key, value: value } : record);
    }
    return updated;
  }

  function deleteRecipe(input, records, now) {
    const named = namedRecipe(liveOf(records), input.title);
    if (named.refusal) {
      return named.refusal;
    }
    const value = Logic.afterDelete(named.record.value, now);
    const recipeRecords = replaced(recordsWithPrefix(records, Logic.RECIPE_PREFIX), named.record.key, value);
    return done([setOp(named.record.key, value), setOp(Logic.RECENT_KEY, Logic.recentRecord(recipeRecords))], 'Deleted ' + value.title);
  }

  function restoreRecipe(input, records, now) {
    const named = namedRecipe(trashOf(records), input.title);
    if (named.refusal) {
      return named.refusal;
    }
    const value = Logic.afterRestore(named.record.value, now);
    const recipeRecords = replaced(recordsWithPrefix(records, Logic.RECIPE_PREFIX), named.record.key, value);
    return done([setOp(named.record.key, value), setOp(Logic.RECENT_KEY, Logic.recentRecord(recipeRecords))], 'Restored ' + value.title);
  }

  function markCooked(input, records, now) {
    const named = namedRecipe(liveOf(records), input.title);
    if (named.refusal) {
      return named.refusal;
    }
    const value = Logic.afterCooked(named.record.value, now);
    const recipeRecords = replaced(recordsWithPrefix(records, Logic.RECIPE_PREFIX), named.record.key, value);
    return done([setOp(named.record.key, value), setOp(Logic.RECENT_KEY, Logic.recentRecord(recipeRecords))], 'Cooked ' + value.title);
  }

  // The page's Add to Groceries sheet: staples and what the user has are left unticked
  function addToGroceries(input, records, now) {
    const nowMs = Date.parse(now);
    const named = namedRecipe(liveOf(records), input.title);
    if (named.refusal) {
      return named.refusal;
    }
    const recipe = named.record.value;
    const ticks = Logic.ticksSkipping(recipe, input.skip);
    const value = Logic.groceryAddRecord(named.record.key, recipe, ticks, factorFor(recipe, input.servings), new Date(nowMs).toISOString());
    if (value === null) {
      return refuse('nothing-to-add', 'Nothing to add');
    }
    const key = Logic.GROCERY_PREFIX + Logic.makeId(nowMs, '');
    return done([setOp(key, value)], 'Added ' + value.items.length + ' to Groceries', { key: key, count: value.items.length });
  }

  // A step's timer button
  function startTimer(input, records, now) {
    const nowMs = Date.parse(now);
    const named = namedRecipe(liveOf(records), input.title);
    if (named.refusal) {
      return named.refusal;
    }
    const recipe = named.record.value;
    const stepIndex = stepAt(recipe, input.step);
    if (stepIndex === null) {
      return refuse('no-step', recipe.title + ' has ' + (recipe.steps || []).length + ' steps');
    }
    let minutes = typeof input.minutes === 'number' ? Math.round(input.minutes) : null;
    if (minutes === null) {
      const times = Logic.stepTimes(recipe.steps[stepIndex].text);
      minutes = times.length > 0 ? times[0].minutes : null;
    }
    if (minutes === null || minutes < 1 || minutes > 1440) {
      return refuse('no-time', 'How many minutes?');
    }
    const value = Logic.timerRecord(named.record.key, recipe, stepIndex, minutes, nowMs, deviceTimeZone());
    const key = Logic.timerKeyFor(named.record.key, recipe.steps[stepIndex].id);
    return done([setOp(key, value)], 'Started ' + Logic.timerLabel(minutes) + ' timer', { key: key, at: value.at });
  }

  // A running timer's Stop
  function stopTimer(input, records) {
    const named = namedRecipe(liveOf(records), input.title);
    if (named.refusal) {
      return named.refusal;
    }
    const recipe = named.record.value;
    const wanted = [];
    if (input.step === null || input.step === undefined) {
      for (const step of recipe.steps || []) {
        wanted.push(Logic.timerKeyFor(named.record.key, step.id));
      }
    } else {
      const stepIndex = stepAt(recipe, input.step);
      if (stepIndex === null) {
        return refuse('no-step', recipe.title + ' has ' + (recipe.steps || []).length + ' steps');
      }
      wanted.push(Logic.timerKeyFor(named.record.key, recipe.steps[stepIndex].id));
    }
    const ops = [];
    for (const record of recordsWithPrefix(records, Logic.TIMER_PREFIX)) {
      if (wanted.indexOf(record.key) !== -1) {
        ops.push(deleteOp(record.key));
      }
    }
    if (ops.length === 0) {
      return refuse('no-timer', 'No timer running');
    }
    return done(ops, ops.length === 1 ? 'Stopped timer' : 'Stopped ' + ops.length + ' timers');
  }

  /* ---------- What jess is told about this Sidekick's records ---------- */

  function buildContext(records, now) {
    const nowMs = Date.parse(now);
    const titles = [];
    for (const record of liveOf(records)) {
      titles.push(record.value.title);
    }
    const timers = [];
    for (const record of recordsWithPrefix(records, Logic.TIMER_PREFIX)) {
      const atMs = Date.parse(record.value.at);
      if (record.value.done !== true && atMs > nowMs) {
        timers.push({ title: record.value.title, minutesLeft: Math.ceil((atMs - nowMs) / 60000) });
      }
    }
    return { recipes: titles.slice(0, 100), recipeCount: titles.length, runningTimers: timers };
  }

  return {
    context: buildContext,
    handlers: {
      add: addRecipe,
      find: findRecipes,
      show: showRecipe,
      edit: editRecipe,
      delete: deleteRecipe,
      restore: restoreRecipe,
      mark_cooked: markCooked,
      add_to_groceries: addToGroceries,
      start_timer: startTimer,
      stop_timer: stopTimer
    }
  };
})();

if (typeof module !== 'undefined' && module.exports) {
  module.exports = MidasSidekickTools;
}
