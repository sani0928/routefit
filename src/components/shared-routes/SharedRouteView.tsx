"use client";

import Link from "next/link";
import { clockTime, parseDeparture, routeSchedule } from "@/lib/route-schedule";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Clock3, ListOrdered, Route } from "lucide-react";
import { isSharedCurrentLocation, type SharedRouteSnapshot } from "@/features/shared-routes/types";
import { SegmentCarousel } from "@/components/route-planner/SegmentCarousel";
import { formatDistance, segmentTraffic } from "@/lib/route-segment";
import { routeColor } from "@/lib/route-colors";
import { SharedRouteMap } from "./SharedRouteMap";

const formatTime = (milliseconds: number) => {
  const minutes = Math.round(milliseconds / 60_000);
  return minutes >= 60 ? `${Math.floor(minutes / 60)}시간 ${minutes % 60}분` : `${minutes}분`;
};
// Korea has no daylight-saving time. Formatting numerically prevents server ICU and browser
// locale data from producing different "오전" / "AM" text during hydration.
const toKoreanDate = (value: string, includeTime = false) => {
  const date = new Date(new Date(value).getTime() + 9 * 60 * 60 * 1_000);
  const day = `${date.getUTCFullYear()}.${String(date.getUTCMonth() + 1).padStart(2, "0")}.${String(date.getUTCDate()).padStart(2, "0")}`;
  return includeTime ? `${day} ${String(date.getUTCHours()).padStart(2, "0")}:${String(date.getUTCMinutes()).padStart(2, "0")}` : day;
};
type SharedRouteTab = "stops" | "segments";

