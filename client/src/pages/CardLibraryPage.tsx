import { useEffect, useMemo, useState, type CSSProperties } from "react";
import { Link } from "react-router-dom";
import type { Card } from "../types/Card";
import { getAllCards } from "../services/cardDataService";
import { useCardFilters } from "../hooks/useCardFilters";
import { FACTIONS, SECTION_LABELS, getCardDeckSection } from "../domain/deckBuilder";
import { CHRONICLES } from "../data/chronicles";
import CardBrowser from "../components/CardBrowser";
import CardDetailsModal from "../components/CardDetailsModal";
import styles from "./CardLibraryPage.module.scss";

const deckSections = ["protagonist", "persona", "deck"] as const;
type LibraryDeckSection = typeof deckSections[number];

export default function CardLibraryPage() {
  const [cards, setCards] = useState<Card[]>([]);
  const [faction, setFaction] = useState("");
  const [deckSection, setDeckSection] = useState<LibraryDeckSection | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [detail, setDetail] = useState<Card | null>(null);
  const filters = useCardFilters();
  const options = useMemo(() => cards.filter(card =>
    (!faction || card.faction.toLowerCase() === faction) &&
    (!deckSection || getCardDeckSection(card) === deckSection)
  ), [cards, faction, deckSection]);
  useEffect(() => {
    let active = true;
    void getAllCards({ includePrintings: true }).then(cards => { if (active) setCards(cards); }).catch(() => { if (active) setError("Could not load the card library. Please reload to try again."); }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);
  return <div className={styles.page}>
    <header className={styles.header}><div><span>EXPLORE ASTRALIA</span><h1>Card library</h1><p>Find the next piece of your strategy.</p></div><Link to="/my-decks?new=1">+ Build a deck</Link></header>
    <div className={styles.filterGroup} role="group" aria-label="Filter by chronicle">
      <button aria-pressed={!faction} onClick={() => setFaction("")}>All chronicles</button>
      {FACTIONS.map(value => {
        const chronicle = CHRONICLES[value];
        return <button
          key={value}
          aria-pressed={faction === value}
          onClick={() => setFaction(value)}
          style={{ "--faction-accent": chronicle.color } as CSSProperties}
        >
          <span className={styles.factionDot} aria-hidden="true" />
          {chronicle.name}
        </button>;
      })}
    </div>
    <div className={styles.filterGroup} role="group" aria-label="Filter by deck section">
      <button type="button" aria-pressed={deckSection === null} onClick={() => setDeckSection(null)}>
        All deck sections
      </button>
      {deckSections.map(section => (
        <button type="button" key={section} aria-pressed={deckSection === section} onClick={() => setDeckSection(section)}>
          {SECTION_LABELS[section]}
        </button>
      ))}
    </div>
    <CardBrowser options={options} filters={filters} loading={loading} error={error} onOpenCard={setDetail} autoLoadMore />
    {detail && <CardDetailsModal card={detail} onClose={() => setDetail(null)} />}
  </div>;
}
