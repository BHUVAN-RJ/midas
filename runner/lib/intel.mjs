// The repair agent's read-only intel: a fixed catalog of documents, read whole or by section.
// Nothing outside the catalog can be read through it.
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { REPO_ROOT } from "./config.mjs";

export const INTEL_REPO_ROOT = process.env.MIDAS_INTEL_ROOT || join(homedir(), "code", "midas-intel");

// name -> { path, about }. Names are what the agent types.
export function intelCatalog({ repoRoot = REPO_ROOT, intelRoot = INTEL_REPO_ROOT } = {}) {
  return {
    writing: { path: join(repoRoot, "docs", "WRITING.md"), about: "Rules for every word on screen" },
    notifications: { path: join(repoRoot, "docs", "NOTIFICATIONS.md"), about: "The notification engine: reminder: records, repeats, limits" },
    "reminders-analysis": { path: join(intelRoot, "docs", "research", "reminders", "ANALYSIS.md"), about: "What users love and leave in 20 reminder apps" },
    "reminders-brief": { path: join(intelRoot, "docs", "research", "reminders", "BRIEF.md"), about: "The research brief for the Reminders Sidekick" },
    "reminders-group-a": { path: join(intelRoot, "docs", "research", "reminders", "group-a.md"), about: "Apple Reminders, Todoist, Things 3, TickTick, Due" },
    "reminders-group-b": { path: join(intelRoot, "docs", "research", "reminders", "group-b.md"), about: "Microsoft To Do, Google Tasks, Any.do, OmniFocus, RTM" },
    "reminders-group-c": { path: join(intelRoot, "docs", "research", "reminders", "group-c.md"), about: "Structured, Tiimo, GoodTask, 2Do, Galarm" },
    "reminders-group-d": { path: join(intelRoot, "docs", "research", "reminders", "group-d.md"), about: "Sorted3, NotePlan, Amazing Marvin, Akiflow, Habitica, Sunsama" },
    "primitives-brief": { path: join(intelRoot, "docs", "research", "primitives-BRIEF.md"), about: "What a Sidekick can and cannot do in the shell" },
    "ios-notifications": { path: join(intelRoot, "docs", "research", "ios-notifications-reference.md"), about: "Every way iOS can reach a user outside the app, and what Midas supports" },
    "design-process": { path: join(intelRoot, "docs", "process", "sidekick-design-process.md"), about: "How the Reminders Sidekick was designed" },
    // Split (founder build go, 2026-11-29): its primitive, the sharing protocol, its research
    "split-picks": { path: join(repoRoot, "docs", "primitives", "split-bills", "README.md"), about: "Split: the founder's locked picks P1-P10 and the words on screen" },
    "split-records": { path: join(repoRoot, "docs", "primitives", "split-bills", "records.md"), about: "Split: every record shape, shared and personal, and the settle confirm" },
    "split-recipe": { path: join(repoRoot, "docs", "primitives", "split-bills", "recipe.md"), about: "Split: the basic preset, what is on request, the build order" },
    "split-blocks-expense": { path: join(repoRoot, "docs", "primitives", "split-bills", "blocks", "expense.md"), about: "Split: split modes, penny rule, several payers, receipts, recurring bills, currency" },
    "split-blocks-balance": { path: join(repoRoot, "docs", "primitives", "split-bills", "blocks", "balance.md"), about: "Split: nets, per person with what for, simplify" },
    "split-blocks-settle": { path: join(repoRoot, "docs", "primitives", "split-bills", "blocks", "settle.md"), about: "Split: payments, pay links, remind to pay" },
    "split-blocks-history": { path: join(repoRoot, "docs", "primitives", "split-bills", "blocks", "history.md"), about: "Split: activity, undo, search, export" },
    sharing: { path: join(repoRoot, "docs", "SHARING.md"), about: "Sharing between people: spaces, invites, web guests, what the shell and server do" },
    "split-analysis": { path: join(intelRoot, "docs", "research", "split-bills", "ANALYSIS.md"), about: "What users love and leave in bill-splitting apps" },
    "split-apps": { path: join(intelRoot, "docs", "research", "split-bills", "apps-love-hate.md"), about: "Splitwise, Tricount, Settle Up and others, feature by feature; pay links" },
    "split-adding-people": { path: join(intelRoot, "docs", "research", "split-bills", "adding-people.md"), about: "How apps add people, and what iOS offers for it" },
    // Voice Notes (founder build go, 2026-11-28): its primitive, the founder's picks, its research
    "voice-notes-picks": { path: join(repoRoot, "docs", "primitives", "voice-notes", "build-contract.md"), about: "Voice Notes: the founder's picks, the records and what the Midas app records" },
    "voice-notes-records": { path: join(repoRoot, "docs", "primitives", "voice-notes", "records.md"), about: "Voice Notes: every record shape and field" },
    "voice-notes-recipe": { path: join(repoRoot, "docs", "primitives", "voice-notes", "recipe.md"), about: "Voice Notes: the basic preset, what is on request, the build order" },
    "voice-notes-shell": { path: join(repoRoot, "docs", "primitives", "voice-notes", "shell", "BUILT.md"), about: "Voice Notes: what the Midas app's recorder does, as built" },
    "voice-notes-analysis": { path: join(intelRoot, "docs", "research", "voice-notes", "ANALYSIS.md"), about: "What users love and leave in voice memo apps" },
    "voice-notes-apps": { path: join(intelRoot, "docs", "research", "voice-notes", "apps-and-patterns.md"), about: "Voice Memos, Just Press Record, Otter and others, feature by feature" },
    "voice-notes-users": { path: join(intelRoot, "docs", "research", "voice-notes", "users-love-hate.md"), about: "What users say about voice memo apps, in their words" },
    // Recipes' primitives (founder, 2026-11-28: built basic, the rest added through repair)
    "recipes-repair": { path: join(repoRoot, "docs", "primitives", "recipes", "repair.md"), about: "Recipes: what is built, and how to add each option (photos, tags, Cook Soon, units, cook view, ...)" },
    "recipes-records": { path: join(repoRoot, "docs", "primitives", "recipes", "records.md"), about: "Recipes: every record shape, the grocery hand-off" },
    "recipes-block-library": { path: join(repoRoot, "docs", "primitives", "recipes", "blocks", "library.md"), about: "Recipes: home list, order, search, tags, Cook Soon, favourites" },
    "recipes-block-add": { path: join(repoRoot, "docs", "primitives", "recipes", "blocks", "add.md"), about: "Recipes: adding (link, text, typing, photo, share, Paprika import, duplicates)" },
    "recipes-block-recipe": { path: join(repoRoot, "docs", "primitives", "recipes", "blocks", "recipe.md"), about: "Recipes: the recipe page (layout, scaling, units, cross off, notes, Trash)" },
    "recipes-block-cook": { path: join(repoRoot, "docs", "primitives", "recipes", "blocks", "cook.md"), about: "Recipes: cooking (cook view, screen on, step timers, amounts in steps)" },
    "recipes-block-groceries": { path: join(repoRoot, "docs", "primitives", "recipes", "blocks", "groceries.md"), about: "Recipes: Add to Groceries" },
    "recipes-block-look": { path: join(repoRoot, "docs", "primitives", "recipes", "blocks", "look.md"), about: "Recipes: look, light and dark, text size" },
    "recipes-block-outside": { path: join(repoRoot, "docs", "primitives", "recipes", "blocks", "outside.md"), about: "Recipes: widget, alarms, export, meal plan, sharing, Live Activity" },
    "recipes-analysis": { path: join(intelRoot, "docs", "research", "recipes", "ANALYSIS.md"), about: "What users love and leave in recipe apps" },
    "recipes-apps": { path: join(intelRoot, "docs", "research", "recipes", "APPS.md"), about: "Recipe apps compared, feature by feature" },
    "recipes-users": { path: join(intelRoot, "docs", "research", "recipes", "USERS.md"), about: "Recipe app users: what they ask for, in their words" },
    "recipes-tech": { path: join(intelRoot, "docs", "research", "recipes", "TECH.md"), about: "Recipe import, parsing, units, keep-awake: how it works" },
    // Timer's primitives (founder, 2026-11-28: built basic, the rest added through repair)
    "timer-repair": { path: join(repoRoot, "docs", "primitives", "study-timer", "repair.md"), about: "Timer: what is built, and how to add each option (more stats, streaks, a Live Activity, ...)" },
    "timer-records": { path: join(repoRoot, "docs", "primitives", "study-timer", "records.md"), about: "Timer: every record shape, the shape Daily Progress reads, the end alert" },
    "timer-recipe": { path: join(repoRoot, "docs", "primitives", "study-timer", "recipe.md"), about: "Timer: the basic preset, the presets, the tools" },
    "timer-block-run": { path: join(repoRoot, "docs", "primitives", "study-timer", "blocks", "run.md"), about: "Timer: start, pause, stop, countdown, stopwatch, pomodoro, overtime, +5" },
    "timer-block-tracks": { path: join(repoRoot, "docs", "primitives", "study-timer", "blocks", "tracks.md"), about: "Timer: tracks (subjects, tasks) and goals" },
    "timer-block-history": { path: join(repoRoot, "docs", "primitives", "study-timer", "blocks", "history.md"), about: "Timer: Today, Week, stats, editing and adding sessions, Still Going?" },
    "timer-block-outside": { path: join(repoRoot, "docs", "primitives", "study-timer", "blocks", "outside.md"), about: "Timer: end alert, widget, Live Activity, controls, Siri" },
    "timer-block-look": { path: join(repoRoot, "docs", "primitives", "study-timer", "blocks", "look.md"), about: "Timer: faces, themes, layout, settings, presets" },
    "timer-block-extras": { path: join(repoRoot, "docs", "primitives", "study-timer", "blocks", "extras.md"), about: "Timer: options only on request (stakes, groups, focus blocking, ...) and the never list" },
    "timer-live-timer": { path: join(repoRoot, "docs", "primitives", "study-timer", "shell", "live-timer.md"), about: "Timer: the Live Activity a running timer needs from the shell" },
    "timer-controls": { path: join(repoRoot, "docs", "primitives", "study-timer", "shell", "timer-controls.md"), about: "Timer: widget start button, Control Center, Siri: what the shell lacks" },
    "timer-analysis": { path: join(intelRoot, "docs", "research", "study-timer", "ANALYSIS.md"), about: "What users love and leave in study and focus timers" },
    "timer-apps": { path: join(intelRoot, "docs", "research", "study-timer", "group-a-apps.md"), about: "Study timer apps compared, feature by feature" },
    "timer-loves": { path: join(intelRoot, "docs", "research", "study-timer", "group-b-loves.md"), about: "What timer users love, in their words" },
    "timer-hates": { path: join(intelRoot, "docs", "research", "study-timer", "group-c-hates.md"), about: "What timer users hate, in their words" },
    "timer-platform": { path: join(intelRoot, "docs", "research", "study-timer", "group-d-platform.md"), about: "iOS timers: Live Activities, AlarmKit, background, what works" },
    // Daily Progress (founder, 2026-11-30, pick 7): its primitive and research, for its own agent
    "progress-primitive": { path: join(repoRoot, "docs", "primitives", "daily-progress", "README.md"), about: "Daily Progress: the block index (every option, core or on request) and where each lives" },
    "progress-records": { path: join(repoRoot, "docs", "primitives", "daily-progress", "records.md"), about: "Daily Progress: every record shape, the review reminder, what it reads from To-Do and Timer" },
    "progress-recipe": { path: join(repoRoot, "docs", "primitives", "daily-progress", "recipe.md"), about: "Daily Progress: the basic preset and the build order" },
    "progress-checklist": { path: join(repoRoot, "docs", "primitives", "daily-progress", "checklist.md"), about: "Daily Progress: the completeness checklist" },
    "progress-block-goals": { path: join(repoRoot, "docs", "primitives", "daily-progress", "blocks", "goals.md"), about: "Daily Progress: goals (cap, add, kinds, log, edit, reorder, priority, long goals)" },
    "progress-block-day": { path: join(repoRoot, "docs", "primitives", "daily-progress", "blocks", "day.md"), about: "Daily Progress: the day (ring, when it counts, all done, unfinished, yesterday, wins, tomorrow)" },
    "progress-block-streak": { path: join(repoRoot, "docs", "primitives", "daily-progress", "blocks", "streak.md"), about: "Daily Progress: streaks (quiet count, rest days, best, freeze, repair, weekly quota)" },
    "progress-block-review": { path: join(repoRoot, "docs", "primitives", "daily-progress", "blocks", "review.md"), about: "Daily Progress: the evening review, mood, note, week, history, export" },
    "progress-block-sources": { path: join(repoRoot, "docs", "primitives", "daily-progress", "blocks", "sources.md"), about: "Daily Progress: Timer minutes, To-Do counts, Apple Health" },
    "progress-block-outside": { path: join(repoRoot, "docs", "primitives", "daily-progress", "blocks", "outside.md"), about: "Daily Progress: evening reminder, morning prompt, widget, jess tools, Live Activity, share" },
    "progress-block-settings": { path: join(repoRoot, "docs", "primitives", "daily-progress", "blocks", "settings.md"), about: "Daily Progress: Make It Yours, first open, navigation, look" },
    "progress-cross-read": { path: join(repoRoot, "docs", "primitives", "daily-progress", "shell", "cross-sidekick-read.md"), about: "Daily Progress: reading To-Do and Timer through the shell, consent" },
    "progress-health": { path: join(repoRoot, "docs", "primitives", "daily-progress", "shell", "health-progress.md"), about: "Daily Progress: Apple Health as progress (shell work, on request)" },
    "progress-analysis": { path: join(intelRoot, "docs", "research", "daily-progress", "ANALYSIS.md"), about: "What users love and leave in daily goal and progress apps" },
    "progress-apps": { path: join(intelRoot, "docs", "research", "daily-progress", "group-a-daily-goals-apps.md"), about: "Daily goal apps compared, feature by feature" },
    "progress-streaks": { path: join(intelRoot, "docs", "research", "daily-progress", "group-b-streaks-progress-review.md"), about: "Streaks, progress views and reviews across apps" },
    "progress-users": { path: join(intelRoot, "docs", "research", "daily-progress", "group-c-user-voice.md"), about: "What daily goal app users say, in their words" },
    // Groceries (founder, 2026-11-30, pick 7): its primitive and research, for its own agent
    "grocery-primitive": { path: join(repoRoot, "docs", "primitives", "grocery", "README.md"), about: "Groceries: the block index (every option, core or on request) and where each lives" },
    "grocery-records": { path: join(repoRoot, "docs", "primitives", "grocery", "records.md"), about: "Groceries: every record shape, the Recipes hand-off" },
    "grocery-recipe": { path: join(repoRoot, "docs", "primitives", "grocery", "recipe.md"), about: "Groceries: the basic preset and the build order" },
    "grocery-checklist": { path: join(repoRoot, "docs", "primitives", "grocery", "checklist.md"), about: "Groceries: the completeness checklist" },
    "grocery-block-add": { path: join(repoRoot, "docs", "primitives", "grocery", "blocks", "add.md"), about: "Groceries: adding items (one line, amounts, merging, suggestions)" },
    "grocery-block-list": { path: join(repoRoot, "docs", "primitives", "grocery", "blocks", "list.md"), about: "Groceries: the list (grouping, learned aisles, aisle order, a row's amount, recipe tag and note)" },
    "grocery-block-item": { path: join(repoRoot, "docs", "primitives", "grocery", "blocks", "item.md"), about: "Groceries: the item card, photo, price" },
    "grocery-block-cart": { path: join(repoRoot, "docs", "primitives", "grocery", "blocks", "cart.md"), about: "Groceries: where ticked items go, Undo, Clear Cart, swipes, long press, drag" },
    "grocery-block-recipes": { path: join(repoRoot, "docs", "primitives", "grocery", "blocks", "recipes.md"), about: "Groceries: items from Recipes, removing a recipe's items, staples, pantry" },
    "grocery-block-look": { path: join(repoRoot, "docs", "primitives", "grocery", "blocks", "look.md"), about: "Groceries: look, theme, accent, text size, Make It Yours, presets" },
    "grocery-block-outside": { path: join(repoRoot, "docs", "primitives", "grocery", "blocks", "outside.md"), about: "Groceries: widget, voice through jess, location, Watch, notifications" },
    "grocery-block-more": { path: join(repoRoot, "docs", "primitives", "grocery", "blocks", "more.md"), about: "Groceries: several lists, stores, a shared list, who added" },
    "grocery-widget-sort": { path: join(repoRoot, "docs", "primitives", "grocery", "shell", "widget-sort.md"), about: "Groceries: the widget's order and what the shell lacks" },
    "grocery-analysis": { path: join(intelRoot, "docs", "research", "grocery", "ANALYSIS.md"), about: "What users love and leave in grocery list apps" },
    "grocery-apps": { path: join(intelRoot, "docs", "research", "grocery", "apps-love-hate.md"), about: "Grocery list apps compared, what users love and hate" },
    "grocery-sharing": { path: join(intelRoot, "docs", "research", "grocery", "sharing-and-recipe-import.md"), about: "Grocery list sharing and recipe import: how apps do it" },
    // Daily Planner (founder, 2026-12-03, "build this daily planner sidekick"): its primitive and
    // research, for its own agent
    "planner-primitive": { path: join(repoRoot, "docs", "primitives", "daily-planner", "README.md"), about: "Daily Planner: the block index (every option, core or on request) and where each lives" },
    "planner-records": { path: join(repoRoot, "docs", "primitives", "daily-planner", "records.md"), about: "Daily Planner: every record shape, alerts from a task, time zones" },
    "planner-recipe": { path: join(repoRoot, "docs", "primitives", "daily-planner", "recipe.md"), about: "Daily Planner: the Structured preset, theme tokens and the build order" },
    "planner-checklist": { path: join(repoRoot, "docs", "primitives", "daily-planner", "checklist.md"), about: "Daily Planner: the 56-item completeness checklist, with a test for each" },
    "planner-block-day": { path: join(repoRoot, "docs", "primitives", "daily-planner", "blocks", "day-view.md"), about: "Daily Planner: the day view (timeline, all-day row)" },
    "planner-block-time": { path: join(repoRoot, "docs", "primitives", "daily-planner", "blocks", "time.md"), about: "Daily Planner: now line, time left, free time, capacity, overlaps" },
    "planner-block-capture": { path: join(repoRoot, "docs", "primitives", "daily-planner", "blocks", "capture.md"), about: "Daily Planner: adding a task, pickers, inbox, drag onto a time" },
    "planner-block-rescheduling": { path: join(repoRoot, "docs", "primitives", "daily-planner", "blocks", "rescheduling.md"), about: "Daily Planner: move, resize, roll-over, shift the rest" },
    "planner-block-item": { path: join(repoRoot, "docs", "primitives", "daily-planner", "blocks", "item.md"), about: "Daily Planner: a task's colour, icon, time, completion, subtasks" },
    "planner-block-outside": { path: join(repoRoot, "docs", "primitives", "daily-planner", "blocks", "outside.md"), about: "Daily Planner: notifications, widget, Live Activity, Watch" },
    "planner-analysis": { path: join(intelRoot, "docs", "research", "daily-planner", "ANALYSIS.md"), about: "What users love and leave in daily planner apps" },
    "planner-structured": { path: join(intelRoot, "docs", "research", "daily-planner", "structured-ui-teardown.md"), about: "Structured, screen by screen: the look the planner follows" },
    // Grounding (founder, 2026-12-19, staging round): its primitive and research, for its own agent
    "grounding-primitive": { path: join(repoRoot, "docs", "primitives", "grounding", "README.md"), about: "Grounding: the block index (every option, core or on request) and where each lives" },
    "grounding-records": { path: join(repoRoot, "docs", "primitives", "grounding", "records.md"), about: "Grounding: every record shape, the haptics and lock requests" },
    "grounding-recipe": { path: join(repoRoot, "docs", "primitives", "grounding", "recipe.md"), about: "Grounding: the build order, palettes, pictures and poses" },
    "grounding-checklist": { path: join(repoRoot, "docs", "primitives", "grounding", "checklist.md"), about: "Grounding: the completeness checklist (G1-G31), with status and test for each" },
    "grounding-block-activities": { path: join(repoRoot, "docs", "primitives", "grounding", "blocks", "activities.md"), about: "Grounding: every activity (breath, guided, taps), its steps, picture and haptics" },
    "grounding-block-outside": { path: join(repoRoot, "docs", "primitives", "grounding", "blocks", "outside.md"), about: "Grounding: widget, voice through jess, haptics, lock, offline, what the shell lacks" },
    "grounding-analysis": { path: join(intelRoot, "docs", "research", "grounding", "ANALYSIS.md"), about: "Grounding research: techniques and evidence, habits, completeness, against Midas" },
    "grounding-apps": { path: join(intelRoot, "docs", "research", "grounding", "APPS.md"), about: "Grounding and panic apps compared: what users love and leave" },
    // Journal (staging round, founder 2026-12-18/19): its primitive and research, for its own agent
    "journal-primitive": { path: join(repoRoot, "docs", "primitives", "journal", "README.md"), about: "Journal: the block index (every option, core or on request) and where each lives" },
    "journal-records": { path: join(repoRoot, "docs", "primitives", "journal", "records.md"), about: "Journal: every record shape, the 4 AM day, long answers in pieces" },
    "journal-recipe": { path: join(repoRoot, "docs", "primitives", "journal", "recipe.md"), about: "Journal: the default questions, screens, look and the build order" },
    "journal-checklist": { path: join(repoRoot, "docs", "primitives", "journal", "checklist.md"), about: "Journal: the completeness checklist from the research, with status and test for each" },
    "journal-analysis": { path: join(intelRoot, "docs", "research", "journal", "ANALYSIS.md"), about: "Journaling: what works, why people stop, privacy, AI, checklist against Midas" },
    "journal-apps": { path: join(intelRoot, "docs", "research", "journal", "APPS.md"), about: "Journal apps compared: what users love and leave" },
    // Photo Reel (founder, 2026-12-19, staging round): its primitive and research, for its own agent
    "reel-primitive": { path: join(repoRoot, "docs", "primitives", "photo-reel", "README.md"), about: "Photo Reel: the founder's decisions, the block index, what is in and out" },
    "reel-records": { path: join(repoRoot, "docs", "primitives", "photo-reel", "records.md"), about: "Photo Reel: every record shape (posts, stories, comments, seen), shared and personal" },
    "reel-recipe": { path: join(repoRoot, "docs", "primitives", "photo-reel", "recipe.md"), about: "Photo Reel: the default look, theme tokens and the build order" },
    "reel-checklist": { path: join(repoRoot, "docs", "primitives", "photo-reel", "checklist.md"), about: "Photo Reel: the completeness checklist, with where each item lives" },
    "reel-block-post": { path: join(repoRoot, "docs", "primitives", "photo-reel", "blocks", "post.md"), about: "Photo Reel: posting photos and videos, shrink, carousel, caption, delete" },
    "reel-block-feed": { path: join(repoRoot, "docs", "primitives", "photo-reel", "blocks", "feed.md"), about: "Photo Reel: feed, stories row, profile grid, comments, new markers" },
    "reel-block-people": { path: join(repoRoot, "docs", "primitives", "photo-reel", "blocks", "people.md"), about: "Photo Reel: who sees whom (one space per pair), invites, guests, notify" },
    "reel-analysis": { path: join(intelRoot, "docs", "research", "photo-feed", "ANALYSIS.md"), about: "Photo feed: completeness and what Midas has or lacks" },
    "reel-apps": { path: join(intelRoot, "docs", "research", "photo-feed", "APPS.md"), about: "Instagram, BeReal, Retro, Locket and others: what users love and leave" },
    // Habits (founder, 2026-12-19, staging round): its primitive and research, for its own agent
    "habits-primitive": { path: join(repoRoot, "docs", "primitives", "habits", "README.md"), about: "Habits: the block index (every option, core or on request) and where each lives" },
    "habits-records": { path: join(repoRoot, "docs", "primitives", "habits", "records.md"), about: "Habits: every record shape, day keys and the 4 AM day, the shared copy" },
    "habits-recipe": { path: join(repoRoot, "docs", "primitives", "habits", "recipe.md"), about: "Habits: the look, the build order and the defaults picked" },
    "habits-checklist": { path: join(repoRoot, "docs", "primitives", "habits", "checklist.md"), about: "Habits: the completeness checklist from the research, each with its state and test" },
    "habits-block-today": { path: join(repoRoot, "docs", "primitives", "habits", "blocks", "today.md"), about: "Habits: Today, check-in and undo, yesterday, not today, paused" },
    "habits-block-progress": { path: join(repoRoot, "docs", "primitives", "habits", "blocks", "progress.md"), about: "Habits: days done, the soft run with grace, this week, the calendar" },
    "habits-block-schedule": { path: join(repoRoot, "docs", "primitives", "habits", "blocks", "schedule.md"), about: "Habits: every day, chosen days, N times a week, cue, pause, archive" },
    "habits-block-sharing": { path: join(repoRoot, "docs", "primitives", "habits", "blocks", "sharing.md"), about: "Habits: sharing a habit with friends, read only, the space mirror" },
    "habits-block-outside": { path: join(repoRoot, "docs", "primitives", "habits", "blocks", "outside.md"), about: "Habits: the daily reminder, the widget, jess tools" },
    "habits-analysis": { path: join(intelRoot, "docs", "research", "habits", "ANALYSIS.md"), about: "Habit formation evidence, completeness checklist, against Midas" },
    "habits-apps": { path: join(intelRoot, "docs", "research", "habits", "APPS.md"), about: "Habit apps compared: what users love and leave" },
  };
}

