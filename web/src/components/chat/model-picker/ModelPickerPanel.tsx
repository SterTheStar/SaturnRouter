import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type RefObject,
} from "react";
import type { ModelWithProvider, ReasoningEffort } from "../../../types";
import { modelPublicId } from "../../../lib/model-id";
import { buildModelGroups, type ModelPickerGrouping } from "../../../lib/model-picker";
import { useModelFavorites } from "../../../hooks/use-model-favorites";
import ModelPickerCard from "./ModelPickerCard";
import ModelPickerList, { modelPickerOptionId } from "./ModelPickerList";
import ModelPickerRail, { type RailItem } from "./ModelPickerRail";
import ModelPickerSearchRow from "./ModelPickerSearchRow";

type Props = {
  models: ModelWithProvider[];
  selectedModel: string | null;
  onSelectModel: (id: string) => void;
  reasoningEfforts: ReasoningEffort[];
  selectedReasoningEffort: string | null;
  onSelectReasoningEffort: (effort: string) => void;
  onClose: () => void;
  searchInputRef: RefObject<HTMLInputElement | null>;
  listboxId: string;
};

/** Height of the sticky provider header, used to keep rows visible below it. */
const STICKY_HEADER_HEIGHT = 28;

/**
 * The picker body: search row, grouped model list, provider rail and the
 * details card that follows the highlighted row.
 */
