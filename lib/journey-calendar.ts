import type { Advice, Itinerary } from "./journey.ts";
import { journeySummary, type SummaryOptions } from "./journey-summary.ts";

function calendarTime(time: number) {
  return new Date(time).toISOString().replace(/[-:]|\.\d{3}/g, "");
}

function escapeText(text: string) {
  return text.replaceAll("\\", "\\\\").replace(/\r\n|\r|\n/g, "\\n").replace(/[;,]/g, "\\$&");
}

const utf8 = new TextEncoder();
function foldLine(line: string) {
  if (utf8.encode(line).length <= 75) return line;
  let folded = "";
  let length = 0;
  for (const char of line) {
    const bytes = utf8.encode(char).length;
    if (length + bytes > 75) {
      folded += "\r\n ";
      length = 1;
    }
    folded += char;
    length += bytes;
  }
  return folded;
}

export function journeyCalendar(trip: Itinerary | Advice, options: SummaryOptions, createdAt = Date.now()) {
  const reverse = "train" in trip;
  const legs = "direct" in trip ? [trip.direct] : reverse ? [trip.metro, trip.train] : [trip.first, trip.second];
  const first = legs[0];
  const last = legs[legs.length - 1];
  const start = reverse ? trip.stationBy : first.departure;
  const origin = options.name(first.from);
  const destination = options.name(last.to);
  const title = `${options.demo ? "【示範】" : ""}${reverse ? "最晚到站｜" : ""}${origin} → ${destination}${first.estimated ? "（預估）" : ""}`;
  const rides = legs.flatMap((leg) => leg.metroChange ? [leg.metroChange.incoming, leg.metroChange.outgoing] : [leg]);
  const uid = [options.demo ? "demo" : "live", start, ...rides.flatMap((leg) =>
    [leg.from, leg.to, leg.departure, leg.arrival, leg.number ?? "metro"])].join("-");
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Rail Transfer TW//Journey Calendar//ZH-TW",
    "CALSCALE:GREGORIAN",
    "BEGIN:VEVENT",
    `UID:${escapeText(uid)}@rail-transfer-tw`,
    `DTSTAMP:${calendarTime(createdAt)}`,
    `DTSTART:${calendarTime(start)}`,
    ...(last.arrival > start ? [`DTEND:${calendarTime(last.arrival)}`] : []),
    `SUMMARY:${escapeText(title)}`,
    `LOCATION:${escapeText(reverse ? `捷運${origin}站` : origin)}`,
    `DESCRIPTION:${escapeText(journeySummary(trip, options))}`,
    "BEGIN:VALARM",
    "TRIGGER:-PT10M",
    "ACTION:DISPLAY",
    `DESCRIPTION:${escapeText(title)}`,
    "END:VALARM",
    "END:VEVENT",
    "END:VCALENDAR",
  ];
  return lines.map(foldLine).join("\r\n") + "\r\n";
}
