// Drives sidekicks/progress/index.html in headless Chromium with an in-memory stand-in for the
// shell's store channel (set/get/update/delete/query/shell, plus the cross-Sidekick read).
const { chromium } = require('/Users/bhuvanrj/Desktop/chrome-extension-testing-mcp/node_modules/playwright-core');
const fs = require('fs');
const path = require('path');

// Run: node docs/primitives/daily-progress/page-check.cjs [read]  (from the repo root; needs playwright-core and a Chromium headless shell, paths below)
const html = fs.readFileSync(path.join(__dirname, '../../../sidekicks/progress/index.html'), 'utf8');
const exe = path.join(process.env.HOME, 'Library/Caches/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-mac-arm64/chrome-headless-shell');
const withRead = process.argv[2] === 'read';
const records = new Map();
const outside = {
  'todo.item': [
    { key: 'reminder:t1', value: { title: 'Pay rent', when: '2026-11-28', done: true, completedAt: '2026-11-28T17:00:00.000Z' }, sidekick: 'todo' },
    { key: 'reminder:t2', value: { title: 'Email Sam', when: '2026-11-27' }, sidekick: 'todo' }
  ],
  'timer.track': [{ key: 'track:phy', value: { title: 'Physics', goalMin: 120, goalPer: 'day' }, sidekick: 'timer' }],
  'timer.session': [{ key: 'session:s1', value: { trackId: 'phy', dayKey: '2026-11-28', durationSec: 3000 }, sidekick: 'timer' }]
};
const errors = [];
const results = [];

function check(name, ok, detail) {
  results.push((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' :: ' + detail));
}

async function storeRoute(route) {
  const request = JSON.parse(route.request().postData() || '{}');
  let reply = { ok: true };
  if (request.op === 'set') {
    records.set(request.key, request.value);
  } else if (request.op === 'get') {
    reply.value = records.has(request.key) ? records.get(request.key) : null;
  } else if (request.op === 'delete') {
    records.delete(request.key);
  } else if (request.op === 'query') {
    const list = [];
    for (const [key, value] of records) {
      if (key.startsWith(request.prefix)) {
        list.push({ key, value });
      }
    }
    list.sort(function byKey(a, b) { return a.key < b.key ? -1 : 1; });
    reply.records = list;
  } else if (request.op === 'shell') {
    reply.requests = ['home-screen.widget'];
  } else if (request.op === 'read' && withRead) {
    reply.records = outside[request.type] || [];
  } else if (request.op === 'focus') {
    reply.focus = null;
  } else {
    reply = { ok: false, error: 'unknown op ' + request.op };
  }
  await route.fulfill({ contentType: 'application/json', body: JSON.stringify(reply) });
}

