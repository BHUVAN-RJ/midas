// Runs the prototype's script in node with a minimal DOM stub and checks the record logic.
const fs = require('fs');
const vm = require('vm');
const html = fs.readFileSync(process.argv[2], 'utf8');
const script = html.split('<script>')[1].split('</script>')[0];
function makeEl() {
  return { innerHTML: '', textContent: '', value: '', hidden: false, style: { setProperty() {} }, dataset: {},
    classList: { add() {}, remove() {}, toggle() {} }, addEventListener() {}, focus() {}, scrollIntoView() {},
    querySelector() { return makeEl(); }, getBoundingClientRect() { return { left: 0 }; }, offsetWidth: 1 };
}
const els = {};
const mem = {};
const ctx = {
  document: { getElementById(id) { return els[id] || (els[id] = makeEl()); }, createElement() {
    const el = makeEl(); Object.defineProperty(el, 'innerHTML', { get() { return this.textContent.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;'); } }); return el; } },
  localStorage: { getItem(k) { return mem[k] || null; }, setItem(k, v) { mem[k] = v; } },
  window: { matchMedia() { return { matches: false, addEventListener() {} }; }, addEventListener() {} },
  setTimeout, clearTimeout, console, Date, Math, JSON, Object, Number, String, prompt() { return null; }
};
vm.createContext(ctx);
vm.runInContext(script + '\n;globalThis.T={parseEntry,addItem,allItems,removeRecipe,sendFromRecipes,formatAmount,toggleDone,deleteItem,onUndo,moveAisle,guessAisle,resetData,db,clearCart,makeAddUndo,esc,rowHtml};', ctx);
const T = ctx.T;
let fails = 0;
function check(name, cond) { console.log((cond ? 'PASS ' : 'FAIL ') + name); if (!cond) fails++; }
function byName(n) { return T.allItems().find(function findName(i) { return i.name === n; }); }
const p = T.parseEntry;
check('2 milk', JSON.stringify(p('2 milk')) === JSON.stringify({ name: 'Milk', qty: 2 }));
check('200g flour', JSON.stringify(p('200g flour')) === JSON.stringify({ name: 'Flour', qty: 200, unit: 'g' }));
check('milk x2', p('milk x2').qty === 2 && p('milk x2').name === 'Milk');
check('2% milk is a name', p('2% milk').qty === undefined);
check('7up is a name', p('7up').qty === undefined && p('7up').name === '7up');
check('2 cans tomatoes', p('2 cans tomatoes').unit === 'can' && p('2 cans tomatoes').name === 'Tomatoes');
check('1/2 lemon', p('1/2 lemon').qty === 0.5);
check('eggs 12', p('eggs 12').qty === 12);
T.resetData();
T.addItem({ name: 'Eggs', qty: 2 }, null, 'main');
T.addItem({ name: 'eggs', qty: 3 }, null, 'main');
check('eggs merge to 5', byName('Eggs').qty === 5 && T.allItems().filter(function f(i){return /egg/i.test(i.name);}).length === 1);
T.addItem({ name: 'Flour', qty: 500, unit: 'g' }, null, 'main');
T.addItem({ name: 'Flour', qty: 1, unit: 'kg' }, null, 'main');
check('flour 1.5 kg', byName('Flour').qty === 1.5 && byName('Flour').unit === 'kg');
T.addItem({ name: 'Onion', qty: 2 }, null, 'main');
T.addItem({ name: 'Onion', qty: 200, unit: 'g' }, null, 'main');
check('onion 2 + 200 g', T.formatAmount(byName('Onion')) === '2 + 200 g');
// Recipe hand-off: Milk seeded 2 (count) + 300 ml from pancakes.
T.sendFromRecipes('pancakes');
const milk = byName('Milk');
check('milk 2 + 300 ml after pancakes', T.formatAmount(milk) === '2 + 300 ml' && milk.from.length === 1);
const takenCount = Object.keys(T.db).filter(function f(k){return k.startsWith('taken:');}).length;
check('taken written once', takenCount === 1);
const before = T.allItems().length;
vm.runInContext('takeHandoffs()', ctx);
check('no double take', T.allItems().length === before);
check('lemon from recipe only', byName('Lemon') && !byName('Lemon').mine && byName('Lemon').note === 'zest only');
T.removeRecipe('recipe:7f3a');
check('lemon removed with recipe', !byName('Lemon'));
check('milk back to 2', T.formatAmount(byName('Milk')) === '2' && !byName('Milk').from);
check('eggs keep mine amount', byName('Eggs').qty === 5);
// Tick, undo
const eggKey = byName('Eggs').key;
T.toggleDone(eggKey);
check('ticked done + doneAt', byName('Eggs').done === true && !!byName('Eggs').doneAt);
T.addItem({ name: 'eggs', qty: 1 }, null, 'main');
check('cart match revived with new amount', byName('Eggs').done === false && byName('Eggs').qty === 1);
T.deleteItem(eggKey);
check('deleted', !byName('Eggs'));
T.onUndo();
check('undo delete restores same id', byName('Eggs') && byName('Eggs').key === eggKey);
// Learned aisle
T.addItem({ name: 'Wood glue' }, null, 'main');
check('wood glue -> other', byName('Wood glue').aisle === 'other');
T.moveAisle(byName('Wood glue').key, 'household');
T.deleteItem(byName('Wood glue').key);
T.addItem(T.parseEntry('wood glue'), null, 'main');
check('wood glue learned household', byName('Wood glue').aisle === 'household');
// Add undo restores merged amount
const undo = T.makeAddUndo();
T.addItem({ name: 'Bananas', qty: 4 }, null, 'main');
undo();
check('add undo restores merged qty', byName('Bananas').qty === 6);
T.addItem(T.parseEntry('2 cans chopped tomatoes'), null, 'main');
check('cans go to pantry', byName('Chopped tomatoes').aisle === 'pantry');
check('attribute quotes escaped', T.esc(JSON.stringify('dark')) === '&quot;dark&quot;');
// Escaping
check('name escaped', T.rowHtml({ key: 'item:x', name: '<img src=x onerror=1>' }).indexOf('<img') < 0);
// Every pick option renders without error; every sheet opens.
let renderErr = null;
try {
  vm.runInContext(`
    for (const pick of PICKS) { for (const option of pick.options) { writeSetting(pick.field, option[0]); } }
    writeSetting('preset', 'basic');
    sendFromRecipes('lasagna');
    const anyKey = allItems()[0].key;
    openItemCard(anyKey); cardStep(1); cardStep(-1); openLongPress(anyKey); openMoveSheet(anyKey);
    openAislesSheet(); moveAisleOrder(0, 1); openMenu(); writeSetting('lists', 'several'); openListSwitcher();
    partnerAdds(); partnerTicks(); pretendHoursPassed(2); renderWidgets(); updateAddUi();
  `, ctx);
} catch (error) { renderErr = error; console.log(error); }
check('all picks and sheets run', renderErr === null);
console.log(fails ? fails + ' FAILED' : 'ALL PASS');
process.exit(fails ? 1 : 0);
