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
import { tournamentView } from "./tournamentRoutes.js";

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
  // The totals that matter include the third Protagonist, even if it is banned.
  tournament.players[0].decks[2].initiative += 30;
  advanceTournament(tournament);
  const match = tournament.matches[0];
  const firstRoom = currentGame(match).roomCode;
  const act = (seat, action, fields = {}) => actOnMatch(tournament, match, seat, { action, ...fields });
  assert.equal(match.order.first, "p1");
  assert.throws(() => act("p2", "ban", { deckId: tournament.players[0].decks[2].id }), /not your turn/);
  act("p1", "ban", { deckId: tournament.players[1].decks[2].id });
  act("p2", "ban", { deckId: tournament.players[0].decks[2].id });
  assert.throws(() => act("p1", "pick", { deckId: availableDecks(tournament, match, "p1")[0] }), /not your turn/);
  act("p2", "pick", { deckId: availableDecks(tournament, match, "p2")[0] });
  act("p1", "pick", { deckId: availableDecks(tournament, match, "p1")[0] });
  assert.equal(currentGame(match).roomCode, firstRoom);
  const record = result => {
    const gameId = currentGame(match).id;
    act("p1", "report", { gameId, result });
    assert.throws(() => act("p1", "report", { gameId, result }), /already reported/);
    assert.equal(currentGame(match).result, null);
    act("p2", "report", { gameId, result });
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

test("preparation reveals Persona only to the paired opponent, without opening the main deck", () => {
  const state = fixture("swiss", 4);
  advanceTournament(state);
  const [match, otherMatch] = state.matches;
  const row = { id: randomUUID(), revision: 1, owner_id: "organizer", state };
  const viewer = state.players.find(player => player.id === match.p1);
  const opponent = state.players.find(player => player.id === match.p2);
  const view = tournamentView(row, { id: viewer.userId });
  assert.deepEqual(view.matches[0].opponentLineup, opponent.decks.map(({ id, persona }) => ({ id, persona })));
  const otherDecks = view.players.find(player => player.id === opponent.id).decks;
  assert.ok(otherDecks.every(deck => deck.protagonist && !deck.persona && !deck.deck));
  assert.equal(view.matches.find(entry => entry.id === otherMatch.id).opponentLineup, undefined);
  assert.equal(tournamentView(row, null).matches[0].opponentLineup, undefined);
  match.result = "p1";
  assert.equal(tournamentView(row, { id: viewer.userId }).matches[0].opponentLineup, undefined);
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
  act("p1", "report", { gameId, result: "p1" });
  act("p2", "dispute", { gameId, reason: "Wrong winner" });
  assert.equal(match.status, "disputed");
  assert.throws(() => act("p1", "confirm", { gameId, result: "p1" }), /no result to confirm/);
  resolveMatch(tournament, match, { scope: "game", gameId, result: "p2" });
  assert.equal(match.games[0].result, "p2");
  assert.equal(match.games.length, 2);
});

test("an organizer correction retires a later game played with a now-banned deck", () => {
  const { tournament, match, act, record } = series("swiss");
  const first = currentGame(match);
  record("p1");
  act("p2", "pick", { deckId: first.decks.p2 });
  const retired = currentGame(match);
  record("p1");
  assert.equal(match.result, "p1");
  resolveMatch(tournament, match, { scope: "game", gameId: first.id, result: "p2" });
  assert.equal(match.result, null);
  assert.equal(first.organizerResult, true);
  assert.equal(match.status, "decks");
  assert.equal(match.cancelledGames[0].id, retired.id);
  assert.notEqual(currentGame(match).roomCode, retired.roomCode);
  assert.notEqual(currentGame(match).decks.p2, first.decks.p2);
});

test("correcting a semifinal replaces an already started final and reopens a completed tournament", () => {
  const tournament = fixture("single elimination", 4);
  advanceTournament(tournament);
  const [first, second] = tournament.matches;
  for (const match of [first, second]) resolveMatch(tournament, match, { result: "p1", p1: 2, p2: 0 });
  advanceTournament(tournament);
  const final = tournament.matches.at(-1);
  assert.ok(final.order);
  resolveMatch(tournament, final, { result: "p1", p1: 2, p2: 0 });
  advanceTournament(tournament);
  assert.equal(tournament.phase, "complete");
  resolveMatch(tournament, first, { result: "p2", p1: 0, p2: 2 });
  assert.equal(tournament.phase, "started");
  assert.equal(final.superseded, true);
  const replacement = tournament.matches.at(-1);
  assert.deepEqual([replacement.p1, replacement.p2].sort(), [first.p2, second.p1].sort());
  assert.ok(replacement.order);
  assert.notEqual(currentGame(replacement).roomCode, currentGame(final).roomCode);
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

test("Challonge withdrawals close open pairings and preserve recorded results and decks", () => {
  const tournament = fixture("swiss", 3);
  const remote = { id: "123", attributes: { url: "astralia", state: "underway", tournament_type: "swiss" } };
  const players = tournament.players.map((player, index) => {
    player.externalId = String(index + 1);
    return { id: player.externalId, attributes: { name: player.name, states: { active: true } } };
  });
  const [present, withdrawn, deleted] = tournament.players;
  const open = (id, opponent) => ({ id, attributes: { round: 1, state: "open", player1_id: "1", player2_id: opponent } });
  const matches = [open("4", "2"), open("5", "3")];
  mergeChallonge(tournament, { remote, players, matches });
  const [first, second] = tournament.matches;
  Object.assign(first, { result: "p2", sync: "pending", overrideRemote: true });
  mergeChallonge(tournament, { remote, players: [players[0], { ...players[1], attributes: {
    ...players[1].attributes, states: { active: false },
  } }], matches });
  assert.equal(present.active, true);
  assert.equal(withdrawn.active, false);
  assert.equal(deleted.active, false);
  assert.equal(withdrawn.decks.length, 3);
  assert.equal(first.superseded, true);
  assert.equal(second.superseded, true);

  const completed = { ...matches[0], attributes: { ...matches[0].attributes, state: "complete", winner_id: "1" } };
  mergeChallonge(tournament, { remote, players: [players[0]], matches: [completed] });
  assert.equal(first.superseded, false);
  assert.equal(first.result, "p1");
  assert.equal(first.p2, withdrawn.id);
  assert.equal(second.superseded, true);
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
  assert.match(match.games[0].roomCode, /^T[0-9A-F]{16}$/);
  const participantNames = { p1: tournament.players.find(player => player.id === match.p1).name, p2: tournament.players.find(player => player.id === match.p2).name };
  assert.equal((await request("one", { action: "edit-deck", deckId: original.id, version: original.updatedAt, deck: original })).status, 409);
  assert.ok(match.order);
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
  let startedState;
  for (const seat of ["p2", "p1"]) {
    const socket = io(origin, { transports: ["websocket"], reconnection: false });
    sockets.push(socket);
    await once(socket, "connect");
    const event = once(socket, "lobby:joined");
    const state = once(socket, "lobby:state");
    assert.equal((await socket.timeout(4000).emitWithAck("lobby:tournament", {
      tournamentId: id, matchId: match.id, gameId: game.id, ...credentials(participantNames[seat]),
    })).ok, true);
    assert.equal((await event)[0].code, game.roomCode);
    if (seat === "p1") [startedState] = await state;
  }
  const [guest, host] = sockets;
  assert.equal(startedState.started, true);
  assert.equal(startedState.host.deckId, game.decks.p1);
  assert.equal(startedState.guest.deckId, game.decks.p2);
  assert.ok(guest.connected);
  const gameAction = { matchId: match.id, gameId: game.id };
  await action("one", { action: "report", result: "draw", ...gameAction });
  const waiting = (await request("two")).json.matches[0].games[0];
  assert.deepEqual(waiting.reports, {});
  assert.equal(waiting.awaitingResult, true);
  const closed = once(host, "lobby:closed");
  if (withGuest) {
    const conflict = await action("two", { action: "report", result: "p2", ...gameAction });
    assert.equal(Object.keys(conflict.tournament.matches[0].games[0].reports).length, 2);
    assert.equal(stored.state.matches[0].games[0].result, null);
    await action("one", { action: "confirm", result: "p2", ...gameAction });
    await action("two", { action: "confirm", result: "draw", ...gameAction });
    assert.equal(stored.state.matches[0].games[0].result, null);
    await action("one", { action: "confirm", result: "draw", ...gameAction });
  } else {
    await action("two", { action: "report", result: "draw", ...gameAction });
  }
  await closed;
  assert.equal(stored.state.matches[0].games[0].result, "draw");
  assert.equal(stored.state.matches[0].games.length, 2);
  assert.equal((await request("two", { action: "resolve", scope: "game", result: "p1", ...gameAction })).status, 403);
  await action("one", { action: "resolve", scope: "game", result: "p1", ...gameAction });
  assert.equal(stored.state.matches[0].games[0].result, "p1");
}

test("Discord players enter tournaments and both confirm the result", t => exerciseTournament(t, false));
test("a guest registers, returns to a private tournament, plays and confirms without Discord", t => exerciseTournament(t, true));

test("linked organizers and guests register through Astralia without duplicating Challonge entries", async t => {
  const environment = {
    VITE_SUPABASE_URL: "https://linked-test.invalid",
    SUPABASE_TOURNAMENTS_KEY: "fixture-db-key",
    CHALLONGE_CLIENT_ID: "fixture-app",
    CHALLONGE_CLIENT_SECRET: "fixture-oauth-secret",
    CHALLONGE_REDIRECT_URI: "https://astralia.test/tournaments",
    TOURNAMENT_CREDENTIAL_SECRET: randomBytes(32).toString("hex"),
  };
  for (const [key, value] of Object.entries(environment)) {
    const previous = process.env[key];
    t.after(() => { if (previous === undefined) delete process.env[key]; else process.env[key] = previous; });
    process.env[key] = value;
  }
  const users = Object.fromEntries(["organizer", "discord-player"].map(name => [name, {
    id: randomUUID(), user_metadata: { name }, identities: [{ provider: "discord" }],
  }]));
  const accounts = new Map();
  const tournaments = new Map();
  const makeRemote = (id, attrs) => ({ id, attributes: {
    tournament_type: "swiss", name: "Challonge private cup", url: "private-cup", private: true, state: "pending", ...attrs,
  } });
  const remoteTournaments = new Map([["7001", makeRemote("7001", {})]]);
  const remoteMatches = new Map();
  const matchWrites = [];
  const remotePlayers = new Map([["7001", [
    { id: "11", attributes: { name: "Organizer on Challonge" } },
    { id: "12", attributes: { name: "Invited Challenger" } },
  ]]]);
  const postedPlayers = [];
  const originalFetch = globalThis.fetch;
  t.mock.method(globalThis, "fetch", async (resource, options) => {
    const url = new URL(resource);
    if (url.hostname === "linked-test.invalid") {
      if (url.pathname === "/auth/v1/user") return Response.json(users[options.headers.Authorization.split(" ")[1]] || {});
      if (url.pathname === "/rest/v1/tournament_challonge_accounts") {
        const values = options.body && JSON.parse(options.body);
        const id = values?.user_id ?? url.searchParams.get("user_id")?.slice(3);
        const account = accounts.get(id);
        if (options.method === "GET") return Response.json(account ? [account] : []);
        if (url.searchParams.has("oauth_state") && account?.oauth_state !== url.searchParams.get("oauth_state").slice(3)) return Response.json([]);
        const next = { ...account, ...values };
        accounts.set(id, next);
        return options.headers.Prefer === "return=representation"
          ? Response.json([next]) : new Response(null, { status: 204 });
      }
      if (url.pathname === "/rest/v1/tournaments") {
        if (options.method === "POST") {
          const row = { ...JSON.parse(options.body), revision: 1 };
          tournaments.set(row.id, row);
          return Response.json([row]);
        }
        const id = url.searchParams.get("id")?.slice(3);
        const externalId = url.searchParams.get("external_id")?.slice(3);
        const row = id ? tournaments.get(id) : [...tournaments.values()].find(entry => entry.external_id === externalId);
        return Response.json(row ? [row] : []);
      }
      if (url.pathname === "/rest/v1/rpc/save_tournament") {
        const { p_id, p_revision, p_state } = JSON.parse(options.body);
        const row = tournaments.get(p_id);
        if (row.revision !== p_revision) return Response.json(false);
        tournaments.set(p_id, { ...row, state: p_state, revision: row.revision + 1 });
        return Response.json(true);
      }
    } else if (url.hostname === "api.challonge.com") {
      if (url.pathname === "/oauth/token") {
        assert.equal(options.body.get("redirect_uri"), environment.CHALLONGE_REDIRECT_URI);
        return Response.json({ access_token: "fixture-access", refresh_token: "fixture-refresh", expires_in: 3600 });
      }
      if (url.pathname === "/v2.1/tournaments.json") {
        if (options.method === "GET") return Response.json({ data: [...remoteTournaments.values()] });
        const row = makeRemote("7002", JSON.parse(options.body).data.attributes);
        remoteTournaments.set(row.id, row);
        remotePlayers.set(row.id, []);
        return Response.json({ data: row });
      }
      const matchWrite = /^\/v2\.1\/tournaments\/(\d+)\/matches\/(\d+)(\/change_state)?\.json$/.exec(url.pathname);
      if (matchWrite && options.method === "PUT") {
        const [, id, matchId, changeState] = matchWrite;
        const match = remoteMatches.get(id).find(match => match.id === matchId);
        const { attributes } = JSON.parse(options.body).data;
        matchWrites.push(changeState ? attributes.state : "score");
        if (changeState) {
          match.attributes.state = "open";
          delete match.attributes.winner_id;
          delete match.attributes.scores;
          const next = remoteMatches.get(id).find(entry => entry.attributes.round > match.attributes.round);
          next.attributes.state = "pending";
          next.attributes.relationships.player1 = { data: null };
        } else {
          const winningPlayer = attributes.match.find(entry => entry.advancing).participant_id;
          match.attributes.state = "complete";
          match.attributes.winner_id = winningPlayer;
          const score = player => player.score_set.split(",").reduce((total, point) => total + Number(point), 0);
          match.attributes.scores = attributes.match.map(score).join(" - ");
          const next = remoteMatches.get(id).find(entry => entry.attributes.round > match.attributes.round);
          next.attributes.state = "open";
          next.attributes.relationships.player1 = { data: { id: winningPlayer } };
        }
        return Response.json({ data: match });
      }
      const match = /^\/v2\.1\/tournaments\/(\d+)(?:\/(participants\/standings|participants|matches))?\.json$/.exec(url.pathname);
      if (match) {
        const [, id, resourceType] = match;
        if (!resourceType) return Response.json({ data: remoteTournaments.get(id) });
        if (resourceType === "matches") return Response.json({ data: remoteMatches.get(id) ?? [] });
        if (resourceType === "participants/standings") return Response.json({ data: [] });
        const entries = remotePlayers.get(id);
        if (options.method === "GET") return Response.json({ data: entries });
        const attributes = JSON.parse(options.body).data.attributes;
        assert.deepEqual(Object.keys(attributes).sort(), ["misc", "name"]);
        const player = { id: String(100 + postedPlayers.length), attributes };
        postedPlayers.push({ id, name: attributes.name });
        entries.push(player);
        return Response.json({ data: player });
      }
    } else return originalFetch(resource, options);
    throw new Error(`Unhandled fixture request: ${url.pathname}`);
  });
  const { server, close } = await createGameServer({ serveStatic: false });
  t.after(close);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const base = `http://127.0.0.1:${server.address().port}/api/game/tournaments`;
  async function send(path, data, { account, guest = undefined, invite = undefined } = {}, expected = 200) {
    const answer = await originalFetch(`${base}${path}`, { method: "POST", headers: {
      "Content-Type": "application/json",
      ...(account ? { Authorization: `Bearer ${account}` } : {}),
      ...(guest ? { "X-Tournament-Guest": guest } : {}),
      ...(invite ? { "X-Tournament-Invite": invite } : {}),
    }, body: JSON.stringify(data) });
    const result = await answer.json();
    assert.equal(answer.status, expected, result.error);
    return result;
  }
  const owner = { account: "organizer" };
  const { url } = await send("/challonge", { action: "connect" }, owner);
  await send("/challonge", { action: "finish", code: "fixture-code", state: new URL(url).searchParams.get("state") }, owner);

  const mode = "import";
  const imported = await send("", { mode, id: randomUUID(), reference: "7001" }, owner, 201);
  const repeated = await send("", { mode, id: randomUUID(), reference: "7001" }, owner, 201);
  assert.equal(repeated.id, imported.id);
  assert.equal(imported.canClaimChallongeEntry, true);
  const path = `/${imported.id}`;
  const decks = ["blue", "red", "green"].map(draft);
  const [organizer, other] = imported.players;
  const { invite } = await send(path, { action: "invite" }, owner);
  const guest = { guest: randomBytes(32).toString("hex"), invite };
  await send(path, { action: "join", decks, challongePlayerId: other.id }, guest, 403);
  await send(path, { action: "join", decks, challongePlayerId: organizer.id }, owner);
  assert.deepEqual(postedPlayers, []);
  await send(path, { action: "join", decks, name: "Guest Nova" }, guest);
  await send(path, { action: "join", decks, name: "Manually supplied name" }, { account: "discord-player", invite });
  assert.deepEqual(postedPlayers, [{ id: "7001", name: "Guest Nova" }, { id: "7001", name: "discord-player" }]);
  const personal = await send(path, { action: "invite", playerId: other.id }, owner);
  const { tournament: claimed } = await send(path, { action: "join", decks }, { guest: randomBytes(32).toString("hex"), invite: personal.invite });
  assert.equal(claimed.viewerId, other.id);
  assert.equal(postedPlayers.length, 2);

  const beforeRemoval = tournaments.get(imported.id);
  const remove = remotePlayers.get("7001").findIndex(entry => entry.attributes.name === "Guest Nova");
  assert.ok(remove >= 0);
  remotePlayers.get("7001").splice(remove, 1);
  beforeRemoval.state.nextSyncAt = Date.now() - 1;
  const refreshed = await originalFetch(`${base}${path}?sync=1`, { headers: { Authorization: "Bearer organizer" } });
  assert.equal(refreshed.status, 200);
  const refreshedRoster = await refreshed.json();
  const removedPlayer = refreshedRoster.players.find(player => player.name === "Guest Nova");
  assert.equal(removedPlayer.active, false);
  assert.equal(removedPlayer.decks.length, 3);
  assert.equal(refreshedRoster.players.filter(player => player.active).length, 3);
  assert.equal(postedPlayers.length, 2);
  await send(path, { action: "join", decks, name: "Guest Nova" }, guest, 409);

  const created = await send("", { mode: "challonge", id: randomUUID(), format: "swiss", name: "Created cup", visibility: "private" }, owner, 201);
  assert.equal(created.canRegisterNew, true);
  const { tournament: firstRegistration } = await send(`/${created.id}`, { action: "join", decks }, owner);
  assert.deepEqual(postedPlayers.at(-1), { id: "7002", name: "organizer" });

  remoteTournaments.set("7003", makeRemote("7003", { state: "underway", private: false }));
  remotePlayers.set("7003", [{ id: "13", attributes: { name: "Already in the bracket" } }]);
  const underway = await send("", { mode, id: randomUUID(), reference: "7003" }, owner, 201);
  assert.equal(underway.canRegisterNew, false);
  assert.equal(underway.canClaimChallongeEntry, true);
  await send(`/${underway.id}`, { action: "join", name: "Late guest", decks }, guest, 403);
  const { tournament: selfClaim } = await send(`/${underway.id}`, {
    action: "join", decks, challongePlayerId: underway.players[0].id,
  }, owner);
  assert.equal(selfClaim.viewerId, underway.players[0].id);
  assert.equal(postedPlayers.length, 3);

  remoteTournaments.set("7004", makeRemote("7004", { state: "underway", tournament_type: "single elimination" }));
  remotePlayers.set("7004", ["21", "22", "23"].map(id => ({ id, attributes: { name: `Player ${id}` } })));
  const pairing = (id, round, state, p1, p2, scores, winner_id) => ({ id, attributes: {
    round, state, scores, winner_id, relationships: { player1: { data: { id: p1 } }, player2: { data: { id: p2 } } },
  } });
  remoteMatches.set("7004", [pairing("91", 1, "complete", "21", "22", "2 - 0", "21"), pairing("92", 2, "open", "21", "23")]);
  const linkedBracket = await send("", { mode, id: randomUUID(), reference: "7004" }, owner, 201);
  const [semi, oldFinal] = linkedBracket.matches;
  const correction = { action: "resolve", scope: "match", matchId: semi.id, result: "p2", p1: 0, p2: 2 };
  const { tournament: corrected } = await send(`/${linkedBracket.id}`, correction, owner);
  assert.deepEqual(matchWrites, ["reopen", "score"]);
  assert.equal(corrected.matches.find(match => match.id === semi.id).sync, "synced");
  assert.equal(corrected.matches.find(match => match.id === oldFinal.id).superseded, true);
  assert.equal(corrected.matches.find(match => match.round === 2 && !match.superseded).p1, semi.p2);

  const createdPath = `/${created.id}`;
  remotePlayers.set("7002", []);
  const { tournament: afterWithdrawal } = await send(createdPath, { action: "sync" }, owner);
  assert.equal(afterWithdrawal.organizer, true);
  assert.equal(afterWithdrawal.players.find(player => player.id === firstRegistration.viewerId).active, false);
  assert.equal(afterWithdrawal.canJoin, true);
  assert.equal(afterWithdrawal.canRegisterNew, true);
  const { tournament: newRegistration } = await send(createdPath, { action: "join", decks }, owner);
  assert.notEqual(newRegistration.viewerId, firstRegistration.viewerId);
  assert.equal(newRegistration.organizer, true);
  assert.equal(newRegistration.canJoin, false);
  assert.deepEqual(newRegistration.players.filter(player => player.active).map(player => player.id), [newRegistration.viewerId]);
  const archived = newRegistration.players.find(player => player.id === firstRegistration.viewerId);
  assert.equal(archived.own, true);
  assert.deepEqual(archived.decks, firstRegistration.players.find(player => player.id === firstRegistration.viewerId).decks);
  assert.equal(remotePlayers.get("7002").length, 1);
  await send(createdPath, { action: "join", decks }, owner, 409);

  remoteTournaments.get("7002").attributes.state = "underway";
  remotePlayers.set("7002", [{ id: "77", attributes: { name: "Organizer’s replacement" } }]);
  const { tournament: relink } = await send(createdPath, { action: "sync" }, owner);
  assert.equal(relink.canRegisterNew, false);
  assert.equal(relink.canClaimChallongeEntry, true);
  await send(createdPath, { action: "join", decks }, owner, 403);
  const replacement = relink.players.find(player => player.active);
  const { tournament: claimedAgain } = await send(createdPath, { action: "join", decks, challongePlayerId: replacement.id }, owner);
  assert.equal(claimedAgain.viewerId, replacement.id);
  assert.equal(claimedAgain.canJoin, false);
  assert.equal(remotePlayers.get("7002").length, 1);
  const { tournament: publishedArchive } = await send(createdPath, { action: "publish", deckId: archived.decks[0].id, published: true }, owner);
  assert.equal(publishedArchive.players.find(player => player.id === archived.id).decks[0].published, true);
});
