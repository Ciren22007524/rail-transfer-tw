import { displayTime, metroChangeWait, type Advice, type Itinerary, type Leg } from "./journey.ts";

export type SummaryOptions = {
  date: string;
  name: (id: string) => string;
  demo: boolean;
};

export function journeySummary(trip: Itinerary | Advice, { date, name, demo }: SummaryOptions) {
  const time = (value: number) => displayTime(value, date);
  const service = (leg: Leg) => `${leg.label}${leg.number ? ` ${leg.number} 次` : ""}${leg.estimated ? "（預估）" : ""}`;
  const legLine = (leg: Leg) => `${service(leg)}｜${name(leg.from)} ${time(leg.departure)} → ${name(leg.to)} ${time(leg.arrival)}`;
  const backupLine = (leg?: Leg) => leg
    ? `錯過後可搭 ${service(leg)}｜${name(leg.from)} ${time(leg.departure)} → ${name(leg.to)} ${time(leg.arrival)}`
    : "查詢範圍內無後續班次";
  function rideLines(leg: Leg) {
    const change = leg.metroChange;
    return change ? [
      legLine(change.incoming),
      `${name(change.outgoing.from)}捷運換線｜步行 ${change.walking} 分鐘・候車 ${metroChangeWait(change)} 分鐘${leg.estimated ? "（預估）" : ""}`,
      legLine(change.outgoing),
    ] : [legLine(leg)];
  }

  const lines = ["路網｜行程摘要", `搭乘日期 ${date.replaceAll("-", "/")}（台灣時間）`];
  if (demo) lines.unshift("【示範資料，請勿用於實際搭乘】");

  if ("direct" in trip) {
    if (trip.direct.metroChange) lines.push(...rideLines(trip.direct));
    else lines.push(`直達｜${legLine(trip.direct)}`);
  } else if ("train" in trip) {
    const estimate = trip.metro.estimated ? "（預估）" : "";
    lines.push(
      `最晚建議到達捷運${name(trip.metro.from)}站 ${time(trip.stationBy)}${estimate}`,
      ...rideLines(trip.metro),
      `${name(trip.train.from)}轉乘｜捷運最晚抵達 ${time(trip.arriveBy)}・${trip.metro.estimated ? "預估餘裕" : "轉乘餘裕"} ${trip.spareMinutes} 分鐘`,
      legLine(trip.train),
      backupLine(trip.backup),
    );
  } else {
    lines.push(
      ...rideLines(trip.first),
      `${name(trip.second.from)}轉乘｜轉乘間隔 ${trip.wait} 分鐘・${trip.first.estimated || trip.second.estimated ? "預估餘裕" : "轉乘餘裕"} ${trip.spareMinutes} 分鐘`,
      ...rideLines(trip.second),
      backupLine(trip.backup),
    );
  }
  return lines.join("\n");
}
