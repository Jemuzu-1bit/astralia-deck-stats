import type { DeckPosition, GameCounter, GameZone, RequestedDeckAction } from "./gameConnection.ts";

export abstract class GameActions {
  protected abstract sendAction(event: string, data?: unknown): void;

  setCardFrazzle(uid: string, value: 1 | 2) { this.sendAction("game:setFrazzle", { target: "card", uid, value }); }
  adjustCardFrazzle(uid: string, delta: -1 | 1) { this.sendAction("game:setFrazzle", { target: "card", uid, delta }); }
  setCardStat(uid: string, stat: "atk" | "hp", value: number) { this.sendAction("game:setStat", { uid, stat, value }); }
  removeCardStat(uid: string, stat: "atk" | "hp") { this.sendAction("game:setStat", { uid, stat, remove: true }); }
  adjustCardStat(uid: string, stat: "atk" | "hp", delta: -1 | 1) { this.sendAction("game:setStat", { uid, stat, delta }); }
  adjustCardCounter(uid: string, counter: Pick<GameCounter, "kind" | "label" | "emoji">, delta: -1 | 1) {
    this.sendAction("game:adjustCounter", { uid, ...counter, delta });
  }
  removeCardCounter(uid: string, counter: Pick<GameCounter, "kind" | "label" | "emoji">) {
    this.sendAction("game:adjustCounter", { uid, ...counter, remove: true });
  }
  attackCard(uid: string, targetUid: string) { this.sendAction("game:attack", { uid, targetUid }); }
  blockCard(uid: string, targetUid: string) { this.sendAction("game:block", { uid, targetUid }); }
  updateFragments(action: "add" | "remove" | "spend" | "recover" | "spendAll" | "recoverAll") {
    this.sendAction("game:updateFragments", { action });
  }
  setFragmentSpent(index: number, spent: boolean) {
    this.sendAction("game:updateFragments", { action: "set", index, spent });
  }
  playAction(uid: string) { this.sendAction("game:playAction", { uid }); }
  moveCard(uid: string, to: GameZone, options?: { position?: "top" | "bottom"; slot?: number; slotPosition?: "main" | "sub" }) {
    this.sendAction("game:moveCard", { uid, to, ...options });
  }
  giveCardControl(uid: string) { this.sendAction("game:giveCardControl", { uid }); }
  attachCard(uid: string, targetUid: string) { this.sendAction("game:attachCard", { uid, targetUid }); }
  swapSlotCard(uid: string, targetUid?: string) { this.sendAction("game:swapSlotCard", { uid, targetUid }); }
  deckAction(action: RequestedDeckAction, count?: number) { this.sendAction("game:deckAction", { action, count }); }
  requestDeckAction(action: RequestedDeckAction, count?: number) { this.sendAction("game:requestDeckAction", { action, count }); }
  respondDeckAction(id: string, accepted: boolean, allowReorder: boolean) { this.sendAction("game:respondDeckAction", { id, accepted, allowReorder }); }
  moveInspectedDeckCard(requestId: string, cardIndex: number, position: DeckPosition) {
    this.sendAction("game:moveInspectedDeckCard", { requestId, cardIndex, position });
  }
  cancelDeckAction(id: string) { this.sendAction("game:cancelDeckAction", { id }); }
  setCardRevealed(uid: string, revealed: boolean) { this.sendAction("game:revealCard", { uid, revealed }); }
  flipCard(uid: string) { this.sendAction("game:flipCard", { uid }); }
  setCardFaceDown(uid: string, faceDown: boolean) { this.sendAction("game:setFaceDown", { uid, faceDown }); }
  setCardTarget(uid: string, targetUid: string | null) { this.sendAction("game:setTarget", { uid, targetUid }); }
  chooseStarter(role: "host" | "guest") { this.sendAction("game:chooseStarter", role); }
  endTurn() { this.sendAction("game:endTurn"); }
}
