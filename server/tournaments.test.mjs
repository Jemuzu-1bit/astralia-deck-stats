import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { once } from "node:events";
import { createRequire } from "node:module";
import { test } from "node:test";
import Papa from "papaparse";
import { getCardIdentity } from "../client/src/data/officialCardPrintings.js";
import { createGameServer } from "./createGameServer.js";
import { actOnMatch, advanceTournament, availableDecks, currentGame, newMatch, plannedTournamentRounds, resolveMatch, standings, tournamentDeck } from "./tournamentRules.js";
import { mergeChallonge } from "./tournamentChallonge.js";

const requireFromClient = createRequire(new URL("../client/package.json", import.meta.url));
const { io } = requireFromClient("socket.io-client");
const catalog = Papa.parse(readFileSync(new URL("../client/public/data/cards.csv", import.meta.url), "utf8"), {
  header: true, skipEmptyLines: true,
}).data;

function draft(faction) {
  const cards = section => catalog.filter(card => card.faction.toLowerCase() === faction && card.face === "1" && card.mainDeck === section);
  const unique = values => [...new Map(values.map(card => [getCardIdentity(card.id), card])).values()];
  return {
    name: `${faction} deck`, faction, protagonist: cards("Protagonist")[0].id,
    persona: unique(cards("Persona").filter(card => /^\d+$/.test(card.cost))).slice(0, 5).map(card => card.id),
    deck: unique(cards("Deck")).slice(0, 12).map((card, index) => ({ id: card.id, qty: index < 11 ? 4 : 1 })),
    sideboard: [{ id: "ignored-card", qty: 99 }],
  };
}

function fixture(format = "swiss", playerCount = 2) {
  const players = Array.from({ length: playerCount }, (_, index) => ({
    id: `player-${index}`, name: `Player ${index}`, userId: `user-${index}`,
    decks: ["blue", "red", "green"].map(faction => tournamentDeck(draft(faction))),
  }));
  return { mode: "independent", phase: "registration", players, matches: [], rounds: 3, format };
}

function series(format) {
  const tournament = fixture(format);
  advanceTournament(tournament);
  const match = tournament.matches[0];
  // The totals that matter include the third Protagonist, even if it is banned.
  tournament.players[0].decks[2].initiative += 30;
  const act = (seat, action, fields = {}) => actOnMatch(tournament, match, seat, { action, ...fields });
  act("p2", "prepare");
  assert.equal(match.order.first, "p1");
  assert.throws(() => act("p2", "ban", { deckId: tournament.players[0].decks[2].id }), /not your turn/);
  act("p1", "ban", { deckId: tournament.players[1].decks[2].id });
  act("p2", "ban", { deckId: tournament.players[0].decks[2].id });
  assert.throws(() => act("p1", "pick", { deckId: availableDecks(tournament, match, "p1")[0] }), /not your turn/);
  act("p2", "pick", { deckId: availableDecks(tournament, match, "p2")[0] });
  act("p1", "pick", { deckId: availableDecks(tournament, match, "p1")[0] });
  const record = result => {
    const gameId = currentGame(match).id;
    act("p1", "propose", { gameId, result });
    assert.throws(() => act("p2", "propose", { gameId, result: "draw" }), /already has a report/);
    act("p1", "confirm", { gameId });
    assert.equal(currentGame(match).result, null);
    act("p2", "confirm", { gameId });
  };
  return { tournament, match, act, record };
}

test("registered deck snapshots validate real cards and exclude the sideboard", () => {
  const source = draft("red");
  const locked = tournamentDeck(source);
  source.name = "Edited in My decks";
  source.persona[0] = "changed";
  source.deck[0].qty = 1;
  assert.equal(locked.name, "red deck");
  assert.notEqual(locked.persona[0], source.persona[0]);
  assert.equal(locked.deck[0].qty, 4);
  assert.equal(locked.sideboard, undefined);
  const wrong = draft("red");
  wrong.persona[1] = wrong.persona[0];
  assert.throws(() => tournamentDeck(wrong), /appear only once/);
  const duplicate = draft("green");
  duplicate.deck[1].id = duplicate.deck[0].id;
  assert.throws(() => tournamentDeck(duplicate), /at most four copies/);
});

