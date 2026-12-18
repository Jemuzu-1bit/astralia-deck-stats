import { useContext, useId, useRef, type CSSProperties, type MouseEvent } from "react";
import { useDraggable } from "@dnd-kit/core";
import type { GameCard } from "../../services/gameConnection";
import { getCardImagePath } from "../../services/cardImageService";
import normalCardBack from "../../assets/N_Back.png";
import { ZONE_NAMES, type CardMenu, type CombatAction, type InspectCard, type ResolvedCard, type ZoneName } from "./model";
import { DraggedCardContext, useGameDrop, type GameDrop } from "./cardDrag";
import { useResolvedCards } from "./useResolvedCards";
import { isTouchInput } from "./touchInput";
import styles from "../OnlineGamePage.module.scss";

export function CardThumb({ entry, hidden = false, movable = false, touchActions = true, canAttack = false, canBlock = false, combatSelected = null, onInspect, onMenu, onActivate, className = "", style }: {
  entry: ResolvedCard;
  hidden?: boolean;
  canAttack?: boolean;
  canBlock?: boolean;
  combatSelected?: CombatAction | null;
  onInspect: InspectCard;
  movable?: boolean;
  touchActions?: boolean;
  onMenu?: CardMenu;
  onActivate?: (card: GameCard) => void;
  className?: string;
  style?: CSSProperties;
}) {
  const id = useId();
  const focusInspection = useRef(false);
  const uid = entry.gameCard.uid;
  const inspectableCard = hidden || entry.gameCard.faceDown ? null : entry.card;
  const image = hidden || entry.gameCard.faceDown || !entry.card ? normalCardBack : getCardImagePath(entry.card, "thumb");
  const draggedUid = useContext(DraggedCardContext);
  const { attributes, listeners, setNodeRef } = useDraggable({ id, disabled: !movable, data: { uid, image } });
  return <button
    ref={setNodeRef}
    {...(movable ? attributes : {})}
    {...(movable ? listeners : {})}
    className={`${className} ${uid === draggedUid && movable ? styles.draggedCard : ""}`}
    style={style}
    type="button"
    data-card-uid={uid}
    data-game-drag-id={movable ? id : undefined}
    data-can-flip={entry.canFlip ? "true" : undefined}
    data-is-action={entry.card?.type.toLowerCase() === "action" ? "true" : undefined}
    aria-label={`${hidden || entry.gameCard.faceDown ? "Face-down card" : `Inspect ${entry.card?.name ?? "card"}${entry.gameCard.revealed ? ", revealed" : ""}`}${combatSelected ? `. Selected to ${combatSelected}; choose an opponent card or click the same section to cancel` : `${canAttack ? ". Click the top quarter to declare attacker" : ""}${canBlock ? ". Click the bottom quarter to declare blocker" : ""}`}${entry.gameCard.ownerRole ? ", controlled by another player" : ""}`}
    aria-pressed={canAttack || canBlock ? Boolean(combatSelected) : undefined}
    onContextMenu={(event) => {
      if (isTouchInput(event.nativeEvent)) event.preventDefault();
      else onMenu?.(event, entry.gameCard, hidden ? null : entry.card, !hidden && entry.canFlip);
    }}
    onPointerEnter={(event) => { if (event.pointerType === "mouse") onInspect(inspectableCard); }}
    onPointerLeave={(event) => { if (event.pointerType === "mouse") onInspect(null); }}
    onFocus={(event) => {
      focusInspection.current = event.currentTarget.matches(":focus-visible");
      if (focusInspection.current) onInspect(inspectableCard);
    }}
    onBlur={() => { if (focusInspection.current) onInspect(null); }}
    onClick={(event) => {
      if (onActivate) onActivate(entry.gameCard);
      else if (touchActions && onMenu && isTouchInput(event.nativeEvent)) onMenu(event, entry.gameCard, hidden ? null : entry.card, !hidden && entry.canFlip);
      else onInspect(inspectableCard);
    }}
  >
    <img
      src={image}
      alt=""
      draggable={false}
    />
    {combatSelected ? <span className={`${styles.combatSelectedBadge} ${combatSelected === "block" ? styles.blockSelectedBadge : styles.attackSelectedBadge}`} aria-hidden="true">{combatSelected === "attack" ? "Attacker selected" : "Blocker selected"}</span>
      : <>
        {canAttack && <span className={`${styles.combatHoverZone} ${styles.attackHoverZone}`} aria-hidden="true"><span className={`${styles.combatHint} ${styles.attackHint}`}>Declare Attacker</span></span>}
        {canBlock && <span className={`${styles.combatHoverZone} ${styles.blockHoverZone}`} aria-hidden="true"><span className={`${styles.combatHint} ${styles.blockHint}`}>Declare Blocker</span></span>}
      </>}
    {entry.gameCard.revealed && <span className={styles.revealedBadge}>Shown</span>}
    {entry.gameCard.ownerRole && <span className={styles.controlledBadge}>Controlled</span>}
  </button>;
}

