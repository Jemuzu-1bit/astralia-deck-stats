import { KeyboardSensor, MouseSensor, TouchSensor, useSensor, useSensors, type DragEndEvent, type DragOverEvent, type DragStartEvent } from "@dnd-kit/core";
import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import type { GameActions } from "../../services/gameActions";
import type { DeckPosition, GameTable } from "../../services/gameConnection";
import { getSlotPreview, isSameSlotPreview, type CardDragPreview, type DraggedGameCard, type GameDrop } from "./cardDrag";
import { findSlottedCard, type BoardSide } from "./model";
import { useCardMotion, type DropOrigin } from "./useCardMotion";

export function useGameCardDrag(
  connection: GameActions,
  rootRef: RefObject<HTMLDivElement | null>,
  cardTable: (uid: string) => { table: GameTable; owner?: BoardSide } | null,
  enabled: boolean,
  onPickup: () => void,
  moveInspectedCard: (uid: string, position: DeckPosition, requestId: string) => boolean,
) {
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 200, tolerance: 6 } }),
    useSensor(KeyboardSensor),
  );
  const overlayRef = useRef<HTMLImageElement>(null);
  const source = useRef<DraggedGameCard | null>(null);
  const pending = useRef<{ timer: number; origin?: DropOrigin } | null>(null);
  const [active, setActive] = useState<DraggedGameCard | null>(null);
  const [preview, setPreview] = useState<CardDragPreview | null>(null);
  const captureCards = useCardMotion(rootRef);

  const clearPending = useCallback(() => {
    if (!pending.current) return;
    window.clearTimeout(pending.current.timer);
    pending.current = null;
    setPreview(null);
  }, []);

  const captureUpdate = useCallback(() => {
    captureCards(pending.current?.origin);
    clearPending();
  }, [captureCards, clearPending]);

  useEffect(() => () => { window.clearTimeout(pending.current?.timer); }, []);

  const onDragStart = ({ active: item }: DragStartEvent) => {
    const card = item.data.current as Pick<DraggedGameCard, "uid" | "image"> | undefined;
    if (!enabled || !card) return;
    if (pending.current) captureUpdate();
    const node = [...rootRef.current?.querySelectorAll<HTMLElement>("[data-game-drag-id]") ?? []]
      .find((element) => element.dataset.gameDragId === item.id);
    const surface = node?.closest<HTMLElement>("[data-card-surface]")?.dataset.cardSurface ?? "table";
    source.current = { ...card, surface };
    setActive(source.current);
    onPickup();
  };

  const onDragOver = ({ over }: DragOverEvent) => {
    if (!source.current || source.current.surface === "deck-inspection") return;
    const sourceTable = cardTable(source.current.uid);
    const target = over?.data.current?.target as GameDrop | undefined;
    const next = sourceTable && sourceTable.owner === target?.owner
      ? getSlotPreview(sourceTable.table, source.current.uid, target) : null;
    if (isSameSlotPreview(next, preview)) return;
    captureCards();
    setPreview(next);
  };

  const finishDrag = (target?: GameDrop) => {
    const card = source.current;
    if (!card) return;
    const rect = overlayRef.current?.getBoundingClientRect();
    const origin = rect ? { uid: card.uid, surface: card.surface, rect } : undefined;
    if (card.surface === "deck-inspection" || target?.inspectionId) {
      captureCards(origin);
      if (enabled && card.surface === "deck-inspection" && target?.inspectionId && target.position) {
        moveInspectedCard(card.uid, target.position, target.inspectionId);
      }
      setPreview(null);
      source.current = null;
      setActive(null);
      return;
    }
    const sourceTable = enabled ? cardTable(card.uid) : null;
    if (!sourceTable || sourceTable.owner !== target?.owner) target = undefined;
    const slotted = sourceTable ? findSlottedCard(sourceTable.table, card.uid) : null;
    const sameSlot = slotted && slotted.zone === target?.zone && slotted.slot === target.slot;
    const slotPreview = sourceTable ? getSlotPreview(sourceTable.table, card.uid, target) : null;
    const unchanged = slotPreview?.kind === "placement" && sameSlot
      && slotted.index === (slotPreview.slotPosition === "main" ? 0 : 1);
    if (!target || unchanged || (!slotPreview && (sameSlot || target.slotPosition))) {
      captureCards(origin);
      setPreview(null);
    } else if (slotPreview?.kind === "reorder") {
      captureCards(origin);
      setPreview(slotPreview);
      pending.current = { timer: window.setTimeout(captureUpdate, 600) };
      connection.swapSlotCard(card.uid, slotPreview.targetUid);
    } else {
      setPreview(slotPreview);
      pending.current = { timer: window.setTimeout(captureUpdate, 600), origin };
      connection.moveCard(card.uid, target.zone, {
        slot: target.slot,
        position: target.position,
        slotPosition: slotPreview?.slotPosition,
      });
    }
    source.current = null;
    setActive(null);
  };

  return {
    active, preview, overlayRef, captureUpdate, draggedUid: active?.uid ?? null,
    sensors, onDragStart, onDragOver,
    onDragEnd: ({ over }: DragEndEvent) => finishDrag(over?.data.current?.target as GameDrop | undefined),
    onDragCancel: () => finishDrag(),
  };
}
