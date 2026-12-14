import { Flag, Navigation } from "lucide-react";
import { routeColor } from "@/lib/route-colors";
import { destinations, station, type Destination, type GuideSchedule, type Stop } from "./guide-content";

type Props = {
  places: Destination[];
  schedule: GuideSchedule | null;
  active: number | null;
  onToggle: (place: Destination) => void;
};

function Streets() {
  return <>
    <defs>
      <pattern id="guide-blocks" patternUnits="userSpaceOnUse" width="65" height="51" patternTransform="rotate(-6)">
        <rect width="65" height="51" fill="#eff3f7" />
        <path d="M0 0H65M0 0V51M33 0V51M0 30H33" fill="none" stroke="#fff" strokeWidth="3" />
        <path d="M6 6h22v8H15v9H6ZM39 7h18v15H39ZM6 36h20v9H6ZM39 28h10v17H39ZM53 28h6v17h-6Z" fill="#e2e9f0" />
      </pattern>
      <g id="guide-trees">
        <circle r="6" fill="#8dd3ac" />
        <circle cx="-1" cy="-2" r="5" fill="#a8e2bd" />
        <circle cx="7" cy="4" r="4" fill="#82cda3" />
      </g>
      <path id="guide-streets" d="M-5 134H251Q255 134 259 138L304 177Q309 181 316 181H406M61 267V134M94 134V-5M-5 84H134L406 55M158-5V162L186 232V265M245 72V134M326 181V266M-5 190H100L185 229H409M-5 27H158M291-4L299 66M101 190V135" />
      <path id="guide-river" d="M108 288C155 205 225 248 274 157S366 139 424 48" />
    </defs>
    <rect width="400" height="260" fill="url(#guide-blocks)" />
    <path fill="#cdeedc" d="M-5-5H60L46 44Q40 59 26 59H-5ZM169-5H286L290 59L171 72ZM-4 202H44V273H-4ZM327 193H414V222H341Z" />
    <path fill="none" stroke="#fff" strokeWidth="2.5" d="M-5 44L43 10M196-3Q208 30 183 64M170 18Q206 59 282 19M338 199L404 216" />
    <use href="#guide-river" stroke="#c2efdf" strokeWidth="51" fill="none" />
    <use href="#guide-river" stroke="#a6dff8" strokeWidth="37" fill="none" />
    <path fill="none" stroke="#def4ff" strokeWidth="1.6" strokeLinecap="round" d="M167 241l14-5m6-2 5-2m111-111 18-6m8-3 7-2" />
    <use href="#guide-streets" stroke="#d8e3ed" strokeWidth="10" fill="none" />
    <use href="#guide-streets" stroke="#fff" strokeWidth="8" fill="none" />
    <path d="M-5 134H251Q255 134 259 138L304 177Q309 181 316 181H405M61 265V134M94 134V-5M-5 84H134L405 55M245 72V134" fill="none" stroke="#ffe3a8" strokeWidth="3" />
    <path d="M-4 154L82 265" fill="none" stroke="#b9cadb" strokeWidth="5" />
    <path d="M-4 154L82 265" fill="none" stroke="#fff" strokeWidth="3" strokeDasharray="5 2" />
    {[[10, 18], [29, 35], [183, 22], [207, 44], [264, 13], [278, 37], [353, 211], [380, 201], [25, 225], [202, 195], [219, 187]].map(([x, y]) =>
      <use key={x} href="#guide-trees" x={x} y={y} />)}
  </>;
}

const position = (place: Stop) => ({ left: `${place.x / 4}%`, top: `${place.y / 2.6}%` });

export function GuideMap({ places, schedule, active, onToggle }: Props) {
  const leg = active === null ? null : schedule?.legs[active];
  return <div className="guide-map" role="group" aria-label="예시 지도">
    <svg viewBox="0 0 400 260" preserveAspectRatio="none" aria-hidden="true" width="100%" height="100%">
      <Streets />
      {schedule && <g fill="none" strokeLinecap="round" strokeLinejoin="round">
        {schedule.legs.map((road, index) => <path key={road.to.id} d={road.path} stroke={routeColor(index)} strokeWidth="4" opacity={leg ? .45 : 1} />)}
        {leg && active !== null && <>
          <path d={leg.path} stroke="white" strokeWidth="8" />
          <path key={active} className="guide-road" d={leg.path} stroke={routeColor(active)} strokeWidth="5" pathLength="1" />
        </>}
      </g>}
    </svg>
    <span className="guide-pin guide-origin" style={position(station)}>
      <Navigation size={15} />{station.name}
    </span>
    {destinations.map(place => {
      const index = places.indexOf(place);
      const selected = index !== -1;
      const Icon = place.icon;
      if (!schedule) return <button type="button" key={place.id} className="guide-pin" style={position(place)}
        aria-pressed={selected} aria-label={`지도에서 ${place.name} 선택`} onClick={() => onToggle(place)}>
        <Icon size={16} />{place.name}
      </button>;
      if (!selected) return null;
      return <span key={place.id} className="guide-pin" style={position(place)}
        data-active={!leg || leg.to === place || leg.from === place}>
        {index === places.length - 1 ? <Flag size={15} /> : <b>{index + 2}</b>}{place.name}
      </span>;
    })}
  </div>;
}
