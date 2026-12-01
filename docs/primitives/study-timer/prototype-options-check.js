// Clicks every option button and every founder pick in docs/mockups/study-timer-2026-11-28.html
// and checks that each click changed settings:self (or the pick) to that button's value.
// Written 2026-11-28 after the lead found esc() left quotes unescaped, so data-val="..." broke for
// every string value and those buttons did nothing. Fails if any button is dead.
// Run: PW_CORE=<playwright-core> PW_CHROME=<chromium headless shell> node docs/primitives/study-timer/prototype-options-check.js
const { chromium } = require(process.env.PW_CORE || 'playwright-core');
const pathModule = require('path');
const PAGE = pathModule.resolve(__dirname, '../../mockups/study-timer-2026-11-28.html');
let failures = 0;
let passes = 0;

function check(name, ok, extra) {
  if (ok) { passes++; return; }
  failures++;
  console.log('FAIL ' + name + (extra !== undefined ? ' :: ' + extra : ''));
}
function listOptionButtons() {
  const buttons = document.querySelectorAll('#panel [data-set]');
  const out = [];
  for (let i = 0; i < buttons.length; i++) { out.push({ field: buttons[i].dataset.set, raw: buttons[i].dataset.val }); }
  return out;
}
function listPickButtons() {
  const buttons = document.querySelectorAll('#panel [data-pick]');
  const out = [];
  for (let i = 0; i < buttons.length; i++) { out.push({ pick: buttons[i].dataset.pick, val: buttons[i].dataset.val }); }
  return out;
}
function readSetting(field) { return state.settings[field]; }
function readSavedSetting(field) { return memory.records['settings:self'][field]; }
function readPick(id) { return memory.picks[id]; }
function readPresetKeys() { return Object.keys(PRESETS); }
function readPreset() { return state.preset; }

async function main() {
  const browser = await chromium.launch({ executablePath: process.env.PW_CHROME });
  const page = await browser.newPage({ viewport: { width: 1000, height: 960 } });
  const errors = [];
  function collectError(error) { errors.push(error.message); }
  page.on('pageerror', collectError);
  await page.goto('file://' + PAGE);
  await page.evaluate(function clearStore() { localStorage.clear(); });
  await page.reload();
  await page.waitForTimeout(400);

  const options = await page.evaluate(listOptionButtons);
  check('panel has option buttons', options.length > 40, options.length);
  for (let i = 0; i < options.length; i++) {
    const option = options[i];
    const expected = option.field === 'accent' ? option.raw : JSON.parse(option.raw);
    const selector = '#panel [data-set="' + option.field + '"][data-val="' + option.raw.replace(/"/g, '\\"') + '"]';
    await page.click(selector);
    const live = await page.evaluate(readSetting, option.field);
    const saved = await page.evaluate(readSavedSetting, option.field);
    check('option ' + option.field + '=' + option.raw, live === expected && saved === expected, JSON.stringify([live, saved]));
  }

  const picks = await page.evaluate(listPickButtons);
  check('panel has pick buttons', picks.length >= 10, picks.length);
  for (let i = 0; i < picks.length; i++) {
    await page.click('#panel [data-pick="' + picks[i].pick + '"][data-val="' + picks[i].val + '"]');
    const chosen = await page.evaluate(readPick, picks[i].pick);
    check('pick ' + picks[i].pick + '=' + picks[i].val, chosen === picks[i].val, chosen);
  }

  const presets = await page.evaluate(readPresetKeys);
  for (let i = 0; i < presets.length; i++) {
    await page.click('#panel [data-preset="' + presets[i] + '"]');
    check('preset ' + presets[i], (await page.evaluate(readPreset)) === presets[i]);
  }

  check('no page errors', errors.length === 0, errors.join(' | '));
  console.log('PASS ' + passes + ' / FAIL ' + failures);
  await browser.close();
  process.exit(failures ? 1 : 0);
}
main();
