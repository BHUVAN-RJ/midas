// Split tools: every action a person can take in this Sidekick, as functions jess (and later any
// outside agent) can call (jess router, founder 2026-10-21; "I want Jess to also be able to add
// and control stuff", founder 2026-11-28). manifest.json "agent" describes each tool; this file
// does the work. The shell runs it in JavaScriptCore and writes the ops it returns; nothing here
// touches the store.
//
// The block between "copied from index.html" markers is the page's own code, character for
// character: the deploy gate refuses this file when it no longer appears in index.html, so an
// expense added by voice is written exactly as the page writes it. Change the page, then copy the
// block here again.
//
// A plain script: one global (MidasSidekickTools), a CommonJS export at the end for Node.
var MidasSidekickTools = (function createSplitTools() {
  'use strict';

  /* copied from index.html: begin */
var SplitLogic = (function createSplitLogic() {
  'use strict';

  /* ---------- Keys (docs/primitives/split-bills/records.md) ---------- */

  // Shared records live inside a space: "~<spaceId>/<key>" (docs/SHARING.md section 2)
  var SPACE_KEY_PATTERN = /^~(sp_[A-Za-z0-9]{12,32})\/(.+)$/;
  var SPACE_INFO = 'space:info';
  var PERSON_PREFIX = 'person:';
  var EXPENSE_PREFIX = 'expense:';
  var PAYMENT_PREFIX = 'payment:';
  var CONFIRM_PREFIX = 'confirm:';
  // The shell's own record of who I am in a space: "space:<spaceId>" { me, role, name, guest? }
  var MEMBERSHIP_PREFIX = 'space:';
  var SETTINGS_KEY = 'settings:self';
  var SUMMARY_KEY = 'split:summary';
  var UNDO_KEY = 'undo:last';
  // Things jess asked for that need the page on screen (Messages, leaving): done on next open
  var PENDING_PREFIX = 'pending:';
  var WIDGET_KEY = 'widget:balance';
  var WIDGET_VERSION = 1;
  var TITLE_MAX = 80;
  var NAME_MAX = 60;
  var MAX_CENTS = 100000000;
  var ID_CHARACTERS = 'abcdefghijklmnopqrstuvwxyz0123456789';

  // Make It Yours (settings:self), basic first
  var CHOICES = {
    theme: ['auto', 'light', 'dark'],
    textSize: ['m', 's', 'l', 'xl'],
    payApp: ['venmo', 'cashapp', 'paypal'],
    cents: [true, false]
  };

  var HOW_LABELS = { venmo: 'Venmo', cashapp: 'Cash App', paypal: 'PayPal', other: 'Another way' };

  // Face colours, picked by name so a person has the same face in every tab
  var FACE_COLOURS = ['#FFBF00', '#9CAF88', '#FF8A65', '#C9F24D', '#7FB7E8', '#F2A7C3', '#B9A3E3', '#F5D06F'];

  var NUMBER_WORDS = { two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
  // Words of the one line that are never a title or a name
  var FILLER_WORDS = ['with', 'and', 'for', 'split', 'paid', 'pay', '&', 'me', 'i', 'on', 'the', 'a', 'an', 'ways', 'way', 'between', 'us', 'of', 'to', 'in'];

  /* ---------- Small helpers ---------- */

  function isPlainObject(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
  }

  function copyJson(value) {
    return JSON.parse(JSON.stringify(value));
  }

  function setOp(key, value) {
    return { op: 'set', key: key, value: value };
  }

  function deleteOp(key) {
    return { op: 'delete', key: key };
  }

  function recordValue(records, key) {
    for (var index = 0; index < records.length; index += 1) {
      if (records[index].key === key) {
        return records[index].value;
      }
    }
    return null;
  }

  function recordsWithPrefix(records, prefix) {
    var found = [];
    for (var index = 0; index < records.length; index += 1) {
      if (records[index].key.indexOf(prefix) === 0) {
        found.push(records[index]);
      }
    }
    return found;
  }

  function sharedKey(spaceId, innerKey) {
    return '~' + spaceId + '/' + innerKey;
  }

  // { spaceId, innerKey } for a shared key, else null
  function spaceKeyParts(key) {
    var match = SPACE_KEY_PATTERN.exec(key);
    if (match === null) {
      return null;
    }
    return { spaceId: match[1], innerKey: match[2] };
  }

  function randomText(length, random) {
    var text = '';
    for (var index = 0; index < length; index += 1) {
      text += ID_CHARACTERS.charAt(Math.floor(random() * ID_CHARACTERS.length));
    }
    return text;
  }

  // Ids for new records. random is Math.random on the page; tests pass a seeded one.
  function idMaker(random) {
    function makeId(kind) {
      if (kind === 'space') {
        return 'sp_' + randomText(16, random);
      }
      if (kind === 'person') {
        return 'p' + randomText(9, random);
      }
      return randomText(12, random);
    }
    return makeId;
  }

  function capitalise(text) {
    var trimmed = String(text || '').trim();
    if (!trimmed) {
      return '';
    }
    return trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
  }

  // Words said about a tab or an expense that never name it ("the Tahoe trip", "the dinner")
  var TAB_FILLER = /\b(the|trip|tab|one)\b/g;
  var EXPENSE_FILLER = /\b(the|a|an|my|that|last)\b/g;

  // Lower case, the filler words gone, single spaces
  function withoutWords(text, fillerPattern) {
    var lower = String(text || '').toLowerCase();
    var withoutFiller = lower.replace(fillerPattern, ' ');
    return cleanText(withoutFiller, 200);
  }

  function cleanText(text, limit) {
    var collapsed = String(text || '').replace(/\s+/g, ' ');
    var trimmed = collapsed.trim();
    return trimmed.slice(0, limit);
  }

  function comparable(text) {
    var trimmed = String(text).trim();
    return trimmed.toLowerCase();
  }

  function sameName(first, second) {
    return comparable(first) === comparable(second);
  }

  function localDate(nowIso) {
    var date = new Date(nowIso);
    var month = String(date.getMonth() + 1);
    var day = String(date.getDate());
    return date.getFullYear() + '-' + (month.length < 2 ? '0' + month : month) + '-' + (day.length < 2 ? '0' + day : day);
  }

  // Dollars as said ("18.50") to whole cents; null when not a usable amount
  function centsFrom(dollars) {
    if (typeof dollars !== 'number' || !isFinite(dollars) || dollars <= 0) {
      return null;
    }
    var cents = Math.round(dollars * 100);
    if (cents <= 0 || cents > MAX_CENTS) {
      return null;
    }
    return cents;
  }

  function formatMoney(cents, settings) {
    var absolute = Math.abs(Math.round(cents));
    var dollars = Math.floor(absolute / 100);
    var rest = absolute % 100;
    var whole = '$' + dollars.toLocaleString('en-US');
    var showCents = !settings || settings.cents !== false || rest !== 0;
    if (!showCents) {
      return whole;
    }
    return whole + '.' + (rest < 10 ? '0' + rest : String(rest));
  }

  function faceColour(name) {
    var text = String(name || '').toLowerCase();
    var hash = 7;
    for (var index = 0; index < text.length; index += 1) {
      hash = (hash * 31 + text.charCodeAt(index)) % 1000003;
    }
    return FACE_COLOURS[hash % FACE_COLOURS.length];
  }

  /* ---------- Settings ---------- */

  function settingsFrom(value) {
    var saved = isPlainObject(value) ? value : {};
    var settings = {
      theme: 'auto',
      textSize: 'm',
      payApp: 'venmo',
      cents: true,
      name: ''
    };
    var fields = Object.keys(CHOICES);
    for (var index = 0; index < fields.length; index += 1) {
      var field = fields[index];
      if (CHOICES[field].indexOf(saved[field]) !== -1) {
        settings[field] = saved[field];
      }
    }
    if (typeof saved.name === 'string') {
      settings.name = cleanText(saved.name, NAME_MAX);
    }
    return settings;
  }

  function settingsRecord(settings) {
    var record = { theme: settings.theme, textSize: settings.textSize, payApp: settings.payApp, cents: settings.cents };
    if (settings.name) {
      record.name = settings.name;
    }
    return record;
  }

  function isChoice(field, value) {
    if (field === 'name') {
      return typeof value === 'string' && cleanText(value, NAME_MAX).length > 0;
    }
    return Object.prototype.hasOwnProperty.call(CHOICES, field) && CHOICES[field].indexOf(value) !== -1;
  }

  function settingsAfterChange(settings, field, value) {
    var next = copyJson(settings);
    next[field] = field === 'name' ? capitalise(cleanText(value, NAME_MAX)) : value;
    return next;
  }

  /* ---------- Spaces (tabs) and people ---------- */

  function spaceIdsOf(records) {
    var ids = [];
    for (var index = 0; index < records.length; index += 1) {
      var parts = spaceKeyParts(records[index].key);
      if (parts !== null && parts.innerKey === SPACE_INFO && ids.indexOf(parts.spaceId) === -1) {
        ids.push(parts.spaceId);
      }
    }
    return ids;
  }

  function membershipOf(records, spaceId) {
    var value = recordValue(records, MEMBERSHIP_PREFIX + spaceId);
    return isPlainObject(value) ? value : null;
  }

  // My person id in a space: the shell's record; before the first sync of a tab I made, its owner
  function meIn(records, spaceId) {
    var membership = membershipOf(records, spaceId);
    if (membership !== null && typeof membership.me === 'string') {
      return membership.me;
    }
    var info = recordValue(records, sharedKey(spaceId, SPACE_INFO));
    if (membership === null && isPlainObject(info) && typeof info.owner === 'string') {
      return info.owner;
    }
    return null;
  }

  function isOwnerIn(records, spaceId) {
    var info = recordValue(records, sharedKey(spaceId, SPACE_INFO));
    var me = meIn(records, spaceId);
    return me !== null && isPlainObject(info) && info.owner === me;
  }

  function personIsGone(value) {
    return !isPlainObject(value) || typeof value.leftAt === 'string' || typeof value.removedAt === 'string';
  }

  // Everyone still in a space: me first, then in the order they were added
  function peopleIn(records, spaceId) {
    var me = meIn(records, spaceId);
    var prefix = sharedKey(spaceId, PERSON_PREFIX);
    var people = [];
    var found = recordsWithPrefix(records, prefix);
    for (var index = 0; index < found.length; index += 1) {
      var value = found[index].value;
      if (personIsGone(value)) {
        continue;
      }
      var id = found[index].key.slice(prefix.length);
      var person = { id: id, name: String(value.name), me: id === me, joined: typeof value.joinedAt === 'string', via: value.via || null };
      if (person.me) {
        people.unshift(person);
      } else {
        people.push(person);
      }
    }
    return people;
  }

  function personById(records, spaceId, personId) {
    var people = peopleIn(records, spaceId);
    for (var index = 0; index < people.length; index += 1) {
      if (people[index].id === personId) {
        return people[index];
      }
    }
    return null;
  }

  function personNamed(records, spaceId, name) {
    var people = peopleIn(records, spaceId);
    for (var index = 0; index < people.length; index += 1) {
      if (!people[index].me && sameName(people[index].name, name)) {
        return people[index];
      }
    }
    return null;
  }

  function nameOf(records, spaceId, personId) {
    var value = recordValue(records, sharedKey(spaceId, PERSON_PREFIX + personId));
    return isPlainObject(value) && typeof value.name === 'string' ? value.name : 'Someone';
  }

  // The tabs I am in (my person still there)
  function myTabs(records) {
    var tabs = [];
    var ids = spaceIdsOf(records);
    for (var index = 0; index < ids.length; index += 1) {
      var me = meIn(records, ids[index]);
      if (me === null) {
        continue;
      }
      var mine = recordValue(records, sharedKey(ids[index], PERSON_PREFIX + me));
      if (mine !== null && personIsGone(mine)) {
        continue;
      }
      tabs.push(ids[index]);
    }
    return tabs;
  }

  function othersIn(records, spaceId) {
    var others = [];
    var people = peopleIn(records, spaceId);
    for (var index = 0; index < people.length; index += 1) {
      if (!people[index].me) {
        others.push(people[index]);
      }
    }
    return others;
  }

  // On screen a tab is its name, else its people ("Aman, Priya"); never "group"
  function tabTitle(records, spaceId) {
    var info = recordValue(records, sharedKey(spaceId, SPACE_INFO));
    if (isPlainObject(info) && typeof info.name === 'string' && info.name.trim()) {
      return info.name;
    }
    var names = [];
    var others = othersIn(records, spaceId);
    for (var index = 0; index < others.length; index += 1) {
      names.push(others[index].name);
    }
    return names.length ? names.join(', ') : 'Just You';
  }

  // Every name I share a tab with, once each (for the line's chips and jess)
  function knownNames(records) {
    var names = [];
    var tabs = myTabs(records);
    for (var tabIndex = 0; tabIndex < tabs.length; tabIndex += 1) {
      var others = othersIn(records, tabs[tabIndex]);
      for (var index = 0; index < others.length; index += 1) {
        var already = false;
        for (var nameIndex = 0; nameIndex < names.length; nameIndex += 1) {
          if (sameName(names[nameIndex], others[index].name)) {
            already = true;
          }
        }
        if (!already) {
          names.push(others[index].name);
        }
      }
    }
    return names;
  }

  // My own name: Make It Yours, else what I am called in any tab
  function myName(records, settings) {
    if (settings && settings.name) {
      return settings.name;
    }
    var tabs = myTabs(records);
    for (var index = 0; index < tabs.length; index += 1) {
      var me = personById(records, tabs[index], meIn(records, tabs[index]));
      if (me !== null && me.name) {
        return me.name;
      }
    }
    return '';
  }

  // Fluid tabs: the tab whose other people are exactly these names (same people = same tab)
  function tabForNames(records, names) {
    var tabs = myTabs(records);
    for (var index = 0; index < tabs.length; index += 1) {
      var others = othersIn(records, tabs[index]);
      if (others.length !== names.length) {
        continue;
      }
      var allFound = true;
      for (var nameIndex = 0; nameIndex < names.length; nameIndex += 1) {
        if (personNamed(records, tabs[index], names[nameIndex]) === null) {
          allFound = false;
        }
      }
      if (allFound) {
        return tabs[index];
      }
    }
    return null;
  }

  // A tab as said: its name ("the Tahoe trip"), or its people ("Aman and Priya")
  function tabByWords(records, words) {
    var said = withoutWords(words, TAB_FILLER);
    if (!said) {
      return null;
    }
    var tabs = myTabs(records);
    var fits = [];
    for (var index = 0; index < tabs.length; index += 1) {
      var info = recordValue(records, sharedKey(tabs[index], SPACE_INFO));
      var name = isPlainObject(info) && typeof info.name === 'string' ? info.name : '';
      var cleanedName = withoutWords(name, TAB_FILLER);
      if (cleanedName && (cleanedName === said || cleanedName.indexOf(said) !== -1 || said.indexOf(cleanedName) !== -1)) {
        fits.push(tabs[index]);
      }
    }
    if (fits.length === 1) {
      return fits[0];
    }
    var saidNames = said.split(/\s*(?:,|\band\b|&)\s*/);
    var cleanNames = [];
    for (var nameIndex = 0; nameIndex < saidNames.length; nameIndex += 1) {
      if (saidNames[nameIndex].trim()) {
        cleanNames.push(saidNames[nameIndex].trim());
      }
    }
    return tabForNames(records, cleanNames);
  }

  function liveRecordsIn(records, spaceId, prefix) {
    var found = recordsWithPrefix(records, sharedKey(spaceId, prefix));
    var live = [];
    for (var index = 0; index < found.length; index += 1) {
      var value = found[index].value;
      if (isPlainObject(value) && typeof value.deletedAt !== 'string') {
        live.push({ key: found[index].key, id: found[index].key.slice(sharedKey(spaceId, prefix).length), value: value });
      }
    }
    return live;
  }

  function expensesIn(records, spaceId) {
    return liveRecordsIn(records, spaceId, EXPENSE_PREFIX);
  }

  function paymentsIn(records, spaceId) {
    return liveRecordsIn(records, spaceId, PAYMENT_PREFIX);
  }

  // The tab with the latest expense, for "split N ways" with no names
  function lastTab(records) {
    var best = null;
    var bestAt = '';
    var tabs = myTabs(records);
    for (var index = 0; index < tabs.length; index += 1) {
      var expenses = expensesIn(records, tabs[index]);
      for (var expenseIndex = 0; expenseIndex < expenses.length; expenseIndex += 1) {
        var at = String(expenses[expenseIndex].value.createdAt || '');
        if (best === null || at > bestAt) {
          best = tabs[index];
          bestAt = at;
        }
      }
    }
    return best;
  }

  /* ---------- Money ---------- */

  // Each person's part in cents, summing to the amount exactly. Equal: everyone pays the same
  // whole cents and the payer takes the leftover pennies (penny rule "payer"); when the payer is
  // not in it, the first people take one each. Exact: the parts given, the rest split equally.
  // Shares: by weight, leftover pennies as equal. Returns { owed } or { problem }.
  function computeOwed(amount, inIds, paidBy, mode, parts) {
    if (!Array.isArray(inIds) || inIds.length === 0) {
      return { problem: 'nobody' };
    }
    var owed = {};
    if (mode === 'shares') {
      var totalWeight = 0;
      for (var weightIndex = 0; weightIndex < inIds.length; weightIndex += 1) {
        var weight = parts && typeof parts[inIds[weightIndex]] === 'number' ? parts[inIds[weightIndex]] : 1;
        if (weight < 0) {
          return { problem: 'bad-parts' };
        }
        totalWeight += weight;
      }
      if (totalWeight <= 0) {
        return { problem: 'bad-parts' };
      }
      var given = 0;
      for (var shareIndex = 0; shareIndex < inIds.length; shareIndex += 1) {
        var share = parts && typeof parts[inIds[shareIndex]] === 'number' ? parts[inIds[shareIndex]] : 1;
        owed[inIds[shareIndex]] = Math.floor(amount * share / totalWeight);
        given += owed[inIds[shareIndex]];
      }
      spreadLeftover(owed, amount - given, inIds, paidBy);
      return { owed: owed };
    }
    var fixed = 0;
    var open = [];
    for (var index = 0; index < inIds.length; index += 1) {
      var id = inIds[index];
      if (mode === 'exact' && parts && typeof parts[id] === 'number') {
        if (!Number.isInteger(parts[id]) || parts[id] < 0) {
          return { problem: 'bad-parts' };
        }
        owed[id] = parts[id];
        fixed += parts[id];
      } else {
        open.push(id);
      }
    }
    if (fixed > amount || (open.length === 0 && fixed !== amount)) {
      return { problem: 'parts-sum' };
    }
    if (open.length > 0) {
      var rest = amount - fixed;
      var each = Math.floor(rest / open.length);
      for (var openIndex = 0; openIndex < open.length; openIndex += 1) {
        owed[open[openIndex]] = each;
      }
      spreadLeftover(owed, rest - each * open.length, open, paidBy);
    }
    return { owed: owed };
  }

  function spreadLeftover(owed, leftover, ids, paidBy) {
    if (leftover <= 0) {
      return;
    }
    if (ids.indexOf(paidBy) !== -1) {
      owed[paidBy] += leftover;
      return;
    }
    for (var index = 0; index < leftover; index += 1) {
      owed[ids[index % ids.length]] += 1;
    }
  }

  // 'waiting' (no answer yet), 'landed' (Got It) or 'notyet' (Not Yet)
  function paymentState(records, spaceId, paymentId) {
    var confirm = recordValue(records, sharedKey(spaceId, CONFIRM_PREFIX + paymentId));
    if (!isPlainObject(confirm)) {
      return 'waiting';
    }
    return confirm.landed === true ? 'landed' : 'notyet';
  }

  // What `from` owes `to` in one tab; only payments the person paid confirmed count. Negative:
  // `to` owes `from`.
  function owes(records, spaceId, from, to) {
    var total = 0;
    var expenses = expensesIn(records, spaceId);
    for (var index = 0; index < expenses.length; index += 1) {
      var expense = expenses[index].value;
      var owed = isPlainObject(expense.owed) ? expense.owed : {};
      if (expense.paidBy === to && typeof owed[from] === 'number') {
        total += owed[from];
      }
      if (expense.paidBy === from && typeof owed[to] === 'number') {
        total -= owed[to];
      }
    }
    var payments = paymentsIn(records, spaceId);
    for (var paymentIndex = 0; paymentIndex < payments.length; paymentIndex += 1) {
      var payment = payments[paymentIndex];
      if (paymentState(records, spaceId, payment.id) !== 'landed') {
        continue;
      }
      if (payment.value.from === from && payment.value.to === to) {
        total -= payment.value.amount;
      }
      if (payment.value.from === to && payment.value.to === from) {
        total += payment.value.amount;
      }
    }
    return total;
  }

  // A person's net in one tab: positive is owed to them
  function netIn(records, spaceId, personId) {
    var net = 0;
    var people = peopleIn(records, spaceId);
    var ids = [];
    for (var index = 0; index < people.length; index += 1) {
      ids.push(people[index].id);
    }
    // People who left still count while money is open with them
    var expenses = expensesIn(records, spaceId);
    for (var expenseIndex = 0; expenseIndex < expenses.length; expenseIndex += 1) {
      var owedIds = Object.keys(isPlainObject(expenses[expenseIndex].value.owed) ? expenses[expenseIndex].value.owed : {});
      owedIds.push(expenses[expenseIndex].value.paidBy);
      for (var owedIndex = 0; owedIndex < owedIds.length; owedIndex += 1) {
        if (ids.indexOf(owedIds[owedIndex]) === -1) {
          ids.push(owedIds[owedIndex]);
        }
      }
    }
    for (var idIndex = 0; idIndex < ids.length; idIndex += 1) {
      if (ids[idIndex] !== personId) {
        net += owes(records, spaceId, ids[idIndex], personId);
      }
    }
    return net;
  }

  // A payment between two people that waits for the person paid
  function waitingPayment(records, spaceId, from, to) {
    var payments = paymentsIn(records, spaceId);
    var latest = null;
    for (var index = 0; index < payments.length; index += 1) {
      var payment = payments[index];
      if (payment.value.from !== from || payment.value.to !== to) {
        continue;
      }
      if (paymentState(records, spaceId, payment.id) !== 'waiting') {
        continue;
      }
      if (latest === null || String(payment.value.createdAt) > String(latest.value.createdAt)) {
        latest = payment;
      }
    }
    return latest;
  }

  // Payments sent to me that wait for my Got It, newest first, across every tab
  function waitingForMe(records) {
    var waiting = [];
    var tabs = myTabs(records);
    for (var tabIndex = 0; tabIndex < tabs.length; tabIndex += 1) {
      var me = meIn(records, tabs[tabIndex]);
      var payments = paymentsIn(records, tabs[tabIndex]);
      for (var index = 0; index < payments.length; index += 1) {
        var payment = payments[index];
        if (payment.value.to === me && payment.value.from !== me && paymentState(records, tabs[tabIndex], payment.id) === 'waiting') {
          waiting.push({ spaceId: tabs[tabIndex], id: payment.id, key: payment.key, value: payment.value });
        }
      }
    }
    waiting.sort(compareNewestPayment);
    return waiting;
  }

  function compareNewestPayment(first, second) {
    var firstAt = String(first.value.createdAt || '');
    var secondAt = String(second.value.createdAt || '');
    if (firstAt === secondAt) {
      return 0;
    }
    return firstAt < secondAt ? 1 : -1;
  }

  // My payments the person paid said Not Yet to, so I can pay again
  function notYetFor(records, spaceId, from, to) {
    var payments = paymentsIn(records, spaceId);
    for (var index = payments.length - 1; index >= 0; index -= 1) {
      var payment = payments[index];
      if (payment.value.from === from && payment.value.to === to && paymentState(records, spaceId, payment.id) === 'notyet') {
        return payment;
      }
    }
    return null;
  }

  // A tab with no money in it that nobody else has joined (left behind by an Undo): not listed,
  // but still reused when the same people come back
  function isQuietTab(records, spaceId) {
    if (expensesIn(records, spaceId).length > 0 || paymentsIn(records, spaceId).length > 0) {
      return false;
    }
    var others = othersIn(records, spaceId);
    for (var index = 0; index < others.length; index += 1) {
      if (others[index].joined) {
        return false;
      }
    }
    return true;
  }

  function totals(records) {
    var net = 0;
    var owedToMe = 0;
    var iOwe = 0;
    var tabs = [];
    var ids = myTabs(records);
    for (var index = 0; index < ids.length; index += 1) {
      if (isQuietTab(records, ids[index])) {
        continue;
      }
      var me = meIn(records, ids[index]);
      var tabNet = netIn(records, ids[index], me);
      net += tabNet;
      if (tabNet > 0) {
        owedToMe += tabNet;
      } else {
        iOwe -= tabNet;
      }
      tabs.push({ id: ids[index], title: tabTitle(records, ids[index]), net: tabNet });
    }
    return { net: net, owedToMe: owedToMe, iOwe: iOwe, tabs: tabs };
  }

  /* ---------- The one line ---------- */

  // "Dinner 60 with Aman and Priya", "Aman paid 24 for gas", "Split the Uber three ways, 36",
  // "I had 20 of the 50 dinner with Maya". Names are matched against the people I share tabs
  // with; a capitalised word after "with" / "and" that is nobody yet is a new person.
  function parseLine(text, names) {
    var known = Array.isArray(names) ? names : [];
    var line = String(text || '').trim();
    var words = line.split(/\s+/);
    var parsed = { title: '', amount: null, names: [], newNames: [], paidBy: null, ways: null, mine: null };
    var titleWords = [];
    var amounts = [];
    for (var index = 0; index < words.length; index += 1) {
      var word = words[index];
      var cleaned = word.replace(/^[(]+|[,.!?;:)]+$/g, '');
      var lower = cleaned.toLowerCase();
      var previous = bareWord(words[index - 1]);
      var next = bareWord(words[index + 1]);
      if (!cleaned) {
        continue;
      }
      var money = /^\$?(\d{1,7}(?:\.\d{1,2})?)$/.exec(cleaned);
      if (money) {
        var numberValue = parseFloat(money[1]);
        if (next === 'ways' || next === 'way') {
          parsed.ways = Math.round(numberValue);
          continue;
        }
        amounts.push({ cents: Math.round(numberValue * 100), afterHad: previous === 'had' });
        continue;
      }
      if (NUMBER_WORDS[lower] !== undefined && (next === 'ways' || next === 'way')) {
        parsed.ways = NUMBER_WORDS[lower];
        continue;
      }
      if (lower === 'had' && (previous === 'i' || previous === 'me')) {
        continue;
      }
      var knownName = null;
      for (var nameIndex = 0; nameIndex < known.length; nameIndex += 1) {
        if (sameName(known[nameIndex], cleaned)) {
          knownName = known[nameIndex];
        }
      }
      var isAfterWith = previous === 'with' || previous === 'and' || previous === '&' || previous === 'between';
      var isPayer = next === 'paid' && index === 0;
      if (knownName !== null || (isPayer && /^[A-Z][a-z'-]+$/.test(cleaned))) {
        var name = knownName !== null ? knownName : cleaned;
        if (isPayer) {
          parsed.paidBy = name;
        }
        addName(parsed, name, knownName === null);
        continue;
      }
      if (FILLER_WORDS.indexOf(lower) !== -1) {
        continue;
      }
      if (isAfterWith && /^[A-Z][a-z'-]+$/.test(cleaned)) {
        addName(parsed, cleaned, true);
        continue;
      }
      titleWords.push(cleaned);
    }
    // "I had 20 of the 50": the larger is the total, the one after "had" is my part
    for (var amountIndex = 0; amountIndex < amounts.length; amountIndex += 1) {
      if (amounts[amountIndex].afterHad && amounts.length > 1) {
        parsed.mine = amounts[amountIndex].cents;
      } else if (parsed.amount === null) {
        parsed.amount = amounts[amountIndex].cents;
      }
    }
    parsed.title = capitalise(titleWords.join(' ')).slice(0, TITLE_MAX);
    return parsed;
  }

  // A neighbouring word without its punctuation, in lower case ("" past either end)
  function bareWord(word) {
    var withoutPunctuation = String(word || '').replace(/[,.!?;:]+$/g, '');
    return withoutPunctuation.toLowerCase();
  }

  function addName(parsed, name, isNew) {
    for (var index = 0; index < parsed.names.length; index += 1) {
      if (sameName(parsed.names[index], name)) {
        return;
      }
    }
    parsed.names.push(name);
    if (isNew) {
      parsed.newNames.push(name);
    }
  }

  /* ---------- Plans: each returns the ops to write, never writes ---------- */

  // A new tab for me and these names: space:info first (it makes the space on the server), then
  // my person, then theirs
  function planNewTab(records, me, otherNames, makeId) {
    var spaceId = makeId('space');
    var myId = makeId('person');
    var ops = [setOp(sharedKey(spaceId, SPACE_INFO), { owner: myId })];
    ops.push(setOp(sharedKey(spaceId, PERSON_PREFIX + myId), { name: me, by: myId }));
    var ids = {};
    for (var index = 0; index < otherNames.length; index += 1) {
      var personId = makeId('person');
      ids[otherNames[index].toLowerCase()] = personId;
      ops.push(setOp(sharedKey(spaceId, PERSON_PREFIX + personId), { name: capitalise(cleanText(otherNames[index], NAME_MAX)), by: myId }));
    }
    return { spaceId: spaceId, me: myId, ops: ops, ids: ids };
  }

  // Adds the names not in the tab yet. Returns { ops, added: [{ id, name }] }.
  function planAddPeople(records, spaceId, names, makeId) {
    var me = meIn(records, spaceId);
    var ops = [];
    var added = [];
    for (var index = 0; index < names.length; index += 1) {
      var name = capitalise(cleanText(names[index], NAME_MAX));
      if (!name || personNamed(records, spaceId, name) !== null) {
        continue;
      }
      var duplicate = false;
      for (var addedIndex = 0; addedIndex < added.length; addedIndex += 1) {
        if (sameName(added[addedIndex].name, name)) {
          duplicate = true;
        }
      }
      if (duplicate) {
        continue;
      }
      var personId = makeId('person');
      ops.push(setOp(sharedKey(spaceId, PERSON_PREFIX + personId), { name: name, by: me }));
      added.push({ id: personId, name: name });
    }
    return { ops: ops, added: added };
  }

  // An expense. input: { title, amount (cents), paidBy (name or null for me), names (others in
  // it), spaceId (a tab already chosen, or null), ways, mine (my part in cents, or null), parts
  // ([{ name, value }] or null), partsAre ('dollars' cents / 'shares'), date, myName }.
  // Returns { ops, spaceId, key, added } or { problem }.
  function planAddExpense(records, input, nowIso, makeId) {
    var amount = input.amount;
    if (typeof amount !== 'number' || !Number.isInteger(amount) || amount <= 0 || amount > MAX_CENTS) {
      return { problem: 'no-amount' };
    }
    var names = Array.isArray(input.names) ? input.names.slice() : [];
    if (typeof input.paidBy === 'string' && input.paidBy && !sameName(input.paidBy, 'me')) {
      var payerListed = false;
      for (var nameIndex = 0; nameIndex < names.length; nameIndex += 1) {
        if (sameName(names[nameIndex], input.paidBy)) {
          payerListed = true;
        }
      }
      if (!payerListed) {
        names.push(input.paidBy);
      }
    }
    var ops = [];
    var spaceId = input.spaceId || null;
    var added = [];
    if (spaceId === null && names.length === 0) {
      var last = lastTab(records);
      var lastCount = last === null ? 0 : othersIn(records, last).length + 1;
      if (last === null || (typeof input.ways === 'number' && input.ways !== lastCount)) {
        return { problem: 'who' };
      }
      spaceId = last;
    }
    if (spaceId === null) {
      spaceId = tabForNames(records, names);
    }
    if (spaceId === null) {
      if (!input.myName) {
        return { problem: 'my-name' };
      }
      var tab = planNewTab(records, input.myName, names, makeId);
      spaceId = tab.spaceId;
      ops = ops.concat(tab.ops);
      for (var newIndex = 0; newIndex < names.length; newIndex += 1) {
        added.push({ id: tab.ids[names[newIndex].toLowerCase()], name: capitalise(names[newIndex]) });
      }
    } else if (names.length > 0) {
      // Named people missing from a named tab join it
      var joining = planAddPeople(records, spaceId, names, makeId);
      ops = ops.concat(joining.ops);
      added = added.concat(joining.added);
    }
    var afterPeople = applyOps(records, ops);
    var me = meIn(afterPeople, spaceId);
    var inIds = [];
    if (names.length > 0 && input.spaceId) {
      inIds.push(me);
      for (var inIndex = 0; inIndex < names.length; inIndex += 1) {
        var listed = personNamed(afterPeople, spaceId, names[inIndex]);
        if (listed !== null && inIds.indexOf(listed.id) === -1) {
          inIds.push(listed.id);
        }
      }
    } else {
      var everyone = peopleIn(afterPeople, spaceId);
      for (var everyoneIndex = 0; everyoneIndex < everyone.length; everyoneIndex += 1) {
        inIds.push(everyone[everyoneIndex].id);
      }
    }
    if (inIds.length < 2) {
      return { problem: 'who' };
    }
    var paidBy = me;
    if (typeof input.paidBy === 'string' && input.paidBy && !sameName(input.paidBy, 'me')) {
      var payer = personNamed(afterPeople, spaceId, input.paidBy);
      if (payer === null) {
        return { problem: 'who' };
      }
      paidBy = payer.id;
    }
    var split = splitFor(afterPeople, spaceId, inIds, input, me);
    if (split.problem) {
      return { problem: split.problem };
    }
    var computed = computeOwed(amount, inIds, paidBy, split.mode, split.parts);
    if (computed.problem) {
      return { problem: computed.problem };
    }
    var expenseId = makeId('expense');
    var key = sharedKey(spaceId, EXPENSE_PREFIX + expenseId);
    var value = {
      title: cleanText(input.title, TITLE_MAX) || 'Expense',
      amount: amount,
      date: typeof input.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(input.date) ? input.date : localDate(nowIso),
      paidBy: paidBy,
      split: { mode: split.mode, in: inIds },
      owed: computed.owed,
      by: me,
      createdAt: nowIso
    };
    if (split.parts) {
      value.split.parts = split.parts;
    }
    ops.push(setOp(key, value));
    return { ops: ops, spaceId: spaceId, key: key, added: added };
  }

  // The split mode and parts by person id, from "I had 20" (mine) or named parts
  function splitFor(records, spaceId, inIds, input, me) {
    var hasParts = Array.isArray(input.parts) && input.parts.length > 0;
    if (typeof input.mine !== 'number' && !hasParts) {
      return { mode: 'equal', parts: null };
    }
    var mode = input.partsAre === 'shares' ? 'shares' : 'exact';
    var parts = {};
    if (typeof input.mine === 'number') {
      parts[me] = input.mine;
    }
    var list = hasParts ? input.parts : [];
    for (var index = 0; index < list.length; index += 1) {
      var entry = list[index];
      var personId = sameName(entry.name, 'me') || sameName(entry.name, 'i') ? me : null;
      if (personId === null) {
        var person = personNamed(records, spaceId, entry.name);
        personId = person === null ? null : person.id;
      }
      if (personId === null || inIds.indexOf(personId) === -1 || typeof entry.value !== 'number' || entry.value < 0) {
        return { problem: 'bad-parts' };
      }
      parts[personId] = entry.value;
    }
    return { mode: mode, parts: parts };
  }

  // The latest live expense whose title fits the words, across my tabs (or one tab)
  function expenseByWords(records, words, spaceId) {
    var said = withoutWords(words, EXPENSE_FILLER);
    var tabs = spaceId ? [spaceId] : myTabs(records);
    var best = null;
    for (var tabIndex = 0; tabIndex < tabs.length; tabIndex += 1) {
      var expenses = expensesIn(records, tabs[tabIndex]);
      for (var index = 0; index < expenses.length; index += 1) {
        var title = String(expenses[index].value.title).toLowerCase();
        var fits = !said || title === said || title.indexOf(said) !== -1 || said.indexOf(title) !== -1;
        if (!fits) {
          continue;
        }
        var candidate = { spaceId: tabs[tabIndex], id: expenses[index].id, key: expenses[index].key, value: expenses[index].value };
        if (best === null || String(candidate.value.createdAt) > String(best.value.createdAt)) {
          best = candidate;
        }
      }
    }
    return best;
  }

  // A change to an expense: { amount (cents), title, paidBy (person id), in (person ids) }.
  // The parts are worked out again; a mode with parts goes back to equal when people change.
  function planEditExpense(records, spaceId, key, patch, nowIso) {
    var current = recordValue(records, key);
    if (!isPlainObject(current)) {
      return { problem: 'no-expense' };
    }
    var me = meIn(records, spaceId);
    var next = copyJson(current);
    if (typeof patch.amount === 'number') {
      if (!Number.isInteger(patch.amount) || patch.amount <= 0 || patch.amount > MAX_CENTS) {
        return { problem: 'no-amount' };
      }
      next.amount = patch.amount;
    }
    if (typeof patch.title === 'string' && cleanText(patch.title, TITLE_MAX)) {
      next.title = cleanText(patch.title, TITLE_MAX);
    }
    if (typeof patch.paidBy === 'string') {
      next.paidBy = patch.paidBy;
    }
    var inIds = isPlainObject(next.split) && Array.isArray(next.split.in) ? next.split.in.slice() : Object.keys(next.owed || {});
    var peopleChanged = false;
    if (Array.isArray(patch.in)) {
      inIds = patch.in.slice();
      peopleChanged = true;
    }
    if (inIds.length < 1) {
      return { problem: 'who' };
    }
    var mode = isPlainObject(next.split) && next.split.mode ? next.split.mode : 'equal';
    var parts = isPlainObject(next.split) && isPlainObject(next.split.parts) ? next.split.parts : null;
    if (peopleChanged || typeof patch.amount === 'number') {
      mode = mode === 'shares' && !peopleChanged ? 'shares' : 'equal';
      parts = mode === 'shares' ? parts : null;
    }
    var computed = computeOwed(next.amount, inIds, next.paidBy, mode, parts);
    if (computed.problem) {
      return { problem: computed.problem };
    }
    next.split = { mode: mode, in: inIds };
    if (parts) {
      next.split.parts = parts;
    }
    next.owed = computed.owed;
    next.by = me;
    next.editedAt = nowIso;
    return { ops: [setOp(key, next)], value: next };
  }

  // Deleting keeps the record with deletedAt (Undo and history); it leaves every balance
  function planDeleteExpense(records, spaceId, key, nowIso) {
    var current = recordValue(records, key);
    if (!isPlainObject(current)) {
      return { problem: 'no-expense' };
    }
    var next = copyJson(current);
    next.deletedAt = nowIso;
    next.by = meIn(records, spaceId);
    return { ops: [setOp(key, next)] };
  }

  // A payment from `from` to `to`. When I am the one paid (Got Paid), its confirm is written in
  // the same change: I am the one who confirms. Otherwise it waits for the person paid.
  function planPayment(records, spaceId, from, to, amount, how, nowIso, makeId) {
    if (typeof amount !== 'number' || !Number.isInteger(amount) || amount <= 0 || amount > MAX_CENTS) {
      return { problem: 'no-amount' };
    }
    var me = meIn(records, spaceId);
    if (from !== me && to !== me) {
      return { problem: 'not-mine' };
    }
    var paymentId = makeId('payment');
    var key = sharedKey(spaceId, PAYMENT_PREFIX + paymentId);
    var value = { from: from, to: to, amount: amount, date: localDate(nowIso), how: HOW_LABELS[how] ? how : 'other', by: me, createdAt: nowIso };
    if (to !== me) {
      value.notify = nameOf(records, spaceId, me) + ' paid you ' + formatMoney(amount, null);
    }
    var ops = [setOp(key, value)];
    if (to === me) {
      ops.push(setOp(sharedKey(spaceId, CONFIRM_PREFIX + paymentId), { by: me, at: nowIso, landed: true }));
    }
    return { ops: ops, key: key, id: paymentId };
  }

  // Got It (landed true) or Not Yet (false): only the person paid
  function planConfirm(records, spaceId, paymentId, landed, nowIso) {
    var payment = recordValue(records, sharedKey(spaceId, PAYMENT_PREFIX + paymentId));
    var me = meIn(records, spaceId);
    if (!isPlainObject(payment) || payment.to !== me) {
      return { problem: 'not-mine' };
    }
    return { ops: [setOp(sharedKey(spaceId, CONFIRM_PREFIX + paymentId), { by: me, at: nowIso, landed: landed === true })] };
  }

  function planRename(records, spaceId, name) {
    var info = recordValue(records, sharedKey(spaceId, SPACE_INFO));
    if (!isPlainObject(info)) {
      return { problem: 'no-tab' };
    }
    var next = copyJson(info);
    var clean = cleanText(name, TITLE_MAX);
    if (clean) {
      next.name = clean;
    } else {
      delete next.name;
    }
    return { ops: [setOp(sharedKey(spaceId, SPACE_INFO), next)] };
  }

  /* ---------- Applying, Undo and the summary ---------- */

  function applyOps(records, ops) {
    var next = records.slice();
    for (var opIndex = 0; opIndex < ops.length; opIndex += 1) {
      var op = ops[opIndex];
      var position = -1;
      for (var index = 0; index < next.length; index += 1) {
        if (next[index].key === op.key) {
          position = index;
        }
      }
      if (op.op === 'delete') {
        if (position !== -1) {
          next.splice(position, 1);
        }
        continue;
      }
      if (position === -1) {
        next.push({ key: op.key, value: op.value });
      } else {
        next[position] = { key: op.key, value: op.value };
      }
    }
    return next;
  }

  // Records Undo never takes back: the tab itself and its people (the server keeps people;
  // removing one is its own action), and the page's own bookkeeping
  function isUndoable(key) {
    var parts = spaceKeyParts(key);
    if (parts !== null) {
      return parts.innerKey !== SPACE_INFO && parts.innerKey.indexOf(PERSON_PREFIX) !== 0;
    }
    return key === SETTINGS_KEY;
  }

  // The ops that put these keys back as they were before `ops`
  function undoOpsFor(records, ops) {
    var undo = [];
    var seen = [];
    for (var index = 0; index < ops.length; index += 1) {
      var key = ops[index].key;
      if (seen.indexOf(key) !== -1 || !isUndoable(key)) {
        continue;
      }
      seen.push(key);
      var before = recordValue(records, key);
      if (before === null) {
        undo.push(deleteOp(key));
      } else {
        var restored = copyJson(before);
        delete restored.notify;
        undo.push(setOp(key, restored));
      }
    }
    return undo;
  }

  // Every change: its ops, then undo:last (what Undo puts back) and the summary the widget reads
  function finishChange(records, ops, words, nowIso, settings) {
    var undo = undoOpsFor(records, ops);
    var after = applyOps(records, ops);
    var finished = ops.slice();
    if (undo.length > 0) {
      finished.push(setOp(UNDO_KEY, { ops: undo, text: cleanText(words, 200) || 'Change', at: nowIso }));
    }
    finished.push(setOp(SUMMARY_KEY, summaryRecord(after, settings, nowIso)));
    return finished;
  }

  // Undo: the saved ops, the undo record gone, the summary again
  function planUndo(records, nowIso, settings) {
    var saved = recordValue(records, UNDO_KEY);
    if (!isPlainObject(saved) || !Array.isArray(saved.ops) || saved.ops.length === 0) {
      return { problem: 'nothing' };
    }
    var ops = copyJson(saved.ops);
    var after = applyOps(records, ops);
    ops.push(deleteOp(UNDO_KEY));
    ops.push(setOp(SUMMARY_KEY, summaryRecord(after, settings, nowIso)));
    return { ops: ops, text: saved.text };
  }

  function summaryRecord(records, settings, nowIso) {
    var sums = totals(records);
    var label = sums.net > 0 ? 'Owed to You' : sums.net < 0 ? 'You Owe' : 'All Settled';
    var tabs = [];
    var sorted = sums.tabs.slice();
    sorted.sort(compareByOpenMoney);
    for (var index = 0; index < sorted.length && tabs.length < 8; index += 1) {
      var tab = sorted[index];
      tabs.push({
        id: tab.id,
        title: tab.title.slice(0, 60),
        net: tab.net,
        amount: tab.net === 0 ? 'Settled' : formatMoney(tab.net, settings),
        owed: tab.net > 0,
        owe: tab.net < 0
      });
    }
    var waiting = waitingForMe(records);
    var next = '';
    if (waiting.length > 0) {
      next = nameOf(records, waiting[0].spaceId, waiting[0].value.from) + ' paid you ' + formatMoney(waiting[0].value.amount, settings);
    } else if (tabs.length > 0 && tabs[0].net !== 0) {
      next = tabs[0].title;
    }
    return {
      net: sums.net,
      owedToMe: sums.owedToMe,
      iOwe: sums.iOwe,
      label: label,
      amount: formatMoney(sums.net, settings),
      owed: sums.net > 0,
      owe: sums.net < 0,
      next: next.slice(0, 80),
      waiting: waiting.length,
      tabs: tabs,
      at: nowIso
    };
  }

  function compareByOpenMoney(first, second) {
    return Math.abs(second.net) - Math.abs(first.net);
  }

  /* ---------- Paying out (the shell opens the app; links never show on screen) ---------- */

  function payLink(how, cents, note) {
    var amount = (cents / 100).toFixed(2);
    if (how === 'venmo') {
      return 'https://venmo.com/?txn=pay&amount=' + amount + '&note=' + encodeURIComponent(note || 'Split');
    }
    if (how === 'cashapp') {
      return 'https://cash.app/';
    }
    if (how === 'paypal') {
      return 'https://www.paypal.com/myaccount/transfer/homepage/pay';
    }
    return null;
  }

  /* ---------- The widget (docs/WIDGETS.md) ---------- */

  var INK = { light: '#111111', dark: '#F5F5F2' };
  var INK_2 = { light: '#5E5E5E', dark: '#A8A8A3' };
  var OWED = { light: '#1F8A5B', dark: '#4CC38A' };
  var OWE = { light: '#C4521F', dark: '#FF8A4C' };
  var PAPER = { light: '#DDF7F4', dark: '#10302D' };

  // The amount in green (owed to me), orange (I owe) or ink (settled): three texts, one shown.
  // A colour choice takes one binding and cannot nest, so each colour is its own piece.
  function amountPieces(binding, style) {
    return [
      { text: binding + '.amount', style: style, color: OWED, if: binding + '.owed' },
      { text: binding + '.amount', style: style, color: OWE, if: binding + '.owe' },
      { text: binding + '.amount', style: style, color: INK, unless: binding + '.net' }
    ];
  }

  function widgetRecords() {
    var hero = [{ text: '$sum.label', style: 'caption', color: INK_2 }].concat(amountPieces('$sum', 'title'));
    var small = { vstack: [
      { text: 'Split', style: 'headline', color: INK },
      { spacer: true },
      { vstack: hero, spacing: 2, align: 'leading' },
      { text: '$sum.next', style: 'caption', color: INK_2, lines: 1, if: '$sum.next' }
    ], spacing: 4, align: 'leading' };
    var tabRow = { hstack: [{ text: '$item.title', style: 'caption', color: INK, lines: 1 }, { spacer: true }].concat(amountPieces('$item', 'caption')) };
    var medium = { hstack: [
      { vstack: [{ text: 'Split', style: 'headline', color: INK }, { spacer: true }].concat(hero), spacing: 2, align: 'leading' },
      { spacer: true },
      { list: '$sum.tabs', limit: 3, row: tabRow, empty: 'Nobody yet', more: '+$more more' }
    ], spacing: 12 };
    var large = { vstack: [
      { text: 'Split', style: 'headline', color: INK },
      { vstack: hero, spacing: 2, align: 'leading' },
      { text: '$sum.next', style: 'caption', color: INK_2, lines: 1, if: '$sum.next' },
      { divider: true },
      { list: '$sum.tabs', limit: 6, row: tabRow, empty: 'Nobody yet', more: '+$more more' },
      { spacer: true }
    ], spacing: 6, align: 'leading' };
    var value = {
      version: WIDGET_VERSION,
      name: 'Split',
      background: PAPER,
      sources: { sum: { record: SUMMARY_KEY } },
      small: small,
      medium: medium,
      large: large
    };
    // For a build that refuses colour pairs: one colour each, small only
    var plainSmall = { vstack: [
      { text: 'Split', style: 'headline' },
      { spacer: true },
      { text: '$sum.label', style: 'caption', color: 'secondary' },
      { text: '$sum.amount', style: 'title' },
      { text: '$sum.next', style: 'caption', color: 'secondary', lines: 1, if: '$sum.next' }
    ], spacing: 2, align: 'leading' };
    var plain = { version: WIDGET_VERSION, name: 'Split', sources: { sum: { record: SUMMARY_KEY } }, small: plainSmall };
    return { key: WIDGET_KEY, value: value, plain: plain };
  }

  function sameWidget(existing, wanted) {
    return isPlainObject(existing) && existing.version === wanted.version && JSON.stringify(existing.small) === JSON.stringify(wanted.small);
  }

  return {
    SPACE_INFO: SPACE_INFO,
    PERSON_PREFIX: PERSON_PREFIX,
    EXPENSE_PREFIX: EXPENSE_PREFIX,
    PAYMENT_PREFIX: PAYMENT_PREFIX,
    CONFIRM_PREFIX: CONFIRM_PREFIX,
    MEMBERSHIP_PREFIX: MEMBERSHIP_PREFIX,
    SETTINGS_KEY: SETTINGS_KEY,
    SUMMARY_KEY: SUMMARY_KEY,
    UNDO_KEY: UNDO_KEY,
    PENDING_PREFIX: PENDING_PREFIX,
    WIDGET_KEY: WIDGET_KEY,
    CHOICES: CHOICES,
    HOW_LABELS: HOW_LABELS,
    copyJson: copyJson,
    setOp: setOp,
    deleteOp: deleteOp,
    recordValue: recordValue,
    recordsWithPrefix: recordsWithPrefix,
    sharedKey: sharedKey,
    spaceKeyParts: spaceKeyParts,
    idMaker: idMaker,
    capitalise: capitalise,
    cleanText: cleanText,
    sameName: sameName,
    localDate: localDate,
    centsFrom: centsFrom,
    formatMoney: formatMoney,
    faceColour: faceColour,
    settingsFrom: settingsFrom,
    settingsRecord: settingsRecord,
    isChoice: isChoice,
    settingsAfterChange: settingsAfterChange,
    spaceIdsOf: spaceIdsOf,
    membershipOf: membershipOf,
    meIn: meIn,
    isOwnerIn: isOwnerIn,
    peopleIn: peopleIn,
    personById: personById,
    personNamed: personNamed,
    nameOf: nameOf,
    myTabs: myTabs,
    othersIn: othersIn,
    tabTitle: tabTitle,
    knownNames: knownNames,
    myName: myName,
    tabForNames: tabForNames,
    tabByWords: tabByWords,
    expensesIn: expensesIn,
    paymentsIn: paymentsIn,
    lastTab: lastTab,
    isQuietTab: isQuietTab,
    computeOwed: computeOwed,
    paymentState: paymentState,
    owes: owes,
    netIn: netIn,
    waitingPayment: waitingPayment,
    waitingForMe: waitingForMe,
    notYetFor: notYetFor,
    totals: totals,
    parseLine: parseLine,
    planNewTab: planNewTab,
    planAddPeople: planAddPeople,
    planAddExpense: planAddExpense,
    expenseByWords: expenseByWords,
    planEditExpense: planEditExpense,
    planDeleteExpense: planDeleteExpense,
    planPayment: planPayment,
    planConfirm: planConfirm,
    planRename: planRename,
    applyOps: applyOps,
    undoOpsFor: undoOpsFor,
    finishChange: finishChange,
    planUndo: planUndo,
    summaryRecord: summaryRecord,
    payLink: payLink,
    widgetRecords: widgetRecords,
    sameWidget: sameWidget
  };
})();
/* copied from index.html: end */
  var Logic = SplitLogic;

  /* ======================================================================
     The tools. Each handler is (input, records, now) → { ops, result } or { refused, result }:
     input is the tool's arguments as manifest.json "agent" describes them; records are this
     Sidekick's records as [{ key, value }] (shared ones as "~<space>/<key>"); now is an ISO
     instant. Nothing is written here. Every change also writes undo:last and split:summary, as
     the page does (Logic.finishChange).
     ====================================================================== */

  function done(ops, text, extra) {
    var result = { text: text };
    if (extra) {
      var fields = Object.keys(extra);
      for (var index = 0; index < fields.length; index += 1) {
        result[fields[index]] = extra[fields[index]];
      }
    }
    return { ops: ops, result: result };
  }

  function refuse(reason, text) {
    return { refused: reason, result: { text: text } };
  }

  function settingsOf(records) {
    return Logic.settingsFrom(Logic.recordValue(records, Logic.SETTINGS_KEY));
  }

  // New record ids, random as the page's
  function idsFor() {
    return Logic.idMaker(Math.random);
  }

  function finish(records, ops, words, now) {
    return Logic.finishChange(records, ops, words, now, settingsOf(records));
  }

  function money(records, cents) {
    return Logic.formatMoney(cents, settingsOf(records));
  }

  function textOrNull(value) {
    return typeof value === 'string' && value.trim() ? value.trim() : null;
  }

  function namesFrom(list) {
    var names = [];
    var items = Array.isArray(list) ? list : [];
    for (var index = 0; index < items.length; index += 1) {
      var name = textOrNull(items[index]);
      if (name !== null && !Logic.sameName(name, 'me') && !Logic.sameName(name, 'i')) {
        names.push(Logic.capitalise(name));
      }
    }
    return names;
  }

  function listWords(names) {
    if (names.length <= 1) {
      return names.join('');
    }
    var allButLast = names.slice(0, -1);
    return allButLast.join(', ') + ' and ' + names[names.length - 1];
  }

  // The tab the words name, { spaceId } or { refusal }; no words gives { spaceId: null }
  function tabSaid(records, words) {
    var said = textOrNull(words);
    if (said === null) {
      return { spaceId: null };
    }
    var spaceId = Logic.tabByWords(records, said);
    if (spaceId === null) {
      return { refusal: refuse('no-tab', 'No tab like “' + said + '”') };
    }
    return { spaceId: spaceId };
  }

  // The tabs a person is in with me (one tab when said)
  function tabsWith(records, name, spaceId) {
    var found = [];
    var tabs = spaceId ? [spaceId] : Logic.myTabs(records);
    for (var index = 0; index < tabs.length; index += 1) {
      var person = Logic.personNamed(records, tabs[index], name);
      if (person !== null) {
        found.push({ spaceId: tabs[index], person: person });
      }
    }
    return found;
  }

  function personRefusal(name) {
    return refuse('no-person', 'Nobody called ' + Logic.capitalise(name) + ' in Split');
  }

  /* ---------- Expenses ---------- */

  function addExpense(input, records, now) {
    var cents = Logic.centsFrom(input.amount);
    if (cents === null) {
      return refuse('no-amount', 'How much was it?');
    }
    var tab = tabSaid(records, input.tab);
    if (tab.refusal) {
      return tab.refusal;
    }
    var parts = null;
    if (Array.isArray(input.parts) && input.parts.length > 0) {
      parts = [];
      for (var index = 0; index < input.parts.length; index += 1) {
        var part = input.parts[index] || {};
        var value = input.partsAre === 'shares' ? part.amount : Logic.centsFrom(part.amount);
        if (typeof value !== 'number' || typeof part.name !== 'string') {
          return refuse('bad-parts', 'Say each part again');
        }
        parts.push({ name: part.name, value: value });
      }
    }
    var settings = settingsOf(records);
    var plan = Logic.planAddExpense(records, {
      title: Logic.capitalise(textOrNull(input.title) || 'Expense'),
      amount: cents,
      paidBy: textOrNull(input.paidBy),
      names: namesFrom(input.with),
      spaceId: tab.spaceId,
      ways: typeof input.ways === 'number' ? input.ways : null,
      mine: null,
      parts: parts,
      partsAre: input.partsAre === 'shares' ? 'shares' : 'dollars',
      date: textOrNull(input.date),
      myName: Logic.myName(records, settings)
    }, now, idsFor(now));
    if (plan.problem === 'my-name') {
      return refuse('my-name', 'What’s your name? Say “my name is …”');
    }
    if (plan.problem === 'who') {
      return refuse('who', 'Who was it with?');
    }
    if (plan.problem) {
      return refuse(plan.problem, 'The parts don’t add up to ' + money(records, cents));
    }
    var after = Logic.applyOps(records, plan.ops);
    var expense = Logic.recordValue(after, plan.key);
    var words = 'Added ' + expense.title + ' · ' + money(records, cents) + ' with ' + Logic.tabTitle(after, plan.spaceId);
    var extra = { key: plan.key, tab: Logic.tabTitle(after, plan.spaceId) };
    if (plan.added.length > 0) {
      var newNames = [];
      for (var addedIndex = 0; addedIndex < plan.added.length; addedIndex += 1) {
        newNames.push(plan.added[addedIndex].name);
      }
      extra.newPeople = newNames;
      words += '. New: ' + listWords(newNames);
    }
    return done(finish(records, plan.ops, words, now), words, extra);
  }

  function expenseNamed(records, input) {
    var tab = tabSaid(records, input.tab);
    if (tab.refusal) {
      return { refusal: tab.refusal };
    }
    var words = textOrNull(input.expense);
    if (words === null) {
      return { refusal: refuse('no-expense', 'Which expense?') };
    }
    var found = Logic.expenseByWords(records, words, tab.spaceId);
    if (found === null) {
      return { refusal: refuse('no-expense', 'No expense like “' + words + '”') };
    }
    return { expense: found };
  }

  function editExpense(input, records, now) {
    var named = expenseNamed(records, input);
    if (named.refusal) {
      return named.refusal;
    }
    var expense = named.expense;
    var spaceId = expense.spaceId;
    var patch = {};
    if (input.amount !== null && input.amount !== undefined) {
      var cents = Logic.centsFrom(input.amount);
      if (cents === null) {
        return refuse('no-amount', 'How much was it?');
      }
      patch.amount = cents;
    }
    if (textOrNull(input.title) !== null) {
      patch.title = Logic.capitalise(input.title);
    }
    var payerWords = textOrNull(input.paidBy);
    if (payerWords !== null) {
      if (Logic.sameName(payerWords, 'me') || Logic.sameName(payerWords, 'i')) {
        patch.paidBy = Logic.meIn(records, spaceId);
      } else {
        var payer = Logic.personNamed(records, spaceId, payerWords);
        if (payer === null) {
          return personRefusal(payerWords);
        }
        patch.paidBy = payer.id;
      }
    }
    var adding = namesFrom(input.add);
    var removing = namesFrom(input.remove);
    if (adding.length > 0 || removing.length > 0) {
      var inIds = expense.value.split && Array.isArray(expense.value.split.in) ? expense.value.split.in.slice() : Object.keys(expense.value.owed || {});
      for (var addIndex = 0; addIndex < adding.length; addIndex += 1) {
        var added = Logic.personNamed(records, spaceId, adding[addIndex]);
        if (added === null) {
          return personRefusal(adding[addIndex]);
        }
        if (inIds.indexOf(added.id) === -1) {
          inIds.push(added.id);
        }
      }
      for (var removeIndex = 0; removeIndex < removing.length; removeIndex += 1) {
        var removed = Logic.personNamed(records, spaceId, removing[removeIndex]);
        if (removed === null) {
          return personRefusal(removing[removeIndex]);
        }
        if (inIds.indexOf(removed.id) !== -1) {
          inIds.splice(inIds.indexOf(removed.id), 1);
        }
      }
      patch.in = inIds;
    }
    if (Object.keys(patch).length === 0) {
      return refuse('nothing-to-change', 'What should change on ' + expense.value.title + '?');
    }
    var plan = Logic.planEditExpense(records, spaceId, expense.key, patch, now);
    if (plan.problem) {
      return refuse(plan.problem, plan.problem === 'who' ? 'Someone has to be in it' : 'That doesn’t add up');
    }
    var words = 'Changed ' + plan.value.title + ' · ' + money(records, plan.value.amount);
    return done(finish(records, plan.ops, words, now), words, { key: expense.key });
  }

  function deleteExpense(input, records, now) {
    var named = expenseNamed(records, input);
    if (named.refusal) {
      return named.refusal;
    }
    var expense = named.expense;
    var plan = Logic.planDeleteExpense(records, expense.spaceId, expense.key, now);
    var words = 'Deleted ' + expense.value.title + ' · ' + money(records, expense.value.amount);
    return done(finish(records, plan.ops, words, now), words, { key: expense.key });
  }

  /* ---------- Balances ---------- */

  function netWords(records, name, net) {
    if (net > 0) {
      return name + ' owes you ' + money(records, net);
    }
    if (net < 0) {
      return 'You owe ' + name + ' ' + money(records, -net);
    }
    return 'You and ' + name + ' are settled';
  }

  // The expenses between me and one person in a tab, as "Dinner $42.00: you paid, Sam's part $14.00"
  function whyLines(records, spaceId, personId, name) {
    var me = Logic.meIn(records, spaceId);
    var lines = [];
    var expenses = Logic.expensesIn(records, spaceId);
    for (var index = 0; index < expenses.length; index += 1) {
      var value = expenses[index].value;
      var owed = value.owed || {};
      if (value.paidBy === me && typeof owed[personId] === 'number' && owed[personId] > 0) {
        lines.push(value.title + ' ' + money(records, value.amount) + ': you paid, ' + name + '’s part ' + money(records, owed[personId]));
      } else if (value.paidBy === personId && typeof owed[me] === 'number' && owed[me] > 0) {
        lines.push(value.title + ' ' + money(records, value.amount) + ': ' + name + ' paid, your part ' + money(records, owed[me]));
      }
    }
    return lines;
  }

  function balances(input, records) {
    var tab = tabSaid(records, input.tab);
    if (tab.refusal) {
      return tab.refusal;
    }
    var personWords = textOrNull(input.person);
    if (personWords !== null) {
      var places = tabsWith(records, personWords, tab.spaceId);
      if (places.length === 0) {
        return personRefusal(personWords);
      }
      var net = 0;
      var why = [];
      for (var index = 0; index < places.length; index += 1) {
        var me = Logic.meIn(records, places[index].spaceId);
        net += Logic.owes(records, places[index].spaceId, places[index].person.id, me);
        if (input.why === true) {
          why = why.concat(whyLines(records, places[index].spaceId, places[index].person.id, places[index].person.name));
        }
      }
      var text = netWords(records, places[0].person.name, net);
      if (why.length > 0) {
        text += '. ' + why.join('; ');
      }
      return done([], text, { net: net });
    }
    if (tab.spaceId !== null) {
      var spaceId = tab.spaceId;
      var myId = Logic.meIn(records, spaceId);
      var lines = [];
      var others = Logic.othersIn(records, spaceId);
      for (var otherIndex = 0; otherIndex < others.length; otherIndex += 1) {
        var owedToMe = Logic.owes(records, spaceId, others[otherIndex].id, myId);
        lines.push(netWords(records, others[otherIndex].name, owedToMe));
      }
      return done([], Logic.tabTitle(records, spaceId) + ': ' + lines.join('; '), { net: Logic.netIn(records, spaceId, myId) });
    }
    var sums = Logic.totals(records);
    if (sums.tabs.length === 0) {
      return done([], 'Nothing to split yet', { net: 0 });
    }
    var summary = sums.net > 0 ? 'Owed to you ' + money(records, sums.net) : sums.net < 0 ? 'You owe ' + money(records, -sums.net) : 'All settled';
    var tabLines = [];
    for (var tabIndex = 0; tabIndex < sums.tabs.length; tabIndex += 1) {
      var entry = sums.tabs[tabIndex];
      if (entry.net !== 0) {
        tabLines.push(entry.title + ' ' + (entry.net > 0 ? '+' : '−') + money(records, Math.abs(entry.net)));
      }
    }
    var overall = summary + (tabLines.length ? '. ' + tabLines.join('; ') : '');
    return done([], overall, { net: sums.net, owedToMe: sums.owedToMe, iOwe: sums.iOwe });
  }

  /* ---------- Settling ---------- */

  // Where money moves between me and a person: the tab said, the one tab we share, or the tabs
  // where it is owed in this direction. theyOwe true: they owe me.
  function settleTabs(records, name, tabWords, theyOwe) {
    var tab = tabSaid(records, tabWords);
    if (tab.refusal) {
      return { refusal: tab.refusal };
    }
    var places = tabsWith(records, name, tab.spaceId);
    if (places.length === 0) {
      return { refusal: personRefusal(name) };
    }
    var withMoney = [];
    for (var index = 0; index < places.length; index += 1) {
      var me = Logic.meIn(records, places[index].spaceId);
      var owed = theyOwe ? Logic.owes(records, places[index].spaceId, places[index].person.id, me) : Logic.owes(records, places[index].spaceId, me, places[index].person.id);
      if (owed > 0) {
        withMoney.push({ spaceId: places[index].spaceId, person: places[index].person, owed: owed });
      }
    }
    if (places.length === 1) {
      var only = places[0];
      var onlyMe = Logic.meIn(records, only.spaceId);
      var onlyOwed = theyOwe ? Logic.owes(records, only.spaceId, only.person.id, onlyMe) : Logic.owes(records, only.spaceId, onlyMe, only.person.id);
      return { places: [{ spaceId: only.spaceId, person: only.person, owed: Math.max(onlyOwed, 0) }] };
    }
    return { places: withMoney };
  }

  function pay(input, records, now) {
    var name = textOrNull(input.to);
    if (name === null) {
      return refuse('no-person', 'Who did you pay?');
    }
    var found = settleTabs(records, name, input.tab, false);
    if (found.refusal) {
      return found.refusal;
    }
    return planSettle(records, found.places, input.amount, input.how, now, false);
  }

  function gotPaid(input, records, now) {
    var name = textOrNull(input.from);
    if (name === null) {
      return refuse('no-person', 'Who paid you?');
    }
    var found = settleTabs(records, name, input.tab, true);
    if (found.refusal) {
      return found.refusal;
    }
    return planSettle(records, found.places, input.amount, 'other', now, true);
  }

  // One payment per tab: the amount said (one tab), or everything owed (each tab with money)
  function planSettle(records, places, amountSaid, how, now, toMe) {
    var makeId = idsFor(now);
    var said = amountSaid === null || amountSaid === undefined ? null : Logic.centsFrom(amountSaid);
    if (amountSaid !== null && amountSaid !== undefined && said === null) {
      return refuse('no-amount', 'How much?');
    }
    if (places.length === 0) {
      return refuse('settled', 'Nothing to settle');
    }
    if (said !== null && places.length > 1) {
      return refuse('which-tab', 'Which tab: ' + listWords(tabTitlesOf(records, places)) + '?');
    }
    var ops = [];
    var total = 0;
    var current = records;
    for (var index = 0; index < places.length; index += 1) {
      var place = places[index];
      var cents = said !== null ? said : place.owed;
      if (cents <= 0) {
        return refuse('settled', 'Nothing to settle with ' + place.person.name);
      }
      var me = Logic.meIn(current, place.spaceId);
      var from = toMe ? place.person.id : me;
      var to = toMe ? me : place.person.id;
      var plan = Logic.planPayment(current, place.spaceId, from, to, cents, how || 'other', now, makeId);
      if (plan.problem) {
        return refuse(plan.problem, 'Couldn’t record that');
      }
      ops = ops.concat(plan.ops);
      current = Logic.applyOps(current, plan.ops);
      total += cents;
    }
    var name = places[0].person.name;
    var words = toMe ? 'Got ' + money(records, total) + ' from ' + name : 'Paid ' + name + ' ' + money(records, total) + ' · waiting for ' + name;
    return done(finish(records, ops, words, now), words, { amount: total });
  }

  function tabTitlesOf(records, places) {
    var titles = [];
    for (var index = 0; index < places.length; index += 1) {
      titles.push(Logic.tabTitle(records, places[index].spaceId));
    }
    return titles;
  }

  // The newest payment from this person that waits for my answer
  function waitingFrom(records, name) {
    var waiting = Logic.waitingForMe(records);
    for (var index = 0; index < waiting.length; index += 1) {
      var from = Logic.personById(records, waiting[index].spaceId, waiting[index].value.from);
      if (from !== null && Logic.sameName(from.name, name)) {
        return waiting[index];
      }
    }
    return null;
  }

  function answer(input, records, now, landed) {
    var name = textOrNull(input.from);
    if (name === null) {
      return refuse('no-person', 'From who?');
    }
    var payment = waitingFrom(records, name);
    if (payment === null) {
      return refuse('nothing-waiting', 'Nothing from ' + Logic.capitalise(name) + ' waits for you');
    }
    var plan = Logic.planConfirm(records, payment.spaceId, payment.id, landed, now);
    if (plan.problem) {
      return refuse(plan.problem, 'Only the person paid can answer');
    }
    var who = Logic.nameOf(records, payment.spaceId, payment.value.from);
    var words = landed ? 'Got ' + money(records, payment.value.amount) + ' from ' + who : 'Told ' + who + ' Not Yet';
    return done(finish(records, plan.ops, words, now), words, { key: payment.key });
  }

  function confirmPayment(input, records, now) {
    return answer(input, records, now, true);
  }

  function declinePayment(input, records, now) {
    return answer(input, records, now, false);
  }

  /* ---------- People and tabs ---------- */

  // A tab as said, else the one used last
  function tabOrLast(records, words) {
    var tab = tabSaid(records, words);
    if (tab.refusal) {
      return tab;
    }
    if (tab.spaceId !== null) {
      return tab;
    }
    var last = Logic.lastTab(records);
    if (last === null) {
      return { refusal: refuse('no-tab', 'Which tab?') };
    }
    return { spaceId: last };
  }

  function addPeople(input, records, now) {
    var names = namesFrom(input.names);
    if (names.length === 0) {
      return refuse('no-person', 'Who should I add?');
    }
    var tab = tabOrLast(records, input.tab);
    if (tab.refusal) {
      return tab.refusal;
    }
    var plan = Logic.planAddPeople(records, tab.spaceId, names, idsFor(now));
    if (plan.added.length === 0) {
      return refuse('already-in', listWords(names) + ' already in ' + Logic.tabTitle(records, tab.spaceId));
    }
    var added = [];
    for (var index = 0; index < plan.added.length; index += 1) {
      added.push(plan.added[index].name);
    }
    var words = 'Added ' + listWords(added) + ' to ' + Logic.tabTitle(records, tab.spaceId);
    return done(finish(records, plan.ops, words, now), words, { added: added });
  }

  // Messages and leaving need Split on screen: jess leaves a pending: record and the page does
  // it on its next open
  function pendingOp(fields, now, makeId) {
    var value = { at: now };
    var names = Object.keys(fields);
    for (var index = 0; index < names.length; index += 1) {
      value[names[index]] = fields[names[index]];
    }
    return Logic.setOp(Logic.PENDING_PREFIX + makeId('pending'), value);
  }

  function personInOneTab(records, input, nameField) {
    var name = textOrNull(input[nameField]);
    if (name === null) {
      return { refusal: refuse('no-person', 'Who?') };
    }
    var tab = tabSaid(records, input.tab);
    if (tab.refusal) {
      return { refusal: tab.refusal };
    }
    var places = tabsWith(records, name, tab.spaceId);
    if (places.length === 0) {
      return { refusal: personRefusal(name) };
    }
    if (places.length > 1) {
      return { refusal: refuse('which-tab', 'Which tab: ' + listWords(tabTitlesOf(records, places)) + '?') };
    }
    return { place: places[0] };
  }

  function invite(input, records, now) {
    var found = personInOneTab(records, input, 'person');
    if (found.refusal) {
      return found.refusal;
    }
    var place = found.place;
    if (place.person.joined) {
      return refuse('joined', place.person.name + ' is already in');
    }
    var ops = [pendingOp({ kind: 'invite', spaceId: place.spaceId, personId: place.person.id }, now, idsFor(now))];
    var words = 'Invite for ' + place.person.name + ' opens in Split';
    return done(finish(records, ops, words, now), words);
  }

  function removePerson(input, records, now) {
    var found = personInOneTab(records, input, 'person');
    if (found.refusal) {
      return found.refusal;
    }
    var place = found.place;
    var me = Logic.meIn(records, place.spaceId);
    if (!Logic.isOwnerIn(records, place.spaceId)) {
      return refuse('not-owner', 'Only who made ' + Logic.tabTitle(records, place.spaceId) + ' can remove people');
    }
    var open = Logic.owes(records, place.spaceId, me, place.person.id) !== 0;
    var waiting = Logic.waitingPayment(records, place.spaceId, me, place.person.id) !== null || Logic.waitingPayment(records, place.spaceId, place.person.id, me) !== null;
    if (open || waiting) {
      return refuse('not-settled', 'Settle with ' + place.person.name + ' first');
    }
    var ops = [pendingOp({ kind: 'remove', spaceId: place.spaceId, personId: place.person.id }, now, idsFor(now))];
    var words = place.person.name + ' leaves ' + Logic.tabTitle(records, place.spaceId) + ' when Split opens';
    return done(finish(records, ops, words, now), words);
  }

  function nameTab(input, records, now) {
    var name = textOrNull(input.name);
    if (name === null) {
      return refuse('no-name', 'What name?');
    }
    var tab = tabOrLast(records, input.tab);
    if (tab.refusal) {
      return tab.refusal;
    }
    var before = Logic.tabTitle(records, tab.spaceId);
    var plan = Logic.planRename(records, tab.spaceId, Logic.capitalise(name));
    if (plan.problem) {
      return refuse(plan.problem, 'Which tab?');
    }
    var words = 'Named ' + before + ' ' + Logic.capitalise(name);
    return done(finish(records, plan.ops, words, now), words);
  }

  function leave(input, records, now) {
    var tab = tabSaid(records, input.tab);
    if (tab.refusal) {
      return tab.refusal;
    }
    if (tab.spaceId === null) {
      return refuse('no-tab', 'Which tab?');
    }
    var kind = input.report === true ? 'report' : 'leave';
    var ops = [pendingOp({ kind: kind, spaceId: tab.spaceId }, now, idsFor(now))];
    var words = (kind === 'report' ? 'Reports and leaves ' : 'Leaves ') + Logic.tabTitle(records, tab.spaceId) + ' when Split opens';
    return done(finish(records, ops, words, now), words);
  }

  /* ---------- Undo and settings ---------- */

  function undo(input, records, now) {
    var plan = Logic.planUndo(records, now, settingsOf(records));
    if (plan.problem) {
      return refuse('nothing', 'Nothing to undo');
    }
    return done(plan.ops, 'Undid ' + plan.text);
  }

  function setSetting(input, records, now) {
    var settings = settingsOf(records);
    if (!Logic.isChoice(input.field, input.value)) {
      return refuse('not-offered', 'That option isn’t offered');
    }
    if (input.field !== 'name' && settings[input.field] === input.value) {
      return refuse('nothing-to-change', 'Already set');
    }
    var next = Logic.settingsAfterChange(settings, input.field, input.value);
    var ops = [Logic.setOp(Logic.SETTINGS_KEY, Logic.settingsRecord(next))];
    var words = input.field === 'name' ? 'Your name is ' + next.name : 'Changed ' + input.field;
    return done(finish(records, ops, words, now), words);
  }

  /* ---------- What jess is told about this Sidekick's records ---------- */

  function buildContext(records) {
    var settings = settingsOf(records);
    var tabs = [];
    var ids = Logic.myTabs(records);
    for (var index = 0; index < ids.length; index += 1) {
      var spaceId = ids[index];
      var me = Logic.meIn(records, spaceId);
      var people = [];
      var others = Logic.othersIn(records, spaceId);
      for (var otherIndex = 0; otherIndex < others.length; otherIndex += 1) {
        var other = others[otherIndex];
        var owedToMe = Logic.owes(records, spaceId, other.id, me);
        people.push({ name: other.name, joined: other.joined, owesMe: money(records, owedToMe) });
      }
      var info = Logic.recordValue(records, Logic.sharedKey(spaceId, Logic.SPACE_INFO)) || {};
      tabs.push({ tab: Logic.tabTitle(records, spaceId), named: typeof info.name === 'string', people: people, myNet: money(records, Logic.netIn(records, spaceId, me)) });
    }
    var waiting = [];
    var toAnswer = Logic.waitingForMe(records);
    for (var waitIndex = 0; waitIndex < toAnswer.length; waitIndex += 1) {
      var payment = toAnswer[waitIndex];
      waiting.push(Logic.nameOf(records, payment.spaceId, payment.value.from) + ' paid you ' + money(records, payment.value.amount));
    }
    var last = Logic.lastTab(records);
    var undoRecord = Logic.recordValue(records, Logic.UNDO_KEY);
    var sums = Logic.totals(records);
    return {
      me: Logic.myName(records, settings) || null,
      net: money(records, sums.net),
      tabs: tabs,
      waitingForMyGotIt: waiting,
      lastTab: last === null ? null : Logic.tabTitle(records, last),
      canUndo: undoRecord ? undoRecord.text : null
    };
  }

  return {
    context: buildContext,
    handlers: {
      add_expense: addExpense,
      edit_expense: editExpense,
      delete_expense: deleteExpense,
      balances: balances,
      pay: pay,
      got_paid: gotPaid,
      confirm_payment: confirmPayment,
      decline_payment: declinePayment,
      add_people: addPeople,
      invite: invite,
      remove_person: removePerson,
      name_tab: nameTab,
      leave: leave,
      undo: undo,
      set_setting: setSetting
    }
  };
})();

if (typeof module !== 'undefined' && module.exports) {
  module.exports = MidasSidekickTools;
}
