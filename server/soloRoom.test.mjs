import assert from "node:assert/strict";
import { test } from "node:test";
import { createSoloRoom } from "./soloRoom.js";

const deck = {
  id: "practice", name: "Practice", faction: "green",
  protagonist: "dcs_02_002ex", persona: [],
  deck: [{ id: "dcs_02_002ex", qty: 30 }],
};

test("solo players can switch sides and play both decks through alternating turns", () => {
  const game = createSoloRoom([deck, deck]);
  const initial = game.getState();
  assert.equal(initial.started, true);
  assert.equal(initial.host.table.hand.length, 5);
  assert.equal(initial.guest.handCount, 5);

  const { state: started } = game.send("game:chooseStarter", "host");
  assert.equal(started.turnRole, "host");
  const { state: drawn } = game.send("game:deckAction", { action: "draw", count: 1 });
  assert.equal(drawn.host.table.hand.length, 6);
  assert.equal(initial.host.table.hand.length, 5);

  const switched = game.switchSide();
  assert.equal(switched.viewerRole, "guest");
  assert.equal(switched.guest.table.hand.length, 5);
  assert.equal(switched.host.handCount, 6);
  assert.equal(game.switchSide().viewerRole, "host");

  const { state: passed } = game.send("game:endTurn");
  assert.equal(passed.viewerRole, "guest");
  assert.equal(passed.turnRole, "guest");
  assert.equal(passed.guest.table.hand.length, 5);
});

test("opponent deck inspection in solo play can use the other seat's permission", () => {
  const game = createSoloRoom([deck, deck]);
  const { state } = game.send("game:requestDeckAction", { action: "look", count: 2 });
  assert.equal(state.deckRequest, null);
  assert.equal(state.deckRequestResult.accepted, true);
  assert.equal(state.deckRequestResult.cards.length, 2);
  assert.equal(state.deckRequestResult.cards[0].moveIndex, 0);
});
