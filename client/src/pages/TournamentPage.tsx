import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link, useOutletContext, useParams, useSearchParams } from "react-router-dom";
import ArchiveIcon from "../components/ArchiveIcon";
import ChronicleLabel from "../components/ChronicleLabel";
import DeckCreationModal from "../components/DeckCreationModal";
import ModalDialog from "../components/ModalDialog";
import { CHRONICLES } from "../data/chronicles";
import { checkTournamentDeck, tournamentCardData } from "../domain/tournamentDeck.js";
import type { AuthSession } from "../hooks/useAuthSession";
import { getAllCards } from "../services/cardDataService";
import { createCloudDeck, listCloudDecks } from "../services/cloudDeckService";
import { listDecks, saveLocalDeck } from "../services/deckService";
import { savedPlayerName, savePlayerName } from "../services/playerNamePreference";
import { supabase } from "../services/supabaseClient";
import { exportTournament } from "../services/tournamentExport";
import {
  formatLabel, getTournament, isFullTournamentDeck, matchStatus, phaseLabel, resultLabel, tournamentAction,
  type FullTournamentDeck, type Tournament, type TournamentAction,
} from "../services/tournamentService";
import type { Deck } from "../types/Deck";
import type { Card } from "../types/Card";
import TournamentMatchPanel from "./TournamentMatchPanel";
import styles from "./TournamentsPage.module.scss";

type Tab = "players" | "matches" | "standings";
const tabs: { value: Tab; label: string }[] = [
  { value: "matches", label: "Matches" }, { value: "players", label: "Players & decks" }, { value: "standings", label: "Standings" },
];

export default function TournamentPage() {
  const { id = "" } = useParams();
  const auth = useOutletContext<AuthSession>();
  return <TournamentDetail key={`${id}:${auth.user?.id || "guest"}`} id={id} auth={auth} />;
}

