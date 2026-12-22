import { connectMetroLines, instant, legsBetween, minute, type Leg, type RailRun, type Station } from "./journey.ts";

const hsrStops = [
  ["H0990", "南港", 0], ["H1000", "台北", 10], ["H1010", "板橋", 20], ["H1020", "桃園", 35],
  ["H1030", "新竹", 49], ["H1035", "苗栗", 63], ["H1040", "台中", 82], ["H1043", "彰化", 99],
  ["H1047", "雲林", 111], ["H1050", "嘉義", 125], ["H1060", "台南", 146], ["H1070", "左營", 163],
] as const;
export const demoHighSpeedStations: Station[] = hsrStops.map(([id, name]) => ({ id, name }));

export function demoHighSpeed(date: string, from: string, to: string): Leg[] {
  const runs: RailRun[] = ["07:10", "08:10", "09:10", "10:10", "12:10", "16:10", "19:10"].flatMap((time, index) => {
    const start = instant(date, time);
    return [false, true].map((northbound) => {
      const stops = northbound ? [...hsrStops].reverse() : hsrStops;
      return {
        serviceDate: date, label: "高鐵", number: String((northbound ? 802 : 803) + 2 * index),
        stops: stops.map(([id, , offset], sequence) => {
          const arrival = start + (northbound ? 163 - offset : offset) * minute;
          return { id, arrival, departure: arrival + (sequence === 0 ? 0 : minute) };
        }),
      };
    });
  });
  return legsBetween(runs, from, to).map((leg) => ({ ...leg, highSpeed: true }));
}

const metroLines = [
  { name: "淡水信義線", north: "淡水", south: "象山", stops: [["R12", "雙連", 0], ["R11", "中山", 2], ["R10", "台北車站", 5], ["R09", "台大醫院", 7]] },
  { name: "松山新店線", north: "松山", south: "新店", stops: [["G15", "松江南京", 0], ["R11", "中山", 3], ["G13", "北門", 6], ["G12", "西門", 9]] },
  { name: "板南線", north: "頂埔", south: "南港展覽館", stops: [["BL07", "板橋", 0], ["BL11", "西門", 13], ["BL12", "台北車站", 16], ["BL22", "南港", 37]] },
] as const;

export const demoMetroStations: Station[] = [...new Map(metroLines.flatMap(({ stops }) =>
  stops.map(([id, name]) => [id, { id, name }] as const))).values()];

const demoChanges = [
  { from: "R11", to: "R11", walking: 4 },
  { from: "R10", to: "BL12", walking: 6 },
  { from: "G12", to: "BL11", walking: 4 },
] as const;

function lineRides(date: string, from: string, to: string): Leg[] {
  return metroLines.flatMap(({ name, north, south, stops }) => {
    const origin = stops.find(([id]) => from === id);
    const destination = stops.find(([id]) => to === id);
    if (!origin || !destination || from === to) return [];
    const forward = destination[2] > origin[2];
    const offset = forward ? origin[2] : stops[stops.length - 1][2] - origin[2];
    const start = instant(date, "06:00");
    return Array.from({ length: 177 }, (_, index) => {
      const departure = start + (index * 6 + offset) * minute;
      return {
        from, to, departure, arrival: departure + Math.abs(destination[2] - origin[2]) * minute,
        label: `${name}・往${forward ? south : north}`, metro: true,
      };
    });
  });
}

export function demoMetroTrips(date: string, from: string, to: string): Leg[] {
  const direct = lineRides(date, from, to);
  if (direct.length) return direct;
  return demoChanges.flatMap(({ from: left, to: right, walking }) => {
    const directions = left === right ? [[left, right]] : [[left, right], [right, left]];
    return directions.flatMap(([enter, exit]) => {
      const first = lineRides(date, from, enter).map((leg) => ({ ...leg, to: exit }));
      const second = lineRides(date, exit, to);
      return connectMetroLines(first, second, walking);
    });
  });
}
