# Records: recipe book primitive

Record shapes a recipe-book Sidekick keeps through `store` (`shell/sdk/midas-store.js`). Each
prefix is a JSON Schema in the manifest's `types`; the shell stamps `$type` and rejects a record
that does not fit. Max 64 KB per record; photos go through `store.putFile` and the record holds
`file:<id>`. A field with no value is left out, never `null`. Written 2026-11-28.

## 1. `recipe:<id>` (`recipes.recipe`)

| Field | Type | Meaning |
|---|---|---|
| `title` | string, required | The recipe's name |
| `photo` | `file:<id>` | Main photo (imported or taken) |
| `source` | `{ url, site }` | Where it came from; `site` is the host shown under the title |
| `servings` | number | What the recipe makes, as written (base for scaling) |
| `yieldText` | string | The yield as written when it is not servings ("12 cookies") |
| `prepMin`, `cookMin`, `totalMin` | number | Minutes |
| `ingredients` | `[Ingredient]` | In order; see below |
| `steps` | `[{ id, text, section? }]` | In order; `section` is a header ("For the sauce") |
| `notes` | string | The person's own notes ("less sugar next time") |
| `tags` | `[string]` | Free words ("dinner", "chicken"); the filter chips |
| `favorite` | boolean | RC-LIB-06 (on request) |
| `cookSoon` | boolean | On the Cook Soon shelf (RC-LIB-05) and the widget |
| `cookedCount` | number | Times marked cooked |
| `lastCookedAt` | ISO time | Last "Cooked" mark; the home order "Cooked lately" |
| `servingsUsed` | number | The servings last chosen; the page opens at it |
| `importedFrom` | `url` / `text` / `typed` / `photo` / `paprika` / `mela` / `share` | How it came in |
| `createdAt`, `updatedAt` | ISO time | |
| `deletedAt` | ISO time | In the Trash since then; removed when the page opens 30 days later |

**Ingredient** `{ id, line, qty?, qtyMax?, unit?, name?, note?, section?, scale? }`:

- `line` (required) is the text as written ("2-3 cloves garlic, minced"). Always kept; shown when
  the parse is unsure; what the person edits.
- `qty` and `qtyMax` (a range), `unit`, `name`, `note`: the parse of `line` (TECH.md 4). Fractions
  are decimals (1½ → 1.5).
- `section`: a header inside the list ("For the dressing").
- `scale: false` for lines never scaled ("salt to taste", "pinch", "for serving").
- `id` is stable: the cross-off state and the grocery hand-off key on it.

Cross-off state (RC-REC-04, RC-COOK-01) is page memory only for the session, not a record (a
crossed-off ingredient is a cooking moment, not data). Proposal; on request it becomes
`cooking:<recipeId>` so it survives the page closing mid-cook.

## 2. `grocery-add:<id>` (`recipes.groceryAdd`), the hand-off to Grocery

Agreed with the grocery agent, 2026-11-28 (grocery primitive `records.md` section 5). One record
per send. Grocery reads it (cross-Sidekick read), merges with what is listed, picks the list,
and marks it used with its own `taken:<grocery-add id>`; recipes never deletes it before then.

```json
{
  "items": [
    { "name": "Flour", "qty": 200, "unit": "g", "note": "sifted",
      "line": "200 g plain flour, sifted", "aisle": "pantry" }
  ],
  "source": { "kind": "recipe", "id": "recipe:7f3a", "title": "Lemon pancakes" },
  "createdAt": "2026-11-28T18:00:00.000Z"
}
```

- Per item only `name` is required. `qty` > 0. `unit` one of `g kg ml l tsp tbsp cup oz lb pack
  can bunch`, else free text up to 20 characters ("clove", "pinch"); left out for counts ("2
  eggs"). `note` up to 500. `line` is the original text. `aisle` a hint from `produce bakery meat
  dairy frozen pantry snacks drinks household personal other`. Max 200 items. No `list` field.
- Recipes sends each ingredient as written, no pre-merge (Grocery merges). Ranges send the upper
  bound as `qty`, `line` keeps the range. "To taste" lines send no `qty`. A scaled recipe sends
  the scaled `qty`; `line` stays the original.
- Unticked items are not sent (RC-GROC-01). Removing a recipe's items is Grocery's (`from`).

## 3. `reminder:timer-<id>` (`recipes.timer`), a step timer

The notification engine as built (`docs/NOTIFICATIONS.md` 4.2): `at` (now + duration), `title`
("Bake: Lemon pancakes"), `notes` (the step text, cut to 120 characters), `timeZone`,
`reminderType` (`alarm` basic, rings through Silent; `timeSensitive` on request), plus the
Sidekick's own fields `recipe` (`recipe:<id>`), `step` (step id), `minutes`. Cancel = delete the
record. Done = `done: true` (written by the shell from the alarm's Stop). Timers older than a day
are deleted when the page opens.

## 4. `settings:self` (`recipes.settings`, Make It Yours)

Every variation is one field. Basic value first.

| Field | Values (basic first) | Block |
|---|---|---|
| `look` | `clean`, `cookbook`, `kitchen` | RC-LOOK-01 |
| `theme` | `auto`, `light`, `dark` | RC-LOOK-02 |
| `textSize` | `m`, `l`, `xl`, `s` | RC-LOOK-03 |
| `home` | `list`, `grid`, `cards` | RC-LIB-01 |
| `order` | `cooked`, `az`, `added` | RC-LIB-02 |
| `tags` | `true`, `false` | RC-LIB-04 |
| `cookSoon` | `true`, `false` | RC-LIB-05 |
| `layout` | `stack`, `tabs` | RC-REC-01 |
| `scaleStyle` | `stepper`, `chips` | RC-REC-02 |
| `units` | `asWritten`, `metric`, `us` | RC-REC-03 |
| `crossOff` | `both`, `steps`, `ingredients`, `off` | RC-REC-04 |
| `cookView` | `oneStep`, `scroll` | RC-COOK-01 |
| `keepAwake` | `true`, `false` | RC-COOK-02 |
| `timers` | `alarm`, `notification`, `off` | RC-COOK-03 |
| `stepAmounts` | `true`, `false` | RC-COOK-04 |
| `groceryTick` | `staplesOff`, `allOn`, `allOff` | RC-GROC-01, 02 |
| `staples` | `[string]`, basic `["salt", "pepper", "olive oil", "oil", "water"]` | RC-GROC-02 |
| `preset` | `basic`, `cookbook`, `kitchen`, `custom` | RC-LOOK-04 |

## 5. `request:<id>` (shell and backend requests)

| `kind` | Written when | Filled by | Brief |
|---|---|---|---|
| `recipe.import-url` `{ url }` | Paste a link (RC-ADD-01) | backend: fetch, JSON-LD, LLM fallback; writes `result` (a recipe draft) and `status` | `shell/recipe-import.md` |
| `recipe.import-text` `{ text }` | Paste text (RC-ADD-02) when the page's own parser is unsure | backend LLM | `shell/recipe-import.md` |
| `recipe.import-photo` `{ file }` | Photo (RC-ADD-04, on request) | backend vision LLM | `shell/recipe-import.md` |
| `screen.keep-awake` `{ on }` | Cook view opens / closes (RC-COOK-02) | shell: `isIdleTimerDisabled` while this Sidekick is in front | `shell/keep-awake.md` |

`status`: `pending` → `done` / `failed` (with `reason`: `blocked`, `no-recipe`, `offline`). The
page deletes a request after reading its result.

## 6. `widget:cook-soon`

The widget description (`docs/WIDGETS.md`); see RC-OUT-01.
