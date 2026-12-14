"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowRight, CarFront, ChevronLeft, ChevronRight, Clock3, Flag, LoaderCircle, Lock, MapPin, MessageCircleQuestion, Navigation, Pencil, RotateCcw, Share2, Trash2, X } from "lucide-react";
import { InquiryDialog } from "./InquiryDialog";
import type { OptimizationResponse, Place } from "@/features/route-optimization/types/route.types";
import { clockTime, formatMinutes, routeSchedule } from "@/lib/route-schedule";
import { notify } from "@/lib/notify";

const formatDistance = (meters: number) => meters >= 1000 ? `${(meters / 1000).toFixed(1)} km` : `${Math.round(meters)} m`;
function trafficLabel(sections: OptimizationResponse["segments"][number]["trafficSections"]) {
  const length = sections.reduce((sum, section) => sum + Math.max(1, section.distanceMeters), 0);
  if (!length) return "교통 정보 없음";
  const weighted = sections.reduce((sum, section) => sum + section.congestion * Math.max(1, section.distanceMeters), 0);
  return ["교통 정보 없음", "원활", "서행", "혼잡"][Math.round(weighted / length)];
}

export function StopBadge({ index, last }: { index: number; last: boolean }) {
  return <span className={`rf-badge${last ? " rf-end" : index === 0 ? " rf-start" : ""}`}>
    {last ? <Flag size={15} aria-label="도착" /> : index === 0 ? <Navigation size={15} aria-label="출발" /> : index + 1}
  </span>;
}

export function CalculationStatus({ locating, count }: { locating: boolean; count: number }) {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setSlow(true), 10_000);
    return () => window.clearTimeout(timer);
  }, []);
  return <section className="rf-status" role="status">
    <LoaderCircle className="rf-spin" size={36} />
    <h2>{locating ? "현재 위치를 확인하고 있어요" : `${count}곳의 동선을 계산하고 있어요`}</h2>
    <p>{slow ? "평소보다 조금 더 걸리고 있어요." : locating ? "최신 위치를 반영할게요." : "교통 상황을 반영해 방문 순서를 비교해요."}</p>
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
  const swipe = useRef<number | null>(null);
  const clearUntil = useRef(0);
  const scroll = useRef<HTMLDivElement>(null);
  const { orderedPlaces: stops, segments, summary } = result;
  const schedule = routeSchedule(result, departure);
  const selected = selectedSegmentIndex;
  const last = stops.length - 1;
  const roundTrip = stops[0].id === stops[last].id;
  useEffect(() => {
    if (selected !== null) scroll.current?.scrollTo({ top: 0 });
  }, [selected]);

  function clear() {
    if (Date.now() < clearUntil.current) return onClearResult();
    clearUntil.current = Date.now() + 3000;
    notify.info("한 번 더 누르면 계산 결과가 삭제됩니다.");
  }

  return <>
    <div ref={scroll} className="rf-scroll rf-result">
      {isRouteStale && <p className="rf-stale" role="status">동선이 변경됐어요. 편집 화면에서 다시 계산해 주세요.</p>}
      {selected !== null && segments[selected] && <section className="rf-leg-detail" aria-live="polite"
        onPointerDown={e => { swipe.current = e.clientX; }}
        onPointerCancel={() => { swipe.current = null; }}
        onPointerUp={e => {
          if (swipe.current === null) return;
          const dx = e.clientX - swipe.current;
          swipe.current = null;
          const next = selected - Math.sign(dx);
          if (Math.abs(dx) > 40 && segments[next]) onSegmentSelect(next);
        }}>
        <div>
          <button aria-label="이전 구간" disabled={!selected} onClick={() => onSegmentSelect(selected - 1)}><ChevronLeft /></button>
          <strong>{selected + 1}구간 · {trafficLabel(segments[selected].trafficSections)}</strong>
          <button aria-label="다음 구간" disabled={selected === segments.length - 1} onClick={() => onSegmentSelect(selected + 1)}><ChevronRight /></button>
          <button aria-label="구간 강조 해제" onClick={() => onSegmentSelect(null)}><X /></button>
        </div>
        <p>{clockTime(schedule.legs[selected].from)} {stops[selected].name}</p>
        <p>{clockTime(schedule.legs[selected].to)} {stops[selected + 1].name}</p>
        <small>{formatMinutes(Math.round(segments[selected].durationMilliseconds / 60000))} · {formatDistance(segments[selected].distanceMeters)}{segments[selected].tollFare != null && ` · 통행료 ${segments[selected].tollFare.toLocaleString("ko-KR")}원`}</small>
      </section>}
      <section className="rf-overview">
        <div><CarFront size={16} />총 이동 시간</div>
        <div className="rf-metrics"><strong>{formatMinutes(Math.round(summary.totalDurationMilliseconds / 60000))}</strong>
          <b>{formatDistance(summary.totalDistanceMeters)}</b><span>통행료 {summary.totalTollFare.toLocaleString("ko-KR")}원</span>
        </div>
        <p>체류 {formatMinutes(summary.totalStayDurationMinutes)} 포함 · 총 {formatMinutes(schedule.total)}</p>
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
      <ol className="rf-timeline">{stops.map((place, i) => {
        const editable = i > 0 && i < last && !place.isCurrentLocation && !isRouteStale;
        const segment = segments[i];
        return <li key={i}>
          <div className="rf-stop">
            <time>{clockTime(schedule.arrivals[i])}</time>
            <StopBadge index={i} last={i === last} />
            <button className="rf-stop-name" title={place.address || place.name}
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
            aria-label={`${i + 1}구간 상세 보기`} onMouseEnter={() => onSegmentHover(i)} onMouseLeave={() => onSegmentHover(null)}
            onClick={() => { onSegmentHover(null); onSegmentSelect(selected === i ? null : i); }}>
            <CarFront size={15} /> {formatMinutes(Math.round(segment.durationMilliseconds / 60000))} · {formatDistance(segment.distanceMeters)} <ChevronRight size={15} />
          </button>}
        </li>;
      })}</ol>
      <div className="rf-tools">
        <button onClick={() => setInquiry(true)}><MessageCircleQuestion size={16} />문의하기</button>
        <button onClick={clear} disabled={isSharing}><Trash2 size={16} />결과 삭제</button>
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
