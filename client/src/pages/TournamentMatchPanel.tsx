import { useState, type FormEvent, type ReactNode } from "react";
import ArchiveIcon from "../components/ArchiveIcon";
import ChronicleLabel from "../components/ChronicleLabel";
import {
  matchStatus, resultLabel, type Tournament, type TournamentAction, type TournamentDeck,
  type TournamentGame, type TournamentMatch, type TournamentResult, type TournamentSeat,
} from "../services/tournamentService";
import styles from "./TournamentsPage.module.scss";

const seats = ["p1", "p2"] as const;
const outcomes = [...seats, "draw"] as const;

export default function TournamentMatchPanel({ match, tournament, busy, run, cardName, live, connection }: {
  match: TournamentMatch;
  tournament: Tournament;
  busy: boolean;
  run: (action: TournamentAction) => void;
  cardName: (id: string | null | undefined) => string;
  live: boolean;
  connection?: ReactNode;
}) {
  const { p1, p2, seat, order, bans, status } = match;
  const opponentSeat = seat === "p1" ? "p2" : "p1";
  const players = { p1: tournament.players.find(player => player.id === p1), p2: tournament.players.find(player => player.id === p2) };
  const names = { p1: players.p1?.name || "Player 1", p2: players.p2?.name || "Bye" };
  const own = seat ? players[seat] : null;
  const opponent = players[opponentSeat];
  const game = match.games.at(-1);
  const [scoreError, setScoreError] = useState("");
  const outcomeLabel = (result: TournamentResult) => resultLabel(result, names.p1, names.p2);
  const deckName = (id?: string) => {
    if (!id) return "—";
    return [...(players.p1?.decks ?? []), ...(players.p2?.decks ?? [])].find(deck => deck.id === id)?.name || "Registered deck";
  };

  const canPlay = Boolean(seat && p2 && tournament.phase === "started" && !match.result && !match.superseded
    && (!match.remoteState || match.remoteState === "open"));
  const readyLineups = Object.values(players).every(player => player?.claimed && player.active && player.decks.length === 3);
  const canBan = canPlay && status === "bans" && Boolean(order && !order.disputed
    && seat && !bans[seat] && (order.first === seat || bans[opponentSeat]));
  const canPick = canPlay && status === "decks" && Boolean(game && seat && !game.decks[seat]
    && (order?.first !== seat || game.decks[opponentSeat]));
  const options = (decks: TournamentDeck[], action: "ban" | "pick") => <div className={styles.deckGrid}>{decks.map(deck =>
    <button className={styles.deckOption} key={deck.id} disabled={busy} onClick={() => run({ action, matchId: match.id, deckId: deck.id })}>
      <ChronicleLabel faction={deck.faction} /><strong>{deck.name}</strong><small>{cardName(deck.protagonist)}</small>
      <span>{action === "ban" ? "Ban deck" : "Play deck"} <ArchiveIcon name="arrow" size={14} /></span>
    </button>)}</div>;

  return <article className={styles.matchPanel} aria-label={`Match between ${names.p1} and ${names.p2}`}>
    <header className={styles.matchHeader}>
      <div><small>Round {match.round} · {matchStatus(match)}</small><h2>{names.p1} <span>vs.</span> {names.p2}</h2></div>
      <strong className={styles.bigScore}>{match.score.p1} <span>–</span> {match.score.p2}</strong>
    </header>
    {match.superseded && <p className={styles.notice}>This pairing was cancelled. Open the tournament for the updated round.</p>}
    {!match.superseded && match.result && <p className={styles.notice}>{outcomeLabel(match.result)}</p>}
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
      {order.disputed && tournament.organizer && !match.superseded && <div className={styles.actions}>{seats.map(choice =>
        <button className={styles.button} key={choice} disabled={busy} onClick={() => run({ action: "resolve-order", matchId: match.id, seat: choice })}>{names[choice]} bans first</button>)}</div>}
    </section>}
    {canPlay && status === "bans" && !order && <p className={styles.muted}>{readyLineups ? "Preparing ban order…" : "Waiting for both registered lineups."}</p>}
    {canBan && <section className={styles.step}><h3>Ban one of {opponent?.name}’s decks</h3>{options(opponent?.decks ?? [], "ban")}</section>}
    {canPlay && order && !order.disputed && status === "bans" && !canBan && <p className={styles.notice}>Waiting for {opponent?.name} to ban a deck.</p>}
    {game && status !== "bans" && !match.superseded && !match.result && <section className={styles.step}>
      <h3>Game {match.games.length}</h3>
      <div className={styles.chosenDecks}>{seats.map(choice =>
        <div key={choice}><small>{names[choice]}</small><strong>{game.decks[choice] ? deckName(game.decks[choice]) : "Choosing a deck"}</strong></div>)}</div>
      {canPick && options(own?.decks.filter(deck => match.available.includes(deck.id)) ?? [], "pick")}
      {canPlay && status === "decks" && !canPick && <p className={styles.muted}>Waiting for {opponent?.name} to choose a deck.</p>}
      {canPlay && status === "play" && connection}
      {canPlay && status === "play" && seat && (live || game.awaitingResult) &&
        <GameReport key={game.id} game={game} seat={seat} names={names} busy={busy} run={run} matchId={match.id} />}
      {status === "disputed" && <p className={styles.notice} role="status">Waiting for the organizer to review this game.{game.dispute?.reason ? ` “${game.dispute.reason}”` : ""}</p>}
      {status === "decision" && <p className={styles.notice}>The games are tied. The organizer must determine who advances.</p>}
    </section>}
    {match.games.some(entry => entry.result) && <div className={styles.tableWrap}><table>
      <caption>Game history</caption><thead><tr>{["Game", names.p1, names.p2, "Result"].map((label, index) => <th key={index} scope="col">{label}</th>)}</tr></thead>
      <tbody>{match.games.map((entry, index) => entry.result && <tr key={entry.id}>
        <th scope="row">{index + 1}</th><td>{deckName(entry.decks.p1)}</td><td>{deckName(entry.decks.p2)}</td><td>{outcomeLabel(entry.result)}{entry.organizerResult && " · Organizer"}</td>
      </tr>)}</tbody>
    </table></div>}
    {tournament.organizer && match.p2 && !match.superseded && tournament.phase !== "registration" &&
      <details className={styles.tools} open={status === "disputed" || status === "decision" || undefined}>
        <summary>Organizer result controls</summary>
        <p className={styles.muted}>A correction can cancel later games or pairings and create replacements.</p>
        {match.games.map((entry, index) => entry.decks.p1 && entry.decks.p2 && <form className={styles.resultForm} key={`${entry.id}:${entry.result}`} onSubmit={(event: FormEvent<HTMLFormElement>) => {
          event.preventDefault();
          const result = new FormData(event.currentTarget).get("result") as TournamentResult;
          run({ action: "resolve", matchId: match.id, scope: "game", gameId: entry.id, result });
        }}>
          <label>Game {index + 1} result<select name="result" defaultValue={entry.result ?? ""} required><option value="" disabled>Choose an outcome</option>
            {outcomes.map(result => <option value={result} key={result}>{outcomeLabel(result)}</option>)}
          </select></label>
          <button className={styles.button} disabled={busy}>Save game result</button>
        </form>)}
        {match.sync === "conflict" && <button className={styles.button} disabled={busy} onClick={() => run({ action: "use-remote", matchId: match.id })}>Use result from Challonge</button>}
        <form className={styles.resultForm} key={`${match.result}-${match.score.p1}-${match.score.p2}`} onSubmit={event => {
          event.preventDefault();
          const form = new FormData(event.currentTarget);
          const p1 = Number(form.get("p1"));
          const p2 = Number(form.get("p2"));
          const advance = form.get("advance") as TournamentSeat | null;
          if (p1 === p2 && tournament.format !== "swiss" && !advance) { setScoreError("Choose who advances if the match is tied."); return; }
          setScoreError("");
          run({ action: "resolve", matchId: match.id, scope: "match", result: p1 === p2 ? advance || "draw" : p1 > p2 ? "p1" : "p2", p1, p2 });
        }}>
          <label>{names.p1}’s wins<input name="p1" type="number" min={0} max={2} defaultValue={match.score.p1} required /></label>
          <label>{names.p2}’s wins<input name="p2" type="number" min={0} max={2} defaultValue={match.score.p2} required /></label>
          {tournament.format !== "swiss" && <label>Advance if tied<select name="advance" defaultValue={match.result === "draw" ? "" : match.result ?? ""}><option value="">Choose a player</option><option value="p1">{names.p1}</option><option value="p2">{names.p2}</option></select></label>}
          <button className={styles.button} disabled={busy}>Save match score</button>
        </form>
        {scoreError && <p className={styles.error} role="alert">{scoreError}</p>}
      </details>}
  </article>;
}