(async function main() {
  const browser = await chromium.launch({ executablePath: exe });
  const context = await browser.newContext({ viewport: { width: 402, height: 874 }, timezoneId: 'America/Los_Angeles' });
  const page = await context.newPage();
  page.on('pageerror', function onError(error) { errors.push(String(error)); });
  page.on('console', function onConsole(message) { if (message.type() === 'error' || message.type() === 'warning') { errors.push(message.text()); } });
  // Saturday 28 Nov 2026, 10:00 local
  await page.addInitScript({ content: 'Date.now = (function(){ var start = new Date("2026-11-28T18:00:00Z").getTime(); var real = Date.now; var t0 = real(); return function(){ return start + (real() - t0); }; })();' });
  if (withRead) {
    await page.addInitScript({ content: 'window.__withRead = true;' });
  }
  await page.route('https://progress.test/_midas/store', storeRoute);
  async function pageRoute(route) {
    let body = html;
    await route.fulfill({ contentType: 'text/html', body: body });
  }
  await page.route('https://progress.test/', pageRoute);
  await page.goto('https://progress.test/');
  await page.waitForSelector('h1');

  const firstOpenSheet = await page.$('.sheet.show');
  check('first open shows Today, no sheet', !firstOpenSheet, 'sheet shown');
  check('reminder written', records.has('reminder:review') && records.get('reminder:review').listen.field === 'reviewed', JSON.stringify(records.get('reminder:review')));
  check('widget written', records.has('widget:today'), 'no widget');

  async function addGoal(text) {
    await page.fill('#addInput', text);
    await page.press('#addInput', 'Enter');
    await page.waitForTimeout(80);
  }
  await addGoal('Call mum');
  await addGoal('Read 20 pages');
  await addGoal('Physics 2h');
  const titles = await page.$$eval('.row[data-key] .rowtitle', function readTitles(nodes) { return nodes.map(function t(n) { return n.textContent; }); });
  check('three goals added', titles.length === 3, JSON.stringify(titles));
  const capLine = await page.$('.capline');
  check('cap line after 3', Boolean(capLine), 'no cap line');
  await page.click('[data-action="add-anyway"]');
  await addGoal('Walk');
  const count = await page.$$eval('.row[data-key]', function n(nodes) { return nodes.length; });
  check('Add Anyway adds a 4th', count === 4, String(count));

  await page.click('.row[data-key] [data-action="tick"]');
  await page.waitForTimeout(80);
  let day = records.get('day:2026-11-28');
  check('tick writes day summary', day && day.done === (withRead ? 2 : 1) && day.met === 1, JSON.stringify(day));
  await page.click('.row[data-key] >> nth=1 >> [data-action="log-plus"]');
  await page.waitForTimeout(80);
  const readGoal = [...records.entries()].find(function isRead(e) { return e[1].title === 'Read 20 pages'; });
  check('log adds 1 page', readGoal && readGoal[1].value === 1, JSON.stringify(readGoal));

  if (withRead) {
    const todoRows = await page.$$eval('.row.outside .rowtitle', function t(nodes) { return nodes.map(function x(n) { return n.textContent; }); });
    check('to-dos shown read only', todoRows.length === 2 && todoRows.indexOf('Pay rent') >= 0, JSON.stringify(todoRows));
    const timerText = await page.textContent('.dayhead');
    check('timer minutes line', timerText.indexOf('50m on Timer') >= 0, timerText);
    day = records.get('day:2026-11-28');
    check('to-dos counted in day', day && day.of === 6 && day.done === 2, JSON.stringify(day));
  } else {
    const chips = await page.$('.tchip');
    check('no timer chips without read', !chips, 'chip shown');
  }

  // Long press menu: Delete then Undo
  const lastRow = page.locator('.row[data-key]').last();
  const box = await lastRow.boundingBox();
  await page.mouse.move(box.x + 200, box.y + 20);
  await page.mouse.down();
  await page.waitForTimeout(560);
  await page.mouse.up();
  await page.waitForTimeout(60);
  const menuShown = await page.$('.menu [data-action="delete-goal"]');
  check('long press opens goal menu', Boolean(menuShown), 'no menu');
  if (menuShown) {
    await page.click('.menu [data-action="delete-goal"]');
    await page.waitForTimeout(60);
    const afterDelete = await page.$$eval('.row[data-key]', function n(nodes) { return nodes.length; });
    check('delete removes row', afterDelete === 3, String(afterDelete));
    await page.click('#toastUndo');
    await page.waitForTimeout(60);
    const afterUndo = await page.$$eval('.row[data-key]', function n(nodes) { return nodes.length; });
    check('undo brings it back', afterUndo === 4, String(afterUndo));
  }

  // Help menu and How
  await page.click('[data-action="toggle-help"]');
  const addWidget = await page.$('[data-action="add-home-screen"]');
  check('Add Widget in ? menu', Boolean(addWidget), 'missing');
  await page.click('[data-action="show-how"]');
  await page.waitForTimeout(350);
  const howShown = await page.$('.sheet.show .how');
  check('How sheet opens', Boolean(howShown), 'no sheet');
  await page.click('#backdrop', { position: { x: 20, y: 20 } });
  await page.waitForTimeout(350);

  // Make It Yours: every option clicked for real
  await page.click('[data-action="open-menu"]');
  await page.click('[data-action="make-it-yours"]');
  await page.waitForTimeout(350);
  const optionCount = await page.$$eval('[data-action="set-option"]', function n(nodes) { return nodes.length; });
  let deadOptions = 0;
  for (let index = 0; index < optionCount; index++) {
    const option = page.locator('[data-action="set-option"]').nth(index);
    await option.click();
    await page.waitForTimeout(30);
    const isOn = await page.locator('[data-action="set-option"]').nth(index).getAttribute('class');
    if (isOn.indexOf('on') < 0) {
      deadOptions += 1;
      errors.push('dead option ' + index);
    }
  }
  check('every option click turns it on (' + optionCount + ')', deadOptions === 0, deadOptions + ' dead');
  const reminderAfter = records.get('reminder:review');
  check('reminder follows the settings', !reminderAfter || reminderAfter.at, JSON.stringify(reminderAfter));
  // Back to the basic preset for the rest
  for (const [index, valueIndex] of [[0, 1], [1, 0], [2, 0], [3, 0], [4, 0], [5, 0], [6, 0], [7, 2], [8, 0], [9, 0], [10, 0], [11, 0], [12, 0]]) {
    await page.click('[data-action="set-option"][data-pick="' + index + '"][data-value="' + valueIndex + '"]');
    await page.waitForTimeout(20);
  }
  await page.click('[data-action="toggle-rest-day"][data-weekday="0"]');
  await page.waitForTimeout(30);
  const settingsRecord = records.get('settings:self');
  check('rest day saved', settingsRecord && Array.isArray(settingsRecord.restDays) && settingsRecord.restDays[0] === 0, JSON.stringify(settingsRecord));
  await page.click('#backdrop', { position: { x: 20, y: 20 } });
  await page.waitForTimeout(350);

  // Review: open from the code path (the chip shows after 17:00), pick a face, Done
  await page.evaluate('document.querySelector("[data-action=open-menu]") && 0');
  await page.evaluate(function openReviewNow() { var b = document.createElement('button'); b.setAttribute('data-action', 'open-review'); document.body.appendChild(b); b.click(); b.remove(); });
  await page.waitForTimeout(350);
  await page.click('[data-action="pick-mood"] >> nth=3');
  await page.click('[data-action="tomorrow-toggle"] >> nth=0');
  await page.fill('#reviewNote', 'Good day');
  await page.click('[data-action="save-review"]');
  await page.waitForTimeout(120);
  day = records.get('day:2026-11-28');
  check('review saved', day && day.reviewed === 1 && day.mood === '🙂' && day.note === 'Good day', JSON.stringify(day));
  const tomorrowGoals = [...records.values()].filter(function isTomorrow(v) { return v.day === '2026-11-29'; });
  check('Tomorrow pick carried tonight', tomorrowGoals.length === 1, JSON.stringify(tomorrowGoals));

  // Week tab
  await page.click('#tabWeek');
  await page.waitForTimeout(60);
  const rings = await page.$$eval('.wd', function n(nodes) { return nodes.length; });
  check('week shows 7 rings', rings === 7, String(rings));
  const weekText = await page.textContent('#main');
  check('no emoji in week', !/[😣😕😐🙂😄]/u.test(weekText), weekText.slice(0, 200));
  await page.click('[data-action="month-prev"]');
  await page.click('[data-action="open-day"] >> nth=5');
  await page.waitForTimeout(350);
  const daySheet = await page.textContent('.sheet');
  check('day sheet opens', daySheet.indexOf('Done') >= 0, daySheet);
  await page.screenshot({ path: require('os').tmpdir() + '/shot-week.png' });
  await page.click('#backdrop', { position: { x: 20, y: 20 } });
  await page.click('#tabToday');
  await page.waitForTimeout(100);
  await page.screenshot({ path: require('os').tmpdir() + '/shot-today' + (withRead ? '-read' : '') + '.png' });

  // Titles are text, never run
  if (await page.$('[data-action="add-anyway"]')) {
    await page.click('[data-action="add-anyway"]');
  }
  await addGoal('<img src=x onerror=alert(1)>');
  const injected = await page.$('.rowtitle img');
  check('title escaped', !injected, 'img rendered');

  await browser.close();
  console.log(results.join('\n'));
  console.log('errors', JSON.stringify(errors));
})();
