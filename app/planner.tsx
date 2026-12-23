"use client";

import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import {
  ArrowDown, ArrowRight, ArrowUpDown, ArrowUpRight, CalendarDays, Check, ChevronDown, Clock3, Copy,
  FileText, Footprints, Info, Link2, MapPin, Search, TimerReset, TrainFront, TramFront, TriangleAlert,
} from "lucide-react";
import { demoCatalog, demoSearch, metroTransfer, sample } from "../lib/demo";
import { automaticTransfer, directMode, displayTime, endpointMode, filterItineraries, highSpeedHubs, hubTransferMode, isRoutePreferences, metroChangeWait, minimumFilterMargin, minute, noTransfer, queryModes, reverseMode, routeExists, trainKey, type Advice, type Catalog, type Itinerary, type ItineraryFilter, type Leg, type Outcome, type Query, type QueryMode, type RoutePreferences, type Station } from "../lib/journey";
import { journeyCalendar } from "../lib/journey-calendar";
import { journeySummary, type SummaryOptions } from "../lib/journey-summary";
import { includesSystem, type NetworkSystem } from "../lib/network";
import { sharedJourneyUrl } from "../lib/shared-journey";
import Favorites from "./favorites";
import DelayCheck from "./delay-check";

const official = "https://www.railway.gov.tw/tra-tip-web/tip/tip001/tip121/query";
const hsrBooking = "https://irs.thsrc.com.tw/IMINT/";
const metroRailHubs = highSpeedHubs.map(({ rail, name, walking }) => ({ id: rail, name, walking }));
const modeDefaults: Record<QueryMode, Pick<Query, "origin" | "transfer" | "destination" | "time">> = {
  network: { origin: "X1000", transfer: noTransfer, destination: "X1010", time: "08:00" },
  rail: sample,
  hsr: { origin: "H1000", transfer: noTransfer, destination: "H1070", time: "08:30" },
  metroDirect: { origin: "R11", transfer: noTransfer, destination: "R10", time: "08:30" },
  metro: { origin: "R11", transfer: metroTransfer.railId, destination: sample.destination, time: "08:30" },
  metroHsr: { origin: "BL11", transfer: "H1010", destination: "H1040", time: "08:30" },
  railHsr: { origin: "1020", transfer: "H1010", destination: "H1040", time: "08:20" },
  hsrRail: { origin: "H1040", transfer: "H1010", destination: "1020", time: "08:30" },
  railMetro: { origin: "1020", transfer: "H1010", destination: "BL11", time: "08:20" },
  hsrMetro: { origin: "H1040", transfer: "H1010", destination: "BL11", time: "08:30" },
  reverse: { origin: "R11", transfer: metroTransfer.railId, destination: sample.destination, time: "08:30" },
  reverseHsr: { origin: "BL11", transfer: "H1010", destination: "H1040", time: "08:30" },
};
const errors = {
  first: { title: "第一段沒有可搭班次", detail: "試試提早出發，或換一天查詢。" },
  second: { title: "第二段沒有符合條件的班次", detail: "試試其他時段、日期或車種。" },
  connection: { title: "目前沒有接得上的組合", detail: "請確認出發時間與轉乘設定，或選擇另一班台鐵。" },
  metro: { title: "這個時段無法估算捷運班次", detail: "目前沒有足夠的時刻或班距資料，請試試其他時段。" },
  metroRoute: { title: "這組車站目前沒有可查的捷運路線", detail: "目前支援同線與部分一次換線路線。請試試其他起訖站。" },
  railAuto: { title: "沒有符合條件的台鐵行程", detail: "試試所有車種、提早出發或換一天查詢。" },
  direct: { title: "這個時段沒有可搭的班次", detail: "請試試較早的出發時間或其他日期。" },
  network: { title: "查無符合條件的行程", detail: "請試試其他出發時間或車站。" },
};

