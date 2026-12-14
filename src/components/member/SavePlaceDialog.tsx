"use client";

import { Check, Plus } from "lucide-react";
import { useRef, useState } from "react";
import type { MemberPlaceList } from "@/features/member/types";
import type { Place } from "@/features/route-optimization/types/route.types";
import { getPlaceCategoryColor, PlaceCategoryIcon } from "@/components/route-planner/PlaceCategoryIcon";
import { ListEditor, ListMark, MemberDialog } from "./SavedPlaceUI";

type SavePlaceDialogProps = {
  place: (Omit<Place, "id" | "type"> & { providerId: string; categoryGroupCode?: string }) | null;
  lists: MemberPlaceList[];
  initialSelectedListIds: string[];
  onSave: (selectedListIds: string[], initialSelectedListIds: string[]) => void;
  onCreateList?: (name: string, color: string) => Promise<string | undefined>;
  onClose: () => void;
};

export function SavePlaceDialog(props: SavePlaceDialogProps) {
  return props.place ? <SaveSelection key={props.place.providerId} {...props} place={props.place} /> : null;
}

function SaveSelection({ place, lists, initialSelectedListIds, onCreateList, onSave, onClose }:
  SavePlaceDialogProps & { place: NonNullable<SavePlaceDialogProps["place"]> }) {
  // Apply only explicit choices over membership that can arrive after opening.
  const [choices, setChoices] = useState<Record<string, boolean>>({});
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const createButton = useRef<HTMLButtonElement>(null);
  const initial = new Set(initialSelectedListIds);
  const selected = lists.filter(list => choices[list.id] ?? initial.has(list.id)).map(list => list.id);
  const hasChanges = selected.length !== initial.size || selected.some(id => !initial.has(id));

  function closeEditor() {
    setEditing(false);
    setFailed(false);
    requestAnimationFrame(() => createButton.current?.focus());
  }

  async function create(name: string, color: string) {
    if (!onCreateList || busy) return;
    setBusy(true);
    setFailed(false);
    try {
      const id = await onCreateList(name, color);
      if (!id) { setFailed(true); return; }
      setChoices(current => ({ ...current, [id]: true }));
      closeEditor();
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <MemberDialog title={editing ? "새 리스트" : "장소 저장"} onClose={editing ? closeEditor : onClose} busy={busy}>
      {editing ? (
        <>
          {failed && <div role="alert" className="library-error">리스트를 만들지 못했어요. 다시 시도해 주세요.</div>}
          <ListEditor embedded busy={busy} onCancel={closeEditor} onSubmit={create} />
        </>
      ) : (
        <>
          <div className="library-dialog-body">
            <div className="library-target">
              <PlaceCategoryIcon code={place.categoryGroupCode} size={25} color={getPlaceCategoryColor(place.categoryGroupCode)} />
              <div className="library-copy">
                <strong>{place.name}</strong>
                <span>{place.address || `${place.latitude.toFixed(5)}, ${place.longitude.toFixed(5)}`}</span>
              </div>
            </div>
            <div className="library-options-bar">
              <span aria-live="polite">{selected.length ? `${selected.length}개 선택` : "저장할 리스트"}</span>
              {onCreateList && <button ref={createButton} type="button" className="library-new" onClick={() => setEditing(true)}><Plus size={17} />새 리스트</button>}
            </div>
            {lists.length ? (
              <div role="group" aria-label="저장할 장소 리스트">
                {lists.map(list => {
                  const checked = selected.includes(list.id);
                  return (
                    <button type="button" key={list.id} className="library-option" role="checkbox" aria-checked={checked}
                      onClick={() => setChoices(current => ({ ...current, [list.id]: !checked }))}>
                      <ListMark color={list.color} />
                      <strong>{list.name}</strong>
                      <span className="library-count">{list.placeCount}곳</span>
                      <span className="library-check" aria-hidden="true">{checked && <Check size={16} strokeWidth={3} />}</span>
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="library-empty">
                <ListMark color="var(--routefit-sky)" />
                <strong>아직 리스트가 없어요</strong>
                <span>{onCreateList ? "새 리스트를 만들어 이 장소를 저장하세요." : "저장한 장소에서 리스트를 먼저 만들어 주세요."}</span>
              </div>
            )}
          </div>
          {lists.length > 0 && <footer className="library-footer">
            <button type="button" className="library-primary" disabled={!hasChanges}
              onClick={() => onSave(selected, initialSelectedListIds)}>
              {selected.length || !initial.size ? "저장" : "모든 리스트에서 삭제"}
            </button>
          </footer>}
        </>
      )}
    </MemberDialog>
  );
}
