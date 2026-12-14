"use client";

import { useRef, useState } from "react";
import { ArrowRight, Check, ChevronRight, Minus, Pencil, Plus, Waypoints } from "lucide-react";
import { SegmentCarousel } from "@/components/route-planner/SegmentCarousel";
import { clockTime, formatMinutes, routeSchedule } from "@/lib/route-schedule";
import { GuideMap } from "./GuideMap";
import { destinations, guideResult, type Destination, type GuideSchedule, type Stays } from "./guide-content";

type ResultProps = {
  demo: GuideSchedule;
  active: number | null;
  onSelect: (index: number | null) => void;
  onStay: (place: Destination, minutes: number) => void;
};

function GuideResult({ demo, active, onSelect, onStay }: ResultProps) {
  const { result, legs } = demo;
  const schedule = routeSchedule(result, "10:00");
  const stayIndex = Math.min(active ?? 0, legs.length - 2);
  const waypoint = legs[stayIndex].to;
  const stay = result.orderedPlaces[stayIndex + 1].stayDurationMinutes ?? 0;
  const { totalStayDurationMinutes: totalStay } = result.summary;

  return <>
    {active === null ? <ol className="guide-overview" aria-label="전체 동선">
      {legs.map(({ from, to, minutes }, index) => <li key={to.id}>
        <button type="button" onClick={() => onSelect(index)}>
          {from.name} <ArrowRight size={16} /> {to.name}
          <span>{minutes}분</span><ChevronRight size={18} />
        </button>
      </li>)}
    </ol> : <>
      <SegmentCarousel result={result} schedule={schedule} index={active} onSelect={onSelect} />
      <div className="guide-stay" role="group" aria-label={`${waypoint.name} 체류 시간`}>
        <span>{waypoint.name} 체류</span>
        <button type="button" aria-label="5분 줄이기" disabled={!stay}
          onClick={() => onStay(waypoint, stay - 5)}><Minus size={19} /></button>
        <output>{stay}분</output>
        <button type="button" aria-label="5분 늘리기" disabled={stay >= 60}
          onClick={() => onStay(waypoint, stay + 5)}><Plus size={19} /></button>
      </div>
    </>}
    <div className="guide-arrival" aria-live="polite" aria-atomic="true">
      <span>이동 {formatMinutes(schedule.total - totalStay)} · 체류 {formatMinutes(totalStay)}</span>
      <strong key={schedule.end}>{clockTime(schedule.end)} 도착</strong>
    </div>
    <a className="guide-primary" href="/">내 장소로 시작하기 <ArrowRight size={19} /></a>
  </>;
}

export function GuideWorkspace() {
  const [places, setPlaces] = useState<Destination[]>([]);
  const [stays, setStays] = useState<Stays>({});
  const [showResult, setShowResult] = useState(false);
  const [active, setActive] = useState<number | null>(0);
  const heading = useRef<HTMLHeadingElement>(null);
  const workspace = useRef<HTMLElement>(null);
  const demo = showResult ? guideResult(places, stays) : null;

  function toggle(place: Destination) {
    const selected = places.includes(place);
    setPlaces(destinations.filter(item => item === place ? !selected : places.includes(item)));
    if (selected) setStays(current => ({ ...current, [place.id]: 0 }));
  }

  function changeView(result: boolean, index: number | null) {
    setShowResult(result);
    setActive(index);
    // Reveal the result on short screens without scrolling the map out of view.
    requestAnimationFrame(() => {
      heading.current?.focus({ preventScroll: true });
      const bounds = workspace.current?.getBoundingClientRect();
      if (result && !showResult && bounds && bounds.bottom > window.innerHeight && bounds.top > 0) {
        workspace.current?.scrollIntoView({ block: "start" });
      } else {
        heading.current?.scrollIntoView({ block: "nearest" });
      }
    });
  }

  return <section ref={workspace} className="guide-workspace" id="guide-workspace" aria-labelledby="guide-title">
    <GuideMap places={places} schedule={demo} active={active} onToggle={toggle} />
    <div className="guide-panel">
      <div className="guide-heading">
        <h1 id="guide-title" tabIndex={-1} ref={heading}>{demo ? "추천 동선 예시" : "예시 장소 추가"}</h1>
        {demo ? <button type="button" onClick={() => changeView(false, 0)}><Pencil size={15} />장소 편집</button>
          : <span role="status">{places.length}곳 선택</span>}
      </div>
      {demo ? <GuideResult demo={demo} active={active}
        onSelect={index => {
          if (index === null || active === null) changeView(true, index);
          else setActive(index);
        }}
        onStay={(place, minutes) => setStays(current => ({ ...current, [place.id]: minutes }))} />
      : <>
        <p className="guide-prompt">중앙역에서 출발해요. 두 곳 이상 골라 보세요.</p>
        <div className="guide-options" role="group" aria-label="방문 장소">
          {destinations.map(place => {
            const Icon = place.icon;
            const selected = places.includes(place);
            return <button key={place.id} type="button" aria-pressed={selected} onClick={() => toggle(place)}>
              <Icon size={21} aria-hidden="true" />{place.name}
              {selected ? <Check size={21} /> : <Plus size={21} />}
            </button>;
          })}
        </div>
        <button className="guide-primary" type="button" disabled={places.length < 2}
          onClick={() => changeView(true, 0)}><Waypoints size={20} />동선 계산</button>
      </>}
    </div>
  </section>;
}
