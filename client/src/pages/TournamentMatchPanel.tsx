import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import ArchiveIcon from "../components/ArchiveIcon";
import ChronicleLabel from "../components/ChronicleLabel";
import { gameConnection } from "../services/gameConnection";
import {
  matchStatus, resultLabel, tournamentCredentials, type Tournament, type TournamentAction, type TournamentDeck,
  type TournamentMatch, type TournamentResult,
} from "../services/tournamentService";
import styles from "./TournamentsPage.module.scss";

export default function TournamentMatchPanel({ match, tournament, busy, run, cardName, onClose }: {
  match: TournamentMatch;
  tournament: Tournament;
  busy: boolean;
  run: (action: TournamentAction) => void;
  cardName: (id: string | null | undefined) => string;
  onClose: () => void;
}) {
  const { p1, p2, seat, order, bans, status } = match;
  const opponentSeat = seat === "p1" ? "p2" : "p1";
  const players = { p1: tournament.players.find(player => player.id === p1), p2: tournament.players.find(player => player.id === p2) };
  const names = { p1: players.p1?.name || "Player 1", p2: players.p2?.name || "Bye" };
  const own = seat ? players[seat] : null;
  const opponent = players[opponentSeat];
  const game = match.games.at(-1);
  const deckName = (id?: string) => {
    if (!id) return "—";
    return [...(players.p1?.decks ?? []), ...(players.p2?.decks ?? [])].find(deck => deck.id === id)?.name || "Registered deck";
  };
  const [dispute, setDispute] = useState("");
  const [error, setError] = useState("");
  const [connecting, setConnecting] = useState(false);
  const [room, setRoom] = useState(() => gameConnection.getCurrentState());
  const connectTimer = useRef<number | undefined>(undefined);
  const cancelConnection = useRef<(() => void) | undefined>(undefined);
  useEffect(() => {
    const unsubscribe = gameConnection.onState(next => {
      setRoom(next);
      if (next.tournament?.gameId === game?.id) {
        setConnecting(false);
        window.clearTimeout(connectTimer.current);
      }
    });
    const unsubscribeErrors = gameConnection.onError(message => {
      setError(message);
      setConnecting(false);
      window.clearTimeout(connectTimer.current);
    });
    return () => {
      unsubscribe();
      unsubscribeErrors();
      cancelConnection.current?.();
      window.clearTimeout(connectTimer.current);
    };
  }, [game?.id]);

  async function connectToGame() {
    if (!game?.roomCode) return;
    setError("");
    setConnecting(true);
    try {
      const credentials = await tournamentCredentials();
      if (!credentials.accessToken && !credentials.guestToken) throw new Error("Open this game from the browser you used to register.");
      const previous = gameConnection.getCurrentState();
      if (previous.code && previous.code !== game.roomCode) {
        if (previous.tournament?.matchId !== match.id) throw new Error("Leave your current room before joining this game.");
        gameConnection.leave();
      }
      gameConnection.connect();
      cancelConnection.current = gameConnection.runWhenConnected(() => gameConnection.joinTournament(tournament.id, match.id, game.id, credentials));
      connectTimer.current = window.setTimeout(() => {
        cancelConnection.current?.();
        setConnecting(false);
        setError("The game room is taking longer than expected. Try connecting again.");
      }, 12000);
    } catch (error) {
      setConnecting(false);
      setError(error instanceof Error ? error.message : "Could not join this tournament game.");
    }
  }

  const canPlay = Boolean(seat && p2 && tournament.phase === "started" && !match.result
    && (!match.remoteState || match.remoteState === "open"));
  const readyLineups = Object.values(players).every(player => player?.claimed && player.active && player.decks.length === 3);
  const canBan = canPlay && status === "bans" && Boolean(order && !order.disputed
    && seat && !bans[seat] && (order.first === seat || bans[opponentSeat]));
  const canPick = canPlay && status === "decks" && Boolean(game && seat && !game.decks[seat]
    && (order?.first !== seat || game.decks[opponentSeat]));
  const inRoom = Boolean(game?.roomCode && room.code === game.roomCode && room.viewerRole);
  const playing = canPlay && game && status === "play";
  const resultChoices = <>{(["p1", "p2", "draw"] as const).map(result => <option value={result} key={result}>{resultLabel(result, names.p1, names.p2)}</option>)}</>;
  const options = (decks: TournamentDeck[], action: "ban" | "pick") => <div className={styles.deckGrid}>{decks.map(deck =>
    <button className={styles.deckOption} key={deck.id} disabled={busy} onClick={() => run({ action, matchId: match.id, deckId: deck.id })}>
      <ChronicleLabel faction={deck.faction} /><strong>{deck.name}</strong><small>{cardName(deck.protagonist)}</small>
      <span>{action === "ban" ? "Ban deck" : "Play deck"} <ArchiveIcon name="arrow" size={14} /></span>
    </button>)}</div>;

  return <article id="tournament-match" className={styles.matchPanel} aria-label={`Match between ${names.p1} and ${names.p2}`}>
    <header className={styles.matchHeader}>
      <div><small>Round {match.round} · {matchStatus(match)}</small><h2>{names.p1} <span>vs.</span> {names.p2}</h2></div>
      <strong className={styles.bigScore}>{match.score.p1} <span>–</span> {match.score.p2}</strong>
      <button className={styles.button} aria-label="Close match details" onClick={onClose}><ArchiveIcon name="close" size={16} /></button>
    </header>
    {match.result && <p className={styles.notice}>{resultLabel(match.result, names.p1, names.p2)}</p>}
    {error && <p className={styles.error} role="alert">{error}</p>}
    {match.sync === "pending" && <p className={styles.muted}>Waiting to send the result to Challonge.</p>}
    {match.sync === "conflict" && <p className={styles.error}>The result differs from the score on Challonge. The organizer can resolve the conflict.</p>}
    {order && <section className={styles.step}>
      <h3>Ban order</h3>
      <p><strong>{names[order.first]}</strong> bans first. Protagonist totals {order.sums[0][0]}–{order.sums[1][0]} · Persona totals {order.sums[0][1]}–{order.sums[1][1]}.
        {order.drawn && (order.resolved ? " The organizer resolved the draw." : " Order was drawn at random.")}</p>
      {(bans.p1 || bans.p2) && <ul className={styles.cleanList}>
        {bans.p1 && <li>{names.p1} banned <strong>{deckName(bans.p1)}</strong></li>}
        {bans.p2 && <li>{names.p2} banned <strong>{deckName(bans.p2)}</strong></li>}
      </ul>}
      {canPlay && status === "bans" && order.drawn && !order.disputed && !order.resolved && !bans.p1 && !bans.p2 &&
        <button className={styles.button} disabled={busy} onClick={() => run({ action: "contest-order", matchId: match.id })}>Ask organizer about the draw</button>}
      {order.disputed && <p className={styles.notice} role="status">Waiting for the organizer to confirm who bans first.</p>}
      {order.disputed && tournament.organizer && <div className={styles.actions}>{(["p1", "p2"] as const).map(choice =>
        <button className={styles.button} key={choice} disabled={busy} onClick={() => run({ action: "resolve-order", matchId: match.id, seat: choice })}>{names[choice]} bans first</button>)}</div>}
    </section>}
    {canPlay && status === "bans" && !order && <section className={styles.step}>
      <h3>Prepare this match</h3>
      {readyLineups ? <button className={styles.primary} disabled={busy} onClick={() => run({ action: "prepare", matchId: match.id })}>Determine ban order</button>
        : <p className={styles.muted}>Waiting for both registered lineups.</p>}
    </section>}
    {canBan && <section className={styles.step}><h3>Ban one of {opponent?.name}’s decks</h3>{options(opponent?.decks ?? [], "ban")}</section>}
    {canPlay && order && !order.disputed && status === "bans" && !canBan && <p className={styles.notice}>Waiting for {opponent?.name} to ban a deck.</p>}
    {game && <section className={styles.step}>
      <h3>Game {match.games.length}</h3>
      <div className={styles.chosenDecks}>{(["p1", "p2"] as const).map(choice =>
        <div key={choice}><small>{names[choice]}</small><strong>{game.decks[choice] ? deckName(game.decks[choice]) : "Choosing a deck"}</strong></div>)}</div>
      {canPick && <>{options(own?.decks.filter(deck => match.available.includes(deck.id)) ?? [], "pick")}</>}
      {canPlay && status === "decks" && !canPick && <p className={styles.muted}>Waiting for {opponent?.name} to choose a deck.</p>}
      {playing && !game.proposal && <div className={styles.actions}>
        {inRoom ? <Link className={styles.primary} to={`/${room.started ? "game" : "lobby"}/${game.roomCode}`}><ArchiveIcon name="play" size={16} /> {room.started ? "Return to game" : "Open game lobby"}</Link>
          : <button className={styles.primary} onClick={() => void connectToGame()} disabled={connecting}><ArchiveIcon name="play" size={16} /> {connecting ? "Connecting…" : "Join game room"}</button>}
      </div>}
      {playing && !game.proposal && <form className={styles.resultForm} onSubmit={(event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        const result = new FormData(event.currentTarget).get("result") as TournamentResult;
        run({ action: "propose", matchId: match.id, gameId: game.id, result });
      }}>
        <label>Game result<select name="result" defaultValue="" required><option value="" disabled>Choose an outcome</option>{resultChoices}</select></label>
        <button className={styles.button} disabled={busy}>Submit for confirmation</button>
      </form>}
      {playing && game.proposal && seat && <div className={styles.step}>
        <p><strong>{resultLabel(game.proposal.result, names.p1, names.p2)}</strong> · submitted by {game.proposal.by === "organizer" ? "the organizer" : names[game.proposal.by]}</p>
        <div className={styles.actions}>
          <button className={styles.primary} disabled={busy || game.confirmations?.includes(seat)} onClick={() => run({ action: "confirm", matchId: match.id, gameId: game.id })}>
            {game.confirmations?.includes(seat) ? "You confirmed" : "Confirm game result"}
          </button>
          <span className={styles.muted}>{game.confirmations?.length ?? 0} / 2 confirmations</span>
        </div>
      </div>}
      {playing && <details className={styles.tools}><summary>Request organizer review</summary>
        <form className={styles.form} onSubmit={event => {
          event.preventDefault();
          run({ action: "dispute", matchId: match.id, gameId: game.id, reason: dispute });
        }}>
          <label>What happened?<textarea value={dispute} onChange={event => setDispute(event.target.value)} maxLength={500} rows={2} /></label>
          <button className={styles.button} disabled={busy}>Pause and request review</button>
        </form>
      </details>}
      {status === "disputed" && <p className={styles.notice} role="status">Waiting for the organizer to review this game.{game.dispute?.reason ? ` “${game.dispute.reason}”` : ""}</p>}
      {status === "decision" && <p className={styles.notice}>The games are tied. The organizer must determine who advances.</p>}
    </section>}
    {match.games.some(entry => entry.result) && <div className={styles.tableWrap}><table>
      <caption>Game history</caption><thead><tr>{["Game", names.p1, names.p2, "Result"].map((label, index) => <th key={index} scope="col">{label}</th>)}</tr></thead>
      <tbody>{match.games.map((entry, index) => entry.result && <tr key={entry.id}>
        <th scope="row">{index + 1}</th><td>{deckName(entry.decks.p1)}</td><td>{deckName(entry.decks.p2)}</td><td>{resultLabel(entry.result, names.p1, names.p2)}</td>
      </tr>)}</tbody>
    </table></div>}
    {tournament.organizer && match.p2 && <details className={styles.tools} open={status === "disputed" || status === "decision" || undefined}>
      <summary>Organizer result controls</summary>
      {status === "play" && game && !game.proposal && <form className={styles.resultForm} onSubmit={event => {
        event.preventDefault();
        const result = new FormData(event.currentTarget).get("result") as TournamentResult;
        run({ action: "organizer-report", matchId: match.id, gameId: game.id, result });
      }}>
        <label>Propose a game result<select name="result" defaultValue="" required><option value="" disabled>Choose an outcome</option>{resultChoices}</select></label>
        <button className={styles.button} disabled={busy}>Submit for both players to confirm</button>
      </form>}
      {status === "disputed" && <form className={styles.resultForm} onSubmit={event => {
        event.preventDefault();
        const result = new FormData(event.currentTarget).get("result") as TournamentResult;
        run({ action: "resolve", matchId: match.id, scope: "game", result });
      }}>
        <label>Resolve this game<select name="result" defaultValue={game?.proposal?.result ?? ""} required><option value="" disabled>Choose an outcome</option>{resultChoices}</select></label>
        <button className={styles.primary} disabled={busy}>Resolve game</button>
      </form>}
      {match.sync === "conflict" && <button className={styles.button} disabled={busy} onClick={() => run({ action: "use-remote", matchId: match.id })}>Use result from Challonge</button>}
      <form className={styles.resultForm} key={`${match.result}-${match.score.p1}-${match.score.p2}`} onSubmit={event => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        const p1 = Number(form.get("p1"));
        const p2 = Number(form.get("p2"));
        const tiebreak = form.get("advance") as TournamentResult | null;
        if (p1 === p2 && tournament.format !== "swiss" && !tiebreak) { setError("Choose who advances if the match is tied."); return; }
        run({ action: "resolve", matchId: match.id, scope: "match", result: p1 === p2 ? tiebreak ?? "draw" : p1 > p2 ? "p1" : "p2", p1, p2 });
      }}>
        <label>{names.p1}’s wins<input name="p1" type="number" min={0} max={2} defaultValue={match.score.p1} required /></label>
        <label>{names.p2}’s wins<input name="p2" type="number" min={0} max={2} defaultValue={match.score.p2} required /></label>
        {tournament.format !== "swiss" && <label>Advance if tied<select name="advance" defaultValue={match.result === "draw" ? "" : match.result ?? ""}><option value="">Choose a player</option><option value="p1">{names.p1}</option><option value="p2">{names.p2}</option></select></label>}
        <button className={styles.button} disabled={busy}>Save match score</button>
      </form>
    </details>}
  </article>;
}