export default function ModelPickerPanel({
  models,
  selectedModel,
  onSelectModel,
  reasoningEfforts,
  selectedReasoningEffort,
  onSelectReasoningEffort,
  onClose,
  searchInputRef,
  listboxId,
}: Props) {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const [query, setQuery] = useState("");
  const [grouping, setGrouping] = useState<ModelPickerGrouping>("provider");
  const [railVisible, setRailVisible] = useState(false);
  const [cardTop, setCardTop] = useState<number | null>(null);
  const { favoriteIds, toggleFavorite } = useModelFavorites();

  const groups = useMemo(
    () => buildModelGroups({ models, query, grouping, favoriteIds }),
    [models, query, grouping, favoriteIds],
  );
  const rows = useMemo(() => groups.flatMap((group) => group.models), [groups]);

  // Track the highlighted model by id, so regrouping (favorites, query,
  // grouping mode) keeps the same model highlighted instead of the same slot.
  const [activeId, setActiveId] = useState<string | null>(() => {
    if (selectedModel && rows.some((model) => modelPublicId(model) === selectedModel)) {
      return selectedModel;
    }
    return rows[0] ? modelPublicId(rows[0]) : null;
  });

  const activeIndex = useMemo(() => {
    if (rows.length === 0) return -1;
    const index = activeId ? rows.findIndex((model) => modelPublicId(model) === activeId) : -1;
    return index >= 0 ? index : 0;
  }, [rows, activeId]);
  const activeModel = rows[activeIndex];
  const activeModelId = activeModel ? modelPublicId(activeModel) : null;

  const selectedEffort = useMemo(
    () => reasoningEfforts.find((effort) => effort.effort === selectedReasoningEffort),
    [reasoningEfforts, selectedReasoningEffort],
  );
  const railItems = useMemo<RailItem[]>(
    () =>
      groups.flatMap((group, index) =>
        group.kind === "provider" && group.id !== "all" ? [{ index, group }] : [],
      ),
    [groups],
  );

  // Keep the highlight valid while the list shrinks (search / grouping).
  useEffect(() => {
    if (rows.length === 0) {
      if (activeId !== null) setActiveId(null);
      return;
    }
    const stillVisible = activeId && rows.some((model) => modelPublicId(model) === activeId);
    if (!stillVisible) setActiveId(modelPublicId(rows[0]));
  }, [rows, activeId]);

  // The search field is the primary affordance; focus it as soon as we open.
  useEffect(() => {
    searchInputRef.current?.focus();
  }, [searchInputRef]);

  // Scroll the highlighted row into view, then align the card with it.
  useLayoutEffect(() => {
    const list = listRef.current;
    if (!list || activeIndex < 0) return;

    const row = list.querySelector<HTMLElement>(`[data-picker-row-index="${activeIndex}"]`);
    if (!row) return;

    const rowTop = row.offsetTop;
    const rowBottom = rowTop + row.offsetHeight;
    if (rowTop - STICKY_HEADER_HEIGHT < list.scrollTop) {
      list.scrollTop = Math.max(0, rowTop - STICKY_HEADER_HEIGHT);
    } else if (rowBottom > list.scrollTop + list.clientHeight) {
      list.scrollTop = rowBottom - list.clientHeight;
    }

    const root = rootRef.current;
    if (!root) return;
    const offset = row.getBoundingClientRect().top - root.getBoundingClientRect().top;
    setCardTop(Math.max(0, Math.round(offset)));
  }, [activeIndex, rows.length, query, grouping]);

  const highlightIndex = (index: number) => {
    const model = rows[index];
    if (model) setActiveId(modelPublicId(model));
  };

  const selectModel = (model: ModelWithProvider) => {
    onSelectModel(modelPublicId(model));
    onClose();
  };

  const onQueryChange = (nextQuery: string) => {
    setQuery(nextQuery);
    setActiveId(null);
  };

  const onToggleGrouping = () => {
    setGrouping((current) => (current === "provider" ? "none" : "provider"));
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (rows.length === 0) return;

    const move = (nextIndex: number) => {
      highlightIndex(((nextIndex % rows.length) + rows.length) % rows.length);
    };

    switch (event.key) {
      case "ArrowDown":
        event.preventDefault();
        move(activeIndex + 1);
        break;
      case "ArrowUp":
        event.preventDefault();
        move(activeIndex - 1);
        break;
      case "Home":
        event.preventDefault();
        move(0);
        break;
      case "End":
        event.preventDefault();
        move(rows.length - 1);
        break;
      case "Enter": {
        const model = rows[activeIndex];
        if (model) {
          event.preventDefault();
          selectModel(model);
        }
        break;
      }
      case "Escape":
        onClose();
        break;
      default:
        break;
    }
  };

  const jumpToGroup = (item: RailItem) => {
    const list = listRef.current;
    if (!list) return;
    const anchor = list.querySelector<HTMLElement>(`[data-picker-group-index="${item.index}"]`);
    if (!anchor) return;
    list.scrollTop = Math.max(0, anchor.offsetTop);
    setActiveId(item.group.models[0] ? modelPublicId(item.group.models[0]) : null);
  };

  return (
    <div
      ref={rootRef}
      onPointerEnter={() => setRailVisible(true)}
      onPointerLeave={() => setRailVisible(false)}
      className="relative flex min-h-0 flex-1 flex-col"
    >
      <ModelPickerSearchRow
        query={query}
        onQueryChange={onQueryChange}
        inputRef={searchInputRef}
        onKeyDown={onKeyDown}
        grouping={grouping}
        onToggleGrouping={onToggleGrouping}
        listboxId={listboxId}
        activeOptionId={activeIndex >= 0 ? modelPickerOptionId(listboxId, activeIndex) : undefined}
      />

      <div role="presentation" className="-mx-1 my-1 h-px shrink-0 bg-border-1" />

      <ModelPickerList
        groups={groups}
        selectedModel={selectedModel}
        activeIndex={activeIndex}
        favoriteIds={favoriteIds}
        listRef={listRef}
        listboxId={listboxId}
        onHover={highlightIndex}
        onSelect={selectModel}
      />

      <ModelPickerRail items={railItems} visible={railVisible} onJump={jumpToGroup} />

      {/* Invisible bridge over the rail gap so moving the pointer from the
          picker into the rail does not fire pointerleave first. */}
      <div aria-hidden="true" className="absolute top-0 right-full bottom-0 hidden w-[11px] md:block" />

      <ModelPickerCard
        model={activeModel}
        top={cardTop}
        favorite={activeModelId ? favoriteIds.includes(activeModelId) : false}
        onToggleFavorite={(model) => toggleFavorite(modelPublicId(model))}
        showReasoning={activeModelId !== null && activeModelId === selectedModel}
        efforts={reasoningEfforts}
        selectedEffort={selectedEffort}
        onSelectEffort={onSelectReasoningEffort}
      />
    </div>
  );
}
