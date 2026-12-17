import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import normalCardBack from "../assets/N_Back.png";
import ArchiveIcon from "../components/ArchiveIcon";
import ModalDialog from "../components/ModalDialog";
import { getCardImagePath } from "../services/cardImageService";
import type { Tournament, TournamentAction, TournamentDeck, TournamentMatch, TournamentSeat } from "../services/tournamentService";
import type { Card } from "../types/Card";
import field from "./OnlineGamePage.module.scss";
import styles from "./TournamentSetupBoard.module.scss";

export const tournamentTransferDuration = 480;

const otherSeat = (seat: TournamentSeat): TournamentSeat => seat === "p1" ? "p2" : "p1";

type LineupDeck = TournamentDeck & { persona?: string[] };

interface SetupProps {
  tournament: Tournament;
  match: TournamentMatch;
  seat: TournamentSeat;
  cards: ReadonlyMap<string, Card>;
  busy: boolean;
  back: string;
  run: (action: TournamentAction) => void;
  statusNotice?: ReactNode;
}

export default function TournamentSetupBoard({ tournament, match, seat, cards, busy, back, run, statusNotice }: SetupProps) {
  const [inspected, setInspected] = useState<LineupDeck>();
  const opponentSeat = otherSeat(seat);
  const own = tournament.players.find(player => player.id === match[seat]);
  const opponent = tournament.players.find(player => player.id === match[opponentSeat]);
  const lineups = new Map(match.opponentLineup?.map(deck => [deck.id, deck.persona]));
  const game = match.games.at(-1);
  const banning = match.status === "bans";
  const picking = match.status === "decks";
  const order = match.order;
  const myInitiative = order?.sums[seat === "p1" ? 0 : 1];
  const theirInitiative = order?.sums[seat === "p1" ? 1 : 0];
  const canBan = banning && Boolean(order && !order.disputed && !match.bans[seat] && (order.first === seat || match.bans[opponentSeat]));
  const canPick = picking && Boolean(game && !game.decks[seat] && (order?.first !== seat || game.decks[opponentSeat]));
  const otherName = opponent?.name ?? "Opponent";
  const readyLineups = Boolean(own?.claimed && own.decks.length === 3 && opponent?.claimed && opponent.decks.length === 3);
  const status = banning
    ? order?.disputed ? "Waiting for the organizer to confirm who bans first."
      : !order ? readyLineups ? "Preparing ban order…" : "Waiting for both registered lineups."
      : canBan ? "Choose a deck to ban" : `Waiting for ${otherName} to ban a deck`
    : picking ? canPick ? "Choose a deck to play" : `Waiting for ${otherName} to choose a deck`
      : "Preparing the game table…";
  const action = (action: "ban" | "pick", deckId: string) => run({ action, matchId: match.id, deckId });
  const canContest = banning && order?.drawn && !order.disputed && !order.resolved && !match.bans.p1 && !match.bans.p2;
  const resolvedCard = (id?: string | null) => id ? cards.get(id.toLowerCase()) : undefined;

  return <div className={`${field.root} ${styles.root}`}>
    <header className={styles.toolbar}>
      <Link to={back} className={styles.return}><ArchiveIcon name="return" size={16} /><span>{tournament.name}</span></Link>
      <div className={styles.matchScore} aria-label={`Round ${match.round}, score ${match.score[seat]} to ${match.score[opponentSeat]}`}>
        Round {match.round} <strong>{match.score[seat]} – {match.score[opponentSeat]}</strong>
      </div>
    </header>
    {statusNotice && <div className={styles.notices}>{statusNotice}</div>}
    <main className={styles.board} aria-label="Tournament playmat">
      <SetupHalf opponent name={otherName} decks={(opponent?.decks ?? []).map(deck => ({ ...deck, persona: lineups.get(deck.id) ?? deck.persona }))}
        bannedId={match.bans[seat]} selectedId={game?.decks[opponentSeat]} banning={banning} busy={busy}
        usedIds={match.games.flatMap(entry => entry.result === opponentSeat || entry.result === "draw" ? [entry.decks[opponentSeat]] : [])}
        onAction={canBan ? id => action("ban", id) : undefined} onInspect={setInspected} resolveCard={resolvedCard} />
      <section className={styles.center} aria-label="Match setup">
        <div className={`${field.divider} ${styles.divider}`} aria-hidden="true" />
        <div className={styles.centerControls}>
          <strong role="status">{status}</strong>
          {banning && order && !order.disputed && <small>{order.first === seat ? "You ban first" : `${otherName} bans first`}{order.drawn && !order.resolved && " · Random draw"}</small>}
          {banning && myInitiative && theirInitiative && <small>Protagonists {myInitiative[0]}–{theirInitiative[0]} · Persona {myInitiative[1]}–{theirInitiative[1]}</small>}
          {canContest && <button type="button" className={styles.control} disabled={busy}
            onClick={() => run({ action: "contest-order", matchId: match.id })}>Ask organizer about the draw</button>}
          {banning && order?.disputed && tournament.organizer && <div className={styles.orderChoices}>
            <button type="button" className={styles.control} disabled={busy} onClick={() => run({ action: "resolve-order", matchId: match.id, seat })}>I ban first</button>
            <button type="button" className={styles.control} disabled={busy} onClick={() => run({ action: "resolve-order", matchId: match.id, seat: opponentSeat })}>{otherName} bans first</button>
          </div>}
        </div>
      </section>
      <SetupHalf name={own?.name ?? "Your decks"} decks={own?.decks ?? []} bannedId={match.bans[opponentSeat]} selectedId={game?.decks[seat]}
        banning={banning} busy={busy} available={match.available}
        usedIds={match.games.flatMap(entry => entry.result === seat || entry.result === "draw" ? [entry.decks[seat]] : [])}
        onAction={canPick ? id => action("pick", id) : undefined} onInspect={setInspected} resolveCard={resolvedCard} />
    </main>
    {inspected?.persona && <ModalDialog title={`${inspected.name} · Persona`} ariaId="tournament-persona" className={styles.personaDialog}
      onClose={() => setInspected(undefined)} secondary={{ label: "Close", onClick: () => setInspected(undefined) }}>
      <ul className={styles.personaGallery}>{inspected.persona.map((id, index) => {
        const card = resolvedCard(id);
        return <li key={`${id}-${index}`}><Artwork key={id} card={card} fallback={id} /><span>{card?.name ?? id}</span></li>;
      })}</ul>
    </ModalDialog>}
  </div>;
}

