import assert from "node:assert/strict";
import { test } from "node:test";
import { demoSearch, sample } from "../lib/demo.ts";
import {
  automaticTransfer, displayTime, filterItineraries, instant, matchLegs, minute, railLegs, reverseLookup, search, searchRailAutomatically, type Leg, type Query, type RailRun,
} from "../lib/journey.ts";

const date = "2026-12-10";
const at = (time: string) => instant(date, time);
const query: Query = { ...sample, date };
const feeder: Leg = {
  from: query.origin, to: query.transfer, departure: at("07:56"), arrival: at("08:10"),
  label: "區間車", number: "2114", serviceDate: date,
};
const express: Leg = {
  from: query.transfer, to: query.destination, departure: at("08:25"), arrival: at("09:12"),
  label: "自強號", number: "112", serviceDate: date, express: true,
};

test("filters direct trips or transfers with at least five minutes of spare time, in search order", () => {
  const tight = { first: feeder, second: express, wait: 14, spareMinutes: 4 };
  const exact = { first: feeder, second: express, wait: 15, spareMinutes: 5 };
  const direct = { direct: express };
  const more = { first: { ...feeder, metro: true, estimated: true }, second: express, wait: 21, spareMinutes: 8 };
  const trips = [tight, exact, direct, more];
  assert.deepEqual(filterItineraries(trips, "all"), trips);
  assert.deepEqual(filterItineraries(trips, "direct"), [direct]);
  assert.deepEqual(filterItineraries(trips, "margin"), [exact, more]);
});

test("accepts 15 minutes and rejects 6 minutes with a 10-minute minimum", () => {
  const early = { ...express, departure: at("08:16") };
  assert.deepEqual(matchLegs([feeder], [early, express], 10), [
    { first: feeder, second: express, wait: 15, spareMinutes: 5, backup: undefined },
  ]);
  const exact = matchLegs([feeder], [{ ...express, departure: at("08:20") }], 10)[0];
  assert.equal(exact.wait, 10);
  assert.equal(exact.spareMinutes, 0);
});

test("filters a local-only connection by the second-leg train type", () => {
  const local = { ...express, express: false, label: "區間車" };
  assert.equal(search(query, [feeder], [local]).reason, "second");
  assert.equal(search({ ...query, express: false }, [feeder], [local]).matches?.[0].second, local);
});

test("sorts by arrival then transfer interval and excludes one operating train", () => {
  const laterArrival = { ...express, number: "118", arrival: at("10:12") };
  const shorterWait = { ...express, number: "116", departure: at("08:22") };
  const sameTrain = { ...express, number: feeder.number };
  const reusedNumber = { ...express, number: feeder.number, serviceDate: "2026-12-11", arrival: at("11:12") };
  const result = matchLegs([feeder], [sameTrain, laterArrival, express, shorterWait, reusedNumber], 10);
  assert.deepEqual(result.map(({ second }) => second.number), ["116", "112", "118", "2114"]);
});

test("uses the final scheduled Taipei Metro train on or before the arrival deadline", () => {
  const train = { ...express, departure: at("09:00") };
  const onTime = {
    from: "R11", to: "1040", metro: true, departure: at("08:44"), arrival: at("08:47"), label: "淡水信義線",
  };
  const late = { ...onTime, departure: at("08:45"), arrival: at("08:48") };
  const result = reverseLookup(train, [late, onTime], [], { ...query, mode: "reverse" });
  assert.equal(result?.arriveBy, at("08:47"));
  assert.equal(result?.metro, onTime);
  assert.equal(result?.spareMinutes, 0);
  assert.equal(result?.stationBy, at("08:42"));
  assert.equal(result?.wait, 0);
  assert.equal(reverseLookup(train, [late], [], query), undefined);
});

test("subtracts the maximum headway, ride and station entry to estimate 08:36", () => {
  const train = { ...express, departure: at("09:00") };
  const result = reverseLookup(train, [], [{
    start: at("06:00"), end: at("10:00"), headway: 6, ride: 3, label: "淡水信義線",
  }], { ...query, mode: "reverse", origin: "R11", transfer: "1040" });
  assert.equal(result?.stationBy, at("08:36"));
  assert.equal(result?.arriveBy, at("08:47"));
  assert.equal(result?.wait, 6);
  assert.equal(result?.metro.estimated, true);
  assert.equal(result?.spareMinutes, 0);
});

test("keeps overnight stop dates and the TRA operating date separate", () => {
  const [first] = railLegs([{
    TrainInfo: { TrainNo: "2284", TrainTypeCode: "4", TrainTypeName: { Zh_tw: "區間車" } },
    StopTimes: [
      { StationID: "3260", StopSequence: 1, ArrivalTime: "", DepartureTime: "23:41" },
      { StationID: "3230", StopSequence: 2, ArrivalTime: "23:55", DepartureTime: "00:01" },
      { StationID: "1210", StopSequence: 3, ArrivalTime: "00:57", DepartureTime: "" },
    ],
  }], date, "3230", "1210", new Set(["1"]));
  assert.equal(first.serviceDate, date);
  assert.equal(displayTime(first.departure, date), "次日 00:01");
  assert.equal(displayTime(first.arrival, date), "次日 00:57");
  const result = demoSearch({ ...query, time: "23:30" });
  assert.equal(result.matches?.[0].wait, 15);
  assert.equal(displayTime(result.matches![0].second.departure, date), "次日 00:10");
});

