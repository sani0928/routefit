"use client";

import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { ArrowRight, CarFront, ChevronRight, Clock3, Flag, LoaderCircle, Lock, MapPin, MessageCircleQuestion, Navigation, Pencil, RotateCcw, Share2, Trash2, Check } from "lucide-react";
import { InquiryDialog } from "./InquiryDialog";
import type { OptimizationResponse, Place } from "@/features/route-optimization/types/route.types";
import { clockTime, formatMinutes, routeSchedule } from "@/lib/route-schedule";
import { notify } from "@/lib/notify";
import { formatDistance } from "@/lib/route-segment";
import { routeColor } from "@/lib/route-colors";
import { SegmentCarousel } from "./SegmentCarousel";

export function StopBadge({ index, last }: { index: number; last: boolean }) {
  return <span className={`rf-badge${last ? " rf-end" : index === 0 ? " rf-start" : ""}`}>
    {last ? <Flag size={15} aria-label="도착" /> : index === 0 ? <Navigation size={15} aria-label="출발" /> : index + 1}
  </span>;
}

function RouteTrace({ locating, count }: { locating: boolean; count: number }) {
  const primary = "M32 84H62Q76 84 76 70V48Q76 34 90 34H132Q146 34 146 48V66Q146 80 160 80H210Q224 80 224 66V46Q224 32 238 32H268";
  const alternate = "M32 84V50Q32 34 48 34H107Q120 34 120 47V67Q120 80 133 80H252Q268 80 268 64V32";
  return <svg className="rf-trace" viewBox="0 0 300 116" aria-hidden="true" fill="none">
    <g className="rf-trace-streets">
      <path fill="#f1f5fb" d="M0 0H300V116H0z" />
      <path fill="#d8f1e8" d="M0 0H76V34H0zM224 80H268V116H224z" />
      <path stroke="#d6eaff" strokeWidth="17" d="M186 -8C215 38 153 73 182 128" />
      <path stroke="white" strokeWidth="6" d="M0 34H300M0 84H76M120 80H300M32 0V116M76 0V116M120 0V116M146 0V116M224 0V116M268 0V116M0 58H120M204 56H300M99 80V116" />
    </g>
    {locating ? <g transform="translate(150 58)">
      <circle className="rf-trace-pulse" r="28" fill="currentColor" opacity=".16" />
      <circle r="10" stroke="white" strokeWidth="4" fill="currentColor" />
    </g> : <>
      {[primary, alternate].map((d, index) => <g key={d} strokeLinecap="round">
        <path d={d} stroke="#b8cff8" strokeWidth="3" strokeDasharray="2 6" />
        <g className={index ? "rf-trace-path rf-trace-alt" : "rf-trace-path"}>
          <path d={d} pathLength="100" stroke="currentColor" strokeWidth="5" strokeDasharray="100 100" />
          <path d={d} pathLength="100" stroke="currentColor" strokeWidth="12" strokeDasharray=".01 200" />
        </g>
      </g>)}
      {count > 2 && <circle cx="104" cy="34" r="6" fill="white" stroke="currentColor" strokeWidth="3.5" />}
      {count > 3 && <circle cx="198" cy="80" r="6" fill="white" stroke="currentColor" strokeWidth="3.5" />}
      <circle cx="32" cy="84" r="15" fill="var(--navy)" stroke="white" strokeWidth="3" />
      <Navigation x="24" y="76" size={15} stroke="white" />
      <circle cx="268" cy="32" r="15" fill="#db3939" stroke="white" strokeWidth="3" />
      <Flag x="261" y="25" size={15} stroke="white" />
    </>}
  </svg>;
}

export function CalculationStatus({ locating, count }: { locating: boolean; count: number }) {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setSlow(true), 10_000);
    return () => window.clearTimeout(timer);
  }, []);
  return <section className="rf-status" role="status" aria-atomic="true">
    <RouteTrace locating={locating} count={count} />
    <div>
      <h2>{locating ? "현재 위치를 확인하고 있어요" : `${count}곳을 잇는 빠른 길을 찾고 있어요`}</h2>
      {slow && <p>평소보다 조금 더 걸리고 있어요.</p>}
      <img className="rf-status-logo" src="/icons/logo.png" alt="루트핏 RouteFit" />
    </div>
  </section>;
}

