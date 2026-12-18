import assert from "node:assert/strict";
import { test } from "node:test";
import { createSoloRoom } from "./soloRoom.js";

const deck = {
  id: "practice", name: "Practice", faction: "green",
  protagonist: "dcs_02_002ex", persona: [],
  deck: [{ id: "dcs_02_002ex", qty: 30 }],
};

test("both seats can play independently of the board perspective and turn", () => {
  const game = createSoloRoom([deck, deck]);
  const initial = game.getState();
  assert.equal(initial.started, true);
  assert.equal(initial.host.table.hand.length, 5);
  assert.equal(initial.guest.table.hand.length, 5);

  const { state: started } = game.send("game:chooseStarter", "host");
  assert.equal(started.turnRole, "host");
  const { state: drawn } = game.send("game:deckAction", { action: "draw", count: 1 }, "guest");
  assert.equal(drawn.viewerRole, "host");
  assert.equal(drawn.host.table.hand.length, 5);
  assert.equal(drawn.guest.table.hand.length, 6);
  assert.equal(initial.guest.table.hand.length, 5);

  const guestCard = drawn.guest.table.hand[0];
  const { state: moved } = game.send("game:moveCard", { uid: guestCard.uid, to: "graveyard" });
  assert.equal(moved.guest.table.graveyard[0].uid, guestCard.uid);
  assert.equal(moved.host.table.graveyard.length, 0);

  const { state: passed } = game.send("game:endTurn");
  assert.equal(passed.viewerRole, "host");
  assert.equal(passed.turnRole, "guest");

  const flipped = game.flipBoard();
  assert.equal(flipped.viewerRole, "guest");
  assert.equal(flipped.turnRole, "guest");
  assert.deepEqual(flipped.host.table, passed.host.table);
  assert.deepEqual(flipped.guest.table, passed.guest.table);

  const { state: otherDraw } = game.send("game:deckAction", { action: "draw", count: 1 }, "host");
  assert.equal(otherDraw.viewerRole, "guest");
  assert.equal(otherDraw.host.table.hand.length, 6);
  assert.equal(otherDraw.guest.table.hand.length, 5);
});

test("card actions follow the current controller after handing a card to the other seat", () => {
  const game = createSoloRoom([deck, deck]);
  const { uid } = game.getState().guest.table.hand[0];
  game.send("game:moveCard", { uid, to: "battle", slot: 0 });
  const { state: transferred } = game.send("game:giveCardControl", { uid });
  assert.ok(transferred.host.table.battle.flat().some(card => card.uid === uid));
  assert.equal(transferred.guest.table.battle[0].length, 0);

  const { state: returned } = game.send("game:moveCard", { uid, to: "hand" });
  assert.ok(returned.guest.table.hand.some(card => card.uid === uid));
  assert.equal(returned.viewerRole, "host");
});
