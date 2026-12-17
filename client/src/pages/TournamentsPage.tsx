import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link, useNavigate, useOutletContext, useSearchParams } from "react-router-dom";
import ArchiveIcon from "../components/ArchiveIcon";
import ModalDialog from "../components/ModalDialog";
import { CHRONICLES } from "../data/chronicles";
import type { AuthSession } from "../hooks/useAuthSession";
import {
  challongeStatus, connectChallonge, createTournament, finishChallonge, formatLabel, phaseLabel, tournamentList,
  type TournamentFormat, type TournamentMode, type TournamentSummary, type TournamentVisibility,
} from "../services/tournamentService";
import styles from "./TournamentsPage.module.scss";

const pageSize = 30;
const modes: { value: TournamentMode; label: string; description: string }[] = [
  { value: "independent", label: "On Astralia", description: "Run the bracket and matches here." },
  { value: "challonge", label: "Create on Challonge", description: "Host the bracket on Challonge and play here." },
  { value: "import", label: "Import from Challonge", description: "Link a bracket you already organize." },
];

export default function TournamentsPage() {
  const { user, authReady } = useOutletContext<AuthSession>();
  const userId = user?.id;
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const [items, setItems] = useState<TournamentSummary[]>([]);
  const [page, setPage] = useState(0);
  const [tab, setTab] = useState<"active" | "archive">("active");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [refresh, setRefresh] = useState(0);
  const [creating, setCreating] = useState(params.get("create") === "1");
  const [mode, setMode] = useState<TournamentMode>("independent");
  const [format, setFormat] = useState<TournamentFormat>("swiss");
  const [connected, setConnected] = useState<boolean>();
  const [working, setWorking] = useState(false);
  const [formError, setFormError] = useState("");
  const oauthInProgress = useRef("");
  const draftId = useRef("");
  const code = params.get("code");
  const oauthState = params.get("state");

  useEffect(() => {
    if (!authReady) return;
    let active = true;
    setLoading(true);
    setError("");
    void tournamentList(page * pageSize, tab === "archive").then(data => {
      if (active) setItems(data);
    }).catch(error => { if (active) setError(error.message); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [authReady, userId, page, refresh, tab]);

  useEffect(() => {
    if (!userId || !code || !oauthState || oauthInProgress.current === code) return;
    oauthInProgress.current = code;
    setWorking(true);
    setCreating(true);
    setMode(sessionStorage.getItem("astralia.challonge.mode") === "import" ? "import" : "challonge");
    void finishChallonge(code, oauthState).then(() => setConnected(true))
      .catch(error => setFormError(error.message)).finally(() => {
        setWorking(false);
        setParams({}, { replace: true });
        sessionStorage.removeItem("astralia.challonge.mode");
      });
  }, [userId, code, oauthState, setParams]);

  useEffect(() => {
    if (!creating || !userId || mode === "independent" || code || connected !== undefined) return;
    let active = true;
    void challongeStatus().then(result => { if (active) setConnected(result.connected); })
      .catch(error => { if (active) setFormError(error.message); });
    return () => { active = false; };
  }, [creating, userId, mode, code, connected]);

  async function connect() {
    setWorking(true);
    setFormError("");
    try {
      sessionStorage.setItem("astralia.challonge.mode", mode);
      const { url } = await connectChallonge();
      window.location.assign(url);
    } catch (error) {
      setFormError(error instanceof Error ? error.message : "Could not connect Challonge.");
      setWorking(false);
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const rounds = form.get("rounds");
    setWorking(true);
    setFormError("");
    if (!draftId.current) draftId.current = crypto.randomUUID();
    try {
      const tournament = await createTournament({
        id: draftId.current, mode, name: String(form.get("name") ?? ""), description: String(form.get("description") ?? ""),
        format, rounds: rounds ? Number(rounds) : null,
        visibility: (form.get("visibility") || "private") as TournamentVisibility, reference: String(form.get("reference") ?? ""),
      });
      navigate(`/tournaments/${tournament.id}`);
    } catch (error) {
      setFormError(error instanceof Error ? error.message : "Could not create the tournament.");
    } finally { setWorking(false); }
  }

  const visible = items.filter(item => tab === "archive" ? item.phase === "complete" : item.phase !== "complete");
  const ready = mode === "independent" || connected;
  return <div className={styles.page}>
    <header className={styles.hero}>
      <img className={styles.heroArt} src={CHRONICLES.red.image} alt="" />
      <div>
        <h1>Tournaments</h1>
        <p>Register three Chronicles, ban one deck and win with the other two.</p>
        {user ? <button className={styles.primary} onClick={() => { draftId.current = ""; setFormError(""); setCreating(true); }}><ArchiveIcon name="plus" size={16} /> Create tournament</button>
          : authReady && <p className={styles.muted}>Sign in with Discord to host a tournament.</p>}
      </div>
    </header>
    <div className={styles.toolbar}>
      <nav className={styles.tabs} aria-label="Tournament lists">
        <button aria-pressed={tab === "active"} onClick={() => { setTab("active"); setPage(0); }}>Active tournaments</button>
        <button aria-pressed={tab === "archive"} onClick={() => { setTab("archive"); setPage(0); }}>Archive</button>
      </nav>
      <button className={styles.button} onClick={() => setRefresh(value => value + 1)} disabled={loading}><ArchiveIcon name="refresh" size={16} /> Refresh</button>
    </div>
    {error && <p className={styles.error} role="alert">{error}</p>}
    {loading && <p role="status">Loading tournaments…</p>}
    {!loading && !error && !visible.length && <div className={styles.empty}>
      <ArchiveIcon name="trophy" size={32} />
      <h2>{tab === "archive" ? "No completed tournaments on this page" : "No active tournaments on this page"}</h2>
    </div>}
    <div className={styles.eventGrid}>
      {visible.map(item => <Link className={styles.eventCard} to={`/tournaments/${item.id}`} key={item.id}>
        <div className={styles.eventTop}><ArchiveIcon name="trophy" size={22} /><span data-phase={item.phase} className={styles.phase}>{phaseLabel(item.phase)}</span></div>
        <h2>{item.name}</h2>
        <div className={styles.eventMeta}>{formatLabel(item.format)} <span>·</span> {item.external_id ? "Challonge" : "Astralia"}
          {item.visibility === "private" && <ArchiveIcon name="lock" size={14} />}
          <ArchiveIcon name="arrow" size={18} />
        </div>
      </Link>)}
    </div>
    {(page > 0 || items.length === pageSize) && <div className={styles.actions}>
      <button className={styles.button} disabled={page === 0 || loading} onClick={() => setPage(current => current - 1)}>Previous</button>
      <button className={styles.button} disabled={items.length < pageSize || loading} onClick={() => setPage(current => current + 1)}>Next</button>
    </div>}
    {creating && user && <ModalDialog title="Create tournament" ariaId="tournament-create-title" className={styles.dialog} onClose={() => { if (!working) setCreating(false); }}>
      <form className={styles.form} onSubmit={submit}>
        <fieldset className={styles.modeChoices} disabled={working}><legend>Where is the bracket hosted?</legend>
          {modes.map(choice => <label key={choice.value}><input type="radio" name="mode" checked={mode === choice.value}
            onChange={() => { setMode(choice.value); setFormError(""); }} /><span><strong>{choice.label}</strong><small>{choice.description}</small></span></label>)}
        </fieldset>
        {mode !== "independent" && !ready && !working && <button className={styles.button} type="button" onClick={() => void connect()}>Connect Challonge account</button>}
        {mode === "import" ? <label>Challonge URL, slug or tournament ID<input name="reference" required maxLength={240} placeholder="challonge.com/…" /></label> :
          <>
            <label>Tournament name<input name="name" required maxLength={100} /></label>
            <label>Description<textarea name="description" rows={2} maxLength={3000} /></label>
            <div className={styles.formGrid}>
              <label>Format<select value={format} onChange={event => setFormat(event.target.value as TournamentFormat)}><option value="swiss">Swiss</option><option value="single elimination">Single elimination</option></select></label>
              {format === "swiss" && mode === "independent" && <label>Swiss rounds<input name="rounds" type="number" min={1} max={15} placeholder="Automatic" /></label>}
              <label>Visibility<select name="visibility" defaultValue="public"><option value="public">Public</option><option value="private">Private</option></select></label>
            </div>
            {format === "swiss" && mode === "challonge" && <p className={styles.muted}>Set the number of rounds on Challonge before starting.</p>}
          </>}
        {formError && <p className={styles.error} role="alert">{formError}</p>}
        <div className={styles.actions}>
          <button type="button" className={styles.button} disabled={working} onClick={() => setCreating(false)}>Cancel</button>
          <button className={styles.primary} disabled={working || !ready}>{working ? "Working…" : mode === "import" ? "Import tournament" : "Create tournament"}</button>
        </div>
      </form>
    </ModalDialog>}
  </div>;
}
