import assert from "node:assert/strict";
import { test } from "node:test";
import { demoCatalog, demoSearch, sample } from "../lib/demo.ts";
import { instant, legKey, noTransfer, routeExists, type Query } from "../lib/journey.ts";
import { liveSearch } from "../lib/tdx.ts";
import { searchNetwork } from "../lib/network.ts";

const date = "2026-12-10";
const base = { ...sample, date, time: "08:30" };
const at = (time: string) => instant(date, time);

test("searches direct high-speed and Metro journeys", () => {
  const highSpeed: Query = { ...base, mode: "hsr", origin: "H1000", transfer: noTransfer, destination: "H1040" };
  assert.equal(routeExists(demoCatalog, highSpeed), true);
  assert.equal(routeExists(demoCatalog, { ...highSpeed, destination: "1040" }), false);
  const trains = demoSearch(highSpeed).itineraries!;
  assert.ok(trains.length > 0);
  assert.ok(trains.every((trip) => "direct" in trip && trip.direct.highSpeed && trip.direct.departure >= at(base.time)));

  const metro: Query = { ...base, mode: "metroDirect", origin: "BL07", transfer: noTransfer, destination: "R11" };
  const result = demoSearch(metro).itineraries!;
  assert.ok("direct" in result[0] && result[0].direct.metroChange);
});

test("uses the corresponding platform IDs and minimum transfer time in both rail directions", () => {
  const cases: Query[] = [
    { ...base, mode: "metroHsr", origin: "BL11", transfer: "H1010", destination: "H1040" },
    { ...base, time: "08:20", mode: "railHsr", origin: "1020", transfer: "H1010", destination: "H1040" },
    { ...base, mode: "hsrRail", origin: "H1040", transfer: "H1010", destination: "1020", express: false },
  ];
  for (const request of cases) {
    assert.equal(routeExists(demoCatalog, request), true);
    const result = demoSearch(request).matches!;
    assert.ok(result.length);
    assert.ok(result.every(({ wait }) => wait >= request.walking + request.buffer));
    if (request.mode === "hsrRail") {
      assert.equal(result[0].first.to, "H1010");
      assert.equal(result[0].second.from, "1080");
    } else {
      assert.equal(result[0].second.from, "H1010");
      assert.equal(result[0].first.to, request.mode === "metroHsr" ? "BL07" : "1080");
    }
  }
});

test("finds Metro departures after a TRA or THSR arrival and reverses a high-speed connection", () => {
  const rail: Query = { ...base, mode: "railMetro", origin: "1020", transfer: "H1010", destination: "BL11", time: "08:20" };
  const hsr: Query = { ...rail, mode: "hsrMetro", origin: "H1040" };
  for (const query of [rail, hsr]) {
    assert.equal(routeExists(demoCatalog, query), true);
    const [trip] = demoSearch(query).matches!;
    assert.equal(trip.second.from, "BL07");
    assert.equal(trip.second.to, "BL11");
    assert.ok(trip.second.departure >= trip.first.arrival + (query.walking + query.buffer) * 60_000);
    assert.equal(trip.first.highSpeed === true, query.mode === "hsrMetro");
  }

  const request: Query = { ...base, mode: "reverseHsr", origin: "BL11", transfer: "H1010", destination: "H1040" };
  const [train] = demoSearch(request).trains!;
  const result = demoSearch({ ...request, train: `${train.serviceDate}/${train.number}` });
  assert.equal(result.advice?.train.highSpeed, true);
  assert.equal(result.advice?.metro.from, "BL11");
  assert.ok(result.advice!.metro.arrival <= result.advice!.arriveBy);
});

test("recovery keeps the selected feeder and finds a later valid connection", () => {
  const q = { ...base, time: "07:45" };
  const [trip] = demoSearch(q).matches!;
  const recover = (minutes: number) => demoSearch({ ...q, recovery: { minutes, firstKey: legKey(trip.first) } });
  assert.equal(recover(5).matches?.[0].second.number, "112");
  const replacement = recover(6).matches?.[0];
  assert.equal(replacement?.second.number, "118");
  assert.equal(replacement?.first.number, "2114");
  assert.equal(replacement?.first.arrival, at("08:16"));
  assert.equal(demoSearch({ ...q, recovery: { minutes: 6, firstKey: "missing" } }).reason, "first");
});

test("compares all three operators with one search between shared stations", async () => {
  const query: Query = { ...base, mode: "network", origin: "X1000", transfer: noTransfer, destination: "X1010", time: "08:00" };
  assert.equal(routeExists(demoCatalog, query), true);
  const outcome = await searchNetwork(query, demoCatalog, demoSearch);
  const records = outcome.itineraries!;
  const arrivals = records.map((trip) => ("direct" in trip ? trip.direct : trip.second).arrival);
  assert.deepEqual(arrivals, [...arrivals].sort((a, b) => a - b));
  for (const mode of ["rail", "hsr", "metroDirect"]) {
    assert.ok(records.some((trip) => "direct" in trip && trip.routeQuery?.mode === mode));
  }
  const partial = await searchNetwork(query, demoCatalog, (request) => {
    if (request.mode === "hsr") throw new Error("Fixture unavailable");
    return demoSearch(request);
  });
  assert.equal(partial.partial, true);
  assert.ok(partial.itineraries?.some((trip) => trip.routeQuery?.mode === "rail"));
});

