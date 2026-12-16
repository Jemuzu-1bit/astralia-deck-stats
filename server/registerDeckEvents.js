import { REQUESTABLE_DECK_ACTIONS, performDeckAction, makeId, syncCardLists } from "./gameTable.js";

export function pruneDeckInspection(room) {
  const result = room?.deckRequestResult;
  if (!result?.inspectedUids) return;
  const owner = result.fromRole === "host" ? room.guest : room.host;
  const present = new Set(owner?.table?.deck.map(({ uid }) => uid));
  // Keep the remaining references at their original indices. A card that left the deck
  // needs a new inspection even if it is later put back.
  result.inspectedUids = result.inspectedUids.map((uid) => present.has(uid) ? uid : null);
}

export function registerDeckEvents(socket, { currentRoom, currentPlayer, emitState }) {
  socket.on("game:deckAction", (payload) => {
    const room = currentRoom(socket); const player = currentPlayer(socket, room);
    if (!player?.table || !room.started) return;
    const action = String(payload?.action || "");
    if (action === "look" || action === "search") {
      if (!player.table.deck.length) return;
      if (action === "look" && (!Number.isInteger(payload?.count) || payload.count < 1 || payload.count > player.table.deck.length)) return;
    } else if (!performDeckAction(player, action, Number(payload?.count))) return;
    if (action === "shuffle" && room.deckRequestResult?.inspectedUids && room.deckRequestResult.fromRole !== player.role) {
      room.deckRequestResult = null;
    }
    room.lastActivity = Date.now(); emitState(room);
  });
  socket.on("game:requestDeckAction", (payload) => {
    const room = currentRoom(socket); const player = currentPlayer(socket, room);
    const opponent = player?.role === "host" ? room?.guest : room?.host;
    if (!room?.started || !player?.table || !opponent?.table || !opponent.connected || room.deckRequest) return;
    const action = String(payload?.action || "");
    if (!REQUESTABLE_DECK_ACTIONS.includes(action) || opponent.table.deck.length === 0) return;
    const count = Number(payload?.count);
    if (!["shuffle", "search"].includes(action)
      && (!Number.isInteger(count) || count < 1 || count > opponent.table.deck.length)) return;
    room.deckRequest = {
      id: makeId(), fromRole: player.role, fromName: player.name, action,
      count: ["shuffle", "search"].includes(action) ? null : count,
    };
    room.deckRequestResult = null;
    room.lastActivity = Date.now(); emitState(room);
  });
  socket.on("game:respondDeckAction", (payload) => {
    const room = currentRoom(socket); const player = currentPlayer(socket, room);
    const request = room?.deckRequest;
    if (!room?.started || !player?.table || !request || player.role === request.fromRole
      || request.id !== String(payload?.id || "") || typeof payload?.accepted !== "boolean") return;
    const requester = room[request.fromRole];
    if (!requester?.table) return;
    if (payload.accepted && (player.table.deck.length === 0
      || (request.count !== null && request.count > player.table.deck.length))) return;
    const result = { ...request, accepted: payload.accepted };
    if (payload.accepted) {
      if (request.action === "look" || request.action === "search") {
        const deck = player.table.deck;
        const inspected = request.action === "look" ? deck.slice(0, request.count) : deck;
        if (payload.allowReorder === true) result.inspectedUids = inspected.map(({ uid }) => uid);
        else result.cards = inspected.map(({ id, flipped }) => ({ id, flipped }));
      } else if (!performDeckAction(player, request.action, request.count, requester)) return;
    }
    room.deckRequest = null;
    room.deckRequestResult = result;
    room.lastActivity = Date.now(); emitState(room);
  });
  socket.on("game:moveInspectedDeckCard", (payload) => {
    const room = currentRoom(socket); const requester = currentPlayer(socket, room);
    const result = room?.deckRequestResult;
    const { requestId, cardIndex, position } = payload ?? {};
    if (!room?.started || !requester?.table || !result?.accepted || result.fromRole !== requester.role
      || result.id !== requestId || !Number.isInteger(cardIndex) || cardIndex < 0
      || (position !== "top" && position !== "bottom")) return;
    const uid = result.inspectedUids?.[cardIndex];
    if (!uid) return;
    const owner = requester.role === "host" ? room.guest : room.host;
    if (!owner?.table) return;
    const deck = owner.table.deck;
    const index = deck.findIndex((card) => card.uid === uid);
    if (index < 0 || index === (position === "top" ? 0 : deck.length - 1)) return;
    const [card] = deck.splice(index, 1);
    if (position === "top") deck.unshift(card);
    else deck.push(card);
    syncCardLists(owner);
    room.lastActivity = Date.now(); emitState(room);
  });
  socket.on("game:cancelDeckAction", (payload) => {
    const room = currentRoom(socket); const player = currentPlayer(socket, room);
    if (!player || !room?.deckRequest || room.deckRequest.fromRole !== player.role
      || room.deckRequest.id !== String(payload?.id || "")) return;
    room.deckRequest = null;
    room.deckRequestResult = null;
    room.lastActivity = Date.now(); emitState(room);
  });
}
