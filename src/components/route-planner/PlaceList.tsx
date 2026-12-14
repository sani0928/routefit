"use client";

import { DragDropProvider, KeyboardSensor, PointerSensor } from "@dnd-kit/react";
import { PointerActivationConstraints } from "@dnd-kit/dom";
import { useSortable } from "@dnd-kit/react/sortable";
import { Clock3, GripVertical, Bookmark, LocateFixed, Lock, LockOpen, RotateCcw, Trash2, ArrowRight, Repeat2, Ellipsis } from "lucide-react";
import { useRef, useState } from "react";
import { StopBadge } from "./RouteSummary";
import { canStay } from "@/lib/route-schedule";
import { swipeStep } from "@/lib/route-segment";
import type { FixedVisitOrder, Place } from "@/features/route-optimization/types/route.types";
import type { MemberPlaceList } from "@/features/member/types";
import { notify } from "@/lib/notify";
import { ContentLoading } from "@/components/ui/ContentLoading";

interface Props {
  mapReady: boolean;
  places: Place[];
  returnToStart: boolean;
  fixedVisitOrders: FixedVisitOrder[];
  onReturnChange: (value: boolean) => void;
  onReset: () => void;
  onRemove: (id: string) => void;
  onReorder: (id: string, destinationIndex: number) => void;
  onStay: (id: string) => void;
  onFixedVisitOrderChange: (placeId: string, visitOrder: number) => void;
  onSavePlace?: (place: Omit<Place, "id" | "type"> & { providerId: string }) => void;
  placeLists: MemberPlaceList[];
  savedListIdsByProviderId: Record<string, string[]>;
  currentLocationActive: boolean;
  currentLocationLocating: boolean;
  onCurrentLocationToggle: () => void;
  isLoading?: boolean;
}

const sortableSensors = [
  PointerSensor.configure({
    activationConstraints(event) {
      if (event.pointerType !== "touch") return undefined;
      return [new PointerActivationConstraints.Delay({ value: 120, tolerance: 12 })];
    },
  }),
  KeyboardSensor,
];

function SortablePlaceItem({ place, index, settings }: { place: Place; index: number; settings: Props }) {
  const { places, returnToStart, fixedVisitOrders, onSavePlace, savedListIdsByProviderId, placeLists } = settings;
  const { ref, handleRef, isDragging } = useSortable({
    id: place.id, index,
    transition: { duration: 180, easing: "ease-out", idle: true },
  });
  const [showActions, setShowActions] = useState(false);
  const pointer = useRef<{ x: number; y: number; id: number } | null>(null);
  const last = !returnToStart && index > 0 && index === places.length - 1;
  const waypoint = index > 0 && !last;
  const editable = canStay(places, returnToStart, place.id);
  const locked = fixedVisitOrders.some(f => f.placeId === place.id);
  const ids = place.providerId ? savedListIdsByProviderId[place.providerId] ?? place.savedListIds : [];
  const saved = placeLists.find(list => ids?.includes(list.id));
  const stayLabel = place.stayDurationMinutes ? `${place.stayDurationMinutes}분 체류` : "체류 설정";
  const lockLabel = locked ? "고정 해제" : "순서 고정";

  return <li ref={ref} className={`rf-place${isDragging ? " rf-dragging" : ""}`}>
    <button ref={handleRef} className="rf-grip" aria-label={place.name + " 순서 변경"} title="드래그하여 순서 변경"><GripVertical size={18} /></button>
    <div className="rf-place-order">
      <StopBadge index={index} last={last} />
      {!waypoint && <span aria-hidden="true">{last ? "도착" : "출발"}</span>}
    </div>
    <div className="rf-place-copy"
      onPointerDown={event => {
        pointer.current = event.isPrimary && event.button === 0 ? { x: event.clientX, y: event.clientY, id: event.pointerId } : null;
      }}
      onPointerCancel={() => { pointer.current = null; }}
      onPointerUp={event => {
        const start = pointer.current;
        pointer.current = null;
        if (start?.id !== event.pointerId) return;
        const step = swipeStep(event.clientX - start.x, event.clientY - start.y);
        if (step === 1) setShowActions(true);
        if (step === -1) {
          if (showActions) setShowActions(false);
          else if (editable) settings.onStay(place.id);
        }
      }}>
      <strong title={place.name}>{place.name}</strong>
      <div className="rf-place-meta">
        <small title={place.address}>{place.isCurrentLocation ? "계산 시 현재 위치로 갱신" : place.address || `${place.latitude.toFixed(5)}, ${place.longitude.toFixed(5)}`}</small>
        {saved && <small className="rf-place-list" title={saved.name}>
          <Bookmark size={12} fill={saved.color} color={saved.color} aria-hidden="true" />
          <span>{saved.name}</span>
        </small>}
      </div>
    </div>
    <div className="rf-place-tools">
      {editable && <button className="rf-place-stay" title={stayLabel} aria-label={place.name + " " + stayLabel} onClick={() => settings.onStay(place.id)}>
        <Clock3 size={17} />
        {!!place.stayDurationMinutes && <span>{place.stayDurationMinutes}분</span>}
      </button>}
      {waypoint && <button title={lockLabel} aria-label={place.name + " " + lockLabel} aria-pressed={locked} onClick={() => settings.onFixedVisitOrderChange(place.id, index + 1)}>
        {locked ? <Lock size={17} /> : <LockOpen size={17} />}
      </button>}
      <button aria-label={place.name + " 관리"} aria-expanded={showActions} onClick={() => setShowActions(!showActions)}><Ellipsis size={20} /></button>
    </div>
    {showActions && <div className="rf-place-actions">
      {onSavePlace && place.providerId && <button onClick={() => onSavePlace({ ...place, providerId: place.providerId! })}><Bookmark size={16} />리스트 저장</button>}
      <button className="rf-delete" onClick={() => settings.onRemove(place.id)}><Trash2 size={16} />삭제</button>
    </div>}
  </li>;
}