export function SharedRouteView({ snapshot, expiresAt }: { snapshot: SharedRouteSnapshot; expiresAt: string }) {
  const [departure, setDeparture] = useState<string | null>(null);
  useEffect(() => {
    const readTime = () => setDeparture(parseDeparture(new URLSearchParams(window.location.hash.slice(1)).get("departure")));
    readTime();
    window.addEventListener("hashchange", readTime);
    return () => window.removeEventListener("hashchange", readTime);
  }, []);
  const schedule = routeSchedule(snapshot.result, departure);
  const [activeTab, setActiveTab] = useState<SharedRouteTab>("stops");
  const [selectedSegmentIndex, setSelectedSegmentIndex] = useState<number | null>(null);
  const [focusedPlaceIndex, setFocusedPlaceIndex] = useState<number | null>(null);
  const content = useRef<HTMLDivElement>(null);
  const prior = useRef<{ page: number; panel: number; tab: SharedRouteTab; list: number; button: HTMLButtonElement | null } | null>(null);
  const focused = selectedSegmentIndex !== null;

  function selectSegment(index: number | null, button: HTMLButtonElement | null = null) {
    if (index !== null && !focused) {
      prior.current = {
        page: window.scrollY, panel: content.current?.scrollTop ?? 0, button, tab: activeTab,
        list: content.current?.querySelector(".shared-route-tab-panel")?.scrollTop ?? 0,
      };
      setActiveTab("segments");
    } else if (index === null && prior.current) {
      setActiveTab(prior.current.tab);
    }
    setFocusedPlaceIndex(null);
    setSelectedSegmentIndex(index);
  }

  useLayoutEffect(() => {
    const panel = content.current;
    if (!panel) return;
    if (focused) {
      panel.scrollTop = 0;
      panel.querySelector<HTMLButtonElement>(".rf-all")?.focus({ preventScroll: true });
      panel.querySelector(".rf-carousel")?.scrollIntoView({ block: "nearest" });
    } else if (prior.current) {
      const { page, panel: top, button, list } = prior.current;
      prior.current = null;
      panel.scrollTop = top;
      const rows = panel.querySelector(".shared-route-tab-panel");
      if (rows) rows.scrollTop = list;
      button?.focus({ preventScroll: true });
      window.scrollTo(0, page);
    }
  }, [focused]);

  useLayoutEffect(() => {
    const row = content.current?.querySelector<HTMLElement>(".shared-route-segments .is-selected");
    const list = row?.closest<HTMLElement>(".shared-route-tab-panel");
    if (!row || !list || list.scrollHeight <= list.clientHeight) return;
    list.scrollTop += row.getBoundingClientRect().top - list.getBoundingClientRect().top
      - (list.clientHeight - row.offsetHeight) / 2;
  }, [selectedSegmentIndex]);

  const placesById = useMemo(() => new Map(snapshot.result.orderedPlaces.map((place) => [place.id, place])), [snapshot]);
  const totalDuration = snapshot.result.summary.totalDurationMilliseconds + snapshot.result.summary.totalStayDurationMinutes * 60_000;

  return <main className="shared-route-page" onCopy={(event) => event.preventDefault()} onCut={(event) => event.preventDefault()} onDragStart={(event) => event.preventDefault()}>
    <section className="shared-route-hero-copy">
      <h1>방문 동선</h1>
      <span><Clock3 aria-hidden="true" /> {toKoreanDate(snapshot.result.summary.calculatedAt, true)} 계산</span>
    </section>

    <section className="shared-route-layout" aria-label="공유된 방문 동선">
      <div className="shared-route-map-card">
        <SharedRouteMap snapshot={snapshot} highlightedSegmentIndex={selectedSegmentIndex} focusedPlaceIndex={focusedPlaceIndex} onSegmentSelect={index => selectSegment(index === selectedSegmentIndex ? null : index)} />
      </div>

      <div className="shared-route-content" ref={content}>
        {focused ? <SegmentCarousel index={selectedSegmentIndex} result={snapshot.result} schedule={schedule} onSelect={selectSegment} /> : <>
          <section className="shared-route-summary-card">
            <img className="shared-route-summary-logo" src="/icons/logo.png" alt="RouteFit" />
            <div><small>예상 소요 시간</small><strong>{formatTime(totalDuration)}</strong></div>
            <dl>
              <div><dt>총 이동 거리</dt><dd>{formatDistance(snapshot.result.summary.totalDistanceMeters)}</dd></div>
              <div><dt>예상 통행료</dt><dd>{snapshot.result.summary.totalTollFare.toLocaleString()}원</dd></div>
              <div><dt>방문 장소</dt><dd>{snapshot.result.orderedPlaces.length - Number(snapshot.returnToStart)}곳</dd></div>
            </dl>
          </section>

          <p className="rf-shared-times">{clockTime(schedule.start)} 출발 → {clockTime(schedule.end)} 도착 예정</p>
        </>}
        <div className="shared-route-result-tabs" role="tablist" aria-label="공유 동선 정보 보기">
          <button type="button" role="tab" id="shared-route-stops-tab" aria-controls="shared-route-stops-panel" aria-selected={activeTab === "stops"} className={activeTab === "stops" ? "is-active" : ""} onClick={() => { prior.current = null; setActiveTab("stops"); selectSegment(null); }}><ListOrdered aria-hidden="true" />방문 순서</button>
          <button type="button" role="tab" id="shared-route-segments-tab" aria-controls="shared-route-segments-panel" aria-selected={activeTab === "segments"} className={activeTab === "segments" ? "is-active" : ""} onClick={() => setActiveTab("segments")}><Route aria-hidden="true" />구간 상세</button>
        </div>

        {activeTab === "stops" && <section id="shared-route-stops-panel" role="tabpanel" aria-labelledby="shared-route-stops-tab" className="shared-route-stops shared-route-tab-panel">
          <ol>
            {snapshot.result.orderedPlaces.map((place, index) => <li key={`${place.id}-${index}`}>
              <button type="button" onClick={() => { prior.current = null; setSelectedSegmentIndex(null); setFocusedPlaceIndex(index); }} aria-label={`${isSharedCurrentLocation(place) ? "현재 위치" : place.name} 중심으로 지도 보기`}>
              <span className="shared-route-stop-number" style={{ "--route-color": routeColor(index) } as React.CSSProperties}>{index + 1}</span>
              <div><small>{clockTime(schedule.arrivals[index])}</small><strong>{isSharedCurrentLocation(place) ? "현재 위치" : place.name}</strong>{!isSharedCurrentLocation(place) && place.address && <small>{place.address}</small>}</div>
              {index > 0 && index < snapshot.result.orderedPlaces.length - 1 && Boolean(place.stayDurationMinutes) && <em className="shared-route-stop-stay"><span>머무는 시간</span><b>{place.stayDurationMinutes}분</b></em>}
              </button>
            </li>)}
          </ol>
        </section>}

        {activeTab === "segments" && <section id="shared-route-segments-panel" role="tabpanel" aria-labelledby="shared-route-segments-tab" className="shared-route-segments shared-route-tab-panel">
          <ol>
            {snapshot.result.segments.map((segment, index) => {
              const selected = selectedSegmentIndex === index;
              const to = placesById.get(segment.toId);
              const traffic = segmentTraffic(segment.trafficSections);
              return <li key={`${segment.fromId}-${segment.toId}-${index}`} className={selected ? "is-selected" : ""} style={{ "--route-color": routeColor(index) } as React.CSSProperties}>
                <button type="button" aria-pressed={selected} onClick={event => selectSegment(selected ? null : index, event.currentTarget)}>
                  <span className="shared-route-segment-label">{index + 1}</span>
                  <span className="shared-route-segment-places"><strong><i>→</i>{to && isSharedCurrentLocation(to) ? "현재 위치" : to?.name ?? "다음 장소"}</strong></span>
                  <span className="shared-route-segment-metrics"><strong>{formatDistance(segment.distanceMeters)}</strong><small><span className="shared-route-segment-duration"><Clock3 aria-hidden="true" /><b>{formatTime(segment.durationMilliseconds)}</b></span><em className={`traffic-status ${traffic.tone}`}>{traffic.label}</em></small></span>
                </button>
              </li>;
            })}
          </ol>
        </section>}
      </div>
    </section>

    <section className="shared-route-final-cta">
      <div className="shared-route-final-cta-copy"><p>방문할 장소를 추가해 동선을 계산해 보세요.</p><strong>RouteFit에서 동선 만들기</strong></div>
      <Link href="/" className="shared-route-final-cta-button">내 동선 계산하기</Link>
    </section>
    <p className="shared-route-expiry">이 링크는 {toKoreanDate(expiresAt)}까지 열 수 있습니다.</p>
  </main>;
}
