import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ComponentPropsWithoutRef, type CSSProperties, type MouseEvent } from "react";
import { createPortal } from "react-dom";
import { DndContext, DragOverlay } from "@dnd-kit/core";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import { gameConnection as onlineConnection, type DeckAction, type DeckPosition, type GameConnectionStatus, type LobbyState, type RequestedDeckAction } from "../services/gameConnection";
import type { SoloGame } from "../services/soloGame";
import { tournamentMatchPath } from "../services/tournamentService";
import type { Card } from "../types/Card";
import ArchiveIcon from "../components/ArchiveIcon";
import ShortcutSettings from "../components/ShortcutSettings";
import FeedbackLink from "../components/FeedbackLink";
import SettingsMenu from "../components/SettingsMenu";
import { INTERFACE_SIZE_CHANGE_EVENT, savedInterfaceSize } from "../services/gameInterfaceSize";
import { TURN_BUTTON_POSITION_CHANGE_EVENT, savedTurnButtonPosition, type TurnButtonPosition } from "../services/turnButtonPosition";
import { TURN_GLOW_CHANGE_EVENT, savedTurnGlowPreferences, type TurnGlowPreferences } from "../services/turnGlowPreferences";
import { useGameShortcuts } from "./gameShortcuts";
import { useGameKeyboardShortcuts } from "./onlineGame/useGameKeyboardShortcuts";
import { EMPTY_TABLE, ZONE_NAMES, describeDeckRequest, findSlottedCard, playerTable, tableCards, type BoardSide, type CardMenu, type CardMenuPanel, type CombatAction, type CombatSelection, type CountedDeckAction, type OpenDeck, type OpenSlot, type OpenZone } from "./onlineGame/model";
import { DraggedCardContext, DropOwnerContext, gameDropCollision, useGameDrop, type GameDrop } from "./onlineGame/cardDrag";
import { useGameCardDrag } from "./onlineGame/useGameCardDrag";
import { GameCardDataProvider } from "./onlineGame/useResolvedCards";
import { TargetArrows } from "./onlineGame/TargetArrows";
import { ActionStage } from "./onlineGame/CardElements";
import { CardRail } from "./onlineGame/CardRail";
import { FragmentDock } from "./onlineGame/CardIndicators";
import { PlayerTable } from "./onlineGame/PlayerTable";
import { ContextMenu, DeckContextMenu, Inspector } from "./onlineGame/GameMenus";
import { ActivityLog } from "./onlineGame/ActivityLog";
import { isTouchInput } from "./onlineGame/touchInput";
import styles from "./OnlineGamePage.module.scss";

const TURN_COLORS: Record<string, string> = {
  red: "#e64a4a", blue: "#3a8ee6", green: "#34c47a", purple: "#7b72f1", pink: "#e676ad",
};

function HandDock({ target, ...props }: ComponentPropsWithoutRef<"section"> & { target?: GameDrop }) {
  const drop = useGameDrop(target);
  return <section {...drop} {...props} />;
}

function DeckDropTarget({ position, inspectionId }: { position: DeckPosition; inspectionId?: string }) {
  const drop = useGameDrop({ zone: "deck", position, inspectionId });
  return <div {...drop}>Drop on {position}</div>;
}