type Props = {
  result: OptimizationResponse;
  fixedVisitOrders: { placeId: string }[];
  isRouteStale: boolean;
  isAuthenticated: boolean;
  selectedSegmentIndex: number | null;
  onSegmentHover: (index: number | null) => void;
  onSegmentSelect: (index: number | null) => void;
  onPlaceSelect?: (place: Place) => void;
  onClearResult: () => void;
  onShare: () => void;
  isSharing: boolean;
  onEdit: () => void;
  onStay: (id: string) => void;
  departure: string | null;
  onDeparture: (value: string | null) => void;
  onExpand: () => void;
};

export function RouteSummary({ result, fixedVisitOrders, isRouteStale, isAuthenticated, selectedSegmentIndex,
  onSegmentHover, onSegmentSelect, onPlaceSelect, onClearResult, onShare, isSharing, onEdit,
  onStay, departure, onDeparture, onExpand }: Props) {
  const [inquiry, setInquiry] = useState(false);
  const [editing, setEditing] = useState(false);
  const returnTo = useRef({ top: 0, trigger: null as HTMLElement | null });
  const wasFocused = useRef(false);
  const clearUntil = useRef(0);
  const scroll = useRef<HTMLDivElement>(null);
  const { orderedPlaces: stops, segments, summary } = result;
  const schedule = routeSchedule(result, departure);
  const selected = selectedSegmentIndex;
  const last = stops.length - 1;
  const roundTrip = stops[0].id === stops[last].id;
  const focused = selected !== null && !!segments[selected];
  useLayoutEffect(() => {
    const panel = scroll.current;
    if (!panel) return;
    if (focused && !wasFocused.current) {
      panel.querySelector<HTMLButtonElement>(".rf-all")?.focus({ preventScroll: true });
      panel.scrollTop = 0;
    } else if (!focused && wasFocused.current) {
      const trigger = returnTo.current.trigger ?? panel.querySelector<HTMLButtonElement>(".rf-see-legs");
      trigger?.focus({ preventScroll: true });
      panel.scrollTop = returnTo.current.top;
      returnTo.current.trigger = null;
    }
    wasFocused.current = focused;
  }, [focused]);

  // Only the timeline scrolls below an open carousel on larger screens.
  useLayoutEffect(() => {
    const active = scroll.current?.querySelector<HTMLElement>(".rf-leg[aria-pressed=true]");
    if (active?.offsetHeight) active.scrollIntoView({ block: "nearest" });
  }, [selected]);

  function clear() {
    if (Date.now() < clearUntil.current) return onClearResult();
    clearUntil.current = Date.now() + 3000;
    notify.info("한 번 더 누르면 계산 결과가 삭제됩니다.");
  }

  return <>
    <div ref={scroll} className={`rf-scroll rf-result${focused ? " rf-focused" : ""}`}
      onScroll={event => { if (!focused) returnTo.current.top = event.currentTarget.scrollTop; }}>
      {isRouteStale && <p className="rf-stale" role="status">동선이 변경됐어요. 편집 화면에서 다시 계산해 주세요.</p>}
      {focused ? <SegmentCarousel result={result} schedule={schedule} index={selected} onSelect={onSegmentSelect} /> : <>
        <section className="rf-overview">
          <div><Check size={16} aria-hidden="true" />총 이동 시간
            <button className="rf-see-legs" onClick={() => onSegmentSelect(0)}>구간 보기<ChevronRight size={16} /></button>
          </div>
          <div className="rf-metrics"><strong>{formatMinutes(Math.round(summary.totalDurationMilliseconds / 60000))}</strong>
            <b>{formatDistance(summary.totalDistanceMeters)}</b><span>통행료 {summary.totalTollFare.toLocaleString("ko-KR")}원</span>
          </div>
          {summary.totalStayDurationMinutes > 0 && <p>체류 {formatMinutes(summary.totalStayDurationMinutes)} 포함 · 총 {formatMinutes(schedule.total)}</p>}
        </section>
        <div className="rf-times">
          {editing ? <input autoFocus type="time" aria-label="출발 시각" value={clockTime(schedule.start)}
            onChange={e => { if (e.target.value) onDeparture(e.target.value); }}
            onKeyDown={e => { if (e.key === "Enter" || e.key === "Escape") { e.stopPropagation(); e.currentTarget.blur(); } }}
            onBlur={() => setEditing(false)} />
            : <button disabled={isRouteStale || isSharing} onClick={() => { setEditing(true); onExpand(); }} aria-label="출발 시각 변경">
              <Clock3 size={17} />{clockTime(schedule.start)} 출발 <Pencil size={14} /></button>}
          {departure && <button aria-label="출발 시각 초기화" disabled={isSharing} onClick={() => onDeparture(null)}><RotateCcw size={16} /></button>}
          <ArrowRight size={16} /><strong>{clockTime(schedule.end)} 도착</strong>
        </div>
        <button className="rf-endpoints" onClick={onExpand} aria-label="전체 방문 순서 보기">
          <StopBadge index={0} last={false} /><span>{stops[0].name}</span><ArrowRight size={16} />
          <StopBadge index={last} last /><span>{stops[last].name}</span>
        </button>
      </>}
      <div className="rf-itinerary">
        <ol className="rf-timeline">{stops.map((place, i) => {
          const editable = i > 0 && i < last && !place.isCurrentLocation && !isRouteStale;
          const segment = segments[i];
          return <li key={i} style={{ "--leg": routeColor(i) } as CSSProperties}>
            <div className="rf-stop">
              <time>{clockTime(schedule.arrivals[i])}</time>
              <StopBadge index={i} last={i === last} />
              <button className="rf-stop-name" title={[place.name, place.address].filter(Boolean).join(" · ")}
                disabled={editable ? isSharing : !onPlaceSelect}
                onClick={() => editable ? onStay(place.id) : onPlaceSelect?.(place)}>
                <strong>{place.name}</strong>
                {fixedVisitOrders.some(f => f.placeId === place.id) && <Lock size={14} aria-label="순서 고정" />}
                {editable ? <small>{place.stayDurationMinutes ? `${place.stayDurationMinutes}분 체류` : "체류 설정"} <Pencil size={13} /></small>
                  : <small>{!i ? "출발" : i === last ? roundTrip ? "복귀" : "도착" : ""}</small>}
              </button>
              {editable && onPlaceSelect && <button className="rf-locate" aria-label={place.name + " 중심으로 지도 보기"} onClick={() => onPlaceSelect(place)}><MapPin size={16} /></button>}
            </div>
            {segment && <button className="rf-leg" aria-pressed={selected === i}
              aria-label={`${i + 1}구간 상세 ${selected === i ? "닫기" : "보기"}`}
              onMouseEnter={() => { if (!focused) onSegmentHover(i); }} onMouseLeave={() => onSegmentHover(null)}
              onFocus={() => { if (!focused && !wasFocused.current) onSegmentHover(i); }} onBlur={() => onSegmentHover(null)}
              onClick={event => {
                if (!focused) returnTo.current.trigger = event.currentTarget;
                onSegmentHover(null);
                onSegmentSelect(selected === i ? null : i);
              }}>
              <CarFront size={15} /> {formatMinutes(Math.round(segment.durationMilliseconds / 60000))} · {formatDistance(segment.distanceMeters)} <ChevronRight size={15} />
            </button>}
          </li>;
        })}</ol>
        <div className="rf-tools">
          <button onClick={() => setInquiry(true)}><MessageCircleQuestion size={16} />문의하기</button>
          <button onClick={clear} disabled={isSharing}><Trash2 size={16} />결과 삭제</button>
        </div>
      </div>
    </div>
    <div className="rf-actions">
      <button onClick={onEdit} disabled={isSharing}><Pencil size={17} />동선 편집</button>
      <button className="rf-primary" disabled={isSharing || isRouteStale} onClick={onShare}>
        {isSharing ? <LoaderCircle className="rf-spin" size={18} /> : <Share2 size={18} />}{isSharing ? "링크 생성 중" : "경로 공유하기"}
      </button>
    </div>
    <InquiryDialog open={inquiry} isAuthenticated={isAuthenticated} summary={{ placeCount: stops.length - Number(roundTrip), totalDistanceMeters: summary.totalDistanceMeters, totalDurationMilliseconds: summary.totalDurationMilliseconds, totalTollFare: summary.totalTollFare }} onClose={() => setInquiry(false)} />
  </>;
}