function GameReport({ game, seat, names, busy, run, matchId }: {
  game: TournamentGame;
  seat: TournamentSeat;
  names: Record<TournamentSeat, string>;
  busy: boolean;
  run: (action: TournamentAction) => void;
  matchId: string;
}) {
  const reports = game.reports ?? {};
  const opponent = seat === "p1" ? "p2" : "p1";
  const own = reports[seat];
  const other = reports[opponent];
  const confirmation = game.reconciliations?.[seat];
  const outcomeLabel = (result: TournamentResult) => resultLabel(result, names.p1, names.p2);
  return <>
    {!own && <form className={styles.resultForm} onSubmit={event => {
      event.preventDefault();
      const result = new FormData(event.currentTarget).get("result") as TournamentResult;
      run({ action: "report", matchId, gameId: game.id, result });
    }}>
      <label>Who won this game?<select name="result" defaultValue="" required><option value="" disabled>Choose an outcome</option>
        {outcomes.map(result => <option value={result} key={result}>{outcomeLabel(result)}</option>)}
      </select></label>
      <button className={styles.primary} disabled={busy}>Submit result</button>
    </form>}
    {own && !other && <p className={styles.notice} role="status">You reported {outcomeLabel(own)}. Waiting for {names[opponent]} to submit a result.</p>}
    {own && other && own !== other && <div className={styles.step}>
      <p className={styles.notice} role="status">The reports differ. Both players must confirm the same outcome.</p>
      <ul className={styles.cleanList}>
        <li>{names[seat]} reported <strong>{outcomeLabel(own)}</strong></li>
        <li>{names[opponent]} reported <strong>{outcomeLabel(other)}</strong></li>
      </ul>
      <div className={styles.actions}>{[own, other].map(result => <button key={result} className={styles.button} disabled={busy || confirmation === result}
        onClick={() => run({ action: "confirm", matchId, gameId: game.id, result })}>
        {confirmation === result ? "You confirmed" : "Confirm"} · {outcomeLabel(result)}
      </button>)}</div>
      {game.reconciliations?.[opponent] && <p className={styles.muted}>{names[opponent]} confirmed {outcomeLabel(game.reconciliations[opponent])}.</p>}
    </div>}
    <details className={styles.tools}><summary>Request organizer review</summary>
      <form className={styles.form} onSubmit={event => {
        event.preventDefault();
        const reason = String(new FormData(event.currentTarget).get("reason") ?? "");
        run({ action: "dispute", matchId, gameId: game.id, reason });
      }}>
        <label>What happened?<textarea name="reason" maxLength={500} rows={2} /></label>
        <button className={styles.button} disabled={busy}>Pause and request review</button>
      </form>
    </details>
  </>;
}
