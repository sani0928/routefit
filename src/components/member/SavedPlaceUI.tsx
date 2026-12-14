"use client";

import { Check, ChevronLeft, Trash2, X } from "lucide-react";
import { useId, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { LIST_COLORS, type MemberPlaceList } from "@/features/member/types";

export function ListMark({ color }: { color: string }) {
  return (
    <svg className="library-mark" viewBox="0 0 48 48" fill="none" color={color} aria-hidden="true">
      <path d="M4 11 17 6l14 5 13-5v31l-13 5-14-5-13 5Z" fill="currentColor" fillOpacity=".15" />
      <path d="M17 6v31l14 5V11Z" fill="currentColor" fillOpacity=".14" />
      <path d="M5 29c8 0 4-9 11-9s0 13 10 13c4 0 6-4 6-7" stroke="currentColor" strokeWidth="2" strokeDasharray="3 4" strokeLinecap="round" />
      <circle cx="6" cy="29" r="3" fill="currentColor" />
      <path d="M32 28c-3-4-10-9-10-16a10 10 0 1 1 20 0c0 7-7 12-10 16Z" fill="currentColor" stroke="#fff" strokeWidth="2" />
      <circle cx="32" cy="12" r="3.5" fill="white" />
    </svg>
  );
}

interface DialogProps {
  title: string;
  onClose: () => void;
  children: ReactNode;
  busy?: boolean;
}

export function MemberDialog({ title, children, onClose, busy }: DialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useLayoutEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);

  return (
    <dialog className="library-dialog" ref={ref} aria-labelledby={titleId}
      onCancel={(event) => { event.preventDefault(); if (!busy) onClose(); }}
      onClick={(event) => { if (event.target === event.currentTarget && !busy) onClose(); }}>
      <header className="library-bar">
        <h2 id={titleId}>{title}</h2>
        <button type="button" className="library-icon" aria-label="닫기" onClick={onClose} disabled={busy}><X size={21} /></button>
      </header>
      {children}
    </dialog>
  );
}

export function ConfirmRemoval({ title, description, onConfirm, onCancel }: {
  title: string;
  description: string;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <MemberDialog title={title} onClose={onCancel}>
      <div className="library-dialog-body">{description}</div>
      <footer className="library-footer">
        <button type="button" className="library-quiet" onClick={onCancel}>취소</button>
        <button type="button" className="library-primary library-danger" onClick={onConfirm}>삭제</button>
      </footer>
    </MemberDialog>
  );
}

const colorNames = {
  "#2563eb": "파랑", "#7c3aed": "보라", "#db2777": "분홍", "#ea580c": "주황",
  "#ca8a04": "노랑", "#16a34a": "초록", "#0891b2": "청록", "#475569": "회색",
};

interface EditorProps {
  list?: MemberPlaceList;
  onCancel: () => void;
  onDelete?: () => void;
  onSubmit: (name: string, color: string) => void;
  onInputFocus?: () => void;
  busy?: boolean;
  embedded?: boolean;
}

export function ListEditor({ list, onCancel, onDelete, onSubmit, onInputFocus, busy, embedded }: EditorProps) {
  const [name, setName] = useState(list?.name ?? "");
  const [color, setColor] = useState(list?.color ?? LIST_COLORS[0]);
  const inputId = useId();
  const input = useRef<HTMLInputElement>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  useLayoutEffect(() => { input.current?.focus({ preventScroll: true }); }, []);

  function submit(event: FormEvent) {
    event.preventDefault();
    if (name.trim() && !busy) onSubmit(name.trim(), color);
  }

  return (
    <form className="library-editor" onSubmit={submit}>
      {!embedded && <header className="library-bar">
        <button type="button" className="library-icon" onClick={onCancel} aria-label={list ? "리스트 상세로 돌아가기" : "장소 리스트로 돌아가기"}><ChevronLeft /></button>
        <h2>{list ? "리스트 수정" : "새 리스트"}</h2>
      </header>}
      <div className="library-editor-body">
        <div className="library-field-title">
          <label htmlFor={inputId}>리스트 이름</label>
          <span>{name.length} / 20</span>
        </div>
        <div className="library-name">
          <ListMark color={color} />
          <input id={inputId} ref={input} value={name} maxLength={20} placeholder="주말에 갈 카페"
            onFocus={onInputFocus} onChange={event => setName(event.target.value)} disabled={busy} />
        </div>
        <fieldset className="library-colors" disabled={busy}>
          <legend>지도에 표시할 색상</legend>
          <div>
            {LIST_COLORS.map(option => (
              <button key={option} type="button" aria-label={colorNames[option] + " 색상 선택"}
                aria-pressed={option === color} onClick={() => setColor(option)} style={{ color: option }}>
                <span>{option === color && <Check size={19} strokeWidth={3} />}</span>
              </button>
            ))}
          </div>
        </fieldset>
        {list && onDelete && <button type="button" className="library-delete" onClick={() => setConfirmDelete(true)}>
          <Trash2 size={17} />리스트 삭제
        </button>}
      </div>
      <footer className="library-footer">
        {embedded && <button type="button" className="library-quiet" disabled={busy} onClick={onCancel}>취소</button>}
        <button type="submit" className="library-primary" disabled={!name.trim() || busy}>{busy ? "만드는 중…" : list ? "저장" : "만들기"}</button>
      </footer>
      {confirmDelete && list && onDelete && <ConfirmRemoval title="리스트를 삭제할까요?"
        description={`‘${list.name}’ 리스트와 여기에 저장한 장소 ${list.placeCount}곳이 삭제됩니다.`}
        onCancel={() => setConfirmDelete(false)} onConfirm={onDelete} />}
    </form>
  );
}
