import type { Card } from "../types/Card";
import type { Deck } from "../types/Deck";

type CardEntry = { faction: string; section: string; cost?: number };
type CompetitiveDeck = Pick<Deck, "faction" | "protagonist" | "persona" | "deck">;

export const FACTIONS: readonly ["green", "red", "blue", "pink", "purple"];
export const CARDS_PER_DECK: 45;
export const PERSONA_LIMIT: 5;
export const COPIES_PER_CARD: 4;

export function checkTournamentDeck(input: CompetitiveDeck, cardLookup: (id: string) => CardEntry | undefined):
  { issue: string } | { issue: null; initiative: number; personaCost: number };
export function tournamentCardData(card: Pick<Card, "mainDeck" | "faction" | "cost">): CardEntry;
