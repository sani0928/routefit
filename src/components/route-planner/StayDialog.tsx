"use client";

import { useLayoutEffect, useRef, useState } from "react";
import { ArrowRight, Minus, Plus } from "lucide-react";
import type { Place } from "@/features/route-optimization/types/route.types";
import { clockTime, parseStay } from "@/lib/route-schedule";

export function StayDialog({ place, arrival, onApply, onClose }: {
  place: Place;
  arrival?: number;
  onApply: (minutes: number) => void;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const original = place.stayDurationMinutes ?? 0;
  const [value, setValue] = useState(String(original));
  const minutes = parseStay(value);
  useLayoutEffect(() => {
    const node = dialog.current!;
    // Set the native focus target before showModal: at 0 minutes the first
    // button is disabled and focusing the next control opens the iOS keyboard.
    heading.current!.autofocus = true;
    const viewport = window.visualViewport;
    const syncTop = () => node.style.setProperty("--stay-viewport-top", `${viewport?.offsetTop ?? 0}px`);
    syncTop();
    viewport?.addEventListener("resize", syncTop);
    viewport?.addEventListener("scroll", syncTop);
    node.showModal();
    return () => {
      viewport?.removeEventListener("resize", syncTop);
      viewport?.removeEventListener("scroll", syncTop);
      node.close();
    };
  }, []);

  return <dialog ref={dialog} className="rf-dialog rf-stay" aria-labelledby="stay-heading"
    onCancel={onClose} onClick={event => { if (event.target === dialog.current) onClose(); }}>
    <form onSubmit={event => { event.preventDefault(); if (minutes !== null) onApply(minutes); }}>
      <h2 id="stay-heading" ref={heading} tabIndex={-1}>체류 시간</h2>
      <p>{place.name}</p>
      <div className="rf-stepper">
        <button type="button" aria-label="5분 줄이기" disabled={!minutes}
          onClick={() => setValue(String(Math.max(0, Number(value) - 5)))}><Minus /></button>
        <label><input inputMode="numeric" autoComplete="off" aria-label="체류 시간(분)" value={value}
          onFocus={event => event.target.select()} aria-invalid={minutes === null}
          onChange={event => setValue(event.target.value)} />분</label>
        <button type="button" aria-label="5분 늘리기" disabled={minutes === null || minutes === 1440}
          onClick={() => setValue(String(Math.min(1440, Number(value) + 5)))}><Plus /></button>
      </div>
      <div className="rf-presets">{[0, 15, 30, 60].map(n =>
        <button type="button" key={n} aria-pressed={minutes === n} onClick={() => setValue(String(n))}>{n}분</button>)}</div>
      <div className="rf-preview" aria-live="polite">
        {minutes === null ? "0~1440 사이의 정수를 입력해 주세요." : arrival !== undefined
          ? <>도착 예정 <b>{minutes !== original && <><span>{clockTime(arrival)}</span> <ArrowRight size={16} /></>} {clockTime(arrival + minutes - original)}</b></>
          : "0분부터 1,440분까지 입력할 수 있어요."}
      </div>
      <div className="rf-actions">
        <button type="button" onClick={onClose}>취소</button>
        <button className="rf-primary" disabled={minutes === null}>적용</button>
      </div>
    </form>
  </dialog>;
}
