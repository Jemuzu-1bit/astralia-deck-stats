import { getCardIdentity } from "../data/cardDataReader.ts";
import type { Deck } from "../types/Deck.ts";
import { CARDS_PER_DECK, COPIES_PER_CARD, FACTIONS, PERSONA_LIMIT } from "./deckBuilder.ts";

type CardEntry = { faction: string; section: string; cost?: number };
type CardLookup = (id: string) => CardEntry | undefined;
type CompetitiveDeck = Pick<Deck, "faction" | "protagonist" | "persona" | "deck">;

export function checkTournamentDeck(input: CompetitiveDeck, cardLookup: CardLookup) {
  const card = (id: string | null | undefined, section: string) => {
    if (typeof id !== "string" || id.length > 100) return undefined;
    const match = cardLookup(id.toLowerCase());
    return match?.faction.toLowerCase() === input.faction && match.section.toLowerCase() === section ? match : undefined;
  };
  if (!FACTIONS.some(faction => input?.faction === faction)) return { issue: "Choose a valid Chronicle." };
  const protagonist = card(input.protagonist, "protagonist");
  if (!protagonist) return { issue: "Choose one Protagonist from this Chronicle." };
  if (!Array.isArray(input.persona) || input.persona.length !== PERSONA_LIMIT) return { issue: "Select exactly five Persona cards." };
  if (input.persona.some(id => !card(id, "persona"))) return { issue: "Each Persona card must match the deck’s Chronicle." };
  if (new Set(input.persona.map(getCardIdentity)).size !== PERSONA_LIMIT) return { issue: "Each Persona card can appear only once." };
  const costs = input.persona.map(id => card(id, "persona")?.cost);
  if (!Number.isInteger(protagonist.cost) || costs.some(cost => !Number.isInteger(cost))) return { issue: "The Protagonist and Persona cards must have printed costs." };
  if (!Array.isArray(input.deck) || input.deck.length > CARDS_PER_DECK) return { issue: "Select exactly 45 Main Deck cards." };
  const copies = new Map<string, number>();
  let total = 0;
  for (const entry of input.deck) {
    if (!card(entry?.id, "deck")) return { issue: "Each Main Deck card must match the deck’s Chronicle." };
    if (!Number.isInteger(entry.qty) || entry.qty < 1 || entry.qty > COPIES_PER_CARD) return { issue: "Main Deck cards must have between one and four copies." };
    const identity = getCardIdentity(entry.id);
    const count = (copies.get(identity) || 0) + entry.qty;
    if (count > COPIES_PER_CARD) return { issue: "Each Main Deck card can have at most four copies across printings." };
    copies.set(identity, count);
    total += entry.qty;
  }
  if (total !== CARDS_PER_DECK) return { issue: "Select exactly 45 Main Deck cards." };
  return { issue: null, initiative: protagonist.cost!, personaCost: costs.reduce<number>((sum, cost) => sum + cost!, 0) };
}

export function tournamentCardData(card: { mainDeck: string; faction: string; cost: string }) {
  const cost = typeof card.cost === "string" && /^\d+$/.test(card.cost.trim()) && Number(card.cost) <= 999 ? Number(card.cost) : undefined;
  return { section: card.mainDeck, faction: card.faction, cost };
}
