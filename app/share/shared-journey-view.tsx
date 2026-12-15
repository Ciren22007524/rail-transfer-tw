"use client";

import { useEffect, useState } from "react";
import { ArrowRight, CalendarDays, Info, TrainFront } from "lucide-react";
import { readSharedJourney, type SharedJourney } from "../../lib/shared-journey";

export default function SharedJourneyView() {
  const [journey, setJourney] = useState<SharedJourney | null>();
  useEffect(() => {
    function load() {
      setJourney(readSharedJourney(window.location.hash));
    }
    load();
    window.addEventListener("hashchange", load);
    return () => window.removeEventListener("hashchange", load);
  }, []);
  const [date, ...details] = journey?.summary.split("\n").slice(journey.demo ? 2 : 1) ?? [];

  return <>
    <header className="site-header">
      <div className="shell header-inner">
        <a className="brand" href="/" aria-label="接上了首頁">
          <span className="brand-mark"><TrainFront size={23} aria-hidden="true" /></span>
          <span>接上了<span className="brand-dot">.</span></span>
        </a>
        {journey?.demo && <span className="source-pill demo"><span />示範資料</span>}
      </div>
    </header>
    <main className="shell shared-page">
      {journey ? <article className="trip-card shared-card">
        <header>
          <span>分享行程</span>
          <h1>{journey.route}</h1>
          <p><CalendarDays size={15} aria-hidden="true" />{date}</p>
        </header>
        <ul className="shared-legs">
          {details.map((line, index) => <li key={index}>{line}</li>)}
        </ul>
        <footer>
          <p><Info size={16} aria-hidden="true" />{journey.demo
            ? "此為示範班次，請勿用於實際搭乘。"
            : "此為分享當下的行程，實際班次請以官方公告為準。"}</p>
          <a className="secondary-button shared-back" href="/">查詢其他行程 <ArrowRight size={15} aria-hidden="true" /></a>
        </footer>
      </article> : <section className="empty shared-empty" aria-live="polite">
        <Info size={29} aria-hidden="true" />
        <h1>{journey === undefined ? "載入分享行程…" : "無法開啟這個行程連結"}</h1>
        {journey === null && <><p>請確認收到的連結是否完整。</p><a className="secondary-button" href="/">回到行程查詢</a></>}
      </section>}
    </main>
  </>;
}