function SetupHalf({ opponent = false, name, decks, bannedId, selectedId, banning, busy, available, usedIds, onAction, onInspect, resolveCard }: {
  opponent?: boolean;
  name: string;
  decks: LineupDeck[];
  bannedId?: string;
  selectedId?: string;
  banning: boolean;
  busy: boolean;
  available?: string[];
  usedIds: (string | undefined)[];
  onAction?: (id: string) => void;
  onInspect: (deck: LineupDeck) => void;
  resolveCard: (id?: string | null) => Card | undefined;
}) {
  const lineup = useRef<HTMLDivElement>(null);
  const protagonistTarget = useRef<HTMLDivElement>(null);
  const personaTarget = useRef<HTMLButtonElement>(null);
  const selected = decks.find(deck => deck.id === selectedId);
  const selectedDeckId = selected?.id;
  const personaCount = selected?.persona?.length ?? 0;

  useLayoutEffect(() => {
    if (!selectedDeckId || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const source = Array.from(lineup.current?.children ?? []).find(element => element.getAttribute("data-deck-id") === selectedDeckId);
    const animations = [moveCard(source?.querySelector("[data-protagonist-source]"), protagonistTarget.current),
      moveCard(source?.querySelector("[data-persona-source]"), personaTarget.current)];
    return () => animations.forEach(animation => animation?.cancel());
  }, [selectedDeckId, personaCount]);

  const ownerLabel = opponent ? `${name}’s lineup` : "Your lineup";
  const activeRow = opponent ? 1 : 2;
  return <section className={`${field.tableHalf} ${opponent ? field.opponentHalf : field.playerHalf} ${styles.half}`} aria-label={ownerLabel}>
    <div className={styles.playerName}><strong>{name}</strong>{!opponent && <small>You</small>}</div>
    <div className={`${field.sideZones} ${field.leftZones} ${styles.sideZones}`}>
      <div className={`${field.zone} ${styles.landingZone}`} style={{ gridRow: activeRow }} aria-label={`${ownerLabel} Persona zone`}>
        <span className={field.zoneLabel}>Persona</span>
        {selected && personaCount > 0 && <button ref={personaTarget} type="button" className={styles.personaPile}
          aria-label={`View Persona for ${selected.name} on the field`} onClick={() => onInspect(selected)}>
          <img src={normalCardBack} alt="" draggable={false} /><span>{personaCount}</span>
        </button>}
      </div>
    </div>
    <div className={`${field.battleGrid} ${styles.battleGrid}`}>
      {[1, 3].map(column => <div key={column} className={`${field.zone} ${field.battleSlot} ${styles.emptySlot}`} style={{ gridColumn: column, gridRow: activeRow }} aria-hidden="true" />)}
      <div className={`${field.zone} ${field.protagonistSlot} ${styles.landingZone}`} style={{ gridColumn: 2, gridRow: activeRow }} aria-label={`${ownerLabel} Protagonist zone`}>
        <span className={field.zoneLabel}>Protagonist</span>
        {selected && <div ref={protagonistTarget} className={styles.protagonistOnField}><Artwork card={resolveCard(selected.protagonist)} fallback={selected.name} /></div>}
      </div>
      <div className={styles.lineup} style={{ gridRow: opponent ? 2 : 1 }} ref={lineup}>
        {decks.map(deck => {
          const banned = deck.id === bannedId;
          const used = usedIds.includes(deck.id);
          const active = deck.id === selectedId;
          const action = !banned && !used && onAction && (opponent || available?.includes(deck.id)) ? onAction : undefined;
          const portrait = <>
            <span className={styles.portrait} data-protagonist-source><Artwork card={resolveCard(deck.protagonist)} fallback={deck.name} /></span>
            <span className={styles.deckName}>{deck.name}</span>
            {(banned || used || active) && <span className={styles.deckState}>{banned ? "Banned" : used ? "Played" : "Selected"}</span>}
          </>;
          return <div className={styles.deck} key={deck.id} data-deck-id={deck.id} data-banned={banned || undefined}
            data-ban-target={opponent && banning && !banned || undefined} data-selected={active || undefined} data-used={used || undefined}>
            {action ? <button type="button" className={styles.deckChoice} disabled={busy}
              aria-label={`${opponent ? "Ban" : "Play"} ${deck.name}`} onClick={() => action(deck.id)}>{portrait}</button>
              : <div className={styles.deckChoice}>{portrait}</div>}
            {Boolean(deck.persona?.length) && <button type="button" className={styles.personaButton} aria-label={`View Persona for ${deck.name}${opponent ? `, ${name}’s deck` : ", your deck"}`}
              onClick={() => onInspect(deck)}><img src={normalCardBack} alt="" draggable={false} data-persona-source /><span>Persona</span></button>}
          </div>;
        })}
      </div>
    </div>
    <div className={`${field.sideZones} ${field.rightZones} ${styles.sideZones}`} aria-hidden="true">
      <div className={`${field.zone} ${styles.emptySlot}`} /><div className={`${field.zone} ${styles.emptySlot}`} />
    </div>
  </section>;
}

function Artwork({ card, fallback }: { card?: Card; fallback: string }) {
  const [failedSource, setFailedSource] = useState<string>();
  const src = card && getCardImagePath(card, "thumb");
  return src && failedSource !== src ? <img src={src} alt={card?.name ?? fallback} decoding="async" draggable={false} onError={() => setFailedSource(src)} />
    : <span className={styles.artFallback}>{card?.name ?? fallback}</span>;
}

function moveCard(source?: Element | null, target?: HTMLElement | null) {
  if (!source || !target || typeof target.animate !== "function") return;
  const from = source.getBoundingClientRect();
  const to = target.getBoundingClientRect();
  if (!(from.width && from.height && to.width && to.height)) return;
  const x = from.left + (from.width - to.width) / 2 - to.left;
  const y = from.top + (from.height - to.height) / 2 - to.top;
  return target.animate([
    { transform: `translate(${x}px, ${y}px) scale(${from.width / to.width}, ${from.height / to.height})`, opacity: 0.6 },
    { transform: "none", opacity: 1 },
  ], { duration: tournamentTransferDuration, easing: "cubic-bezier(.2,.8,.25,1)" });
}