function TournamentDetail({ id, auth: { user, authReady } }: { id: string; auth: AuthSession }) {
  const [params, setParams] = useSearchParams();
  const invite = params.get("invite") ?? undefined;
  const returnToRegistration = params.get("register") === "1";
  const selectedMatch = params.get("match");
  const [tab, setTab] = useState<Tab>(selectedMatch ? "matches" : "players");
  const [tournament, setTournament] = useState<Tournament>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [loading, setLoading] = useState(true);
  const [refresh, setRefresh] = useState(0);
  const [catalog, setCatalog] = useState<Map<string, string>>(new Map());
  const [joining, setJoining] = useState(false);
  const [editing, setEditing] = useState<FullTournamentDeck | null>(null);
  const [viewing, setViewing] = useState<FullTournamentDeck | null>(null);
  const [shareLink, setShareLink] = useState("");
  const [startConfirm, setStartConfirm] = useState(false);
  const busyRef = useRef(false);
  const lastExternalRefresh = useRef(0);
  const selectedMatchReady = Boolean(selectedMatch && tournament?.matches.some(match => match.id === selectedMatch && !match.superseded));

  useEffect(() => {
    if (tab === "matches" && selectedMatchReady) document.getElementById("tournament-match")?.scrollIntoView({ block: "start" });
  }, [selectedMatch, selectedMatchReady, tab]);

  useEffect(() => {
    let active = true;
    void getAllCards({ includePrintings: true }).then(cards => {
      if (active) setCatalog(new Map(cards.map(card => [card.id.toLowerCase(), card.name])));
    }).catch(() => { /* IDs keep deck lists legible during a catalog outage. */ });
    return () => { active = false; };
  }, []);

  const activeUser = Boolean(user || tournament?.viewerId);
  useEffect(() => {
    if (!authReady) return;
    let active = true;
    let pending = false;
    const load = async () => {
      if (pending || busyRef.current || document.visibilityState === "hidden") return;
      pending = true;
      const externalRefresh = activeUser && Date.now() >= lastExternalRefresh.current + 120000;
      if (externalRefresh) lastExternalRefresh.current = Date.now();
      try {
        const detail = await getTournament(id, invite, externalRefresh);
        if (active) setTournament(current => current && current.revision > detail.revision ? current : detail);
      } catch (error) {
        if (active) setError(error instanceof Error ? error.message : "Could not load the tournament.");
      } finally {
        pending = false;
        if (active) setLoading(false);
      }
    };
    void load();
    const interval = window.setInterval(() => void load(), activeUser ? 3500 : 15000);
    return () => { active = false; window.clearInterval(interval); };
  }, [authReady, activeUser, id, invite, refresh]);

  async function act(input: TournamentAction) {
    if (busyRef.current) throw new Error("Wait for the current operation to finish.");
    busyRef.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const response = await tournamentAction(id, input, invite);
      setTournament(current => current && current.revision > response.tournament.revision ? current : response.tournament);
      if (response.invite) setShareLink(`${window.location.origin}/tournaments/${id}?invite=${response.invite}`);
      return response.tournament;
    } finally { busyRef.current = false; setBusy(false); }
  }
  function run(input: TournamentAction) {
    void act(input).catch(error => setError(error.message));
  }
  async function registerWithDiscord() {
    if (!supabase) return;
    setBusy(true);
    setError("");
    try {
      const callback = new URL(window.location.href);
      callback.searchParams.set("register", "1");
      callback.hash = "";
      const { error } = await supabase.auth.signInWithOAuth({ provider: "discord", options: { redirectTo: callback.href } });
      if (error) throw error;
    } catch (error) {
      setError(error instanceof Error ? error.message : "Could not connect to Discord.");
      setBusy(false);
    }
  }
  function closeRegistration() {
    setJoining(false);
    if (returnToRegistration) setParams(current => {
      const next = new URLSearchParams(current);
      next.delete("register");
      return next;
    }, { replace: true });
  }
  async function copyDeck(deck: FullTournamentDeck) {
    setBusy(true);
    setError("");
    try {
      const input = {
        name: deck.name, description: deck.description, faction: deck.faction, protagonist: deck.protagonist, persona: deck.persona, deck: deck.deck,
      };
      const copy = user ? await createCloudDeck(input) : await saveLocalDeck(input);
      setNotice(`“${copy.name}” was copied to My decks.`);
    } catch (error) { setError(error instanceof Error ? error.message : "Could not copy this deck."); }
    finally { setBusy(false); }
  }
  function download(format: "json" | "xlsx") {
    if (!tournament) return;
    void exportTournament(tournament, format).catch(error => setError(error.message));
  }
  function openMatch(match: string) {
    setTab("matches");
    setParams(previous => {
      const next = new URLSearchParams(previous);
      if (match) next.set("match", match); else next.delete("match");
      return next;
    });
  }

  if (!tournament) return <div className={styles.page}>
    <Link className={styles.back} to="/tournaments"><ArchiveIcon name="return" size={16} /> Tournaments</Link>
    {loading && <p role="status">Loading tournament…</p>}
    {error && <p className={styles.error} role="alert">{error}</p>}
    {!loading && <button className={styles.button} onClick={() => { setError(""); setLoading(true); setRefresh(value => value + 1); }}>Retry</button>}
  </div>;

  const players = new Map(tournament.players.map(player => [player.id, player]));
  const name = (playerId: string | null) => playerId ? players.get(playerId)?.name ?? "Player" : "Bye";
  const activeMatches = tournament.matches.filter(match => !match.superseded);
  const selected = activeMatches.find(match => match.id === selectedMatch);
  const yourOpenMatch = activeMatches.find(match => match.seat && !match.result);
  const roundNumbers = [...new Set(activeMatches.map(match => match.round))].sort((a, b) => b - a);
  const activePlayers = tournament.players.filter(player => player.active);
  const challongeEntries = tournament.canClaimChallongeEntry && !tournament.invitation
    ? activePlayers.filter(player => !player.claimed) : [];
  const cardName = (cardId: string | null | undefined) => cardId ? catalog.get(cardId.toLowerCase()) ?? cardId : "";
  const registration = tournament.phase === "registration";
  const hasOpenMatches = activeMatches.some(match => !match.result);
  const nextLabel = registration ? "Start tournament" : tournament.format === "swiss"
    ? roundNumbers[0] >= tournament.rounds ? "Finish tournament" : "Generate next round"
    : activeMatches.filter(match => match.round === roundNumbers[0]).length === 1 ? "Finish tournament" : "Generate next round";

  return <div className={styles.page}>
    <Link className={styles.back} to="/tournaments"><ArchiveIcon name="return" size={16} /> Tournaments</Link>
    <header className={`${styles.hero} ${styles.detailHero}`}>
      <img className={styles.heroArt} src={CHRONICLES.purple.image} alt="" />
      <div>
        <div className={styles.meta}><span className={styles.phase} data-phase={tournament.phase}>{phaseLabel(tournament.phase)}</span><span>{formatLabel(tournament.format)}</span>
          <span><ArchiveIcon name={tournament.visibility === "private" ? "lock" : "eye"} size={14} /> {tournament.visibility === "private" ? "Private" : "Public"}</span></div>
        <h1>{tournament.name}</h1>
        {tournament.description && <p>{tournament.description}</p>}
        <div className={styles.heroActions}>
          {tournament.canJoin && <button className={styles.primary} onClick={() => setJoining(true)} disabled={busy}><ArchiveIcon name="plus" size={16} /> {user ? tournament.invitation || !tournament.canRegisterNew ? "Claim your place" : "Register decks" : "Join as guest"}</button>}
          {tournament.canJoin && !user && supabase && <button className={styles.button} onClick={() => void registerWithDiscord()} disabled={busy}>Continue with Discord</button>}
          {yourOpenMatch && <button className={styles.primary} onClick={() => openMatch(yourOpenMatch.id)}><ArchiveIcon name="play" size={16} /> Your match</button>}
          {tournament.externalUrl && <a className={styles.button} href={tournament.externalUrl} target="_blank" rel="noreferrer">Open Challonge <ArchiveIcon name="arrow" size={16} /></a>}
        </div>
      </div>
    </header>
    <div className={styles.stats}>
      <div><small>Players</small><strong>{activePlayers.length}</strong></div>
      <div><small>{tournament.automaticRounds ? "Estimated rounds" : "Rounds"}</small>
        <strong>{registration && tournament.automaticRounds ? tournament.rounds || "—" : `${roundNumbers.length}${tournament.rounds ? ` / ${tournament.rounds}` : ""}`}</strong></div>
      <div><small>Matches complete</small><strong>{activeMatches.filter(match => match.result).length} / {activeMatches.length}</strong></div>
      {tournament.externalUrl && <div><small>Challonge sync</small><strong className={styles.syncStatus}>{tournament.syncing ? "Syncing…" : tournament.syncError ? "Needs attention" : tournament.syncedAt ? new Date(tournament.syncedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "Waiting"}</strong></div>}
    </div>
    {error && <p className={styles.error} role="alert">{error}</p>}
    {tournament.syncError && <p className={styles.error} role="status">{tournament.syncError}</p>}
    {notice && <p className={styles.notice} role="status">{notice}</p>}
    {tournament.organizer && <details className={styles.tools}>
      <summary><ArchiveIcon name="settings" size={16} /> Organizer controls</summary>
      <div className={styles.actions}>
        {!tournament.externalUrl && <>
          <label className={styles.inlineLabel}>Visibility <select value={tournament.visibility} disabled={busy}
            onChange={event => run({ action: "visibility", visibility: event.target.value as "public" | "private" })}>
            <option value="public">Public</option><option value="private">Private</option></select></label>
          {tournament.phase !== "complete" && <button className={styles.primary} disabled={busy || hasOpenMatches || (registration && activePlayers.length < 2)}
            onClick={() => registration ? setStartConfirm(true) : run({ action: "advance" })}>{nextLabel}</button>}
        </>}
        {tournament.externalUrl && <button className={styles.button} disabled={busy || tournament.syncing} onClick={() => run({ action: "sync" })}><ArchiveIcon name="refresh" size={16} /> Sync Challonge</button>}
        {registration && <button className={styles.button} disabled={busy} onClick={() => run({ action: "invite" })}>Create registration link</button>}
        <button className={styles.button} onClick={() => download("json")}><ArchiveIcon name="download" size={16} /> JSON</button>
        <button className={styles.button} onClick={() => download("xlsx")}><ArchiveIcon name="download" size={16} /> Excel</button>
      </div>
      {registration && !tournament.externalUrl && tournament.format === "swiss" && <form className={styles.resultForm}
        key={tournament.automaticRounds ? "automatic" : tournament.rounds} onSubmit={event => {
          event.preventDefault();
          const value = new FormData(event.currentTarget).get("rounds");
          run({ action: "set-rounds", rounds: value ? Number(value) : null });
        }}>
        <label>Swiss rounds<input name="rounds" type="number" min={1} max={15} placeholder="Automatic"
          defaultValue={tournament.automaticRounds ? "" : tournament.rounds} disabled={busy} /></label>
        <button className={styles.button} disabled={busy}>Save rounds</button>
        {!tournament.automaticRounds && <button type="button" className={styles.button} disabled={busy}
          onClick={() => run({ action: "set-rounds", rounds: null })}>Use automatic rounds</button>}
      </form>}
    </details>}
    <nav className={styles.tabs} aria-label="Tournament sections">
      {tabs.map(item => <button key={item.value} aria-pressed={tab === item.value} onClick={() => setTab(item.value)}>{item.label}</button>)}
    </nav>
    {tab === "players" && <section className={styles.players}>
      {!tournament.players.length && <div className={styles.empty}><ArchiveIcon name="multiplayer" size={28} /><h2>Players will appear here when they register</h2></div>}
      {tournament.players.map(player => <article key={player.id} className={styles.player}>
        <header><h2>{player.name} {player.own && <span className={styles.muted}>(you)</span>}</h2>
          {player.pendingRegistration && <span className={styles.muted}>Waiting for Challonge</span>}
          {!player.active && <span className={styles.muted}>Withdrawn on Challonge</span>}
          {player.active && !player.claimed && tournament.phase !== "complete" && tournament.organizer &&
            <button className={styles.button} disabled={busy} onClick={() => run({ action: "invite", playerId: player.id })}>Create player invite</button>}
        </header>
        {!player.decks.length ? <p className={styles.muted}>Awaiting lineup</p> : <div className={styles.deckGrid}>
          {player.decks.map(deck => <div key={deck.id} className={styles.deckTile}>
            <div className={styles.deckHeading}><ArchiveIcon name="decks" size={16} /><ChronicleLabel faction={deck.faction} /></div>
            <strong>{deck.name}</strong><small>{cardName(deck.protagonist)}</small>
            <div className={styles.actions}>
              {isFullTournamentDeck(deck) && <button className={styles.button} onClick={() => setViewing(deck)}>View cards</button>}
              {deck.published && <Link className={styles.button} to={`/public-decks?deck=${deck.id}`}>Public deck <ArchiveIcon name="arrow" size={14} /></Link>}
              {player.own && isFullTournamentDeck(deck) && <>
                {registration && <button className={styles.button} disabled={busy} onClick={() => setEditing(deck)}><ArchiveIcon name="edit" size={14} /> Edit lineup</button>}
                <button className={styles.button} disabled={busy} onClick={() => void copyDeck(deck)}>Copy to My decks</button>
                {!registration && !tournament.viewerIsGuest && <button className={styles.button} disabled={busy} onClick={() => run({ action: "publish", deckId: deck.id, published: !deck.published })}>{deck.published ? "Unpublish" : "Publish"}</button>}
              </>}
            </div>
          </div>)}
        </div>}
      </article>)}
    </section>}
    {tab === "matches" && <section className={styles.rounds}>
      {selected && <TournamentMatchPanel key={selected.id} match={selected} tournament={tournament} busy={busy} run={run}
        cardName={cardName} onClose={() => openMatch("")} />}
      {!roundNumbers.length && <div className={styles.empty}><ArchiveIcon name="trophy" size={28} /><h2>Pairings will appear when the tournament starts</h2></div>}
      {roundNumbers.map(round => <article className={styles.round} key={round}>
        <h2>Round {round}</h2>
        {activeMatches.filter(match => match.round === round).map(match => <button key={match.id} type="button" className={styles.matchRow}
          aria-expanded={selected?.id === match.id} onClick={() => openMatch(selected?.id === match.id ? "" : match.id)}>
          <span className={styles.matchPlayers}><strong>{name(match.p1)}</strong><span>vs.</span><strong>{name(match.p2)}</strong></span>
          <span className={styles.matchScore}>{match.result || match.games.length ? `${match.score.p1}–${match.score.p2}` : "—"}</span>
          <span className={styles.matchStatus}>{match.result ? resultLabel(match.result, name(match.p1), name(match.p2)) : matchStatus(match)} {match.sync === "pending" && "· Sync pending"} {match.sync === "conflict" && "· Sync conflict"}</span>
          <ArchiveIcon name="arrow" size={16} />
        </button>)}
      </article>)}
    </section>}
    {tab === "standings" && (tournament.standings.length ? <div className={styles.tableWrap}><table>
      <caption>Standings</caption><thead><tr>{["Rank", "Player", "Points", "Wins", "Draws", "Losses", "Tiebreak", "Byes"].map(label => <th scope="col" key={label}>{label}</th>)}</tr></thead>
      <tbody>{tournament.standings.map(standing => <tr key={standing.id}><td>{standing.rank}</td><th scope="row">{standing.name}</th>
        <td>{standing.points ?? "—"}</td><td>{standing.wins}</td><td>{standing.draws}</td><td>{standing.losses}</td><td>{standing.tiebreak ?? "—"}</td><td>{standing.byes}</td>
      </tr>)}</tbody>
    </table></div> : <div className={styles.empty}><h2>Standings are not available yet</h2></div>)}
    {tournament.canJoin && (joining || (user && returnToRegistration)) && <Registration
      account={Boolean(user)} invitation={tournament.invitation} challongeEntries={challongeEntries}
      canRegisterNew={tournament.canRegisterNew} locked={!registration} onClose={closeRegistration}
      onJoin={async (decks, entry) => {
        await act({ action: "join", decks, ...entry });
        if (!user && entry.name) savePlayerName(entry.name);
        closeRegistration();
        setTab("players");
      }} />}
    {editing && <DeckCreationModal initialDeck={editing} tournament onClose={() => setEditing(null)} saveDeck={async input => {
      const updated = await act({ action: "edit-deck", deckId: editing.id, version: editing.updatedAt, deck: input });
      const saved = updated.players.find(player => player.own)?.decks.find(deck => deck.id === editing.id);
      if (!saved || !isFullTournamentDeck(saved)) throw new Error("The updated deck is unavailable.");
      return saved;
    }} />}
    {viewing && <ModalDialog title={viewing.name} ariaId="tournament-deck-list" onClose={() => setViewing(null)}
      secondary={{ label: "Close", onClick: () => setViewing(null) }}>
      <div className={styles.cardList}><section><h4>Protagonist</h4><p>{cardName(viewing.protagonist)}</p></section>
        <section><h4>Persona</h4><ul>{viewing.persona.map(card => <li key={card}>{cardName(card)}</li>)}</ul></section>
        <section><h4>Main deck</h4><ul>{viewing.deck.map((card, index) => <li key={`${card.id}-${index}`}>{card.qty}× {cardName(card.id)}</li>)}</ul></section></div>
    </ModalDialog>}
    {shareLink && <ModalDialog title="Tournament invitation" ariaId="tournament-invite" onClose={() => setShareLink("")}
      secondary={{ label: "Close", onClick: () => setShareLink("") }}
      primary={{ label: "Copy link", onClick: () => { void navigator.clipboard.writeText(shareLink).then(() => { setShareLink(""); setNotice("Invitation copied."); }).catch(() => setError("Select the invitation link to copy it.")); } }}>
      <div className={styles.form}><label>Invitation link<input readOnly value={shareLink} onFocus={event => event.target.select()} /></label></div>
    </ModalDialog>}
    {startConfirm && <ModalDialog title="Start tournament?" ariaId="tournament-start" onClose={() => setStartConfirm(false)}
      secondary={{ label: "Cancel", onClick: () => setStartConfirm(false) }}
      primary={{ label: "Lock lineups and start", onClick: () => { setStartConfirm(false); setTab("matches"); run({ action: "advance" }); } }}>
      The three registered decks will be locked for the whole tournament.
      {tournament.format === "swiss" && <p>Swiss rounds: {tournament.rounds}.</p>}
    </ModalDialog>}
  </div>;
}