export default function OnlineGamePage({ onTournamentResult, tournamentBack, tournamentTitle, tournamentRound, soloGame }: {
  onTournamentResult?: () => void;
  tournamentBack?: string;
  tournamentTitle?: string;
  tournamentRound?: number;
  soloGame?: SoloGame;
} = {}) {
  const rootRef = useRef<HTMLDivElement>(null);
  const dividerRef = useRef<HTMLDivElement>(null);
  const turnControlRef = useRef<HTMLDivElement>(null);
  const { card: CARD_KEYS, deck: DECK_KEYS, fragment: FRAGMENT_KEYS, counter: COUNTER_KEYS } = useGameShortcuts();
  const pointerPosition = useRef<{ x: number; y: number } | null>(null);
  const navigate = useNavigate();
  const { code: routeCode } = useParams();
  const [searchParams] = useSearchParams();
  const connection = soloGame ?? onlineConnection;
  const isSpectator = !soloGame && searchParams.get("watch") === "1";
  const embedded = Boolean(onTournamentResult || soloGame);
  const [state, setState] = useState<LobbyState>(() => connection.getCurrentState());
  const [error, setError] = useState<string | null>(null);
  const [showReconnectNotice, setShowReconnectNotice] = useState(false);
  const displayedState = useRef(state);
  const [shortcutSettingsOpen, setShortcutSettingsOpen] = useState(false);
  const [gameMenuOpen, setGameMenuOpen] = useState(false);
  const [activityLogOpen, setActivityLogOpen] = useState(() => window.matchMedia("(min-width: 1101px)").matches);
  const [interfaceSize, setInterfaceSize] = useState(savedInterfaceSize);
  const [turnButtonPosition, setTurnButtonPosition] = useState(savedTurnButtonPosition);
  const [turnGlow, setTurnGlow] = useState(savedTurnGlowPreferences);
  const [inspectedCard, setInspectedCard] = useState<Card | null>(null);
  const [openZone, setOpenZone] = useState<OpenZone | null>(null);
  const [ownHandExpanded, setOwnHandExpanded] = useState(true);
  const [opponentHandExpanded, setOpponentHandExpanded] = useState(isSpectator || Boolean(soloGame));
  const [openSlot, setOpenSlot] = useState<OpenSlot | null>(null);
  const [openDeck, setOpenDeck] = useState<OpenDeck | null>(null);
  const [menu, setMenu] = useState<{ uid: string; x: number; y: number; isAction: boolean; canFlip: boolean; panel?: CardMenuPanel; touch?: boolean; preview?: Card | null } | null>(null);
  const [deckMenu, setDeckMenu] = useState<{ x: number; y: number; owner: "self" | "opponent"; action?: CountedDeckAction | null; touch?: boolean } | null>(null);
  const [dismissedDeckResultId, setDismissedDeckResultId] = useState<string | null>(null);
  const [attachingUid, setAttachingUid] = useState<string | null>(null);
  const [targetingUid, setTargetingUid] = useState<string | null>(null);
  const [combatSelection, setCombatSelection] = useState<CombatSelection | null>(null);
  const inspectedOpponentHandCardId = useRef<string | null>(null);
  const inspectOtherCard = (card: Card | null) => { inspectedOpponentHandCardId.current = null; setInspectedCard(card); };
  const inspectOpponentHandCard = (card: Card | null) => { inspectedOpponentHandCardId.current = card?.id ?? null; setInspectedCard(card); };
  const showDeckView = useCallback((deck: OpenDeck | null) => {
    setOpenDeck(deck);
    setOpenZone(null);
    setOpenSlot(null);
    setInspectedCard(null);
  }, []);
  useEffect(() => {
    const previousFontSize = document.documentElement.style.fontSize;
    document.documentElement.style.fontSize = `${interfaceSize}%`;
    return () => { document.documentElement.style.fontSize = previousFontSize; };
  }, [interfaceSize]);

  useEffect(() => {
    const onInterfaceSizeChange = (event: Event) => setInterfaceSize((event as CustomEvent<number>).detail);
    window.addEventListener(INTERFACE_SIZE_CHANGE_EVENT, onInterfaceSizeChange);
    return () => window.removeEventListener(INTERFACE_SIZE_CHANGE_EVENT, onInterfaceSizeChange);
  }, []);

  useEffect(() => {
    const onPositionChange = (event: Event) => setTurnButtonPosition((event as CustomEvent<TurnButtonPosition>).detail);
    window.addEventListener(TURN_BUTTON_POSITION_CHANGE_EVENT, onPositionChange);
    return () => window.removeEventListener(TURN_BUTTON_POSITION_CHANGE_EVENT, onPositionChange);
  }, []);

  useEffect(() => {
    const onGlowChange = (event: Event) => setTurnGlow((event as CustomEvent<TurnGlowPreferences>).detail);
    window.addEventListener(TURN_GLOW_CHANGE_EVENT, onGlowChange);
    return () => window.removeEventListener(TURN_GLOW_CHANGE_EVENT, onGlowChange);
  }, []);

  useLayoutEffect(() => {
    const divider = dividerRef.current;
    const control = turnControlRef.current;
    if (!divider || !control) return;
    if (turnButtonPosition === "center") {
      divider.style.removeProperty("--turn-glow-x");
      return;
    }

    const selector = turnButtonPosition === "oblivion" ? '[data-zone-name="oblivion"]' : "[data-deck-owner]";
    const zones = [...(rootRef.current?.querySelectorAll<HTMLElement>(selector) ?? [])];
    if (zones.length !== 2) return;

    const alignWithZones = () => {
      const centers = zones.map((zone) => {
        const rect = zone.getBoundingClientRect();
        return rect.left + rect.width / 2;
      });
      const x = `${(centers[0] + centers[1]) / 2 - divider.getBoundingClientRect().left}px`;
      control.style.left = x;
      divider.style.setProperty("--turn-glow-x", x);
    };
    alignWithZones();
    const observer = new ResizeObserver(alignWithZones);
    zones.forEach((zone) => observer.observe(zone));
    observer.observe(divider);
    window.addEventListener("resize", alignWithZones);
    return () => { observer.disconnect(); window.removeEventListener("resize", alignWithZones); };
  }, [turnButtonPosition]);

  useEffect(() => {
    if (embedded || !state.code) return;
    if (state.tournament) navigate(tournamentMatchPath(state.tournament.id, state.tournament.matchId), { replace: true });
    else if (routeCode !== state.code) navigate(`/game/${state.code}${isSpectator ? "?watch=1" : ""}`, { replace: true });
  }, [embedded, state.code, state.tournament, routeCode, isSpectator, navigate]);

  const viewerRole = state.viewerRole;
  const viewing = isSpectator && viewerRole === "spectator";
  const playerRole = !isSpectator && (viewerRole === "host" || viewerRole === "guest") ? viewerRole : null;
  const me = viewing ? state.host : playerRole ? state[playerRole] : null;
  const opponent = viewing || playerRole === "host" ? state.guest : playerRole === "guest" ? state.host : null;
  const activePlayer = state.turnRole === "host" ? state.host : state.turnRole === "guest" ? state.guest : null;
  const canEndTurn = !isSpectator && (Boolean(soloGame) || me?.role === state.turnRole);
  const activeOnTop = Boolean(activePlayer && activePlayer.role === opponent?.role);
  const turnColor = TURN_COLORS[activePlayer?.faction?.toLowerCase() ?? ""] ?? "var(--archive-gold)";
  const myVote = !isSpectator && me ? state.startVotes?.[me.role] : null;
  const opponentVote = !isSpectator && opponent ? state.startVotes?.[opponent.role] : null;
  const myTable = useMemo(() => playerTable(me), [me]);
  const opponentTable = useMemo(() => playerTable(opponent), [opponent]);
  const myActions = soloGame && me ? soloGame.forSeat(me.role) : connection;
  const opponentActions = soloGame && opponent ? soloGame.forSeat(opponent.role) : null;
  const cardTable = useCallback((uid: string) => {
    if (tableCards(myTable).some(card => card.uid === uid)) return { table: myTable, owner: soloGame ? "self" as const : undefined };
    if (soloGame && tableCards(opponentTable).some(card => card.uid === uid)) return { table: opponentTable, owner: "opponent" as const };
    return null;
  }, [myTable, opponentTable, soloGame]);
  const approval = state.deckRequestResult;
  const opponentDeckResult = !isSpectator && openDeck?.kind === "opponent" && approval?.id === openDeck.requestId ? approval : null;
  const opponentDeckCards = useMemo(() => opponentDeckResult?.cards?.map((card, index) => ({
    ...card, uid: `deck-preview:${opponentDeckResult.id}:${card.moveIndex ?? index}`, frazzle: 0,
  })), [opponentDeckResult]);
  const moveInspectedCard = useCallback((uid: string, position: DeckPosition, requestId = opponentDeckResult?.id) => {
    const moveIndex = opponentDeckCards?.find((card) => card.uid === uid)?.moveIndex;
    if (!requestId || requestId !== opponentDeckResult?.id || moveIndex === undefined) return false;
    connection.moveInspectedDeckCard(requestId, moveIndex, position);
    return true;
  }, [connection, opponentDeckCards, opponentDeckResult?.id]);
  const cardDrag = useGameCardDrag(connection, rootRef, cardTable, !isSpectator && Boolean(me?.table), () => {
    setAttachingUid(null);
    setTargetingUid(null);
    setCombatSelection(null);
    setMenu(null);
    setDeckMenu(null);
    setInspectedCard(null);
  }, moveInspectedCard);
  const dragging = Boolean(cardDrag.active);
  const { captureUpdate } = cardDrag;
  const previewOwner = cardDrag.preview && cardTable(cardDrag.preview.uid)?.owner;
  const attachOwner = attachingUid && cardTable(attachingUid)?.owner;
  useEffect(() => {
    const offState = connection.onState((next) => {
      const previous = displayedState.current;
      if (JSON.stringify([previous.host?.table, previous.guest?.table, previous.deckRequestResult?.cards])
        !== JSON.stringify([next.host?.table, next.guest?.table, next.deckRequestResult?.cards])) captureUpdate();
      if (soloGame && next.viewerRole !== previous.viewerRole) {
        showDeckView(null);
        setMenu(null);
        setDeckMenu(null);
        setAttachingUid(null);
        setTargetingUid(null);
        setCombatSelection(null);
        setOwnHandExpanded(true);
      }
      const approval = next.deckRequestResult;
      if (!isSpectator && approval?.accepted && approval.id !== previous.deckRequestResult?.id) {
        if (approval.cards) {
          showDeckView({ kind: "opponent", requestId: approval.id, query: "" });
          setOwnHandExpanded(true);
        } else if (approval.action === "draw") {
          showDeckView(null);
          setOwnHandExpanded(true);
        }
      }
      displayedState.current = next;
      setState(next);
    });
    const offError = connection.onError(setError);
    if (soloGame) return () => { offState(); offError(); };
    let reconnectTimer: number | undefined;
    const updateConnectionNotice = (status: GameConnectionStatus) => {
      window.clearTimeout(reconnectTimer);
      if (status === "recovering") {
        reconnectTimer = window.setTimeout(() => setShowReconnectNotice(true), 1500);
      } else {
        setShowReconnectNotice(false);
        if (status === "ready") setError(null);
      }
    };
    const offStatus = onlineConnection.onStatus(updateConnectionNotice);
    updateConnectionNotice(onlineConnection.getStatus());
    if (!embedded && routeCode) {
      if (isSpectator) onlineConnection.watch(routeCode);
      else onlineConnection.resume(routeCode);
    }
    else if (!embedded) onlineConnection.connect();
    return () => { offState(); offError(); offStatus(); window.clearTimeout(reconnectTimer); };
  }, [connection, embedded, routeCode, isSpectator, soloGame, captureUpdate, showDeckView]);
  const targetLinks = useMemo(() => [...tableCards(myTable), ...tableCards(opponentTable)].flatMap((card) =>
    card.targetUid && card.targetExpiresAt
      ? [{ sourceUid: card.uid, targetUid: card.targetUid, expiresAt: card.targetExpiresAt, kind: card.targetKind ?? "target" }]
      : []), [myTable, opponentTable]);
  const openCards = openZone ? (openZone.owner === "self" ? myTable : opponentTable)[openZone.name] : EMPTY_TABLE.hand;
  const slotCards = openSlot
    ? openSlot.zone === "protagonist"
      ? (openSlot.owner === "self" ? myTable : opponentTable).protagonist
      : (openSlot.owner === "self" ? myTable : opponentTable).battle[openSlot.slot ?? 0] ?? []
    : EMPTY_TABLE.hand;
  const ownerLabel = (owner: BoardSide) => isSpectator || soloGame ? (owner === "self" ? me?.name || "Host" : opponent?.name || "Guest") : owner === "self" ? "Your" : "Opponent";
  const slotLabel = openSlot ? `${ownerLabel(openSlot.owner)} ${openSlot.zone === "protagonist" ? "Protagonist" : `Battle slot ${(openSlot.slot ?? 0) + 1}`}` : "";
  const opponentDeckMovable = Boolean(opponentDeckCards?.some(({ moveIndex }) => moveIndex !== undefined));
  const peekedUids = openDeck?.kind === "look" ? openDeck.uids : null;
  const peekedUidSet = useMemo(() => peekedUids === null ? undefined : new Set(peekedUids), [peekedUids]);
  const searchingOpponentDeck = opponentDeckResult?.action === "search" && openDeck?.kind === "opponent";
  const deckSearchQuery = openDeck?.kind === "search" || searchingOpponentDeck ? openDeck.query : null;
  const viewingLocalDeck = openDeck?.kind === "look" || openDeck?.kind === "search";
  const railOwner = (viewingLocalDeck ? openDeck.owner : openSlot?.owner ?? openZone?.owner) ?? "self";
  const railTable = railOwner === "opponent" ? opponentTable : myTable;
  const railCards = opponentDeckCards ?? (viewingLocalDeck ? railTable.deck : openSlot ? slotCards : openZone ? openCards : myTable.hand);
  const railMovable = !opponentDeckCards && !isSpectator && Boolean(me?.table) && (railOwner === "self" || Boolean(soloGame));
  useGameKeyboardShortcuts({ connection, myActions, opponentActions, cardTable, rootRef, pointerPosition, isSpectator, state, me, opponent, myTable, opponentTable, menu, deckMenu, CARD_KEYS, DECK_KEYS, FRAGMENT_KEYS, COUNTER_KEYS, shortcutSettingsOpen, gameMenuOpen, dragging, moveInspectedCard, setMenu, setDeckMenu, setOpenZone, setOpenSlot, setOpenDeck, setInspectedCard, setAttachingUid, setTargetingUid, setCombatSelection, setOwnHandExpanded });
  const inspectedMenuCard = menu && opponentDeckCards?.find((card) => card.uid === menu.uid && card.moveIndex !== undefined);
  const menuTable = menu && cardTable(menu.uid)?.table;
  const menuCard = menuTable && menu ? tableCards(menuTable).find((card) => card.uid === menu.uid) : undefined;
  const menuHandCard = menuTable && menu ? menuTable.hand.find((card) => card.uid === menu.uid) : undefined;
  const menuDeckCard = menuTable && menu ? menuTable.deck.find((card) => card.uid === menu.uid) : undefined;
  const menuActionCard = menuTable && menu ? menuTable.action.find((card) => card.uid === menu.uid) : undefined;
  const menuSlottedCard = menuTable && menu ? findSlottedCard(menuTable, menu.uid) : undefined;
  const menuCardCanMove = Boolean(menuCard);
  const menuCardCanAttach = !menuActionCard
    && (!menuSlottedCard || (menuSlottedCard.index === 0 && !menuSlottedCard.card.isProtagonist));
  const opponentDeckTitle = opponentDeckCards && (searchingOpponentDeck
    ? `Opponent deck search · ${opponentDeckCards.length} cards`
    : `Opponent deck · ${opponentDeckCards.length} viewed`);
  const railTitle = opponentDeckTitle || (peekedUids !== null ? `Deck · ${railTable.deck.length} cards · ${railTable.deck.filter((card) => peekedUidSet?.has(card.uid)).length} viewed`
    : deckSearchQuery !== null ? `Deck search · ${railTable.deck.length} cards`
      : openSlot ? `${slotLabel} · ${slotCards.length}`
      : openZone?.owner === "opponent" && openZone.name === "hand"
      ? isSpectator || soloGame ? `${ownerLabel("opponent")} hand · ${openCards.length}` : `${ownerLabel("opponent")} hand · ${openCards.length} revealed / ${opponent?.handCount ?? 0}`
      : openZone ? `${ownerLabel(openZone.owner)} ${ZONE_NAMES[openZone.name]} · ${openCards.length}`
        : isSpectator || soloGame ? `${me?.name || "Host"} hand · ${myTable.hand.length}` : `Hand · ${myTable.hand.length}`);

  const showHand = () => showDeckView(null);
  const showZone = (owner: OpenZone["owner"], name: OpenZone["name"]) => {
    showDeckView(null); setOwnHandExpanded(true); setOpenZone({ owner, name });
  };
  const showSlot = (owner: OpenSlot["owner"], zone: OpenSlot["zone"], slot?: number) => {
    showDeckView(null); setOwnHandExpanded(true); setOpenSlot({ owner, zone, slot });
  };
  useEffect(() => {
    if (inspectedCard && inspectedOpponentHandCardId.current === inspectedCard.id
      && !opponentTable.hand.some((card) => card.id === inspectedCard.id)) setInspectedCard(null);
  }, [opponentTable.hand, inspectedCard]);
  useEffect(() => {
    if (dragging || (!openZone && !openSlot && !openDeck)) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") showDeckView(null);
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [openZone, openSlot, openDeck, dragging, showDeckView]);
  useEffect(() => {
    if (!attachingUid) return;
    const cancelAttach = (event: KeyboardEvent) => { if (event.key === "Escape") setAttachingUid(null); };
    window.addEventListener("keydown", cancelAttach);
    return () => window.removeEventListener("keydown", cancelAttach);
  }, [attachingUid]);
  useEffect(() => {
    if (!targetingUid) return;
    const cancelTarget = (event: KeyboardEvent) => { if (event.key === "Escape") setTargetingUid(null); };
    window.addEventListener("keydown", cancelTarget);
    return () => window.removeEventListener("keydown", cancelTarget);
  }, [targetingUid]);
  useEffect(() => {
    if (!combatSelection) return;
    const cancelCombat = (event: KeyboardEvent) => { if (event.key === "Escape") setCombatSelection(null); };
    window.addEventListener("keydown", cancelCombat);
    return () => window.removeEventListener("keydown", cancelCombat);
  }, [combatSelection]);
  useEffect(() => {
    if (!combatSelection) return;
    const table = cardTable(combatSelection.uid)?.table;
    const source = table && findSlottedCard(table, combatSelection.uid);
    if (!source || source.card.faceDown || (source.card.frazzle || 0) >= 1) setCombatSelection(null);
  }, [combatSelection, cardTable]);
  const attachCard = (sourceUid: string, targetUid: string) => {
    if (sourceUid === targetUid || (soloGame && cardTable(sourceUid)?.owner !== cardTable(targetUid)?.owner)) return;
    connection.attachCard(sourceUid, targetUid);
    setAttachingUid(null);
    setInspectedCard(null);
  };
  const selectAttachTarget = (targetUid: string) => {
    if (attachingUid) attachCard(attachingUid, targetUid);
  };
  const selectCardTarget = (targetUid: string) => {
    if (!targetingUid) return;
    connection.setCardTarget(targetingUid, targetUid);
    setTargetingUid(null);
    setCombatSelection(null);
    setInspectedCard(null);
  };
  const selectCombat = (uid: string, action: CombatAction) => {
    setCombatSelection(current => current?.uid === uid && current.action === action ? null : { uid, action });
    setTargetingUid(null);
    setMenu(null);
  };
  const showMenu: CardMenu = (event, card, resolvedCard, canFlip, panel) => {
    event.preventDefault(); event.stopPropagation();
    if (isSpectator || dragging) return;
    const touch = isTouchInput(event.nativeEvent);
    if (touch) inspectOtherCard(null);
    setMenu({ uid: card.uid, x: event.clientX, y: event.clientY, isAction: resolvedCard?.type.toLowerCase() === "action", canFlip, panel, touch, preview: card.faceDown ? null : resolvedCard });
    setDeckMenu(null);
  };
  const showDeckMenu = (event: MouseEvent<HTMLDivElement>, owner: "self" | "opponent") => {
    event.preventDefault(); event.stopPropagation();
    if (isSpectator || dragging) return;
    const touch = isTouchInput(event.nativeEvent);
    if (touch) inspectOtherCard(null);
    const bounds = event.currentTarget.getBoundingClientRect();
    const hasPointerLocation = event.clientX !== 0 || event.clientY !== 0;
    setDeckMenu({ x: hasPointerLocation ? event.clientX : bounds.left, y: hasPointerLocation ? event.clientY : bounds.bottom, owner, touch });
    setMenu(null);
  };
  const actionsFor = (owner: BoardSide) => owner === "opponent" ? opponentActions ?? connection : myActions;
  const deckAction = (owner: BoardSide, action: DeckAction, count?: number) => {
    actionsFor(owner).deckAction(action, count);
    setDeckMenu(null); showHand();
  };
  const requestDeckAction = (action: RequestedDeckAction, count?: number) => {
    connection.requestDeckAction(action, count);
    setDeckMenu(null);
  };
  const drawOne = (owner: BoardSide) => {
    const table = owner === "self" ? myTable : opponentTable;
    if (!isSpectator && table.deck.length > 0) deckAction(owner, "draw", 1);
  };
  const lookAtTop = (owner: BoardSide, count: number) => {
    const table = owner === "self" ? myTable : opponentTable;
    actionsFor(owner).deckAction("look", count);
    setOwnHandExpanded(true);
    showDeckView({ kind: "look", owner, uids: table.deck.slice(0, count).map((card) => card.uid) });
    setDeckMenu(null);
  };
  const searchDeck = (owner: BoardSide) => {
    actionsFor(owner).deckAction("search");
    setOwnHandExpanded(true);
    showDeckView({ kind: "search", owner, query: "" });
    setDeckMenu(null);
  };
  const deckRequest = state.deckRequest;
  const incomingDeckRequest = !isSpectator && deckRequest && me && deckRequest.fromRole !== me.role ? deckRequest : null;
  const outgoingDeckRequest = !isSpectator && deckRequest && me && deckRequest.fromRole === me.role ? deckRequest : null;
  const deckRequestResult = !isSpectator && state.deckRequestResult?.id !== dismissedDeckResultId ? state.deckRequestResult : null;
  const canAcceptDeckRequest = Boolean(incomingDeckRequest && myTable.deck.length > 0
    && (incomingDeckRequest.count === null || incomingDeckRequest.count <= myTable.deck.length));
  const canApproveReorder = incomingDeckRequest?.action === "look" || incomingDeckRequest?.action === "search";
  const respondToDeckRequest = (accepted: boolean) => {
    if (!incomingDeckRequest) return;
    connection.respondDeckAction(incomingDeckRequest.id, accepted, accepted && canApproveReorder);
  };

  return <DndContext
    sensors={cardDrag.sensors}
    collisionDetection={gameDropCollision}
    onDragStart={cardDrag.onDragStart}
    onDragOver={cardDrag.onDragOver}
    onDragEnd={cardDrag.onDragEnd}
    onDragCancel={cardDrag.onDragCancel}
    accessibility={{ screenReaderInstructions: { draggable: "Press Space to pick up a card, use the arrow keys to move it, and press Space to drop it. Press Escape to cancel." } }}
  >
  <GameCardDataProvider>
  <DraggedCardContext.Provider value={cardDrag.draggedUid}>
  <div
    ref={rootRef}
    style={{ "--ui-scale": interfaceSize / 100 } as CSSProperties}
    onPointerMove={(event) => { pointerPosition.current = { x: event.clientX, y: event.clientY }; }}
    className={`${styles.root} ${dragging ? styles.dragging : ""} ${targetingUid || combatSelection ? styles.targeting : ""}`}
    onClickCapture={(event) => {
      if (dragging || (event.target as HTMLElement).closest('[role="menu"], [data-deck-inspection]')) return;
      const target = (event.target as HTMLElement).closest<HTMLElement>("[data-card-uid]");
      if (!target?.dataset.cardUid) {
        if (combatSelection) setCombatSelection(null);
        return;
      }
      if (targetingUid) {
        event.preventDefault(); event.stopPropagation();
        selectCardTarget(target.dataset.cardUid);
        return;
      }
      if (isSpectator || attachingUid || (event.target as HTMLElement).closest("[data-game-counter]")) return;
      const uid = target.dataset.cardUid;
      const targetOnTop = Boolean(target.closest(`.${styles.opponentHalf}`));
      const targetOnBoard = targetOnTop || Boolean(target.closest(`.${styles.playerHalf}`));
      const clickedTable = targetOnTop ? opponentTable : myTable;
      const opposingTarget = soloGame ? cardTable(combatSelection?.uid ?? "")?.table !== clickedTable : targetOnTop;
      if (combatSelection && targetOnBoard && opposingTarget && findSlottedCard(clickedTable, uid)) {
        event.preventDefault(); event.stopPropagation();
        if (combatSelection.action === "attack") connection.attackCard(combatSelection.uid, uid);
        else connection.blockCard(combatSelection.uid, uid);
        setCombatSelection(null);
        setInspectedCard(null);
        return;
      }
      const source = targetOnBoard && (!targetOnTop || soloGame) && findSlottedCard(clickedTable, uid);
      if (!source || source.card.faceDown) return;
      if (event.detail === 0 || isTouchInput(event.nativeEvent)) return;
      const rect = target.getBoundingClientRect();
      const position = (event.clientY - rect.top) / rect.height;
      const action = position < .25 ? "attack" : position >= .75 ? "block" : null;
      if (!action || (source.card.frazzle || 0) >= 1) return;
      event.preventDefault(); event.stopPropagation();
      selectCombat(uid, action);
    }}
  >
    <header className={styles.toolbar}>
      <div className={styles.matchIdentity}>
        <ArchiveIcon name="multiplayer" size={20} />
        <div>
          <strong>{soloGame ? "Solo play" : tournamentTitle ?? `Match ${state.code || "—"}`}</strong>
          <span>{soloGame ? "Both sides playable" : tournamentRound !== undefined ? `Round ${tournamentRound}`
            : `${isSpectator ? "Spectating · both hands visible" : "Manual table"} · Spectators: ${state.spectatorCount ?? 0}`}</span>
        </div>
      </div>
      <nav aria-label="Match navigation">
        {soloGame && <button type="button" disabled={dragging} onClick={() => soloGame.flipBoard()}>Flip board</button>}
        <button type="button" aria-expanded={activityLogOpen} aria-controls="match-activity-log" onClick={() => setActivityLogOpen((open) => !open)}><ArchiveIcon name="book" size={16} /> Log</button>
        <button type="button" onClick={() => setGameMenuOpen(true)}><ArchiveIcon name="settings" size={16} /> Settings</button>
        <button type="button" onClick={() => {
          if (soloGame) navigate("/solo");
          else if (onTournamentResult) onTournamentResult();
          else if (state.tournament) {
            navigate(tournamentMatchPath(state.tournament.id, state.tournament.matchId));
          } else {
            onlineConnection.leave();
            navigate("/");
          }
        }}><ArchiveIcon name={state.tournament ? "check" : "logout"} size={16} /> {state.tournament ? "Tournament result" : "Leave match"}</button>
        {tournamentBack && <button type="button" onClick={() => navigate(tournamentBack)}><ArchiveIcon name="return" size={16} /> Tournament</button>}
      </nav>
    </header>
    {showReconnectNotice && <div className={styles.deckRequestNotice} role="status">Reconnecting to game… Your actions will resume automatically.</div>}
    {error && <div className={styles.deckRequestNotice} role="alert">{error}</div>}
    {incomingDeckRequest && <div className={styles.deckRequestNotice} role="dialog" aria-label="Opponent deck request">
      <span><strong>{incomingDeckRequest.fromName}</strong> asks for permission to {describeDeckRequest(incomingDeckRequest, "your")}{canApproveReorder ? " and move viewed cards to the top or bottom" : ""}.</span>
      <button type="button" onClick={() => respondToDeckRequest(true)} disabled={!canAcceptDeckRequest}>Accept</button>
      <button type="button" onClick={() => respondToDeckRequest(false)}>Decline</button>
    </div>}
    {outgoingDeckRequest && <div className={styles.deckRequestNotice} role="status">
      <span>Waiting for permission to {describeDeckRequest(outgoingDeckRequest, "their")}.</span>
      <button type="button" onClick={() => connection.cancelDeckAction(outgoingDeckRequest.id)}>Cancel</button>
    </div>}
    {deckRequestResult && <div className={styles.deckRequestNotice} role="status">
      <span>Your request to {describeDeckRequest(deckRequestResult, "their")} was {deckRequestResult.accepted ? "accepted" : "declined"}.</span>
      {deckRequestResult.cards && (!opponentDeckCards || !ownHandExpanded) && <button type="button" onClick={() => {
        showDeckView({ kind: "opponent", requestId: deckRequestResult.id, query: "" });
        setOwnHandExpanded(true);
      }}>View cards</button>}
      <button type="button" onClick={() => setDismissedDeckResultId(deckRequestResult.id)}>Dismiss</button>
    </div>}
    <main className={`${styles.playmat} ${ownHandExpanded && opponentHandExpanded ? styles.bothHandsExpanded : ""}`}>
      <DropOwnerContext.Provider value={soloGame ? "opponent" : undefined}>
      <HandDock data-card-surface="rail" target={soloGame && opponentHandExpanded ? { zone: "hand" } : undefined} className={`${styles.handDock} ${styles.opponentHandDock} ${opponentHandExpanded ? "" : styles.handDockCollapsed}`} aria-label={`${ownerLabel("opponent")} hand`}>
        <div className={styles.handDockHeader}>
          <button type="button" className={styles.handDockToggle} aria-expanded={opponentHandExpanded} aria-controls="opponent-hand-panel" onClick={() => setOpponentHandExpanded((expanded) => !expanded)}>
            <span className={styles.handDockChevron} aria-hidden="true">⌄</span>
            <span>{ownerLabel("opponent")} hand · {opponent?.handCount ?? opponentTable.hand.length}{!isSpectator && !soloGame && ` (${opponentTable.hand.length} revealed)`}</span>
            <span className={styles.handDockAction}>{opponentHandExpanded ? "Collapse" : "Expand"}</span>
          </button>
          <span className={styles.handDockSummary}>Fragment · {opponentTable.fragments.filter((spent) => !spent).length} ready · {opponentTable.fragments.filter(Boolean).length} spent</span>
        </div>
        <div id="opponent-hand-panel" className={styles.handDockPanel} aria-hidden={!opponentHandExpanded} inert={!opponentHandExpanded}>
          <div className={styles.handDockPanelInner}>
            <div className={styles.handDockContent}>
              <CardRail items={opponentTable.hand} label={`${ownerLabel("opponent")} ${isSpectator || soloGame ? "hand" : "revealed cards"}`} onInspect={inspectOpponentHandCard} movable={Boolean(soloGame)} onMenu={soloGame ? showMenu : undefined} />
              <FragmentDock connection={opponentActions ?? connection} owner="opponent" fragments={opponentTable.fragments} imageId={opponent?.fragmentImageId} readOnly={!opponentActions} />
            </div>
          </div>
        </div>
      </HandDock>
      <PlayerTable
        player={opponent}
        table={opponentTable}
        opponentSide
        solo={Boolean(soloGame)}
        readOnly={isSpectator}
        attachingUid={attachOwner === "opponent" ? attachingUid : null}
        combatSelection={soloGame ? combatSelection : null}
        dragPreview={previewOwner === "opponent" ? cardDrag.preview : null}
        onInspect={inspectOtherCard}
        onOpenZone={(name) => showZone("opponent", name)}
        onOpenSlot={(zone, slot) => showSlot("opponent", zone, slot)}
        onDrawDeck={() => drawOne("opponent")}
        onDeckMenu={showDeckMenu}
        onCardFrazzleAdjust={(uid, delta) => connection.adjustCardFrazzle(uid, delta)}
        onCardStatAdjust={(uid, stat, delta) => connection.adjustCardStat(uid, stat, delta)}
        onCardCounterAdjust={(uid, counter, delta) => connection.adjustCardCounter(uid, counter, delta)}
        onAttachTarget={selectAttachTarget}
        onMenu={showMenu}
      />
      </DropOwnerContext.Provider>
      <div ref={dividerRef} className={`${styles.divider} ${activePlayer ? activeOnTop ? styles.turnTop : styles.turnBottom : ""} ${activePlayer && turnButtonPosition !== "center" ? styles.turnGlowSide : ""}`} data-glow-shape={turnGlow.shape} style={{
        "--turn-color": turnColor,
        "--turn-glow-color": turnGlow.colorMode === "custom" ? turnGlow.customColor : turnColor,
        "--turn-glow-opacity": `${Math.round(turnGlow.intensity * 32 / 100)}%`,
        "--turn-line-glow-opacity": `${Math.min(100, Math.round(turnGlow.intensity * 60 / 100))}%`,
        "--turn-button-glow-opacity": `${Math.min(100, Math.round(turnGlow.intensity * 55 / 100))}%`,
        "--turn-glow-size": turnGlow.size / 100,
      } as CSSProperties}>
        <div className={styles.actionStageSlot}><ActionStage
          items={opponentTable.action}
          local={Boolean(soloGame)}
          onInspect={inspectOtherCard}
          onMenu={showMenu}
        /></div>
        <div ref={turnControlRef} className={`${styles.turnControl} ${activePlayer && turnButtonPosition !== "center" ? styles.turnControlMoved : ""} ${activePlayer ? styles.turnActive : ""}`}>
          {activePlayer ? <>
            <span className={styles.turnStatus}>Turn {state.turnNumber ?? 1} · {activePlayer.name}</span>
            <button type="button" className={styles.turnButton} aria-label={`Turn ${state.turnNumber ?? 1}: ${activePlayer.name}. ${isSpectator ? "Spectating" : canEndTurn ? "End turn" : "Opponent's turn"}`} disabled={!canEndTurn} onClick={() => connection.endTurn()}>
              <span className={styles.turnButtonFull}>{isSpectator ? "Current turn" : canEndTurn ? "End turn" : "Opponent's turn"}</span>
              <span className={styles.turnButtonCompact}>{isSpectator ? "Watching" : canEndTurn ? "End" : "Their turn"}</span>
            </button>
          </> : state.started ? <>
            <span className={styles.turnStatus}>Choose who starts</span>
            {!isSpectator && me && opponent ? <div className={styles.starterChoices}>
              <button type="button" aria-label={soloGame ? `Choose ${me.name} to start` : undefined} aria-pressed={myVote === me.role} onClick={() => connection.chooseStarter(me.role)}>{soloGame ? me.name : "Me"}</button>
              <button type="button" aria-label={`Choose ${opponent.name} to start`} aria-pressed={myVote === opponent.role} onClick={() => connection.chooseStarter(opponent.role)}>{soloGame ? opponent.name : <><span className={styles.starterNameFull}>{opponent.name}</span><span className={styles.starterNameCompact}>Them</span></>}</button>
            </div> : null}
            {!soloGame && <span className={`${styles.voteStatus} ${myVote && opponentVote && myVote !== opponentVote ? styles.voteMismatch : ""}`}>{isSpectator ? "Waiting for the players" : myVote && opponentVote && myVote !== opponentVote ? "Different choices · choose again" : myVote ? "Waiting for the other player" : "Both players must agree"}</span>}
          </> : <span className={styles.turnStatus}>Waiting for match</span>}
        </div>
        <div className={styles.actionStageSlot}><ActionStage
          items={myTable.action}
          local={!isSpectator && Boolean(me?.table)}
          onInspect={inspectOtherCard}
          onMenu={showMenu}
        /></div>
      </div>
      <DropOwnerContext.Provider value={soloGame ? "self" : undefined}>
      <PlayerTable
        player={me}
        table={myTable}
        solo={Boolean(soloGame)}
        readOnly={isSpectator}
        attachingUid={!soloGame || attachOwner === "self" ? attachingUid : null}
        combatSelection={combatSelection}
        dragPreview={previewOwner !== "opponent" ? cardDrag.preview : null}
        onInspect={inspectOtherCard}
        onOpenZone={(name) => showZone("self", name)}
        onOpenSlot={(zone, slot) => showSlot("self", zone, slot)}
        onDrawDeck={() => drawOne("self")}
        onDeckMenu={showDeckMenu}
        onCardFrazzleAdjust={(uid, delta) => connection.adjustCardFrazzle(uid, delta)}
        onCardStatAdjust={(uid, stat, delta) => connection.adjustCardStat(uid, stat, delta)}
        onCardCounterAdjust={(uid, counter, delta) => connection.adjustCardCounter(uid, counter, delta)}
        onAttachTarget={selectAttachTarget}
        onMenu={showMenu}
      />
      </DropOwnerContext.Provider>
      <DropOwnerContext.Provider value={soloGame ? railOwner : undefined}>
      <HandDock
        data-card-surface={opponentDeckCards ? "deck-inspection" : "rail"}
        data-deck-inspection={opponentDeckCards ? "" : undefined}
        className={`${styles.handDock} ${ownHandExpanded ? "" : styles.handDockCollapsed}`}
        aria-label={opponentDeckTitle || (viewingLocalDeck ? `${ownerLabel(railOwner)} deck` : openSlot ? `${slotLabel} cards` : openZone ? `${ZONE_NAMES[openZone.name]} cards` : isSpectator || soloGame ? `${me?.name || "Host"} hand` : "Your hand")}
        target={railMovable ? { zone: viewingLocalDeck ? "deck" : openSlot?.zone ?? openZone?.name ?? "hand", slot: openSlot?.slot } : undefined}
      >
        <div className={styles.handDockHeader}>
          <button type="button" className={styles.handDockToggle} aria-expanded={ownHandExpanded} aria-controls="own-hand-panel" onClick={() => setOwnHandExpanded((expanded) => !expanded)}>
            <span className={styles.handDockChevron} aria-hidden="true">⌄</span>
            <span>{railTitle}</span>
            <span className={styles.handDockAction}>{ownHandExpanded ? "Collapse" : "Expand"}</span>
          </button>
          {(railMovable || opponentDeckMovable) && ownHandExpanded && <span className={styles.touchHint}>Tap for actions · Hold to drag</span>}
        </div>
        <div id="own-hand-panel" className={styles.handDockPanel} aria-hidden={!ownHandExpanded} inert={!ownHandExpanded}>
          <div className={styles.handDockPanelInner}>
            <div className={styles.handDockContent}>
        {(openZone || openSlot || viewingLocalDeck || opponentDeckCards) && <button className={styles.handDockBack} type="button" onClick={showHand}>← {isSpectator ? `${me?.name || "Host"} hand` : "Hand"} · {myTable.hand.length}</button>}
        {(peekedUids !== null || opponentDeckMovable) && <div className={styles.deckDropTargets} aria-label={opponentDeckMovable ? "Opponent deck order controls" : "Deck order controls"}>
          <DeckDropTarget position="top" inspectionId={opponentDeckResult?.id} />
          <DeckDropTarget position="bottom" inspectionId={opponentDeckResult?.id} />
        </div>}
        {deckSearchQuery !== null && <label className={styles.deckSearchControl}>
          <span>Search Card</span>
          <input
            className={styles.deckSearchInput}
            type="search"
            value={deckSearchQuery}
            onChange={(event) => {
              const query = event.target.value;
              setOpenDeck((deck) => deck && deck.kind !== "look" ? { ...deck, query } : deck);
            }}
            placeholder="Name or card text…"
            autoFocus
          />
        </label>}
        <CardRail
          items={railCards}
          label={opponentDeckTitle || (peekedUids !== null ? `${ownerLabel(railOwner)} deck from top to bottom, viewed cards face up` : deckSearchQuery !== null ? `${ownerLabel(railOwner)} deck, sorted by name` : openSlot ? `${slotLabel} cards` : openZone ? `${ZONE_NAMES[openZone.name]} cards` : "Your cards")}
          searchQuery={deckSearchQuery ?? undefined}
          sortByName={deckSearchQuery !== null}
          faceUpUids={peekedUidSet}
          slotControls={openSlot ? {
            movable: railMovable,
            slot: openSlot,
            attachingUid: !soloGame || attachOwner === openSlot.owner ? attachingUid : null,
            combatSelection,
            onFrazzleAdjust: (uid, delta) => connection.adjustCardFrazzle(uid, delta),
            onStatAdjust: (uid, stat, delta) => connection.adjustCardStat(uid, stat, delta),
            onCounterAdjust: (uid, counter, delta) => connection.adjustCardCounter(uid, counter, delta),
            onAttachTarget: selectAttachTarget,
          } : undefined}
          dragPreview={openSlot && (previewOwner ?? "self") === openSlot.owner ? cardDrag.preview : null}
          onInspect={inspectOtherCard}
          movable={railMovable || opponentDeckMovable}
          onMenu={railMovable || opponentDeckMovable ? showMenu : undefined}
        />
        {!viewingLocalDeck && !opponentDeckCards && <FragmentDock connection={myActions} fragments={myTable.fragments} imageId={me?.fragmentImageId} readOnly={isSpectator} />}
            </div>
          </div>
        </div>
      </HandDock>
      </DropOwnerContext.Provider>
    </main>
    {attachingUid && <div className={styles.attachHint} role="status">
      Select a card on your table to attach to
      <button type="button" onClick={() => setAttachingUid(null)}>Cancel</button>
    </div>}
    {targetingUid && <div className={styles.attachHint} role="status">
      Select a card as target
      <button type="button" onClick={() => setTargetingUid(null)}>Cancel</button>
    </div>}
    {combatSelection && <div className={styles.attachHint} role="status">
      {combatSelection.action === "attack" ? "Choose an opponent's card to attack" : "Choose an opponent's card to block"}
      <button type="button" onClick={() => setCombatSelection(null)}>Cancel</button>
    </div>}
    <TargetArrows links={targetLinks} containerRef={rootRef} />
    <div className={styles.gameSidebar}>
      <Inspector card={inspectedCard} onClose={() => setInspectedCard(null)} />
      {activityLogOpen && <ActivityLog entries={state.activityLog ?? []} onClose={() => setActivityLogOpen(false)} />}
    </div>
    {gameMenuOpen && <SettingsMenu onClose={() => setGameMenuOpen(false)} onShortcuts={() => { setGameMenuOpen(false); setShortcutSettingsOpen(true); }}>
        <FeedbackLink onOpen={() => setGameMenuOpen(false)} />
    </SettingsMenu>}
    {shortcutSettingsOpen && <ShortcutSettings onClose={() => setShortcutSettingsOpen(false)} />}
    {menu && inspectedMenuCard && <ContextMenu
      x={menu.x}
      y={menu.y}
      touch={menu.touch}
      deckOnly
      onInspect={menu.touch && menu.preview ? () => { inspectOtherCard(menu.preview ?? null); setMenu(null); } : undefined}
      onMove={(_zone, position) => {
        if (position) moveInspectedCard(inspectedMenuCard.uid, position);
        setMenu(null);
        setInspectedCard(null);
      }}
      onClose={() => setMenu(null)}
    />}
    {menu && menuCard && <ContextMenu
      key={`${menu.uid}:${menu.x}:${menu.y}:${menu.panel ?? "actions"}:${Boolean(menu.touch)}`}
      x={menu.x}
      y={menu.y}
      initialPanel={menu.panel}
      touch={menu.touch}
      onInspect={menu.touch && menu.preview && !menuCard.faceDown
        ? () => { inspectOtherCard(menu.preview ?? null); setMenu(null); }
        : undefined}
      onChooseCombat={menu.touch && menuSlottedCard && !menuCard.faceDown && !menuCard.frazzle && !attachingUid
        ? (action) => selectCombat(menu.uid, action)
        : undefined}
      placement={menu.touch ? {
        battleSlotCount: menuTable ? menuTable.battle.length : myTable.battle.length,
        onPlace: (zone, slot) => { connection.moveCard(menu.uid, zone, { slot }); setMenu(null); },
      } : undefined}
      revealState={menuHandCard ? Boolean(menuHandCard.revealed) : undefined}
      faceDown={Boolean(menuCard?.faceDown)}
      statValues={menuSlottedCard ? { atk: menuSlottedCard.card.atk, hp: menuSlottedCard.card.hp } : undefined}
      counters={menuSlottedCard?.card.counters}
      controlLabel={menuSlottedCard?.card.ownerRole ? "Return control to owner" : "Give control to opponent"}
      onPlayAction={menuHandCard && menu.isAction
        ? () => { connection.playAction(menu.uid); setMenu(null); setInspectedCard(null); }
        : undefined}
      onAdjustFrazzle={menuSlottedCard ? (delta) => { connection.adjustCardFrazzle(menu.uid, delta); setMenu(null); } : undefined}
      onSetStat={menuSlottedCard ? (stat, value) => { connection.setCardStat(menu.uid, stat, value); setMenu(null); } : undefined}
      onRemoveStat={menuSlottedCard ? (stat) => { connection.removeCardStat(menu.uid, stat); setMenu(null); } : undefined}
      onCounterAdjust={menuSlottedCard ? (counter, delta) => { connection.adjustCardCounter(menu.uid, counter, delta); setMenu(null); } : undefined}
      onCounterRemove={menuSlottedCard ? (counter) => { connection.removeCardCounter(menu.uid, counter); setMenu(null); } : undefined}
      onSwapWithMain={menuSlottedCard && menuSlottedCard.index > 0
        ? () => { connection.swapSlotCard(menu.uid); setMenu(null); }
        : undefined}
      onStartAttach={menuCardCanAttach
        ? () => { setAttachingUid(menu.uid); setTargetingUid(null); setCombatSelection(null); setMenu(null); }
        : undefined}
      onChooseTarget={() => { setTargetingUid(menu.uid); setAttachingUid(null); setCombatSelection(null); setMenu(null); }}
      onClearTarget={menuCard?.targetUid && (menuCard.targetExpiresAt ?? 0) > Date.now()
        ? () => { connection.setCardTarget(menu.uid, null); setMenu(null); }
        : undefined}
      onFlip={menu.canFlip
        ? () => { connection.flipCard(menu.uid); setMenu(null); setInspectedCard(null); }
        : undefined}
      onToggleFaceDown={menuCard && !menuHandCard && !menuDeckCard
        ? () => { connection.setCardFaceDown(menu.uid, !menuCard.faceDown); setMenu(null); setInspectedCard(null); }
        : undefined}
      onGiveControl={menuSlottedCard && !menuSlottedCard.card.isProtagonist && opponent?.table
        ? () => { connection.giveCardControl(menu.uid); setMenu(null); setInspectedCard(null); setAttachingUid(null); setTargetingUid(null); setCombatSelection(null); }
        : undefined}
      onMove={menuCardCanMove
        ? (zone, position) => { connection.moveCard(menu.uid, zone, { position }); setMenu(null); setInspectedCard(null); }
        : undefined}
      onToggleReveal={() => {
        if (menuHandCard) connection.setCardRevealed(menu.uid, !menuHandCard.revealed);
        setMenu(null); setInspectedCard(null);
      }}
      onClose={() => setMenu(null)}
    />}
    {deckMenu && <DeckContextMenu
      key={`${deckMenu.owner}:${deckMenu.x}:${deckMenu.y}:${deckMenu.action ?? "actions"}:${Boolean(deckMenu.touch)}`}
      x={deckMenu.x}
      y={deckMenu.y}
      initialAction={deckMenu.action}
      touch={deckMenu.touch}
      deckCount={deckMenu.owner === "self" ? myTable.deck.length : opponent?.deckCount ?? 0}
      requestMode={deckMenu.owner === "opponent" && !soloGame}
      requestPending={deckMenu.owner === "opponent" && !soloGame && (Boolean(deckRequest) || !opponent?.connected)}
      onAction={deckMenu.owner === "self" || soloGame ? (action, count) => deckAction(deckMenu.owner, action, count) : requestDeckAction}
      onLook={deckMenu.owner === "self" || soloGame ? (count) => lookAtTop(deckMenu.owner, count) : (count) => requestDeckAction("look", count)}
      onSearch={deckMenu.owner === "self" || soloGame ? () => searchDeck(deckMenu.owner) : () => requestDeckAction("search")}
      onClose={() => setDeckMenu(null)}
    />}
  </div>
  {createPortal(<DragOverlay adjustScale={false} dropAnimation={null} zIndex={10050} className={styles.cardDragOverlay}>
    {cardDrag.active && <img ref={cardDrag.overlayRef} src={cardDrag.active.image} alt="" draggable={false} />}
  </DragOverlay>, document.body)}
  </DraggedCardContext.Provider>
  </GameCardDataProvider>
  </DndContext>;
}