test("differentiates missing first leg, missed connections and unavailable Metro data", () => {
  assert.equal(search(query, [], [express]).reason, "first");
  assert.equal(search(query, [feeder], [{ ...express, departure: at("08:16") }]).reason, "connection");
  assert.equal(search({ ...query, mode: "metro" }, [], [express]).reason, "metro");
  const window = { start: at("06:00"), end: at("07:00"), headway: 6, ride: 3, label: "淡水信義線" };
  assert.equal(search({ ...query, mode: "metro" }, [], [express], [window]).reason, "metro");
});

test("composes scheduled and estimated options when only an earlier service day has a timetable", () => {
  const train = { ...express, departure: at("09:00") };
  const earlier: Leg = {
    ...feeder, departure: at("07:56") - 1440 * minute, arrival: at("08:10") - 1440 * minute, metro: true,
  };
  const advice = reverseLookup(train, [earlier], [{
    start: at("06:00"), end: at("10:00"), headway: 6, ride: 3, label: "淡水信義線",
  }], query);
  assert.equal(advice?.metro.estimated, true);
  assert.equal(advice?.stationBy, at("08:36"));
});

test("selects the next departure using the original filters, even if a later train arrives first", () => {
  const local = { ...express, number: "2144", departure: at("08:43"), arrival: at("09:50"), express: false };
  const next = { ...express, number: "118", departure: at("09:25"), arrival: at("10:12") };
  const laterButFaster = { ...express, number: "120", departure: at("09:30"), arrival: at("10:05") };
  const simultaneous = { ...express, number: "114", arrival: at("09:20") };
  const second = [laterButFaster, next, local, simultaneous, express];
  assert.equal(search(query, [feeder], second).matches?.[0].backup, next);
  assert.equal(search({ ...query, express: false }, [feeder], second).matches?.[0].backup, local);
});

test("uses walking and buffer for Metro margin and carries an overnight backup into both modes", () => {
  const metro = { ...feeder, metro: true, arrival: at("23:40"), departure: at("23:37") };
  const selected = { ...express, departure: at("23:55"), arrival: instant("2026-12-11", "00:42") };
  const backup = { ...selected, serviceDate: "2026-12-11", departure: instant("2026-12-11", "00:10") };
  const second = [backup, selected];
  const match = search({ ...query, mode: "metro" }, [metro], second).matches?.[0];
  assert.equal(match?.spareMinutes, 2);
  assert.equal(match?.backup, backup);
  const reverse = search({ ...query, mode: "reverse", train: `${date}/112` }, [metro], second);
  assert.deepEqual(reverse.trains, [selected]);
  assert.equal(reverse.advice?.spareMinutes, 2);
  assert.equal(reverse.advice?.backup, backup);
  assert.equal(displayTime(backup.departure, date), "次日 00:10");
});

test("compares direct and one-transfer journeys by arrival and applies both search settings", () => {
  const auto = { ...query, transfer: automaticTransfer };
  const trips = demoSearch({ ...auto, express: false }).itineraries!;
  assert.ok("first" in trips[0] && trips[0].second.from === "3240" && trips[0].wait === 11);
  assert.ok("first" in trips[1] && trips[1].second.from === "3230" && trips[1].wait === 15);
  assert.ok("direct" in trips[2] && trips[2].direct.number === "2118");
  const expressOnly = demoSearch(auto).itineraries!;
  assert.ok(expressOnly.every((trip) => ("direct" in trip ? trip.direct : trip.second).express));
  const higherMinimum = demoSearch({ ...auto, minimum: 12 }).itineraries!;
  assert.ok("first" in higherMinimum[0] && higherMinimum[0].second.from === "3230");
  const late = demoSearch({ ...auto, time: "23:30" }).itineraries!;
  assert.ok("first" in late[0] && late[0].wait === 15 && displayTime(late[0].second.departure, date) === "次日 00:10");
});

test("keeps through trains direct and collapses repeated transfer stations for the same train pair", () => {
  const stop = (id: string, time: string) => ({ id, arrival: at(time), departure: at(time) });
  const run = (number: string, stops: RailRun["stops"]): RailRun => ({ serviceDate: date, number, stops, label: "自強號", express: true });
  const through = run("1", [
    stop(query.origin, "08:00"), stop("3230", "08:10"), stop("3240", "08:20"), stop(query.destination, "09:00"),
  ]);
  const second = run("2", [
    stop("3230", "08:28"), stop("3240", "08:33"), stop(query.destination, "09:30"),
  ]);
  const result = searchRailAutomatically({ ...query, transfer: automaticTransfer }, [through, second]).itineraries!;
  assert.equal(result.length, 2);
  assert.ok("direct" in result[0] && result[0].direct.number === "1");
  assert.ok("first" in result[1] && result[1].second.from === "3240" && result[1].wait === 13);
});
