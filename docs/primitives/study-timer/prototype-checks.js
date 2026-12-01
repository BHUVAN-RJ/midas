// Prototype checks for docs/mockups/study-timer-2026-11-28.html (22 checks, 2026-11-28).
// Run: PW_CORE=<path to playwright-core> PW_CHROME=<chromium headless shell> node docs/primitives/study-timer/prototype-checks.js
// Screenshots go to $SHOTS (default /tmp). Not wired into scripts/test-all.sh: the repo has no playwright.
// Each check can fail for the reason it exists (record written, alert moved, split sums, guard holds).
const { chromium } = require(process.env.PW_CORE || 'playwright-core');
const pathModule = require('path');
const PAGE = pathModule.resolve(__dirname, '../../mockups/study-timer-2026-11-28.html');
const SHOTS = process.env.SHOTS || '/tmp';
let failures = 0;

function check(name, ok, extra) {
  if (!ok) { failures++; }
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? ' :: ' + extra : ''));
}
function readRecords() { return memory.records; }
function readRunning() { return runningSessions(); }
function startDuplicate() { startTimer(null, 'countdown', 60); }
function makeEndBeforeStart() { draft.end = draft.start - 60000; renderSessionEdit(); }
function closeOpenSheet() { closeSheet(); }

async function main() {
  const browser = await chromium.launch({ executablePath: process.env.PW_CHROME });
  const page = await browser.newPage({ viewport: { width: 1000, height: 960 } });
  const errors = [];
  function collectError(error) { errors.push(error.message); }
  page.on('pageerror', collectError);
  await page.goto('file://' + PAGE);
  await page.evaluate(function clearStore() { localStorage.clear(); });
  await page.reload();
  await page.waitForTimeout(500);
  const records = function getRecords() { return page.evaluate(readRecords); };
  const running = function getRunning() { return page.evaluate(readRunning); };
  await page.screenshot({ path: SHOTS + '/st-1-ready.png' });

  // ST-RUN-01: one tap start writes the session, end alert and card.
  await page.click('[data-act="start"]');
  let live = await running();
  check('start creates one running session', live.length === 1 && !live[0].endedAt && live[0].plannedSec === 3600);
  let rec = await records();
  const id = live[0].id;
  check('end reminder written', rec['reminder:timer-' + id] && rec['reminder:timer-' + id].at === live[0].endsAt);
  check('activity card written', !!rec['activity:' + id]);
  await page.evaluate(startDuplicate);
  live = await running();
  check('double start ignored', live.length === 1);

  // D1-D4: time from timestamps.
  await page.click('[data-jump="30"]');
  await page.waitForTimeout(1200);
  const digits = (await page.textContent('.digits')).trim();
  check('face after +30 min shows ~30 left', /^(30:00|29:5\d)/.test(digits), digits);

  // ST-RUN-02, D16: pause cancels the alert; resume re-books it.
  await page.click('[data-act="pause"]');
  rec = await records();
  check('pause deletes reminder', !rec['reminder:timer-' + id]);
  check('pause sets card pausedAt', !!rec['activity:' + id].pausedAt);
  await page.click('[data-jump="30"]');
  await page.click('[data-act="resume"]');
  rec = await records();
  const session = rec['session:' + id];
  check('resume rewrites reminder at new end', rec['reminder:timer-' + id] && rec['reminder:timer-' + id].at === session.endsAt);
  check('pausedSec ~1800', Math.abs(session.pausedSec - 1800) < 5, session.pausedSec);

  // ST-RUN-06, D18: +5 moves the end.
  const before = Date.parse(session.endsAt);
  await page.click('[data-act="extend"]');
  rec = await records();
  check('+5 moves end', Math.abs(Date.parse(rec['session:' + id].endsAt) - before - 300000) < 2000);

  // ST-RUN-03, ST-EDIT-03: overtime and forgot-to-stop.
  await page.click('[data-jump="360"]');
  await page.waitForTimeout(1200);
  const over = (await page.textContent('.digits')).trim();
  check('overtime shows +', over.startsWith('+'), over);
  check('still going card after 6h overtime', await page.isVisible('.still'));
  await page.click('[data-act="stopAt"]');
  rec = await records();
  check('stopAt ends session with duration', !!rec['session:' + id].endedAt && rec['session:' + id].durationSec > 0, rec['session:' + id].durationSec);
  check('stop clears reminder, card, mirror', !rec['reminder:timer-' + id] && !rec['activity:' + id] && !rec['running:self']);
  await page.click('[data-act="undo"]');
  live = await running();
  check('undo restores running', live.length === 1 && live[0].id === id);
  await page.click('[data-act="stop"]');

  // records.md midnight split.
  await page.click('[data-jump="reset"]');
  await page.click('[data-jump="midnight"]');
  await page.click('[data-act="length"][data-min="0"]');
  await page.click('[data-act="start"]');
  const stopwatch = (await running())[0];
  check('stopwatch has no plannedSec', !stopwatch.plannedSec);
  await page.click('[data-jump="30"]');
  await page.click('[data-act="stop"]');
  rec = await records();
  const parts = [];
  const keys = Object.keys(rec);
  for (let i = 0; i < keys.length; i++) {
    if (keys[i].startsWith('session:') && rec[keys[i]].startedAt >= stopwatch.startedAt) { parts.push(keys[i]); }
  }
  check('midnight split into 2 sessions', parts.length === 2, parts.length);
  let sum = 0;
  for (let i = 0; i < parts.length; i++) { sum += rec[parts[i]].durationSec; }
  check('split durations sum ~30 min', Math.abs(sum - 1800) < 5, sum);
  check('split day keys differ', parts.length === 2 && rec[parts[0]].dayKey !== rec[parts[1]].dayKey);

  // Views render.
  await page.click('[data-jump="reset"]');
  await page.click('[data-act="tab"][data-v="today"]');
  await page.screenshot({ path: SHOTS + '/st-2-today.png' });
  await page.click('[data-act="seg"][data-v="week"]');
  await page.screenshot({ path: SHOTS + '/st-3-week.png' });
  await page.click('[data-act="tab"][data-v="tracks"]');
  await page.screenshot({ path: SHOTS + '/st-4-tracks.png' });

  // ST-EDIT-01, D50: end before start cannot be saved.
  await page.click('[data-act="tab"][data-v="today"]');
  await page.click('[data-act="seg"][data-v="day"]');
  await page.click('.row[data-act="editSession"]');
  await page.waitForTimeout(300);
  await page.evaluate(makeEndBeforeStart);
  check('edit refuses end before start', await page.isDisabled('[data-act="saveSession"]'));
  await page.evaluate(closeOpenSheet);

  // ST-RUN-04: pomodoro focus end offers a break.
  await page.click('[data-preset="pomodoro"]');
  await page.click('[data-act="tab"][data-v="start"]');
  await page.click('[data-act="start"]');
  await page.click('[data-jump="30"]');
  await page.waitForTimeout(1300);
  check('pomodoro focus end offers break', await page.isVisible('[data-act="startBreak"]'));

  // Presets render.
  await page.click('[data-preset="study"]');
  await page.click('[data-act="tab"][data-v="tracks"]');
  await page.screenshot({ path: SHOTS + '/st-5-study-dark.png' });
  await page.click('[data-preset="calm"]');
  await page.click('[data-act="tab"][data-v="start"]');
  await page.click('[data-act="start"]');
  await page.click('[data-jump="1"]');
  await page.waitForTimeout(1200);
  await page.screenshot({ path: SHOTS + '/st-6-calm.png' });
  check('no page errors', errors.length === 0, errors.join(' | '));
  await browser.close();
  process.exit(failures ? 1 : 0);
}
main();