function Registration({ account, invitation, challongeEntries, canRegisterNew, locked, onClose, onJoin }: {
  account: boolean;
  invitation?: string;
  challongeEntries: { id: string; name: string }[];
  canRegisterNew: boolean;
  locked: boolean;
  onClose: () => void;
  onJoin: (decks: Deck[], entry: { name?: string; challongePlayerId?: string }) => Promise<void>;
}) {
  const [decks, setDecks] = useState<Deck[]>();
  const [catalog, setCatalog] = useState<Map<string, Card>>(new Map());
  const [slots, setSlots] = useState(["", "", ""]);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    let active = true;
    const savedDecks = account ? listCloudDecks() : Promise.resolve(listDecks());
    void Promise.all([savedDecks, getAllCards({ includePrintings: true })]).then(([result, cards]) => {
      if (active) { setDecks(result); setCatalog(new Map(cards.map(card => [card.id.toLowerCase(), card]))); }
    })
      .catch(error => { if (active) setError(error instanceof Error ? error.message : "Could not load My decks."); });
    return () => { active = false; };
  }, [account]);
  const eligible = (decks ?? []).filter(deck => checkTournamentDeck(deck, id => {
    const card = catalog.get(id);
    return card && tournamentCardData(card);
  }).issue === null);
  const selected = slots.map(id => eligible.find(deck => deck.id === id));
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const lineup = selected.filter((deck): deck is Deck => Boolean(deck));
    if (lineup.length !== 3) return;
    const form = new FormData(event.currentTarget);
    const name = form.get("guestName");
    const entry = form.get("challongeEntry");
    setError("");
    setSaving(true);
    try {
      await onJoin(lineup, {
        name: typeof name === "string" ? name : undefined,
        challongePlayerId: typeof entry === "string" && entry !== "new" ? entry : undefined,
      });
    }
    catch (error) { setError(error instanceof Error ? error.message : "Could not register these decks."); }
    finally { setSaving(false); }
  }
  return <ModalDialog title="Register three decks" ariaId="tournament-registration" onClose={() => { if (!saving) onClose(); }}>
    <form className={styles.form} onSubmit={submit}>
      <p>Choose three different Chronicles from <Link to="/my-decks">My decks</Link>. {locked ? "Your lineup will be locked when you register." : "Edit your tournament copies until the tournament starts."}</p>
      {!account && <p className={styles.muted}>Use this browser to return to the tournament and play your matches.</p>}
      {!account && !invitation && <label>Player name<input name="guestName" autoComplete="nickname" defaultValue={savedPlayerName()} required maxLength={60} disabled={saving} /></label>}
      {invitation && <p>Registering as <strong>{invitation}</strong>.</p>}
      {challongeEntries.length > 0 && <label>Challonge entry<select name="challongeEntry" defaultValue="" required disabled={saving}>
        <option value="" disabled>Choose your entry</option>
        {canRegisterNew && <option value="new">Add my Discord name to Challonge</option>}
        {challongeEntries.map(entry => <option value={entry.id} key={entry.id}>{entry.name}</option>)}
      </select></label>}
      {slots.map((id, index) => <label key={index}>Deck {index + 1}<select required value={id} disabled={saving || !decks}
        onChange={event => setSlots(current => current.map((slot, position) => position === index ? event.target.value : slot))}>
        <option value="">{decks ? "Choose an eligible deck" : "Loading My decks…"}</option>
        {eligible.filter(deck => !selected.some((other, position) => position !== index && other?.faction === deck.faction)).map(deck =>
          <option value={deck.id} key={deck.id}>{deck.name} · {CHRONICLES[deck.faction]?.name ?? deck.faction}</option>)}
      </select></label>)}
      {decks && new Set(eligible.map(deck => deck.faction)).size < 3 && <p className={styles.muted}>Save complete decks in at least three Chronicles to enter.</p>}
      {error && <p className={styles.error} role="alert">{error}</p>}
      <div className={styles.actions}><button type="button" className={styles.button} onClick={onClose} disabled={saving}>Cancel</button>
        <button className={styles.primary} disabled={saving || selected.some(deck => !deck)}>{saving ? "Registering…" : "Register lineup"}</button></div>
    </form>
  </ModalDialog>;
}
