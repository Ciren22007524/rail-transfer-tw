import assert from "node:assert/strict";
import { test } from "node:test";
import { demoCatalog, demoSearch, sample } from "../lib/demo.ts";
import { readSharedJourney, sharedJourneyUrl } from "../lib/shared-journey.ts";

const date = "2026-12-10";
const query = { ...sample, date };
const origin = "https://rail.example";
const options = {
  date,
  name: (id: string) => [...demoCatalog.metro, ...demoCatalog.rail].find((station) => station.id === id)?.name ?? id,
  demo: true,
};

test("shares the chosen transfer and backup in an independent URL fragment", () => {
  const [trip] = demoSearch(query).matches!;
  const url = new URL(sharedJourneyUrl(origin, trip, options)!);
  assert.equal(url.origin, origin);
  assert.equal(url.pathname, "/share");
  assert.equal(url.search, "");
  const snapshot = readSharedJourney(url.hash)!;
  assert.equal(snapshot.route, "頭家厝 → 新竹");
  assert.equal(snapshot.demo, true);
  assert.match(snapshot.summary, /自強號 112 次｜豐原 08:25 → 新竹 09:12/);
  assert.match(snapshot.summary, /錯過後可搭 自強號 118 次/);
});

test("keeps cross-line reverse advice and both Metro lines when the link is opened", () => {
  const trip = demoSearch({ ...query, mode: "reverse", origin: "G15", transfer: "1040", train: `${date}/117` }).advice!;
  const url = new URL(sharedJourneyUrl(origin, trip, options)!);
  const snapshot = readSharedJourney(url.hash)!;
  assert.equal(snapshot.route, "松江南京 → 新竹");
  assert.match(snapshot.summary, /最晚建議到達捷運松江南京站 08:33/);
  assert.match(snapshot.summary, /松山新店線[\s\S]+中山捷運換線[\s\S]+淡水信義線/);
});

test("rejects incomplete, oversized, unsupported and non-UTF-8 link contents", () => {
  const [trip] = demoSearch(query).matches!;
  const hash = new URL(sharedJourneyUrl(origin, trip, options)!).hash;
  assert.equal(readSharedJourney(hash.slice(0, -10)), null);
  assert.equal(readSharedJourney("#_w"), null);
  assert.equal(readSharedJourney("#" + "a".repeat(4001)), null);
  assert.equal(readSharedJourney(Buffer.from(JSON.stringify({ ...readSharedJourney(hash), v: 2 })).toString("base64url")), null);
  assert.equal(sharedJourneyUrl(origin, trip, { ...options, name: () => "站".repeat(2500) }), null);
});

test("opens links shared before the site was renamed", () => {
  const [trip] = demoSearch(query).matches!;
  const url = new URL(sharedJourneyUrl(origin, trip, options)!);
  const snapshot = readSharedJourney(url.hash)!;
  assert.match(snapshot.summary, /路網｜行程摘要/);
  const previous = { ...snapshot, summary: snapshot.summary.replace("路網｜行程摘要", "接上了｜行程摘要") };
  const encoded = Buffer.from(JSON.stringify(previous)).toString("base64url");
  assert.deepEqual(readSharedJourney("#" + encoded), previous);
});