export function DeckStack({ count }: { count: number }) {
  if (count === 0) return <span className={styles.emptyText}>Empty</span>;
  return <div className={styles.deckStack} aria-label={`${count} cards`}>
    {[2, 1, 0].map((offset) => <img
      key={offset}
      src={normalCardBack}
      alt="Card back"
      draggable={false}
      style={{ transform: `translate(${offset * 3}px, ${offset * -3}px)` }}
    />)}
    <b>{count}</b>
  </div>;
}

export function DeckZone({ count, local, label, owner, onDraw, onMenu }: {
  count: number;
  local: boolean;
  label?: string;
  owner: "self" | "opponent";
  onDraw: () => void;
  onMenu?: (event: MouseEvent<HTMLDivElement>) => void;
}) {
  const drop = useGameDrop(local ? { zone: "deck" } : undefined);
  const interactive = local || Boolean(onMenu);
  const deckLabel = label ?? (local ? "Your main deck" : onMenu ? "Opponent main deck" : "Main deck");
  const clickHint = local ? "Click to draw one card." : onMenu ? "Click to request a deck action." : "";
  return <div
    {...drop}
    className={`${styles.zone} ${interactive ? styles.deckZone : ""}`}
    data-deck-owner={owner}
    role={interactive ? "button" : undefined}
    tabIndex={interactive ? 0 : undefined}
    aria-label={`${deckLabel}, ${count} cards. ${clickHint}`.trim()}
    onClick={(event) => {
      if (!local || isTouchInput(event.nativeEvent)) onMenu?.(event);
      else if (count > 0) onDraw();
    }}
    onKeyDown={interactive ? (event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        event.currentTarget.click();
      }
    } : undefined}
    onContextMenu={(event) => {
      if (isTouchInput(event.nativeEvent)) event.preventDefault();
      else onMenu?.(event);
    }}
  >
    <span className={styles.zoneLabel}>Main deck</span>
    <div className={styles.zoneContent}><DeckStack count={count} /></div>
  </div>;
}

export function CardStack({ items, spread = false, movable, onInspect, onMenu }: {
  items: GameCard[];
  spread?: boolean;
  onInspect: InspectCard;
  movable: boolean;
  onMenu?: CardMenu;
}) {
  const cards = useResolvedCards(items);
  if (items.length === 0) return <span className={styles.emptyText}>Empty</span>;
  return <div className={styles.publicStack}>
    {cards.map((entry, index) => {
      const progress = cards.length === 1 ? .5 : index / (cards.length - 1);
      return <CardThumb
        key={entry.gameCard.uid}
        entry={entry}
        onInspect={onInspect}
        movable={movable}
        touchActions={false}
        onMenu={onMenu}
        className={styles.stackCard}
        style={spread
          ? { left: `${progress * 100}%`, transform: `translateX(-${progress * 100}%)`, zIndex: index + 1 }
          : { left: `${Math.min(index, 6) * 7}px`, zIndex: index + 1 }}
      />;
    })}
    <b>{items.length}</b>
  </div>;
}

export function ActionStage({ items, local, onInspect, onMenu }: {
  items: GameCard[];
  local: boolean;
  onInspect: InspectCard;
  onMenu: CardMenu;
}) {
  const cards = useResolvedCards(items);
  if (items.length === 0) return null;

  return <div className={styles.actionStage} aria-label={`Played actions, ${items.length}`}>
    {cards.map((entry) => <CardThumb
      key={entry.gameCard.uid}
      entry={entry}
      onInspect={onInspect}
      movable={local}
      onMenu={local ? onMenu : undefined}
      className={styles.actionCard}
    />)}
  </div>;
}

export function Zone({ ariaLabel, children, className = "", target, onContextMenu }: {
  ariaLabel: string;
  children?: React.ReactNode;
  className?: string;
  target?: GameDrop;
  onContextMenu?: (event: MouseEvent<HTMLDivElement>) => void;
}) {
  const drop = useGameDrop(target);
  return <div {...drop} className={`${styles.zone} ${className}`} aria-label={ariaLabel} onContextMenu={onContextMenu}>
    <div className={styles.zoneContent}>{children}</div>
  </div>;
}

export function CardZone({ name, items, movable, onInspect, onOpen, onMenu }: {
  name: ZoneName;
  items: GameCard[];
  movable: boolean;
  onInspect: InspectCard;
  onOpen: () => void;
  onMenu: CardMenu;
}) {
  const drop = useGameDrop(movable ? { zone: name } : undefined);
  return <div
    {...drop}
    className={`${styles.zone} ${styles.expandableZone}`}
    data-zone-name={name}
    role="button"
    tabIndex={0}
    aria-label={`Show ${ZONE_NAMES[name]}, ${items.length} cards`}
    onClick={onOpen}
    onKeyDown={(event) => {
      if (event.target === event.currentTarget && (event.key === "Enter" || event.key === " ")) {
        event.preventDefault(); onOpen();
      }
    }}
  >
    <span className={styles.zoneLabel}>{ZONE_NAMES[name]}</span>
    <div className={styles.zoneContent}>
      <CardStack
        items={items}
        spread={name === "persona"}
        onInspect={onInspect}
        movable={movable}
        onMenu={movable ? onMenu : undefined}
      />
    </div>
  </div>;
}