test("reads TDX timetable-shaped responses without mixing TRA and THSR IDs", async (t) => {
  const oldId = process.env.TDX_CLIENT_ID;
  const oldSecret = process.env.TDX_CLIENT_SECRET;
  process.env.TDX_CLIENT_ID = "fixture";
  process.env.TDX_CLIENT_SECRET = "fixture";
  t.after(() => {
    if (oldId === undefined) delete process.env.TDX_CLIENT_ID;
    else process.env.TDX_CLIENT_ID = oldId;
    if (oldSecret === undefined) delete process.env.TDX_CLIENT_SECRET;
    else process.env.TDX_CLIENT_SECRET = oldSecret;
  });
  const station = (StationID: string, Zh_tw: string) => ({ StationID, StationName: { Zh_tw } });
  const stop = (StationID: string, StopSequence: number, ArrivalTime: string, DepartureTime: string) =>
    ({ StationID, StopSequence, ArrivalTime, DepartureTime });
  const blue = [station("BL11", "西門"), station("BL07", "板橋")];
  const green = [station("G15", "松江南京"), station("G14", "中山")];
  const red = [station("R11", "中山"), station("R10", "台北車站")];
  const line = (LineID: string, stations: typeof blue) => ({
    RouteID: `${LineID}1`, LineID, Direction: 1, Stations: stations.map((item, index) => ({ ...item, Sequence: index + 1 })),
  });
  t.mock.method(globalThis, "fetch", async (input: string | URL) => {
    const path = new URL(input).pathname;
    if (path.endsWith("/token")) return Response.json({ access_token: "fixture", expires_in: 900 });
    if (path.endsWith("TRA/Station")) return Response.json({ Stations: [station("1020", "松山"), station("1080", "板橋")] });
    if (path.endsWith("THSR/Station")) return Response.json([station("1010", "板橋"), station("1040", "台中")]);
    if (path.endsWith("Station/TRTC")) return Response.json([...blue, ...green, ...red]);
    if (path.endsWith("StationOfRoute/TRTC")) return Response.json([line("BL", blue), line("G", green), line("R", red)]);
    if (path.endsWith("StationTimeTable/TRTC")) return Response.json(blue.map(({ StationID }, index) => ({
      StationID, RouteID: "BL1", Direction: 1, ServiceDate: date, Timetables: [{
        TripID: "1", DepartureTime: index === 0 ? "08:35" : "08:48", ArrivalTime: index === 0 ? "08:34" : "08:48",
      }],
    })));
    if (path.endsWith("S2STravelTime/TRTC")) return Response.json([
      { RouteID: "G1", Direction: 1, TravelTimes: [{ FromStationID: "G15", ToStationID: "G14", RunTime: 180 }] },
      { RouteID: "R1", Direction: 1, TravelTimes: [{ FromStationID: "R11", ToStationID: "R10", RunTime: 180 }] },
    ]);
    if (path.endsWith("Frequency/TRTC")) return Response.json(["G1", "R1"].map((RouteID, index) => ({
      RouteID, Direction: 1, ServiceDays: { Thursday: 1 },
      Headways: [{ StartTime: "06:00", EndTime: "23:00", MaxHeadwayMins: 5 + index }],
    })));
    if (path.includes("THSR/DailyTimetable")) return Response.json(path.endsWith(date) ? [{
      DailyTrainInfo: { TrainNo: "803" }, StopTimes: [stop("1010", 1, "", "09:04"), stop("1040", 2, "09:55", "")],
    }] : []);
    throw new Error(`Unexpected fixture request ${path}`);
  });

  const result = await liveSearch({ ...base, mode: "metroHsr", origin: "BL11", transfer: "H1010", destination: "H1040", walking: 10, buffer: 5 });
  assert.equal(result.matches?.[0].wait, 16);
  assert.equal(result.matches?.[0].second.number, "803");
  assert.equal(result.matches?.[0].second.to, "H1040");
  const direct = await liveSearch({ ...base, mode: "hsr", origin: "H1010", transfer: noTransfer, destination: "H1040" });
  assert.equal(direct.itineraries?.length, 1);
  const cross = await liveSearch({ ...base, mode: "metroDirect", origin: "G15", transfer: noTransfer, destination: "R10" });
  const estimated = cross.itineraries?.[0];
  assert.ok(estimated && "direct" in estimated && estimated.direct.estimated);
  assert.equal(estimated.direct.metroChange?.outgoing.from, "R11");
  assert.equal(estimated.direct.arrival, at("08:53"));
});
