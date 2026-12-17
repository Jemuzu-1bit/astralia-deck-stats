import { useEffect, useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import ArchiveIcon from "../components/ArchiveIcon";
import ModalDialog from "../components/ModalDialog";
import useAuthSession from "../hooks/useAuthSession";
import { getAllCards } from "../services/cardDataService";
import { gameConnection } from "../services/gameConnection";
import { getTournament, tournamentAction, tournamentCredentials, type Tournament, type TournamentAction } from "../services/tournamentService";
import type { Card } from "../types/Card";
import OnlineGamePage from "./OnlineGamePage";
import TournamentMatchPanel from "./TournamentMatchPanel";
import TournamentSetupBoard, { tournamentTransferDuration } from "./TournamentSetupBoard";
import styles from "./TournamentsPage.module.scss";

export default function TournamentTablePage() {
  const { id = "", matchId = "" } = useParams();
  const { authReady, user } = useAuthSession();
  if (!authReady) return <main className={`${styles.page} ${styles.tablePage}`}><p role="status">Loading match…</p></main>;
  return <TournamentTable key={`${id}:${matchId}:${user?.id ?? "guest"}`} id={id} matchId={matchId} />;
}

function TournamentTable({ id, matchId }: { id: string; matchId: string }) {
  const [tournament, setTournament] = useState<Tournament>();
  const [catalog, setCatalog] = useState<Map<string, Card>>(new Map());
  const [room, setRoom] = useState(() => gameConnection.getCurrentState());
  const [loadError, setLoadError] = useState("");
  const [actionError, setActionError] = useState("");
  const [connectionProblem, setConnectionProblem] = useState<{ gameId: string; message: string }>();
  const [busy, setBusy] = useState(false);
  const [retry, setRetry] = useState(0);
  const [reporting, setReporting] = useState<string>();
  const [placedGame, setPlacedGame] = useState<string>();
  const pendingAction = useRef(false);
  const match = tournament?.matches.find(entry => entry.id === matchId);
  const game = match?.games.at(-1);
  const gameId = game?.id;
  const connectionError = connectionProblem?.gameId === gameId ? connectionProblem?.message : undefined;
  const code = game?.roomCode;
  const back = `/tournaments/${id}?tab=matches`;
  const canPlay = Boolean(match?.seat && match.p2 && !match.superseded && !match.result
    && (!match.remoteState || match.remoteState === "open") && tournament?.phase === "started");
  const playing = canPlay && match?.status === "play";
  const preparing = canPlay && (match?.status === "bans" || match?.status === "decks");
  const connecting = playing && !game?.awaitingResult;
  const joined = Boolean(code && room.code === code && room.viewerRole);
  const live = playing && joined && room.started && (game?.awaitingResult || placedGame === gameId);
  const needsPreparation = Boolean(match?.seat && match.status === "bans" && !match.order && !match.superseded
    && (!match.remoteState || match.remoteState === "open") && [match.p1, match.p2].every(playerId =>
      tournament?.players.some(player => player.id === playerId && player.claimed && player.active && player.decks.length === 3)));

  useEffect(() => {
    let active = true;
    let pending = false;
    async function load() {
      if (pending || pendingAction.current || document.visibilityState === "hidden") return;
      pending = true;
      try {
        const detail = await getTournament(id, undefined, true);
        if (active) {
          setTournament(current => current && current.revision > detail.revision ? current : detail);
          setLoadError("");
        }
      } catch (error) {
        if (active) setLoadError(error instanceof Error ? error.message : "Could not load the match.");
      } finally { pending = false; }
    }
    void load();
    const timer = window.setInterval(() => void load(), preparing ? 900 : 2000);
    const onVisible = () => { if (!document.hidden) void load(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => { active = false; window.clearInterval(timer); document.removeEventListener("visibilitychange", onVisible); };
  }, [id, preparing]);

  useEffect(() => {
    let active = true;
    void getAllCards({ includePrintings: true }).then(cards => {
      if (active) setCatalog(new Map(cards.map(card => [card.id.toLowerCase(), card])));
    }).catch(() => { /* Keep card IDs available when catalog loading fails. */ });
    return () => { active = false; };
  }, []);

  useEffect(() => gameConnection.onState(setRoom), []);

  useEffect(() => {
    if (!playing || !gameId) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const timer = window.setTimeout(() => setPlacedGame(gameId), reduced ? 0 : tournamentTransferDuration + 80);
    return () => window.clearTimeout(timer);
  }, [playing, gameId]);

  useEffect(() => {
    if (!needsPreparation) return;
    let active = true;
    void tournamentAction(id, { action: "prepare", matchId }).then(response => {
      if (active) setTournament(current => current && current.revision > response.tournament.revision ? current : response.tournament);
    }).catch(error => { if (active) setActionError(error.message); });
    return () => { active = false; };
  }, [id, matchId, needsPreparation, retry]);

  useEffect(() => {
    if (!connecting || !code || !gameId || joined) return;
    if (room.code && room.tournament?.matchId !== matchId) return;
    let active = true;
    let cancelConnection: (() => void) | undefined;
    const showError = (message: string) => { if (active) setConnectionProblem({ gameId, message }); };
    const offError = gameConnection.onError(showError);
    const timer = window.setTimeout(() => {
      showError("The game table is taking longer than expected.");
      cancelConnection?.();
    }, 12000);
    void tournamentCredentials().then(credentials => {
      if (!active) return;
      if (!credentials.accessToken && !credentials.guestToken) throw new Error("Open this game from the browser you used to register.");
      const current = gameConnection.getCurrentState();
      if (current.code && current.code !== code) gameConnection.leave();
      gameConnection.connect();
      cancelConnection = gameConnection.runWhenConnected(() => gameConnection.joinTournament(id, matchId, gameId, credentials));
    }).catch(error => showError(error.message));
    return () => { active = false; window.clearTimeout(timer); cancelConnection?.(); offError(); };
  }, [id, matchId, gameId, code, connecting, joined, room.code, room.tournament?.matchId, retry]);

  async function run(action: TournamentAction) {
    if (pendingAction.current) return;
    pendingAction.current = true;
    setBusy(true);
    setActionError("");
    try {
      const response = await tournamentAction(id, action);
      setTournament(current => current && current.revision > response.tournament.revision ? current : response.tournament);
    } catch (error) {
      setActionError(error instanceof Error ? error.message : "Could not update the match.");
    } finally {
      pendingAction.current = false;
      setBusy(false);
    }
  }

  const error = actionError || loadError;
  const blocker = connecting && room.code && !joined && room.tournament?.matchId !== matchId;
  const connection = blocker ? <div className={styles.actions}>
    <p className={styles.muted}>You are still connected to another room.</p>
    <button className={styles.button} onClick={() => gameConnection.leave()}>Leave it and join this game</button>
  </div> : connecting && !room.started && <div className={styles.actions}>
    {connectionError && !joined ? <>
      <p className={styles.error} role="alert">{connectionError}</p>
      <button className={styles.button} onClick={() => { setConnectionProblem(undefined); setRetry(value => value + 1); }}>Retry connection</button>
    </> : <p className={styles.notice} role="status">{joined ? "Waiting for your opponent to join the table…" : "Connecting to the game table…"}</p>}
  </div>;

  if (!tournament || !match) return <main className={`${styles.page} ${styles.tablePage}`}>
    <Link className={styles.back} to={back}><ArchiveIcon name="return" size={16} /> Tournament</Link>
    {error ? <p className={styles.error} role="alert">{error}</p> : <p role="status">{tournament ? "This pairing is no longer available." : "Loading match…"}</p>}
  </main>;

  const panel = <TournamentMatchPanel key={match.id} match={match} tournament={tournament} busy={busy}
    live={live} connection={connection} run={run} />;
  if (live && gameId) return <>
    <OnlineGamePage key={gameId} tournamentBack={back} tournamentTitle={tournament.name} tournamentRound={match.round}
      onTournamentResult={() => setReporting(gameId)} />
    {reporting === gameId && <ModalDialog title="Tournament result" ariaId="tournament-result" className={styles.resultDialog} onClose={() => setReporting(undefined)}
      secondary={{ label: "Back to table", onClick: () => setReporting(undefined) }}>
      {error && <p className={styles.error} role="alert">{error}</p>}
      {panel}
    </ModalDialog>}
  </>;

  if (match.seat && (preparing || connecting)) return <TournamentSetupBoard tournament={tournament} match={match} seat={match.seat}
    cards={catalog} busy={busy} back={back} run={run} statusNotice={<>
      {error && <p className={styles.error} role="alert">{error}</p>}
      {tournament.syncError && <p className={styles.error} role="status">{tournament.syncError}</p>}
      {needsPreparation && actionError && <button className={styles.button} onClick={() => {
        setActionError("");
        setRetry(value => value + 1);
      }}>Retry preparation</button>}
      {connection}
    </>} />;

  return <main className={`${styles.page} ${styles.tablePage}`}>
    <Link className={styles.back} to={back}><ArchiveIcon name="return" size={16} /> {tournament.name}</Link>
    {error && <p className={styles.error} role="alert">{error}</p>}
    {tournament.syncError && <p className={styles.error} role="status">{tournament.syncError}</p>}
    {panel}
  </main>;
}
