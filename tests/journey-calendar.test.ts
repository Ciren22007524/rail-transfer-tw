import assert from "node:assert/strict";
import { test } from "node:test";
import { demoCatalog, demoSearch, sample } from "../lib/demo.ts";
import { journeyCalendar } from "../lib/journey-calendar.ts";
import { instant } from "../lib/journey.ts";

const date = "2026-12-10";
const query = { ...sample, date };
const options = {
  date,
  name: (id: string) => [...demoCatalog.rail, ...demoCatalog.metro].find((station) => station.id === id)?.name ?? id,
  demo: true,
};
const unfold = (calendar: string) => calendar.replace(/\r\n /g, "");

test("calendar keeps the correct date across midnight and includes a reminder", () => {
  const [trip] = demoSearch({ ...query, time: "23:30" }).matches!;
  const calendar = journeyCalendar(trip, options, instant(date, "12:00"));
  const text = unfold(calendar);
  assert.match(text, /DTSTAMP:20261210T040000Z\r\n/);
  assert.match(text, /DTSTART:20261210T154100Z\r\nDTEND:20261210T165700Z\r\n/);
  assert.match(text, /SUMMARY:【示範】頭家厝 → 新竹/);
  assert.match(text, /豐原 次日 00:10 → 新竹 次日 00:57/);
  assert.match(text, /BEGIN:VALARM\r\nTRIGGER:-PT10M\r\nACTION:DISPLAY/);
  assert.ok(calendar.split("\r\n").every((line) => Buffer.byteLength(line) <= 75));
  assert.ok(calendar.endsWith("END:VCALENDAR\r\n"));
});

test("a reverse calendar event starts at the most recent recommended metro arrival", () => {
  const advice = demoSearch({ ...query, mode: "reverse", origin: "R12", transfer: "1040", train: `${date}/117` }).advice!;
  const text = unfold(journeyCalendar(advice, options));
  assert.match(text, /DTSTART:20261210T003400Z\r\nDTEND:20261210T020300Z/);
  assert.match(text, /SUMMARY:【示範】最晚到站｜雙連 → 新竹（預估）/);
  assert.match(text, /LOCATION:捷運雙連站/);
  assert.match(text, /最晚建議到達捷運雙連站 08:34（預估）/);
});

test("escapes text delimiters and preserves the event identity on redownload", () => {
  const [trip] = demoSearch(query).matches!;
  const escaped = { ...options, name: () => "甲,乙;丙\\丁\n甲" };
  const download = (time: string) => unfold(journeyCalendar(trip, escaped, instant(date, time)));
  const first = download("12:00");
  const second = download("12:30");
  assert.ok(first.includes("LOCATION:甲\\,乙\\;丙\\\\丁\\n甲\r\n"));
  assert.equal(first.match(/^UID:.+$/m)?.[0], second.match(/^UID:.+$/m)?.[0]);
});