function Select({ children, ...props }: React.ComponentProps<"select">) {
  return <span className="select-wrap"><select {...props}>{children}</select><ChevronDown size={16} aria-hidden="true" /></span>;
}
function StationSelect({ id, stations, value, update, allowAuto }: { id: string; stations: Station[]; value: string; update: (id: string) => void; allowAuto?: boolean }) {
  return <Select id={id} required value={value} onChange={(event) => update(event.target.value)}>
    {allowAuto && <option value={automaticTransfer}>自動尋找（含直達）</option>}
    {!(allowAuto && value === automaticTransfer) && !stations.some((station) => station.id === value) && <option value={value}>請選擇車站</option>}
    {stations.map((station) => <option value={station.id} key={station.id}>{station.name.replace("臺", "台")}</option>)}
  </Select>;
}
function Duration({ label, id, value, update }: { label: string; id: string; value: number; update: (value: number) => void }) {
  return <label className="field" htmlFor={id}><span>{label}</span><span className="unit-wrap">
    <input id={id} type="number" min="0" max="120" required value={Number.isNaN(value) ? "" : value}
      onChange={(event) => update(event.target.valueAsNumber)} />
    <span className="unit">分鐘</span>
  </span></label>;
}

function CopyTrain({ leg }: { leg: Leg }) {
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState(false);
  const reset = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (reset.current) clearTimeout(reset.current); }, []);
  if (!leg.number) return null;
  return <button className="copy-button" type="button" onClick={async () => {
    try {
      await navigator.clipboard.writeText(leg.number!);
      setCopied(true);
      setError(false);
      if (reset.current) clearTimeout(reset.current);
      reset.current = setTimeout(() => setCopied(false), 2300);
    } catch {
      setError(true);
    }
  }} aria-label={copied ? `已複製車次 ${leg.number}` : `複製車次 ${leg.number}`}>
    {copied ? <Check size={14} /> : <Copy size={14} />}
    <span aria-live="polite">{copied ? "已複製" : error ? `車次 ${leg.number}` : "複製車次"}</span>
  </button>;
}

