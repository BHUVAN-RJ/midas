# Block: looking back

## Calendar (founder's pick B1, 2026-12-19)

A month grid; a dot under each day with something written; today outlined; future days disabled;
‹ › for months (no months after this one). `week.start` picks Sunday or Monday first. Under it,
"N days written" in total. No streak anywhere (founder: "Calendar, no streak"); a gap is just a day
without a dot.

## Search

The search box over the calendar searches every answer of every year on the phone (all words must
appear; case ignored). Results: the day and the start of the first matching answer; a tap opens the
day. Nothing is sent anywhere. Not a tool: a tool would hand entry text to a model.

## On This Day

On Today, under the questions: entries from this date 1 to 10 years back, each answer's question
and its first 280 characters; a tap opens that day. Feb 29 shows only in leap years. A day's
"Hide From On This Day" leaves it out (a painful anniversary, research 3.3 item 6); "Show in On
This Day" puts it back.

## Look Back on the Week

Offered on `lookBack.day` (default Sunday) and the day after, until a weekly answer is written in
the last 7 days; also always from ? → Look Back Now. "This Week" lists the last 7 days' evening
answers grouped by question (what kept coming up), then the weekly questions one at a time.

## On request

Export everything (text and JSON through `navigator.share`, research F11), import Day One JSON or
Apple Journal ZIP (file input; one answer record per imported entry, split like any long answer),
a Recently Deleted screen over the `hidden:` records.