export function markdownHeadings(text) {
  const headings = [];
  const lines = text.split("\n");
  for (const line of lines) {
    const headingMatch = /^(#{1,6})\s+(.*)$/.exec(line);
    if (headingMatch !== null) {
      headings.push({ level: headingMatch[1].length, title: headingMatch[2].trim() });
    }
  }
  return headings;
}

// The section under a heading (matched case-insensitively, by containing the given text), up to
// the next heading of the same or higher level. Null when no heading matches.
export function markdownSection(text, headingQuery) {
  const lines = text.split("\n");
  const wanted = headingQuery.trim().toLowerCase();
  let startIndex = -1;
  let startLevel = 0;
  for (let index = 0; index < lines.length; index += 1) {
    const headingMatch = /^(#{1,6})\s+(.*)$/.exec(lines[index]);
    if (headingMatch !== null && headingMatch[2].trim().toLowerCase().includes(wanted)) {
      startIndex = index;
      startLevel = headingMatch[1].length;
      break;
    }
  }
  if (startIndex === -1) {
    return null;
  }
  let endIndex = lines.length;
  for (let index = startIndex + 1; index < lines.length; index += 1) {
    const headingMatch = /^(#{1,6})\s+/.exec(lines[index]);
    if (headingMatch !== null && headingMatch[1].length <= startLevel) {
      endIndex = index;
      break;
    }
  }
  return lines.slice(startIndex, endIndex).join("\n");
}

// Returns { text } or { problem }. Only names from the catalog; a path is never accepted.
export function readIntel({ name, section = null, catalog = intelCatalog() }) {
  if (!Object.hasOwn(catalog, name)) {
    return { problem: `unknown document "${name}"; run: intel list` };
  }
  const entry = catalog[name];
  if (!existsSync(entry.path)) {
    return { problem: `"${name}" is not on this machine` };
  }
  const text = readFileSync(entry.path, "utf8");
  if (section === null) {
    return { text };
  }
  const sectionText = markdownSection(text, section);
  if (sectionText === null) {
    const headings = markdownHeadings(text);
    const headingList = headings.map(function formatHeading(heading) {
      return `${"#".repeat(heading.level)} ${heading.title}`;
    });
    return { problem: `no heading matching "${section}" in ${name}. Headings:\n${headingList.join("\n")}` };
  }
  return { text: sectionText };
}

// The listing shown by `intel list`.
export function describeCatalog(catalog = intelCatalog()) {
  const lines = [];
  for (const [name, entry] of Object.entries(catalog)) {
    const available = existsSync(entry.path);
    const marker = available ? "" : "  (not on this machine)";
    lines.push(`${name}: ${entry.about}${marker}`);
    if (available) {
      const headings = markdownHeadings(readFileSync(entry.path, "utf8"));
      const topHeadings = headings.filter(function keepTopLevels(heading) {
        return heading.level <= 2;
      });
      for (const heading of topHeadings) {
        lines.push(`    ${heading.title}`);
      }
    }
  }
  return lines.join("\n");
}