type Name = (id: string) => string;
type JourneyCopy = "summary" | "link";
function TripActions({ trip, date, name, demo }: SummaryOptions & { trip: Itinerary | Advice }) {
  const train = "train" in trip ? trip.train : "direct" in trip ? trip.direct : trip.second.metro ? trip.first : trip.second;
  const [copied, setCopied] = useState<JourneyCopy | null>(null);
  const [manualCopy, setManualCopy] = useState<{ text: string; kind: JourneyCopy } | null>(null);
  const [linkTooLong, setLinkTooLong] = useState(false);
  const [calendarRequested, setCalendarRequested] = useState(false);
  const reset = useRef<ReturnType<typeof setTimeout> | null>(null);
  const copyButton = useRef<HTMLButtonElement>(null);
  const textField = useRef<HTMLTextAreaElement>(null);
  useEffect(() => () => { if (reset.current) clearTimeout(reset.current); }, []);
  useEffect(() => {
    if (manualCopy) {
      textField.current?.focus();
      textField.current?.select();
    }
  }, [manualCopy]);

  async function copyJourney(kind: JourneyCopy, button: HTMLButtonElement) {
    copyButton.current = button;
    if (reset.current) clearTimeout(reset.current);
    const options = { date, name, demo };
    const text = kind === "summary" ? journeySummary(trip, options) : sharedJourneyUrl(window.location.origin, trip, options);
    setLinkTooLong(text === null);
    if (text === null) {
      setCopied(null);
      setManualCopy(null);
      return;
    }
    try {
      await navigator.clipboard.writeText(text);
      setManualCopy(null);
      setCopied(kind);
      reset.current = setTimeout(() => setCopied(null), 2300);
    } catch {
      setCopied(null);
      setManualCopy({ text, kind });
    }
  }

  function downloadCalendar() {
    const calendar = journeyCalendar(trip, { date, name, demo });
    const url = URL.createObjectURL(new Blob([calendar], { type: "text/calendar;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `rail-transfer-${date}.ics`;
    document.body.append(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
    setCalendarRequested(true);
  }

  return <>
    <div className="trip-footer">
      <CopyTrain leg={train} />
      <button className="copy-button copy-journey" type="button" onClick={(event) => void copyJourney("summary", event.currentTarget)}>
        {copied === "summary" ? <Check size={14} aria-hidden="true" /> : <FileText size={14} aria-hidden="true" />}
        <span aria-live="polite">{copied === "summary" ? "已複製行程" : "複製行程"}</span>
      </button>
      <button className="copy-button" type="button" onClick={(event) => void copyJourney("link", event.currentTarget)}>
        {copied === "link" ? <Check size={14} aria-hidden="true" /> : <Link2 size={14} aria-hidden="true" />}
        <span aria-live="polite">{copied === "link" ? "已複製連結" : "複製連結"}</span>
      </button>
      <button className="copy-button" type="button" onClick={downloadCalendar}>
        <CalendarDays size={14} aria-hidden="true" /> 加入行事曆
      </button>
      {!train.metro && <a className="book-link" href={train.highSpeed ? hsrBooking : official} target="_blank" rel="noreferrer">
        {train.highSpeed ? "高鐵訂票" : "台鐵 e 訂通"} <ArrowUpRight size={15} />
      </a>}
    </div>
    {calendarRequested && <p className="calendar-note" role="status">開啟下載的 .ics 檔即可匯入，檔案內含提前 10 分鐘提醒。</p>}
    {linkTooLong && <p className="calendar-note" role="status">行程內容較長，可使用「複製行程」分享文字。</p>}
    {manualCopy && <div className="manual-copy">
      <div>
        <span role="status">請選取下方文字並手動複製。</span>
        <button type="button" className="copy-button" aria-label={manualCopy.kind === "link" ? "關閉行程連結" : "關閉行程摘要"} onClick={() => {
          setManualCopy(null);
          copyButton.current?.focus();
        }}>關閉</button>
      </div>
      <textarea ref={textField} aria-label={manualCopy.kind === "link" ? "行程連結" : "行程摘要文字"}
        rows={manualCopy.kind === "link" ? 3 : 5} readOnly value={manualCopy.text} />
    </div>}
  </>;
}

function LegTime({ leg, date, name }: { leg: Leg; date: string; name: Name }) {
  return <div className="trip-leg">
    <div className="leg-service">
      <span className={`service-icon ${leg.express ? "express" : leg.metro ? "metro" : ""}`}>{leg.metro ? <TramFront size={18} /> : <TrainFront size={18} />}</span>
      <div><span className="service-name">{leg.label}</span>{leg.number && <small>{leg.number} 次</small>}
        {leg.estimated && <span className="estimated-tag">預估</span>}
      </div>
    </div>
    <div className="leg-time">
      <div><b>{displayTime(leg.departure, date)}</b><span>{name(leg.from)}</span></div>
      <ArrowRight size={15} />
      <div><b>{displayTime(leg.arrival, date)}</b><span>{name(leg.to)}</span></div>
    </div>
  </div>;
}

function RideTimeline({ leg, date, name }: { leg: Leg; date: string; name: Name }) {
  const change = leg.metroChange;
  if (!change) return <LegTime leg={leg} date={date} name={name} />;
  return <>
    <LegTime leg={change.incoming} date={date} name={name} />
    <div className="connection">
      <span className="connection-info">
        <span className="connection-icon"><Footprints size={15} aria-hidden="true" /></span>
        <span><b>{name(change.outgoing.from)}</b> 捷運換線</span>
      </span>
      <span>步行 {change.walking} 分鐘・候車 {metroChangeWait(change)} 分鐘{leg.estimated ? "（預估）" : ""}</span>
    </div>
    <LegTime leg={change.outgoing} date={date} name={name} />
  </>;
}

function TransferMargin({ minutes, estimated }: { minutes: number; estimated?: boolean }) {
  const tight = minutes <= 3;
  return <span className={`transfer-margin${tight ? " tight" : ""}`}>
    {tight && <TriangleAlert size={13} aria-hidden="true" />}
    {estimated ? "預估餘裕" : tight ? "餘裕偏少" : "轉乘餘裕"} {minutes} 分鐘
  </span>;
}

function BackupTrain({ backup, date }: { backup?: Leg; date: string }) {
  return <div className="backup-train">
    <span className="backup-label"><TimerReset size={15} aria-hidden="true" />錯過後可搭</span>
    {backup ? <span className="backup-times">
      <span><strong>{displayTime(backup.departure, date)}</strong> {backup.label}{backup.number && ` ${backup.number} 次`}{backup.estimated && "（預估）"}</span>
      <span><ArrowRight size={13} aria-hidden="true" /><strong>{displayTime(backup.arrival, date)}</strong> 抵達</span>
    </span> : <span>查詢範圍內無後續班次</span>}
  </div>;
}

function TripCard({ trip, best, query, name, demo }: Omit<SummaryOptions, "date"> & { trip: Itinerary; best: boolean; query: Query }) {
  const { date } = query;
  const connection = "direct" in trip ? null : trip;
  const first = "direct" in trip ? trip.direct : trip.first;
  const last = "direct" in trip ? trip.direct : trip.second;
  const total = Math.round((last.arrival - first.departure) / minute);
  return <article className={`trip-card ${best ? "best" : ""}`}>
    <div className="trip-summary">
      <div className="trip-hours"><strong>{displayTime(first.departure, date)}</strong><ArrowRight size={18} /><strong>{displayTime(last.arrival, date)}</strong></div>
      <div className="trip-tags"><span className="duration"><Clock3 size={14} /> {total} 分鐘</span>{!connection && <span className="best-tag">{first.metroChange ? "捷運換線" : "直達"}</span>}{best && <span className="best-tag">最早抵達</span>}</div>
    </div>
    <div className="trip-legs">
      <RideTimeline leg={first} date={date} name={name} />
      {connection && <><div className="connection"><span className="connection-info"><span className="connection-icon"><ArrowDown size={15} /></span><span><b>{name(last.from)}</b> 轉乘</span><span className="connection-divider" />
        <span>轉乘間隔 <strong>{connection.wait} 分鐘</strong></span></span>
        <TransferMargin minutes={connection.spareMinutes} estimated={first.estimated || last.estimated} />
      </div>
      <RideTimeline leg={last} date={date} name={name} />
      <BackupTrain backup={connection.backup} date={date} /></>}
    </div>
    {connection && <DelayCheck match={connection} query={query} name={name} />}
    <TripActions trip={trip} date={date} name={name} demo={demo} />
  </article>;
}

function ReverseCard({ advice, query, name, demo }: { advice: Advice; query: Query; name: Name; demo: boolean }) {
  const items = [
    ["進站至月台", advice.entry], [advice.metro.metroChange ? "起站候車預留" : "候車預留", advice.wait], ["捷運乘車", advice.ride],
    ["站內步行", advice.walking], ["額外緩衝", advice.buffer],
  ] as const;
  return <article className="trip-card best reverse-card">
    <div className="reverse-summary"><div><span>最晚建議到達捷運{ name(query.origin) }站</span>
      <strong>{displayTime(advice.stationBy, query.date)}</strong></div>
      <span className={advice.metro.estimated ? "estimated-tag" : "best-tag"}>{advice.metro.estimated ? "預估" : "表定班次"}</span>
    </div>
    <div className="trip-legs"><RideTimeline leg={advice.metro} date={query.date} name={name} />
      <div className="connection">
        <span className="connection-info"><span className="connection-icon"><Footprints size={15} /></span><span>捷運最晚抵達上限 <strong>{displayTime(advice.arriveBy, query.date)}</strong></span></span>
        <TransferMargin minutes={advice.spareMinutes} estimated={advice.metro.estimated} />
      </div>
      <LegTime leg={advice.train} date={query.date} name={name} />
      <BackupTrain backup={advice.backup} date={query.date} />
    </div>
    <dl className="timing-details">{items.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value} 分鐘</dd></div>)}</dl>
    <TripActions trip={advice} date={query.date} name={name} demo={demo} />
  </article>;
}

type Result = { query: Query; outcome: Outcome };
const api = "/api/journey";
const pageSize = 4;

export default function Planner({ today, source }: { today: string; source: "demo" | "live" }) {
  const initial = { ...sample, date: today };
  const [query, setQuery] = useState<Query>(initial);
  const [catalog, setCatalog] = useState<Catalog>(source === "demo" ? demoCatalog : { rail: [], metro: [], metroAll: [], hsr: [], network: [] });
  const [catalogError, setCatalogError] = useState("");
  const [result, setResult] = useState<Result | null>(() => source === "demo" ? { query: initial, outcome: demoSearch(initial) } : null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [retryQuery, setRetryQuery] = useState<Query | null>(null);
  const [limit, setLimit] = useState(pageSize);
  const [tripFilter, setTripFilter] = useState<ItineraryFilter>("all");
  const [systemFilter, setSystemFilter] = useState<NetworkSystem | "all">("all");
  const [advanced, setAdvanced] = useState(false);
  const request = useRef<AbortController | null>(null);
  const results = useRef<HTMLElement>(null);
  const allTrips = useRef<HTMLButtonElement>(null);

  async function loadCatalog(signal?: AbortSignal) {
    setCatalogError("");
    try {
      const response = await fetch(api, { signal });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error);
      setCatalog(data.catalog);
    } catch (failure) {
      if (!signal?.aborted) setCatalogError(failure instanceof Error && !/fetch/i.test(failure.message)
        ? failure.message : "暫時無法載入車站清單，請重試。");
    }
  }
  useEffect(() => {
    const controller = new AbortController();
    if (source === "live") void loadCatalog(controller.signal);
    return () => controller.abort();
  }, [source]);
  useEffect(() => () => request.current?.abort(), []);

  function change(fields: Partial<Query>) {
    request.current?.abort();
    setPending(false);
    setError("");
    setRetryQuery(null);
    setQuery((current) => ({
      ...current,
      ...(fields.mode || fields.destination || fields.transfer || fields.date !== undefined ? { train: undefined } : {}),
      ...fields,
    }));
  }
  function switchMode(mode: Query["mode"]) {
    if (query.mode === mode) return;
    const defaults = modeDefaults[mode];
    const legacyPair = (mode === "metro" || mode === "reverse") && (query.mode === "metro" || query.mode === "reverse");
    change({
      origin: legacyPair ? query.origin : defaults.origin,
      destination: queryModes[mode].destination === queryModes[query.mode].destination ? query.destination : defaults.destination,
      transfer: legacyPair ? query.transfer : defaults.transfer,
      time: legacyPair ? query.time : defaults.time,
      mode,
      walking: legacyPair ? query.walking : highSpeedHubs.find(({ id }) => id === defaults.transfer)?.walking ?? metroTransfer.walking,
      express: mode === "hsrRail" ? false : query.express,
    });
    setResult(null);
    setAdvanced(false);
  }
  function canUseRoute(route: RoutePreferences) {
    return isRoutePreferences(route) && routeExists(catalog, route);
  }
  function applyFavorite(route: RoutePreferences) {
    change({ ...route, train: undefined });
    setResult(null);
    setAdvanced(route.mode !== "rail" && route.entry !== sample.entry);
  }
  async function run(submitted: Query, scroll = true) {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setPending(true);
    setError("");
    setRetryQuery(null);
    setLimit(pageSize);
    if (scroll && window.matchMedia("(max-width: 780px)").matches) results.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    try {
      const response = await fetch(api, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(submitted), signal: controller.signal,
      });
      const data = await response.json();
      if (controller.signal.aborted) return;
      if (!response.ok) {
        setError(data.error ?? "暫時無法查詢，請重試。");
        if (response.status >= 500) setRetryQuery(submitted);
        return;
      }
      setTripFilter("all");
      setSystemFilter("all");
      setResult({ query: submitted, outcome: data });
    } catch {
      if (!controller.signal.aborted) {
        setError("暫時無法查詢，請重試。");
        setRetryQuery(submitted);
      }
    } finally {
      if (!controller.signal.aborted) setPending(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void run(query);
  }
  function selectTripFilter(filter: ItineraryFilter) {
    setTripFilter(filter);
    setLimit(pageSize);
  }
  const railMode = query.mode === "rail";
  const reverse = reverseMode(query.mode);
  const trainSystem = query.mode === "reverseHsr" ? "高鐵" : "台鐵";
  const direct = endpointMode(query.mode);
  const usesHub = hubTransferMode(query.mode);
  const hubOptions = usesHub ? highSpeedHubs : metroRailHubs;
  const hub = hubOptions.find(({ id }) => id === query.transfer);
  const origins = catalog[queryModes[query.mode].origin];
  const destinations = catalog[queryModes[query.mode].destination];
  const trainChoices = reverse && result?.query.mode === query.mode && result.query.date === query.date &&
    result.query.destination === query.destination && result.query.transfer === query.transfer
    ? result.outcome.trains ?? [] : [];
  const name: Name = (id) => [...catalog.rail, ...catalog.metro, ...catalog.metroAll, ...catalog.hsr, ...catalog.network]
    .find((station) => station.id === id)?.name.replace("臺", "台") ?? id;
  const trips = result?.outcome.itineraries ?? result?.outcome.matches ?? [];
  const visibleTrips = filterItineraries(trips, tripFilter)
    .filter((trip) => systemFilter === "all" || includesSystem(trip, systemFilter));
  const showFilters = trips.length > 0 && !pending && !error;
  const reason = result?.outcome.reason;
  const routeDate = result?.query.date.replaceAll("-", "/");
  let content: ReactNode;
  if (pending) content = <div className="empty"><Clock3 size={29} /><h3>正在查詢班次</h3><p>請稍候。</p></div>;
  else if (error) content = <div className="empty" role="alert"><Info size={29} /><h3>查詢未完成</h3><p>{error}</p>
    {retryQuery && <button className="secondary-button" type="button" onClick={() => void run(retryQuery)}>重新查詢</button>}</div>;
  else if (result?.outcome.advice) content = <ReverseCard advice={result.outcome.advice} query={result.query} name={name} demo={source === "demo"} />;
  else if (trips.length && result) content = visibleTrips.length ? <>
    {visibleTrips.slice(0, limit).map((trip, index) => <TripCard key={"direct" in trip
      ? `direct/${trainKey(trip.direct)}/${trip.direct.departure}/${trip.direct.arrival}/${index}`
      : `${trip.first.number ?? "m"}/${trip.first.departure}/${trip.second.number}/${trip.second.departure}/${index}`}
      trip={trip} best={index === 0} query={trip.routeQuery ?? result.query} name={name} demo={source === "demo"} />)}
    {limit < visibleTrips.length && <button className="secondary-button more" type="button" onClick={() => setLimit((count) => count + pageSize)}>顯示更多行程 <ChevronDown size={16} /></button>}
  </> : <div className="empty">
    <Info size={29} aria-hidden="true" />
    <h3>{systemFilter !== "all" ? "目前沒有符合篩選條件的行程" :
      tripFilter === "direct" ? "這次查詢沒有直達班次" : `這次查詢沒有餘裕滿 ${minimumFilterMargin} 分鐘的轉乘`}</h3>
    <button className="secondary-button" type="button" onClick={() => {
      selectTripFilter("all");
      setSystemFilter("all");
      allTrips.current?.focus();
    }}>顯示全部行程</button>
  </div>;
  else if (reason) content = <div className="empty"><Info size={29} /><h3>{errors[reason].title}</h3><p>{errors[reason].detail}</p></div>;
  else content = <div className="empty"><TrainFront size={30} /><h3>{reverse && trainChoices.length ? `選擇你的${trainSystem}車次` : "查詢條件準備好了嗎？"}</h3>
    <p>{reverse && trainChoices.length ? "選擇班次後即可反查最晚到站時間。" : "填好行程條件，查詢可接上的班次。"}</p></div>;

  return <>
    <header className="site-header">
      <div className="shell header-inner">
        <a className="brand" href="/" aria-label="路網首頁"><span className="brand-mark"><TrainFront size={23} /></span><span>路網<span className="brand-dot">.</span></span></a>
        <span className="site-description">台鐵、高鐵與捷運行程規劃</span>
        <span className={`source-pill ${source}`} title={source === "demo" ? "班次為測試資料，請勿用於實際搭乘" : "資料來自交通部 TDX"}><span />{source === "demo" ? "示範資料" : "TDX 資料"}</span>
      </div>
    </header>
    <main className="shell">
      <section className="hero" aria-labelledby="hero-title">
        <div className="hero-art" aria-hidden="true" />
        <div className="hero-content">
          <span className="hero-label"><TrainFront size={16} /> 台鐵・高鐵・台北捷運</span>
          <h1 id="hero-title">每一段，都接得上<span>。</span></h1>
          <p>查可搭車次、轉乘時間，或反查最晚幾點到捷運站。</p>
        </div>
      </section>
      <div className="workspace">
        <section className="form-card" aria-labelledby="form-title">
          <h2 id="form-title"><span className="heading-icon"><MapPin size={19} /></span>規劃行程</h2>
          <Favorites current={query} canUseRoute={canUseRoute} onApply={applyFavorite} stationName={name} />
          <div className="mode-tabs" role="group" aria-label="查詢模式">
            <button type="button" aria-pressed={query.mode === "network"} onClick={() => switchMode("network")}><Search size={15} />綜合查詢</button>
            <button type="button" aria-pressed={railMode} onClick={() => switchMode("rail")}><TrainFront size={15} />台鐵查詢</button>
            <button type="button" aria-pressed={query.mode === "hsr"} onClick={() => switchMode("hsr")}><TrainFront size={15} />高鐵查詢</button>
            <button type="button" aria-pressed={query.mode === "metroDirect"} onClick={() => switchMode("metroDirect")}><TramFront size={15} />捷運查詢</button>
            <button type="button" aria-pressed={query.mode === "metro"} onClick={() => switchMode("metro")}><TramFront size={15} />捷運轉台鐵</button>
            <button type="button" aria-pressed={query.mode === "metroHsr"} onClick={() => switchMode("metroHsr")}><TramFront size={15} />捷運轉高鐵</button>
            <button type="button" aria-pressed={query.mode === "railHsr"} onClick={() => switchMode("railHsr")}><TrainFront size={15} />台鐵轉高鐵</button>
            <button type="button" aria-pressed={query.mode === "hsrRail"} onClick={() => switchMode("hsrRail")}><TrainFront size={15} />高鐵轉台鐵</button>
            <button type="button" aria-pressed={query.mode === "railMetro"} onClick={() => switchMode("railMetro")}><TramFront size={15} />台鐵轉捷運</button>
            <button type="button" aria-pressed={query.mode === "hsrMetro"} onClick={() => switchMode("hsrMetro")}><TramFront size={15} />高鐵轉捷運</button>
            <button type="button" aria-pressed={query.mode === "reverse"} onClick={() => switchMode("reverse")}><TimerReset size={15} />反查時間</button>
            <button type="button" aria-pressed={query.mode === "reverseHsr"} onClick={() => switchMode("reverseHsr")}><TimerReset size={15} />反查接高鐵</button>
          </div>
          <form onSubmit={submit}>
            <div className="station-fields">
              <div className="station-field"><span className="station-dot origin" /><label htmlFor="origin">起點</label>
                <StationSelect id="origin" stations={origins} value={query.origin} update={(origin) => change({ origin })} />
              </div>
              {!direct && <div className="station-field"><span className="station-dot transfer"><ArrowUpDown size={10} /></span><label htmlFor="transfer">轉乘站</label>
                {railMode ? <StationSelect id="transfer" allowAuto stations={catalog.rail} value={query.transfer} update={(transfer) => change({ transfer })} />
                  : <StationSelect id="transfer" stations={[...hubOptions]} value={query.transfer} update={(transfer) => {
                    change({ transfer, walking: hubOptions.find(({ id }) => id === transfer)?.walking ?? query.walking });
                  }} />}
              </div>}
              <div className="station-field"><span className="station-dot destination" /><label htmlFor="destination">目的地</label>
                <StationSelect id="destination" stations={destinations} value={query.destination} update={(destination) => change({ destination })} />
              </div>
            </div>
            <div className="dates">
              <label className="field" htmlFor="date"><span><CalendarDays size={15} />搭乘日期</span>
                <input id="date" type="date" value={query.date} required onChange={(event) => change({ date: event.target.value })} />
              </label>
              {!reverse && <label className="field" htmlFor="time"><span><Clock3 size={15} />最早出發時間</span>
                <input id="time" type="time" value={query.time} required onChange={(event) => change({ time: event.target.value })} />
              </label>}
            </div>
            {!reverse && !direct && queryModes[query.mode].destination === "rail" && <fieldset className="vehicle">
              <legend>{query.transfer === automaticTransfer ? "直達或轉乘後的車種" : "第二段車種"}</legend>
              <div className="vehicle-options">
                <label><input type="radio" name="vehicle" checked={query.express} onChange={() => change({ express: true })} />只看自強號</label>
                <label><input type="radio" name="vehicle" checked={!query.express} onChange={() => change({ express: false })} />所有車種</label>
              </div>
            </fieldset>}
            {reverse && trainChoices.length > 0 && <label className="field train-select" htmlFor="train"><span>指定{trainSystem}車次</span><Select id="train" value={query.train ?? ""} onChange={(event) =>
              change({ train: event.target.value || undefined })
            }><option value="">請選擇班次</option>{trainChoices.map((train) => <option key={trainKey(train)} value={trainKey(train)}>{displayTime(train.departure, query.date)}　{train.label} {train.number} 次</option>)}</Select></label>}
            {railMode ? <Duration id="minimum" label="最少轉乘時間" value={query.minimum} update={(minimum) => change({ minimum })} /> : !direct &&
              <div className="transfer-settings">
                <div className="dates">
                  <Duration id="walking" label="站內步行" value={query.walking} update={(walking) => change({ walking })} />
                  <Duration id="buffer" label="額外緩衝" value={query.buffer} update={(buffer) => change({ buffer })} />
                </div>
                <p className="walking-note">{hub?.name ?? "台北車站"}的步行預設值為暫估，可依動線調整。</p>
                {queryModes[query.mode].origin.startsWith("metro") && <><button className="advanced-button" type="button" aria-expanded={advanced} onClick={() => setAdvanced(!advanced)}>
                  <ChevronDown size={15} />進站至月台設定
                </button>
                {advanced && <Duration id="entry" label="進站至月台" value={query.entry} update={(entry) => change({ entry })} />}</>}
              </div>}
            {catalogError && <div className="catalog-error" role="alert">{catalogError}<button className="secondary-button" type="button" onClick={() => void loadCatalog()}>重新載入</button></div>}
            <button className="submit" disabled={pending || !origins.length || !destinations.length} type="submit">
              {reverse ? <TimerReset size={19} /> : <Search size={19} />}
              {pending ? "查詢中…" : reverse ? query.train ? "反查到站時間" : `查${trainSystem}車次` : "查可搭車次"}<ArrowRight size={18} className="submit-arrow" />
            </button>
          </form>
        </section>
        <section className="results" ref={results} aria-labelledby="results-title" aria-busy={pending}>
          <div className="results-heading">
            <h2 id="results-title"><span className="heading-icon"><Clock3 size={19} /></span>{reverse ? "反查結果" : "行程結果"}{showFilters && <span className="result-count" aria-live="polite">{visibleTrips.length}{tripFilter !== "all" || systemFilter !== "all" ? ` / ${trips.length}` : ""} 組行程</span>}</h2>
            {showFilters && visibleTrips.length > 0 && <span className="sort"><ArrowUpDown size={14} />依抵達時間排序</span>}
          </div>
          {result && !pending && !error && <div className="result-route"><span>{name(result.query.origin)}</span><ArrowRight size={13} />
            {result.query.transfer !== automaticTransfer && result.query.transfer !== noTransfer && <><span>{name(result.query.transfer)}</span><ArrowRight size={13} /></>}
            <span>{name(result.query.destination)}</span>
            <span className="route-date"><CalendarDays size={14} />{routeDate}</span>
          </div>}
          {showFilters && result && !directMode(result.query.mode) && <div className="trip-filters" role="group" aria-label="篩選行程">
            <button ref={allTrips} type="button" aria-pressed={tripFilter === "all"} onClick={() => selectTripFilter("all")}>全部行程</button>
            {(result.query.transfer === automaticTransfer || result.query.mode === "network") && <button type="button" aria-pressed={tripFilter === "direct"} onClick={() => selectTripFilter("direct")}>只看直達</button>}
            <button type="button" aria-pressed={tripFilter === "margin"} onClick={() => selectTripFilter("margin")}>轉乘餘裕至少 {minimumFilterMargin} 分鐘</button>
            {result.query.mode === "network" && <Select aria-label="交通工具" value={systemFilter} onChange={(event) => {
              setSystemFilter(event.target.value as NetworkSystem | "all");
              setLimit(pageSize);
            }}>
              <option value="all">所有交通工具</option>
              <option value="rail">含台鐵</option>
              <option value="hsr">含高鐵</option>
              <option value="metroAll">含捷運</option>
            </Select>}
          </div>}
          {result?.outcome.partial && !pending && !error && <p className="data-note"><Info size={15} />部分交通資料暫時無法查詢。</p>}
          <div className="result-body" aria-live="polite">{content}</div>
          {source === "demo" && <p className="data-note"><Info size={15} />此處班次為示範資料，實際搭乘請以官方公告為準。</p>}
        </section>
      </div>
    </main>
    <footer className="site-footer"><div className="shell footer-inner"><span><TrainFront size={15} />路網</span>
      <a href="https://tdx.transportdata.tw/" target="_blank" rel="noreferrer">交通部 TDX <ArrowUpRight size={14} /></a>
    </div></footer>
  </>;
}