test("wins retire the winner’s deck and a draw retires both, ending the series at exhaustion", () => {
  const { tournament, match, act, record } = series("swiss");
  const first = { ...currentGame(match).decks };
  record("p1");
  assert.notEqual(currentGame(match).decks.p1, first.p1);
  assert.ok(availableDecks(tournament, match, "p2").includes(first.p2));
  act("p2", "pick", { deckId: first.p2 });
  record("draw");
  assert.deepEqual(match.games.map(game => game.result), ["p1", "draw"]);
  assert.equal(match.result, "p1");

  const knockout = series("single elimination");
  knockout.record("draw");
  assert.equal(knockout.match.status, "play");
  assert.equal(knockout.match.games.length, 2);
  knockout.record("draw");
  assert.equal(knockout.match.status, "decision");
  resolveMatch(knockout.tournament, knockout.match, { scope: "match", result: "p2", p1: 0, p2: 0 });
  assert.equal(knockout.match.result, "p2");
});

test("a contested game waits for the organizer and cannot accept ordinary confirmation", () => {
  const { tournament, match, act } = series("swiss");
  const gameId = currentGame(match).id;
  act("p1", "propose", { gameId, result: "p1" });
  act("p2", "dispute", { gameId, reason: "Wrong winner" });
  assert.equal(match.status, "disputed");
  assert.throws(() => act("p1", "confirm", { gameId }), /no report to confirm/);
  resolveMatch(tournament, match, { scope: "game", result: "p2" });
  assert.equal(match.games[0].result, "p2");
  assert.equal(match.games.length, 2);
});

test("Swiss pairings award rotating byes and avoid repeat opponents when possible", () => {
  const tournament = fixture("swiss", 5);
  advanceTournament(tournament);
  const firstRound = [...tournament.matches];
  for (const match of firstRound.filter(match => match.p2)) resolveMatch(tournament, match, { result: "p1", p1: 2, p2: 0 });
  advanceTournament(tournament);
  const secondRound = tournament.matches.filter(match => match.round === 2);
  assert.notEqual(firstRound.find(match => !match.p2).p1, secondRound.find(match => !match.p2).p1);
  for (const match of secondRound.filter(match => match.p2)) {
    assert.ok(!firstRound.some(first => [first.p1, first.p2].includes(match.p1) && [first.p1, first.p2].includes(match.p2)));
  }
  assert.equal(standings(tournament).reduce((sum, player) => sum + player.byes, 0), 2);
});

test("automatic Swiss rounds follow active attendance and lock at the start", () => {
  for (const [players, rounds] of [[0, 0], [1, 0], [2, 1], [3, 2], [4, 2], [5, 3], [8, 3], [9, 4], [16, 4], [17, 5]]) {
    const tournament = { format: "swiss", rounds: null, players: Array.from({ length: players }, () => ({})) };
    tournament.players.push({ active: false });
    assert.equal(plannedTournamentRounds(tournament), rounds, `${players} active players`);
  }
  const tournament = fixture("swiss", 5);
  tournament.rounds = null;
  advanceTournament(tournament);
  assert.equal(tournament.rounds, 3);
  tournament.players[4].active = false;
  assert.equal(plannedTournamentRounds(tournament), 3);

  const manual = fixture("swiss", 5);
  manual.rounds = 2;
  advanceTournament(manual);
  assert.equal(manual.rounds, 2);
});

test("Challonge refresh preserves local bans and archives stale pairings", () => {
  const tournament = fixture("swiss", 3);
  const remote = { id: "123", attributes: {
    name: "Challonge Swiss", url: "astralia", state: "underway", tournament_type: "swiss", swiss_options: { rounds: 4 },
  } };
  const players = tournament.players.map((player, index) => {
    player.externalId = String(index + 1);
    return { id: player.externalId, attributes: { name: player.name } };
  });
  const match = newMatch(1, tournament.players[0].id, tournament.players[1].id, "4");
  match.bans.p1 = tournament.players[1].decks[0].id;
  tournament.matches.push(match);
  const remoteMatch = player2 => ({ id: "4", attributes: { round: 1, state: "open", relationships: {
    player1: { data: { id: "1" } }, player2: { data: { id: player2 } },
  } } });
  mergeChallonge(tournament, { remote, players, matches: [remoteMatch("2")] });
  assert.equal(plannedTournamentRounds(tournament), 4);
  assert.equal(tournament.matches[0].bans.p1, match.bans.p1);
  mergeChallonge(tournament, { remote, players, matches: [remoteMatch("3")] });
  mergeChallonge(tournament, { remote, players, matches: [remoteMatch("3")] });
  assert.equal(tournament.matches.length, 2);
  assert.deepEqual(tournament.matches.filter(entry => !entry.superseded).map(entry => entry.p2), [tournament.players[2].id]);
});

