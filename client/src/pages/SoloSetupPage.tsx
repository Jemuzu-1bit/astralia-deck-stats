import { useEffect, useState } from "react";
import { Link, useNavigate, useOutletContext } from "react-router-dom";
import type { SoloDeck } from "../../../server/soloRoom.js";
import ArchiveIcon from "../components/ArchiveIcon";
import { getChronicle } from "../data/chronicles";
import type { AuthSession } from "../hooks/useAuthSession";
import { listCloudDecks } from "../services/cloudDeckService";
import { listDecks } from "../services/deckService";
import type { Deck } from "../types/Deck";
import styles from "./LobbyPage.module.scss";

function tableDeck({ id, name, faction, protagonist, persona, deck }: Deck): SoloDeck {
  return { id, name, faction, protagonist, persona, deck };
}

export default function SoloSetupPage() {
  const navigate = useNavigate();
  const { user, authReady } = useOutletContext<AuthSession>();
  const userId = user?.id;
  const [localDecks] = useState(listDecks);
  const [cloud, setCloud] = useState<{ userId: string; decks: Deck[]; error?: string }>();
  const [first, setFirst] = useState("");
  const [second, setSecond] = useState("");

  useEffect(() => {
    if (!userId) return;
    let active = true;
    void listCloudDecks().then(decks => {
      if (active) setCloud({ userId, decks });
    }).catch(() => {
      if (active) setCloud({ userId, decks: [], error: "Could not load account decks. You can still use decks saved on this device." });
    });
    return () => { active = false; };
  }, [userId]);

  const accountDecks = cloud && cloud.userId === userId ? cloud : undefined;
  const groups = [
    { source: "device", label: "On this device", decks: localDecks },
    { source: "account", label: "In your account", decks: accountDecks?.decks ?? [] },
  ].map(group => ({
    ...group,
    entries: group.decks.filter(deck => deck.protagonist && deck.deck.some(card => card.qty > 0))
      .map(deck => ({ key: `${group.source}:${deck.id}`, deck })),
  }));
  const entries = groups.flatMap(group => group.entries);
  const firstDeck = entries.find(entry => entry.key === first)?.deck;
  const secondDeck = entries.find(entry => entry.key === second)?.deck;
  const loading = !authReady || Boolean(userId && !accountDecks);

  return <main className={styles.root}>
    <header className={styles.header}>
      <div>
        <h1>Solo play</h1>
        <p>Choose two saved decks and play both sides from the same view. Flip the board whenever you want a different perspective.</p>
      </div>
    </header>
    {accountDecks?.error && <p className={styles.error} role="alert">{accountDecks.error}</p>}
    <form onSubmit={event => {
      event.preventDefault();
      if (firstDeck && secondDeck) {
        navigate("/solo/game", { state: { decks: [tableDeck(firstDeck), tableDeck(secondDeck)] } });
      }
    }}>
      <div className={styles.players}>
        {([{ label: "Player 1 deck", value: first, onChange: setFirst }, { label: "Player 2 deck", value: second, onChange: setSecond }]).map(({ label, value, onChange }) =>
          <label className={`${styles.player} ${styles.soloPlayer}`} key={label}>
            <span className={styles.deckLabel}>{label}</span>
            <select required disabled={entries.length === 0} value={value} onChange={event => onChange(event.target.value)}>
              <option value="" disabled>{loading && !entries.length ? "Loading decks…" : "Choose a deck"}</option>
              {groups.filter(group => group.entries.length > 0).map(group => <optgroup key={group.source} label={group.label}>
                {group.entries.map(({ key, deck }) => <option value={key} key={key}>{deck.name} · {getChronicle(deck.faction)?.name ?? deck.faction}</option>)}
              </optgroup>)}
            </select>
          </label>
        )}
      </div>
      <div className={styles.footer}>
        {entries.length === 0 && !loading
          ? <p className={styles.returnLink}>Save a deck with a Protagonist and Main Deck cards in <Link to="/my-decks">My decks</Link> to get started.</p>
          : <p>Choose the same deck twice to play a mirror match.</p>}
        <button className={styles.start} disabled={!firstDeck || !secondDeck}>
          <ArchiveIcon name="play" size={16} /> Start solo match
        </button>
      </div>
    </form>
  </main>;
}
