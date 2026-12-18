import { loadBrowserCardStats } from "../../../server/browserCardStats.js";
import { createSoloRoom, type SoloDeck } from "../../../server/soloRoom.js";
import { readCardData } from "../data/cardDataReader";
import { savedFragmentImage } from "./fragmentAppearance";
import { GameActions } from "./gameActions";
import type { LobbyState } from "./gameConnection";

type Seat = "host" | "guest";

class SoloSeatActions extends GameActions {
  constructor(dispatch: (event: string, data?: unknown) => void) {
    super();
    this.dispatch = dispatch;
  }

  private readonly dispatch: (event: string, data?: unknown) => void;

  protected sendAction(event: string, data?: unknown) { this.dispatch(event, data); }
}

export class SoloGame extends GameActions {
  private readonly room: ReturnType<typeof createSoloRoom>;
  private readonly listeners = new Set<(state: LobbyState) => void>();
  private readonly errorListeners = new Set<(error: string) => void>();
  private readonly seats = {
    host: new SoloSeatActions((event, data) => this.dispatch(event, data, "host")),
    guest: new SoloSeatActions((event, data) => this.dispatch(event, data, "guest")),
  };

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
  flipBoard() {
    const state = this.room.flipBoard();
    this.listeners.forEach(listener => listener(state));
  }
  forSeat(seat: Seat) { return this.seats[seat]; }
  protected sendAction(event: string, data?: unknown) {
    this.dispatch(event, data);
  }
  private dispatch(event: string, data?: unknown, seat?: Seat) {
    const { state, error } = this.room.send(event, data, seat);
    if (error) this.errorListeners.forEach(listener => listener(error));
    this.listeners.forEach(listener => listener(state));
  }
}
