"use client";

import { Check, ChevronLeft, ChevronRight, MapPin, Pencil, Plus, Search, Trash2, X } from "lucide-react";
import { useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from "react";
import type { MemberPlaceList, SavedPlace } from "@/features/member/types";
import { ContentLoading } from "@/components/ui/ContentLoading";
import { ConfirmRemoval, ListEditor, ListMark } from "./SavedPlaceUI";

interface Props {
  lists: MemberPlaceList[];
  activeList: MemberPlaceList | null;
  places: SavedPlace[];
  routePlaces: Array<Pick<SavedPlace, "latitude" | "longitude"> & { isCurrentLocation?: boolean }>;
  onBack: () => void;
  onSelect: (id: string) => void;
  onCreate: (name: string, color: string) => void;
  onUpdate: (id: string, name: string, color: string) => void;
  onDeleteList: (id: string) => void;
  onDeletePlace: (id: string) => void;
  onAddToRoute: (place: SavedPlace) => { added: boolean; message?: string };
  onRemoveFromRoute: (place: SavedPlace) => void;
  onBrowsePlaces: () => void;
  onPlaceSelect?: (place: SavedPlace) => void;
  onInputFocus?: () => void;
  isLoading?: boolean;
  isPlacesLoading?: boolean;
}

const ITEMS_PER_PAGE = 10;

export function SavedPlacesPanel(props: Props) {
  const { lists, activeList, onBack, onSelect } = props;
  const [editing, setEditing] = useState(false);
  const [listPage, setListPage] = useState(0);
  const [listQuery, setListQuery] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const matchedLists = lists.filter(list => list.name.toLocaleLowerCase().includes(listQuery.trim().toLocaleLowerCase()));
  const page = Math.min(listPage, Math.max(0, Math.ceil(matchedLists.length / ITEMS_PER_PAGE) - 1));
  const panel = useRef<HTMLElement>(null);
  const returnTarget = useRef<string | null>(null);
  const visibleLists = matchedLists.slice(page * ITEMS_PER_PAGE, (page + 1) * ITEMS_PER_PAGE);

  useLayoutEffect(() => {
    if (editing || !panel.current) return;
    const restored = Array.from(panel.current.querySelectorAll<HTMLButtonElement>("[data-list-id]"))
      .find(button => button.dataset.listId === returnTarget.current);
    if (!activeList && restored) {
      restored.focus();
      returnTarget.current = null;
    } else {
      panel.current.focus({ preventScroll: true });
      panel.current.scrollTop = 0;
    }
  }, [editing, activeList?.id, page]);

  function handleKey(event: KeyboardEvent) {
    if (event.key !== "Escape" || event.nativeEvent.isComposing || (event.target instanceof Element && event.target.closest("dialog"))) return;
    if (editing || activeList || searchOpen) {
      event.preventDefault();
      if (editing) setEditing(false);
      else if (activeList) onBack();
      else { setSearchOpen(false); setListQuery(""); }
    }
  }

  return (
    <section ref={panel} className="saved-places-panel rf-library" aria-label={activeList?.name ?? "내 리스트"} tabIndex={-1} onKeyDown={handleKey}>
      {editing ? (
        <ListEditor list={activeList ?? undefined} onInputFocus={props.onInputFocus}
          onCancel={() => setEditing(false)}
          onDelete={() => {
            if (activeList) props.onDeleteList(activeList.id);
            setEditing(false);
          }}
          onSubmit={(name, color) => {
            if (activeList) props.onUpdate(activeList.id, name, color);
            else { setListPage(0); setListQuery(""); setSearchOpen(false); props.onCreate(name, color); }
            setEditing(false);
          }} />
      ) : activeList ? (
        <ListDetail key={activeList.id} {...props} activeList={activeList} onEdit={() => setEditing(true)} />
      ) : props.isLoading ? <ContentLoading variant="collections" /> : (
        <>
          <header className="library-bar">
            <h2>내 리스트 <span>{lists.length}</span></h2>
            {lists.length > 1 && <button type="button" className="library-icon" aria-label="리스트 찾기"
              aria-expanded={searchOpen} onClick={() => { setSearchOpen(!searchOpen); setListQuery(""); setListPage(0); }}>
              <Search size={19} />
            </button>}
            {lists.length > 0 && <button type="button" className="library-new" onClick={() => setEditing(true)} aria-label="새 리스트 추가">
              <Plus size={18} />새 리스트
            </button>}
            <button className="library-icon" type="button" onClick={onBack} aria-label="리스트 관리 닫기"><X size={20} /></button>
          </header>
          {searchOpen && <div className="library-search">
            <input autoFocus value={listQuery} onFocus={props.onInputFocus} placeholder="리스트 이름 검색" aria-label="리스트 이름 검색"
              onChange={event => { setListQuery(event.target.value); setListPage(0); }} />
            <span role="status">{matchedLists.length}개</span>
          </div>}
          {matchedLists.length ? (
            <ol className="library-rows library-shelf" key={page}>
              {visibleLists.map(list => (
                <li key={list.id}>
                  <button type="button" className="library-collection" data-list-id={list.id}
                    onClick={() => { returnTarget.current = list.id; onSelect(list.id); }}>
                    <ListMark color={list.color} />
                    <span className="library-copy">
                      <strong>{list.name}</strong>
                      <time dateTime={list.updatedAt}>{list.updatedAt.slice(0, 10).replaceAll("-", ".")} 수정</time>
                    </span>
                    <span className="library-count"><b>{list.placeCount}</b>곳</span>
                  </button>
                </li>
              ))}
            </ol>
          ) : lists.length ? (
            <div className="library-empty">
              <Search size={28} />
              <strong>일치하는 리스트가 없어요</strong>
              <button type="button" className="library-new" onClick={() => { setListQuery(""); setSearchOpen(false); }}>전체 보기</button>
            </div>
          ) : (
            <div className="library-empty">
              <ListMark color="var(--routefit-blue)" />
              <strong>자주 가는 곳을 모아 보세요</strong>
              <span>리스트에서 바로 동선에 담을 수 있어요.</span>
              <button type="button" className="library-primary" onClick={() => setEditing(true)}><Plus size={18} />첫 리스트 만들기</button>
            </div>
          )}
          <Pagination page={page} count={matchedLists.length} ariaLabel="장소 리스트 페이지" onPageChange={setListPage} />
        </>
      )}
    </section>
  );
}

function ListDetail({ activeList, places, routePlaces, isPlacesLoading, onEdit, onBack, onPlaceSelect,
  onBrowsePlaces, onInputFocus, onAddToRoute, onRemoveFromRoute, onDeletePlace }: Props & {
    activeList: MemberPlaceList;
    onEdit: () => void;
  }) {
  const [query, setQuery] = useState("");
  const [placePage, setPlacePage] = useState(0);
  const [selectedId, setSelectedId] = useState<string>();
  const [removing, setRemoving] = useState<SavedPlace>();
  const search = useRef<HTMLInputElement>(null);
  const rows = useRef<HTMLOListElement>(null);
  const normalized = query.trim().toLocaleLowerCase();
  // Keep the map's marker number when results are filtered or paginated.
  const matches = places.map((place, index) => ({ place, number: index + 1 }))
    .filter(({ place }) => !normalized || `${place.name} ${place.address ?? ""}`.toLocaleLowerCase().includes(normalized));
  const page = Math.min(placePage, Math.max(0, Math.ceil(matches.length / ITEMS_PER_PAGE) - 1));
  const visible = matches.slice(page * ITEMS_PER_PAGE, (page + 1) * ITEMS_PER_PAGE);

  // The sheet shrinks after a map selection. Keep the same row in view while
  // the available height changes, including when the user expands it again.
  useLayoutEffect(() => {
    const row = rows.current?.querySelector<HTMLElement>("[aria-current]");
    if (!row || !rows.current || !window.matchMedia("(max-width: 900px)").matches) return;
    const resize = new ResizeObserver(() => row.scrollIntoView({ block: "nearest" }));
    resize.observe(rows.current);
    return () => resize.disconnect();
  }, [selectedId, page, query]);

  function changeQuery(value: string) {
    setQuery(value);
    setPlacePage(0);
  }

  function changePage(nextPage: number) {
    setPlacePage(nextPage);
    rows.current?.focus({ preventScroll: true });
    rows.current?.scrollTo({ top: 0 });
  }

  return (
    <div className="library-detail" style={{ "--list-color": activeList.color } as CSSProperties}>
      <header className="library-bar">
        <button type="button" className="library-icon" onClick={onBack} aria-label="장소 리스트로 돌아가기"><ChevronLeft /></button>
        <h2><button className="library-title" type="button" onClick={onEdit} title="리스트 수정">
          <ListMark color={activeList.color} />{activeList.name}
        </button></h2>
        <button type="button" className="library-icon" onClick={onEdit} aria-label="리스트 수정"><Pencil size={18} /></button>
      </header>
      {isPlacesLoading ? <ContentLoading variant="saved-places" /> : places.length ? (
        <>
          <div className="library-search">
            <Search size={18} aria-hidden="true" />
            <input ref={search} value={query} onFocus={onInputFocus} onChange={event => changeQuery(event.target.value)}
              placeholder="이름이나 주소 검색" aria-label="저장한 장소 검색" />
            {query && <button type="button" className="library-icon" onClick={() => { changeQuery(""); search.current?.focus(); }}
              aria-label="저장한 장소 검색어 지우기"><X size={17} /></button>}
            <span role="status">{matches.length}곳</span>
          </div>
          {visible.length ? (
            <ol ref={rows} className="library-rows" tabIndex={-1} aria-label="저장한 장소">
              {visible.map(({ place, number }) => {
                const onRoute = routePlaces.some(stop => !stop.isCurrentLocation &&
                  Math.abs(stop.latitude - place.latitude) < 0.000001 && Math.abs(stop.longitude - place.longitude) < 0.000001);
                const selected = selectedId === place.id;
                return (
                  <li key={place.id} className="library-place" aria-current={selected || undefined}>
                    <button className="library-focus" type="button" disabled={!onPlaceSelect}
                      title={onPlaceSelect ? "지도에서 보기" : undefined}
                      onClick={() => { setSelectedId(place.id); onPlaceSelect?.(place); }}>
                      <span className="library-pin">{number}</span>
                      <span className="library-copy">
                        <strong>{place.name}</strong>
                        <span>{place.address || `${place.latitude.toFixed(5)}, ${place.longitude.toFixed(5)}`}</span>
                        {selected && <span className="library-located"><MapPin size={14} />지도에 표시 중</span>}
                        {onPlaceSelect && <span className="sr-only">지도에서 보기</span>}
                      </span>
                    </button>
                    <button type="button" className="library-route" aria-pressed={onRoute}
                      title={onRoute ? "동선에서 빼기" : "동선에 담기"}
                      aria-label={`${place.name} ${onRoute ? "방문 장소 제거" : "방문 장소 추가"}`}
                      onClick={() => onRoute ? onRemoveFromRoute(place) : onAddToRoute(place)}>
                      {onRoute ? <><Check size={16} />담김</> : <><Plus size={16} />담기</>}
                    </button>
                    <button className="library-icon library-trash" type="button" aria-label={place.name + " 삭제"}
                      title="리스트에서 삭제" onClick={() => setRemoving(place)}><Trash2 size={17} /></button>
                  </li>
                );
              })}
            </ol>
          ) : (
            <div className="library-empty">
              <Search size={28} />
              <strong>검색 결과가 없어요</strong>
              <button type="button" className="library-new" onClick={() => { changeQuery(""); search.current?.focus(); }}>전체 보기</button>
            </div>
          )}
          <Pagination page={page} count={matches.length} ariaLabel="저장한 장소 페이지" onPageChange={changePage} />
          {removing && <ConfirmRemoval title="저장한 장소를 삭제할까요?"
            description={`‘${removing.name}’ 항목이 이 리스트에서만 삭제됩니다.`}
            onCancel={() => setRemoving(undefined)} onConfirm={() => {
              onDeletePlace(removing.id);
              setRemoving(undefined);
              search.current?.focus();
            }} />}
        </>
      ) : (
        <div className="library-empty">
          <ListMark color={activeList.color} />
          <strong>아직 저장한 장소가 없어요</strong>
          <span>검색 결과에서 저장할 장소를 골라 보세요.</span>
          <button type="button" className="library-primary" onClick={onBrowsePlaces}><Search size={18} />장소 검색하기</button>
        </div>
      )}
    </div>
  );
}

function Pagination({ page, count, ariaLabel, onPageChange }: {
  page: number;
  count: number;
  ariaLabel: string;
  onPageChange: (page: number) => void;
}) {
  const total = Math.ceil(count / ITEMS_PER_PAGE);
  if (total < 2) return null;
  return (
    <nav className="library-pagination" aria-label={ariaLabel}>
      <button type="button" onClick={() => onPageChange(page - 1)} disabled={page === 0} aria-label="이전 페이지"><ChevronLeft size={18} /></button>
      <span aria-live="polite">{page + 1} / {total}</span>
      <button type="button" onClick={() => onPageChange(page + 1)} disabled={page === total - 1} aria-label="다음 페이지"><ChevronRight size={18} /></button>
    </nav>
  );
}
