import type { Deck } from "../client/src/types/Deck";
import type { LobbyState } from "../client/src/services/gameConnection";

export type SoloDeck = Pick<Deck, "id" | "name" | "faction" | "protagonist" | "persona" | "deck">;

export function createSoloRoom(decks: [SoloDeck, SoloDeck], fragmentImageId: string | null): {
  getState(): LobbyState;
  flipBoard(): LobbyState;
  send(event: string, payload: unknown, seat?: "host" | "guest"): { state: LobbyState; error?: string };
};
