import { loadBrowserCardStats } from "../../../server/browserCardStats.js";
import { createSoloRoom, type SoloDeck } from "../../../server/soloRoom.js";
import { readCardData } from "../data/cardDataReader";
import { savedFragmentImage } from "./fragmentAppearance";
import { GameActions } from "./gameActions";
import type { LobbyState } from "./gameConnection";

export class SoloGame extends GameActions {
  private readonly room: ReturnType<typeof createSoloRoom>;
  private readonly listeners = new Set<(state: LobbyState) => void>();
  private readonly errorListeners = new Set<(error: string) => void>();

  private constructor(decks: [SoloDeck, SoloDeck]) {
    super();
    this.room = createSoloRoom(decks, savedFragmentImage());
  }

  static async create(decks: [SoloDeck, SoloDeck]) {
    loadBrowserCardStats(await readCardData());
    return new SoloGame(decks);
  }

  getCurrentState() { return this.room.getState(); }
  onState(listener: (state: LobbyState) => void) {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }
  onError(listener: (error: string) => void) {
    this.errorListeners.add(listener);
    return () => { this.errorListeners.delete(listener); };
  }
  switchSide() {
    const state = this.room.switchSide();
    this.listeners.forEach(listener => listener(state));
  }
  protected sendAction(event: string, data?: unknown) {
    const { state, error } = this.room.send(event, data);
    if (error) this.errorListeners.forEach(listener => listener(error));
    this.listeners.forEach(listener => listener(state));
  }
}
