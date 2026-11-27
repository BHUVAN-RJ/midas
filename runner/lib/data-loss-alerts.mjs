// Data-loss complaints reach the founder's Mac (founder, 2026-11-26, decision j). When a person's
// repair words read as data loss ("my reminders are gone", "you deleted my stuff"), the Worker
// flags the report and adds a founder alert (backend/src/repair-sort.ts, GET /repairs/alerts). The
// runner asks each environment between jobs, shows each alert as a Mac notification (the same
// path as every job notification, notify.mjs) and marks it delivered, so each shows once.
// Kept self-contained (no import from backend/): the runner folder is also run on its own.
import { macNotification } from "./notify.mjs";

export const DATA_LOSS_TITLE = "Data loss reported";
const MAX_WORDS_SHOWN = 140;

export function dataLossNotification(alert, environmentName) {
  const words = String(alert.words ?? "").replace(/\s+/g, " ").slice(0, MAX_WORDS_SHOWN);
  const where = environmentName ? ` (${environmentName})` : "";
  return { title: `${DATA_LOSS_TITLE}: ${alert.sidekickId}${where}`, body: `"${words}" · ${alert.userId} · report ${alert.reportId}` };
}

// deps: { backends, notify?, onError? }. One environment or one alert failing never stops the
// others; an alert whose delivery mark fails shows again next time (better twice than never).
// Returns the number of alerts shown.
export async function showDataLossAlerts({ backends, notify = macNotification, onError = () => {} }) {
  let shown = 0;
  for (const backend of backends) {
    if (typeof backend.listAlerts !== "function") {
      continue;
    }
    let alerts = [];
    try {
      alerts = await backend.listAlerts();
    } catch (error) {
      onError(new Error(`${backend.environment}: ${error.message}`));
      continue;
    }
    for (const alert of alerts) {
      try {
        await notify(dataLossNotification(alert, backend.environment));
        shown += 1;
        await backend.markEventDelivered(alert.id);
      } catch (error) {
        onError(new Error(`${backend.environment}: data-loss alert ${alert.id}: ${error.message}`));
      }
    }
  }
  return shown;
}
