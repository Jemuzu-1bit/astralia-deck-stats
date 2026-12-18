import { runRoomCommand } from "./roomCommands.js";
import { findCard } from "./gameTable.js";
import { renewPresence } from "./roomLifecycle.js";
import { publicState } from "./roomState.js";

const code = "SOLO";
const seats = { host: "solo-host", guest: "solo-guest" };
const opposite = role => role === "host" ? "guest" : "host";

export function createSoloRoom(decks, fragmentImageId) {
  let room = null;
  let perspective = "host";
  const actors = {
    host: { id: seats.host, data: {} },
    guest: { id: seats.guest, data: {} },
  };

  function run(role, event, payload) {
    const now = Date.now();
    if (room) {
      // Both seats belong to this browser, even after a long pause.
      for (const id of Object.values(seats)) renewPresence(room, id, now);
    }
    const result = runRoomCommand(room, actors[role], event, payload, code, now);
    room = result.room;
    actors[role].data = result.data;
    return result.effects.find(effect => effect.event === "lobby:error")?.payload;
  }

  run("host", "lobby:host", { name: "Player 1", fragmentImageId });
  run("guest", "lobby:join", { code, name: "Player 2", fragmentImageId });
  for (const [index, role] of ["host", "guest"].entries()) {
    const deck = decks[index];
    run(role, "lobby:setDeck", {
      deckId: deck.id, deckName: deck.name, faction: deck.faction,
      protagonistId: deck.protagonist, personaCards: deck.persona, mainDeckCards: deck.deck,
    });
  }
  const error = run("host", "lobby:startRequest");
  if (!room?.started) throw new Error(error || "Could not start the solo match.");

  function getState() {
    const state = publicState(room, seats[perspective]);
    const other = opposite(perspective);
    state[other] = publicState(room, seats[other])[other];
    return structuredClone(state);
  }

  return {
    getState,
    flipBoard() {
      perspective = opposite(perspective);
      return getState();
    },
    send(event, payload, seat) {
      const cardSeat = payload?.uid && Object.keys(seats).find(role => findCard(room[role].table, payload.uid));
      const role = event === "game:endTurn" ? room.turnRole ?? "host" : seat || cardSeat || "host";
      const error = run(role, event, payload);
      if (event === "game:chooseStarter" && !room.turnRole && !error) {
        run(opposite(role), event, payload);
      }
      return { state: getState(), error };
    },
  };
}