export function PlaceList(props: Props) {
  const { places, returnToStart, onReset, onReturnChange, currentLocationActive, currentLocationLocating, onCurrentLocationToggle, onReorder } = props;
  const resetConfirmationExpiresAtRef = useRef(0);
  function handleReset() {
    if (places.length === 0) {
      resetConfirmationExpiresAtRef.current = 0;
      notify.info("이미 방문 장소가 비어있습니다.");
      return;
    }
    if (Date.now() < resetConfirmationExpiresAtRef.current) {
      resetConfirmationExpiresAtRef.current = 0;
      onReset();
      return;
    }

    resetConfirmationExpiresAtRef.current = Date.now() + 3_000;
    notify.info("한 번 더 누르면 방문 장소가 초기화됩니다.");
  }

  return <>
    <div className="rf-options">
      <div className="rf-switch" role="group" aria-label="동선 유형">
        <button aria-pressed={!returnToStart} onClick={() => onReturnChange(false)}><ArrowRight size={16} />편도</button>
        <button aria-pressed={returnToStart} onClick={() => onReturnChange(true)}><Repeat2 size={16} />왕복</button>
      </div>
      <button aria-pressed={currentLocationActive} onClick={onCurrentLocationToggle} disabled={currentLocationLocating || props.isLoading}>
        <LocateFixed size={17} className={currentLocationLocating ? "rf-spin" : ""} />{currentLocationLocating ? "확인 중" : "현재 위치"}
      </button>
    </div>
    {props.isLoading ? <ContentLoading variant="places" /> : !places.length ?
      <section className="rf-empty">
        <svg viewBox="0 0 118 38" width="118" height="38" fill="none" aria-hidden="true">
          <path d="M11 27h28c14 0 13-17 28-17h38" stroke="var(--routefit-sky)" strokeWidth="2.5" strokeDasharray="5 5" strokeLinecap="round" />
          <circle cx="11" cy="27" r="7" fill="white" stroke="var(--blue)" strokeWidth="4" />
          <path d="M105 20V3l10 4-10 5" fill="var(--routefit-mint)" stroke="var(--routefit-mint)" strokeWidth="3" strokeLinejoin="round" strokeLinecap="round" />
        </svg>
        <h2>어디에서 출발하세요?</h2>
        <p>{props.mapReady ? "장소를 검색하거나 지도를 길게 누르세요." : "장소 이름이나 주소를 검색해 추가하세요."}</p>
      </section> : <>
        <div className="rf-list-heading"><strong>방문 장소 <b>{places.length}</b> / 15</strong>
          <button onClick={handleReset}><RotateCcw size={15} />초기화</button>
        </div>
        <DragDropProvider sensors={sortableSensors} onDragStart={() => navigator.vibrate?.(65)}
          onDragEnd={event => {
            const source = event.operation.source;
            if (!event.canceled && source && "initialIndex" in source && "index" in source &&
                typeof source.index === "number" && source.initialIndex !== source.index) {
              onReorder(String(source.id), source.index);
            }
          }}>
          <ol>{places.map((place, index) => <SortablePlaceItem key={place.id} place={place} index={index} settings={props} />)}</ol>
        </DragDropProvider>
        {returnToStart && <div className="rf-return">
          <StopBadge index={places.length} last />
          <strong>{places[0].name}</strong><button onClick={() => onReturnChange(false)}>복귀 해제</button>
        </div>}
        <p className="rf-hint">손잡이를 끌어 순서를 바꾸고, 더보기에서 삭제{props.onSavePlace ? "·저장" : ""}할 수 있어요.</p>
      </>}
  </>;
}
