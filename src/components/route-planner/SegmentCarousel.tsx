"use client";

import { useLayoutEffect, useRef, type CSSProperties } from "react";
import { ArrowLeft, CarFront, ChevronLeft, ChevronRight } from "lucide-react";
import type { OptimizationResponse } from "@/features/route-optimization/types/route.types";
import { clockTime, formatMinutes, type routeSchedule } from "@/lib/route-schedule";
import { formatDistance, segmentTraffic, swipeStep } from "@/lib/route-segment";
import { routeColor } from "@/lib/route-colors";

type Props = {
  result: OptimizationResponse;
  schedule: ReturnType<typeof routeSchedule>;
  index: number;
  onSelect: (index: number | null) => void;
};

const accent = (index: number) => ({ "--leg": routeColor(index) } as CSSProperties);

function animate(node: HTMLElement | null, frames: Keyframe[]) {
  if (!node || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  node.getAnimations().forEach(animation => animation.cancel());
  node.animate(frames, { duration: 220, easing: "cubic-bezier(.2,.75,.2,1)" });
}

export function SegmentCarousel({ result, schedule, index, onSelect }: Props) {
  const previous = useRef(index);
  const card = useRef<HTMLElement>(null);
  const start = useRef<{ id: number; x: number; y: number } | null>(null);
  const { segments, orderedPlaces } = result;
  const segment = segments[index];
  const times = schedule.legs[index];
  const traffic = segmentTraffic(segment.trafficSections);
  const last = segments.length - 1;
  const name = (i: number) => orderedPlaces[i].isCurrentLocation ? "현재 위치" : orderedPlaces[i].name;

  useLayoutEffect(() => {
    const direction = Math.sign(index - previous.current);
    previous.current = index;
    start.current = null;
    animate(card.current, [
      { opacity: 0.4, transform: `translateX(${direction * 22}%)` },
      { opacity: 1, transform: "translateX(0)" },
    ]);
  }, [index]);

  function step(by: number) {
    if (!by) return;
    if (index + by < 0 || index + by > last) {
      animate(card.current, [{ transform: "none" }, { transform: `translateX(${-by * 10}px)` }, { transform: "none" }]);
    } else {
      onSelect(index + by);
    }
  }

  function endpoint(i: number, time: number) {
    return <div className="rf-leg-stop">
      <time>{time >= 1440 && <small>+{Math.floor(time / 1440)}일 </small>}{clockTime(time % 1440)}</time>
      <strong title={name(i)}>{name(i)}</strong>
    </div>;
  }

  function preview(by: -1 | 1) {
    const next = index + by;
    const label = by === -1 ? "이전 구간" : "다음 구간";
    const destination = segments[next] && name(by === -1 ? next : next + 1);
    const Arrow = by === -1 ? ChevronLeft : ChevronRight;
    return <button type="button" className="rf-neighbor" aria-label={label}
      aria-disabled={!destination} title={destination ? `${label} · ${destination}` : undefined}
      style={accent(destination ? next : index)} onClick={() => destination && step(by)}>
      <Arrow size={18} />
      <span>{destination || (by === -1 ? "첫 구간" : "마지막 구간")}</span>
    </button>;
  }

  return <section className="rf-carousel" aria-label="구간 상세" aria-roledescription="슬라이드"
    style={accent(index)}
    onKeyDown={event => {
      if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      if (event.key === "ArrowLeft") step(-1);
      else if (event.key === "ArrowRight") step(1);
      else if (event.key === "Escape") onSelect(null);
      else return;
      event.preventDefault();
    }}>
    <div className="rf-leg-nav">
      <button type="button" className="rf-all" onClick={() => onSelect(null)}><ArrowLeft size={17} />전체 동선</button>
      <b>{index + 1} <span>/ {segments.length} 구간</span></b>
      <span className={`rf-traffic ${traffic.tone}`}>{traffic.label}</span>
    </div>
    <div className="rf-leg-window" aria-live="polite" aria-atomic="true"
      onPointerDown={event => {
        if (!event.isPrimary || event.button !== 0) { start.current = null; return; }
        start.current = { id: event.pointerId, x: event.clientX, y: event.clientY };
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerMove={event => {
        const origin = start.current;
        if (origin?.id !== event.pointerId) return;
        const dy = Math.abs(event.clientY - origin.y);
        if (dy >= 10 && dy >= Math.abs(event.clientX - origin.x)) start.current = null;
      }}
      onLostPointerCapture={() => { start.current = null; }}
      onPointerCancel={() => { start.current = null; }}
      onPointerUp={event => {
        const origin = start.current;
        start.current = null;
        if (origin?.id === event.pointerId) step(swipeStep(event.clientX - origin.x, event.clientY - origin.y));
      }}>
      {index > 0 && <i className="rf-wing" style={accent(index - 1)} aria-hidden="true" />}
      <article ref={card} className="rf-leg-card" aria-label={`${index + 1}구간, ${traffic.label}`}>
        <div className="rf-journey">
          {endpoint(index, times.from)}
          <div className="rf-transit">
            <span><CarFront size={18} aria-label="이동" /></span>
            <b>{formatMinutes(Math.round(segment.durationMilliseconds / 60000))}</b>
          </div>
          {endpoint(index + 1, times.to)}
        </div>
        <div className="rf-leg-cost">
          <span>{formatDistance(segment.distanceMeters)}</span>
          {segment.tollFare != null && <span>통행료 {segment.tollFare.toLocaleString("ko-KR")}원</span>}
        </div>
      </article>
      {index < last && <i className="rf-wing rf-wing-next" style={accent(index + 1)} aria-hidden="true" />}
    </div>
    <div className="rf-leg-pages">
      {preview(-1)}
      <div aria-hidden="true">{segments.map((_, i) => <i key={i} style={accent(i)} className={i === index ? "is-current" : ""} />)}</div>
      {preview(1)}
    </div>
  </section>;
}
