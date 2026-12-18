import { runRoomCommand } from "./roomCommands.js";
import { renewPresence } from "./roomLifecycle.js";
import { publicState } from "./roomState.js";

const code = "SOLO";
const seats = { host: "solo-host", guest: "solo-guest" };
const opposite = role => role === "host" ? "guest" : "host";

export function createSoloRoom(decks, fragmentImageId) {
  let room = null;
  let controlling = "host";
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
  controlling = room.turnRole ?? "host";

  function getState() {
    return structuredClone(publicState(room, seats[controlling]));
  }

  return {
    getState,
    switchSide() {
      controlling = opposite(controlling);
      return getState();
    },
    send(event, payload) {
      const previousTurn = room.turnRole;
      const error = run(controlling, event, payload);
      if (event === "game:chooseStarter" && !previousTurn && !error) {
        run(opposite(controlling), event, payload);
      }
      if (event === "game:requestDeckAction" && room.deckRequest) {
        run(opposite(controlling), "game:respondDeckAction", {
          id: room.deckRequest.id, accepted: true, allowReorder: true,
        });
      }
      if (room.turnRole && room.turnRole !== previousTurn) controlling = room.turnRole;
      return { state: getState(), error };
    },
  };
}