async function exerciseTournament(t, withGuest) {
  const savedEnv = { url: process.env.VITE_SUPABASE_URL, key: process.env.SUPABASE_TOURNAMENTS_KEY };
  process.env.VITE_SUPABASE_URL = "https://tournament-test.invalid";
  process.env.SUPABASE_TOURNAMENTS_KEY = "local-test-key";
  const users = Object.fromEntries(["one", "two", "spectator"].map(name => [name, {
    id: randomUUID(), user_metadata: { name }, identities: [{ provider: "discord" }],
  }]));
  const realFetch = globalThis.fetch;
  const guestToken = randomBytes(32).toString("hex");
  const credentials = name => name === "two" && withGuest ? { guestToken } : { accessToken: name };
  let stored;
  let listingFilter;
  t.mock.method(globalThis, "fetch", async (resource, options) => {
    const url = new URL(resource);
    if (url.hostname !== "tournament-test.invalid") return realFetch(resource, options);
    if (url.pathname === "/auth/v1/user") return Response.json(users[options.headers.Authorization.split(" ")[1]] ?? {}, { status: 200 });
    if (url.pathname === "/rest/v1/player_profiles") return Response.json([]);
    if (url.pathname === "/rest/v1/tournaments") {
      if (options.method === "POST") stored = { ...JSON.parse(options.body), revision: 1 };
      if (url.searchParams.has("offset")) listingFilter = url.searchParams.get("or");
      return Response.json(stored ? [stored] : []);
    }
    if (url.pathname === "/rest/v1/rpc/save_tournament") {
      const { p_revision, p_state } = JSON.parse(options.body);
      if (p_revision !== stored.revision) return Response.json(false);
      stored = { ...stored, state: p_state, revision: stored.revision + 1 };
      return Response.json(true);
    }
    throw new Error(`Unhandled fixture request: ${url.pathname}`);
  });
  const instance = await createGameServer({ serveStatic: false });
  const sockets = [];
  t.after(async () => {
    for (const socket of sockets) socket.disconnect();
    await instance.close();
    if (savedEnv.url === undefined) delete process.env.VITE_SUPABASE_URL;
    else process.env.VITE_SUPABASE_URL = savedEnv.url;
    if (savedEnv.key === undefined) delete process.env.SUPABASE_TOURNAMENTS_KEY;
    else process.env.SUPABASE_TOURNAMENTS_KEY = savedEnv.key;
  });
  instance.server.listen(0, "127.0.0.1");
  await once(instance.server, "listening");
  const origin = `http://127.0.0.1:${instance.server.address().port}`;
  const id = randomUUID();
  async function request(name, data, { root = false, token } = {}) {
    const auth = credentials(name);
    const response = await realFetch(`${origin}/api/game/tournaments${root ? "" : `/${id}`}`, {
      method: data ? "POST" : "GET",
      headers: {
        "Content-Type": "application/json",
        ...(auth.accessToken ? { Authorization: `Bearer ${auth.accessToken}` } : {}),
        ...(auth.guestToken ? { "X-Tournament-Guest": auth.guestToken } : {}),
        ...(token ? { "X-Tournament-Invite": token } : {}),
      },
      body: data && JSON.stringify(data),
    });
    return { status: response.status, json: await response.json() };
  }
  async function action(name, data, token) {
    const { json, status } = await request(name, data, { token });
    assert.equal(status, 200, json.error);
    return json;
  }
  const created = await request("one", {
    id, name: "Fixture Swiss", visibility: "private", format: "swiss", mode: "independent",
    ...(withGuest ? {} : { rounds: 1 }),
  }, { root: true });
  assert.equal(created.status, 201);
  assert.equal(created.json.automaticRounds, withGuest);
  assert.equal(created.json.rounds, withGuest ? 0 : 1);
  assert.equal((await request("spectator")).status, 404);
  const lineup = ["blue", "red", "green"].map(draft);
  assert.equal((await request("one")).json.canJoin, true);
  const { tournament: enrolledOrganizer } = await action("one", { action: "join", decks: lineup });
  assert.ok(enrolledOrganizer.viewerId);
  assert.equal(enrolledOrganizer.organizer, true);
  assert.equal(enrolledOrganizer.canJoin, false);
  assert.equal((await request("two", { action: "join", name: "two", decks: lineup })).status, 404);
  const { invite } = await action("one", { action: "invite" });
  await action("two", { action: "join", name: "two", decks: lineup }, invite);
  if (withGuest) {
    const registration = (await request("two")).json;
    assert.equal(registration.viewerIsGuest, true);
    assert.equal(registration.players.find(player => player.own).name, "two");
    const storedGuest = stored.state.players.find(player => player.guest);
    assert.match(storedGuest.userId, /^[a-f0-9]{8}-[a-f0-9]{4}-8[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/);
    assert.ok(!JSON.stringify(stored).includes(guestToken));
    await request("two", undefined, { root: true });
    assert.ok(listingFilter.includes(`member_ids.cs.{${storedGuest.userId}}`));
    const playerDeck = registration.players.find(player => player.own).decks[0];
    await action("two", { action: "edit-deck", deckId: playerDeck.id, version: playerDeck.updatedAt, deck: { ...playerDeck, name: "Guest tournament copy" } });
    assert.equal((await request("two", { action: "advance" })).status, 403);
    assert.equal((await request("two", { action: "invite" })).status, 403);
    assert.equal((await request("two", {}, { root: true })).status, 401);
  }
  const registration = (await request("one")).json;
  assert.equal(registration.rounds, 1);
  if (withGuest) {
    assert.equal((await request("two", { action: "set-rounds", rounds: 3 })).status, 403);
    assert.equal((await action("one", { action: "set-rounds", rounds: 3 })).tournament.rounds, 3);
    assert.equal((await action("one", { action: "set-rounds", rounds: null })).tournament.automaticRounds, true);
  }
  const original = registration.players.find(player => player.own).decks[0];
  await action("one", { action: "edit-deck", deckId: original.id, version: original.updatedAt, deck: { ...original, name: "Tournament copy" } });
  let tournament = (await action("one", { action: "advance" })).tournament;
  assert.equal(tournament.automaticRounds, false);
  assert.equal(tournament.rounds, 1);
  assert.equal((await request("one", { action: "set-rounds", rounds: 2 })).status, 403);
  if (withGuest) {
    assert.equal((await request("spectator", undefined, { token: invite })).status, 404);
    assert.equal((await request("two")).json.viewerIsGuest, true);
    const deckId = tournament.players.find(player => player.name === "two").decks[0].id;
    assert.equal((await request("two", { action: "publish", deckId, published: true })).status, 403);
  }
  let match = tournament.matches[0];
  const participantNames = { p1: tournament.players.find(player => player.id === match.p1).name, p2: tournament.players.find(player => player.id === match.p2).name };
  assert.equal((await request("one", { action: "edit-deck", deckId: original.id, version: original.updatedAt, deck: original })).status, 409);
  tournament = (await action("one", { action: "prepare", matchId: match.id })).tournament;
  match = tournament.matches[0];
  const first = match.order.first;
  const second = first === "p1" ? "p2" : "p1";
  const playerDecks = seat => tournament.players.find(player => player.id === match[seat]).decks;
  for (const [seat, target] of [[first, second], [second, first]]) {
    await action(participantNames[seat], { action: "ban", matchId: match.id, deckId: playerDecks(target)[2].id });
  }
  for (const seat of [second, first]) {
    tournament = (await action(participantNames[seat], { action: "pick", matchId: match.id, deckId: playerDecks(seat)[0].id })).tournament;
  }
  match = tournament.matches[0];
  const game = currentGame(match);
  for (const seat of ["p2", "p1"]) {
    const socket = io(origin, { transports: ["websocket"], reconnection: false });
    sockets.push(socket);
    await once(socket, "connect");
    const event = once(socket, "lobby:joined");
    assert.equal((await socket.timeout(4000).emitWithAck("lobby:tournament", {
      tournamentId: id, matchId: match.id, gameId: game.id, ...credentials(participantNames[seat]),
    })).ok, true);
    assert.equal((await event)[0].code, game.roomCode);
  }
  const [guest, host] = sockets;
  await host.timeout(3000).emitWithAck("lobby:setDeck", { deckId: "unregistered" });
  const stateEvent = once(host, "lobby:state");
  await host.timeout(3000).emitWithAck("lobby:startRequest", undefined);
  const [state] = await stateEvent;
  assert.equal(state.started, true);
  assert.equal(state.host.deckId, game.decks.p1);
  assert.equal(state.guest.deckId, game.decks.p2);
  assert.ok(guest.connected);
  const gameAction = { matchId: match.id, gameId: game.id };
  await action("one", { action: "propose", result: "draw", ...gameAction });
  const confirmed = await Promise.all(["one", "two"].map(name => action(name, { action: "confirm", ...gameAction })));
  assert.equal(Math.max(...confirmed.map(result => result.tournament.matches[0].games.length)), 2);
  assert.equal(stored.state.matches[0].games[0].result, "draw");
  assert.equal(stored.state.matches[0].games.length, 2);
}

test("Discord players enter tournaments and both confirm the result", t => exerciseTournament(t, false));
test("a guest registers, returns to a private tournament, plays and confirms without Discord", t => exerciseTournament(t, true));
