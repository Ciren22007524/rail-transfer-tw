import assert from "node:assert/strict";
import { test } from "node:test";
import { demoCatalog, demoSearch, sample } from "../lib/demo.ts";
import { connectMetroLines, connectMetroServices, instant, metroChangeWait, reverseLookup, searchDirect, type Leg, type Query, type Window } from "../lib/journey.ts";
import { journeySummary } from "../lib/journey-summary.ts";

const date = "2026-12-10";
const at = (time: string) => instant(date, time);
const query: Query = { ...sample, mode: "metro", origin: "G15", transfer: "1040", date, time: "08:30" };

test("checks both Metro legs and their interchange before matching the TRA departure", () => {
  const [match] = demoSearch(query).matches!;
  const change = match.first.metroChange!;
  assert.equal(change.incoming.departure, at("08:35"));
  assert.equal(change.incoming.arrival, at("08:38"));
  assert.equal(change.outgoing.departure, at("08:44"));
  assert.equal(match.first.arrival, at("08:47"));
  assert.equal(change.walking, 4);
  assert.equal(metroChangeWait(change), 2);
  assert.equal(match.spareMinutes, 0);
  assert.equal(match.second.number, "117");
  const name = (id: string) => [...demoCatalog.metro, ...demoCatalog.rail].find((station) => station.id === id)?.name ?? id;
  const text = journeySummary(match, { date, name, demo: true });
  assert.match(text, /松山新店線・往新店[\s\S]+中山捷運換線｜步行 4 分鐘・候車 2 分鐘[\s\S]+淡水信義線・往象山/);
  assert.equal(demoSearch({ ...query, time: "08:36" }).matches?.[0].second.number, "119");
});

test("reverse lookup uses the first station and counts only time aboard Metro trains as the ride", () => {
  const request: Query = { ...query, mode: "reverse", train: `${date}/117` };
  const advice = demoSearch(request).advice!;
  assert.equal(advice.stationBy, at("08:33"));
  assert.equal(advice.ride, 6);
  assert.equal(advice.arriveBy, at("08:47"));
  assert.equal(advice.spareMinutes, 2);
  assert.equal(metroChangeWait(advice.metro.metroChange!), 0);
  assert.equal(demoSearch({ ...request, walking: 11 }).advice?.stationBy, at("08:23"));
});

test("includes a connection exactly at the walking deadline and rejects a different station across midnight", () => {
  const feeder: Leg = {
    from: "G15", to: "R11", departure: at("23:54"), arrival: at("23:57"), label: "松山新店線", metro: true,
  };
  const ride: Leg = {
    from: "R11", to: "1040", departure: instant("2026-12-11", "00:01"), arrival: instant("2026-12-11", "00:04"),
    label: "淡水信義線", metro: true,
  };
  assert.equal(metroChangeWait(connectMetroLines([feeder], [ride], 4)[0].metroChange!), 0);
  assert.deepEqual(connectMetroLines([feeder], [ride], 5), []);
  assert.deepEqual(connectMetroLines([{ ...feeder, to: "R12" }], [ride], 4), []);
});

test("estimates both Metro lines using the intersecting bands and counts both headways", () => {
  const green: Window = { start: at("06:00"), end: at("23:00"), headway: 5, ride: 3, label: "松山新店線" };
  const red: Window = { start: at("06:00"), end: at("23:00"), headway: 6, ride: 3, label: "淡水信義線" };
  const metro = connectMetroServices({ first: [], windows: [green] }, { first: [], windows: [red] }, "G15", "R11", "1040", 4);
  assert.equal(metro.windows.length, 1);
  const train: Leg = { from: "1040", to: "1210", departure: at("09:00"), arrival: at("10:03"), label: "自強號" };
  const advice = reverseLookup(train, metro.first, metro.windows, query)!;
  assert.equal(advice.stationBy, at("08:24"));
  assert.equal(advice.metro.arrival, at("08:47"));
  assert.equal(advice.ride, 6);
  assert.equal(advice.wait, 5);
  assert.equal(metroChangeWait(advice.metro.metroChange!), 6);
  assert.ok(advice.metro.metroChange?.incoming.estimated && advice.metro.metroChange.outgoing.estimated);
  const forward = searchDirect({ ...query, mode: "metroDirect", destination: "1040" }, metro.first, metro.windows).itineraries!;
  assert.ok("direct" in forward[0] && forward[0].direct.arrival === at("08:53"));

  const tooLate = connectMetroServices(
    { first: [], windows: [{ ...green, start: at("08:40") }] },
    { first: [], windows: [{ ...red, end: at("08:49") }] }, "G15", "R11", "1040", 4,
  );
  assert.deepEqual(tooLate.windows, []);
});

test("reserves the first headway when a cross-line trip connects to a scheduled Metro train", () => {
  const green: Window = { start: at("06:00"), end: at("23:00"), headway: 5, ride: 3, label: "松山新店線" };
  const red: Leg = { from: "R11", to: "1040", departure: at("08:44"), arrival: at("08:47"), label: "淡水信義線", metro: true };
  const metro = connectMetroServices({ first: [], windows: [green] }, { first: [red], windows: [] }, "G15", "R11", "1040", 4);
  const train: Leg = { from: "1040", to: "1210", departure: at("09:00"), arrival: at("10:03"), label: "自強號" };
  const advice = reverseLookup(train, metro.first, metro.windows, query)!;
  assert.equal(advice.stationBy, at("08:30"));
  assert.equal(advice.wait, 5);
  assert.equal(advice.metro.metroChange?.outgoing.estimated, undefined);
});
