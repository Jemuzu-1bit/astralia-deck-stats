import { createHash, randomBytes, randomUUID } from "node:crypto";
import express from "express";
import {
  actOnMatch, advanceTournament, availableDecks, currentGame, gameReports, matchById, openMatch, participant, plannedTournamentRounds, playerSeat,
  requireTournament, resolveMatch, standings, tournamentDeck, TournamentError, tournamentFormats, wins,
} from "./tournamentRules.js";
import { assertChallongeRegistration, challongeConnected, connectChallonge, finishChallongeAuth, mergeChallonge, setupChallongeTournament, syncChallonge } from "./tournamentChallonge.js";
import { listTournaments, loadLinkedTournament, loadTournament, tournamentDb, tournamentGuest, tournamentIdPattern, tournamentUser, updateTournament } from "./tournamentStore.js";
import { closeTournamentRoom, decodeRoom } from "./roomStore.js";

const hash = value => createHash("sha256").update(value).digest("base64url");
const inviteToken = () => randomBytes(24).toString("base64url");
const inviteHash = value => typeof value === "string" && /^[\w-]{32}$/.test(value) ? hash(value) : null;
const ownPlayer = (state, user) => user && state.players.find(player => player.userId === user.id && Boolean(player.guest) === Boolean(user.guest));
const unclaimedChallongePlayer = player => Boolean(player?.externalId && player.active !== false && !player.userId);
const invitePlayer = (state, token) => {
  const digest = inviteHash(token);
  return digest && state.players.find(player => unclaimedChallongePlayer(player) && player.inviteHash === digest);
};
const inviteOpen = (state, token) => Boolean(inviteHash(token) && inviteHash(token) === state.joinHash);
const isOwner = (row, user) => Boolean(user && !user.guest && user.id === row.owner_id);
const blocksRegistration = (row, user, player = ownPlayer(row.state, user)) => Boolean(player
  && (player.active !== false || !row.state.externalId || !isOwner(row, user)));
const formerRegistration = (player, user) => player.active === false && !player.userId && player.formerUserId === user.id;
const canView = (row, user, token) => row.state.visibility === "public" || isOwner(row, user) || ownPlayer(row.state, user)
  || row.state.phase !== "complete" && invitePlayer(row.state, token)
  || row.state.phase === "registration" && inviteOpen(row.state, token);
const registrationOpen = (row, user, token) => row.state.phase === "registration"
  && (row.state.visibility === "public" || isOwner(row, user) || inviteOpen(row.state, token));

function registrationEntry(row, user, input) {
  const invited = invitePlayer(row.state, input.invite);
  if (input.challongePlayerId === undefined) return invited;
  requireTournament(isOwner(row, user) && row.state.externalId && !invited, "Use a personal invitation to claim your Challonge entry.", 403);
  const player = participant(row.state, input.challongePlayerId);
  requireTournament(unclaimedChallongePlayer(player), "Choose an unclaimed Challonge entry.", 409);
  return player;
}

function tournamentActor(row, account, guest) {
  if (isOwner(row, account) || ownPlayer(row.state, account)) return account;
  if (ownPlayer(row.state, guest)) return guest;
  return account || guest;
}

function visibleDeck(deck, full) {
  const { initiative, personaCost, ...visible } = deck;
  if (full || deck.published) return visible;
  const { id, name, faction, protagonist, published } = visible;
  return { id, name, faction, protagonist, published };
}

function tournamentStandings(state) {
  const rows = standings(state);
  if (!state.externalId) return rows.map(({ opponents, ...entry }, index) => ({ ...entry, rank: index + 1 }));
  const participants = new Map(state.players.map(player => [player.externalId, player]));
  return (state.remoteStandings ?? []).flatMap(entry => {
    const player = participants.get(entry.externalId);
    if (!player) return [];
    const { stats } = entry;
    const local = rows.find(row => row.id === player.id);
    return [{
      id: player.id, name: player.name, rank: entry.rank,
      points: stats.custom ?? stats.points_scored ?? null,
      wins: stats.wins ?? local?.wins ?? 0, draws: stats.ties ?? local?.draws ?? 0,
      losses: stats.losses ?? local?.losses ?? 0, byes: stats.byes ?? local?.byes ?? 0,
      tiebreak: stats.median_buchholz ?? stats.tie_break_points ?? null,
    }];
  }).sort((a, b) => a.rank - b.rank);
}

export function tournamentView(row, user, token) {
  const state = row.state;
  const organizer = isOwner(row, user);
  const viewer = ownPlayer(state, user);
  const registered = blocksRegistration(row, user, viewer);
  const invitation = invitePlayer(state, token);
  const canRegisterNew = !registered && registrationOpen(row, user, token);
  const canClaimChallongeEntry = organizer && !registered && state.phase !== "complete" && Boolean(state.externalId)
    && state.players.some(unclaimedChallongePlayer);
  const canJoin = Boolean(!registered && (
    invitation && state.phase !== "complete"
    || canRegisterNew || canClaimChallongeEntry
  ));
  const matches = state.matches.filter(match => !match.superseded || organizer || (viewer && playerSeat(state, match, user.id)));
  return {
    id: row.id, revision: row.revision, name: state.name, description: state.description, format: state.format,
    visibility: state.visibility, phase: state.phase, mode: state.mode, rounds: plannedTournamentRounds(state),
    automaticRounds: !state.externalId && state.format === "swiss" && state.rounds == null,
    externalUrl: state.externalUrl, syncedAt: state.syncedAt, syncError: state.syncError,
    syncing: state.syncLeaseUntil > Date.now(),
    organizer, viewerId: viewer?.id, viewerIsGuest: Boolean(viewer?.guest), canJoin, canRegisterNew, canClaimChallongeEntry,
    invitation: invitation?.name,
    players: state.players.map(player => ({
      id: player.id, name: player.name, claimed: Boolean(player.userId), active: player.active !== false,
      pendingRegistration: player.pendingRegistration, own: viewer?.id === player.id || (organizer && formerRegistration(player, user)),
      decks: player.decks.map(deck => visibleDeck(deck, organizer || viewer?.id === player.id)),
    })),
    standings: tournamentStandings(state),
    matches: matches.map(match => {
      const seat = playerSeat(state, match, user?.id);
      const opponent = seat && participant(state, match[seat === "p1" ? "p2" : "p1"]);
      const showLineup = viewer && viewer.active !== false && opponent && opponent.active !== false
        && state.phase === "started" && !match.result && !match.superseded
        && (!match.remoteState || match.remoteState === "open")
        && ["bans", "decks", "play"].includes(match.status) && !currentGame(match)?.result;
      return {
        id: match.id, round: match.round, p1: match.p1, p2: match.p2, bans: match.bans,
        status: match.status, result: match.result, score: { p1: wins(match, "p1"), p2: wins(match, "p2") },
        sync: match.sync, superseded: match.superseded, order: match.order, remoteState: match.remoteState,
        seat, available: seat ? availableDecks(state, match, seat) : [],
        ...(showLineup ? { opponentLineup: opponent.decks.map(({ id, persona }) => ({ id, persona })) } : {}),
        games: match.games.map(game => {
          const reports = gameReports(game);
          const showReports = (!seat && organizer) || (seat && reports.p1 && reports.p2);
          return {
            id: game.id, decks: game.decks, result: game.result, organizerResult: game.organizerResult,
            ...((organizer || seat) ? {
              reports: showReports ? reports : seat && reports[seat] ? { [seat]: reports[seat] } : {},
              awaitingResult: Object.keys(reports).length > 0, reconciliations: game.reconciliations, dispute: game.dispute,
            } : {}),
            ...(seat && !match.superseded ? { roomCode: game.roomCode } : {}),
          };
        }),
      };
    }),
  };
}

function validateSwissRounds(rounds) {
  requireTournament(rounds === null || (Number.isInteger(rounds) && rounds >= 1 && rounds <= 15),
    "Use automatic rounds or enter a number from 1 to 15.");
}

async function createTournament(user, input) {
  requireTournament(tournamentIdPattern.test(input.id), "Invalid tournament identifier.");
  requireTournament(["independent", "challonge", "import"].includes(input.mode), "Choose how to create the tournament.");
  const name = typeof input.name === "string" ? input.name.trim() : "";
  const description = typeof input.description === "string" ? input.description.trim().slice(0, 3000) : "";
  const rounds = input.format === "swiss" && input.mode !== "import" ? input.rounds ?? null : null;
  const options = { ...input, name, description, rounds };
  if (input.mode !== "import") {
    requireTournament(name && name.length <= 100 && tournamentFormats.includes(input.format), "Enter a name and a valid format.");
    requireTournament(["private", "public"].includes(input.visibility), "Choose the tournament visibility.");
    validateSwissRounds(rounds);
  }
  const existing = await loadTournament(input.id);
  if (existing) {
    requireTournament(isOwner(existing, user), "This tournament already exists.", 409);
    return existing;
  }
  const state = {
    name, description, mode: input.mode, format: input.format, rounds,
    visibility: input.visibility || "private", phase: "registration", players: [], matches: [],
  };
  if (input.mode !== "independent") {
    const data = await setupChallongeTournament(user.id, options);
    mergeChallonge(state, data);
    const linked = await loadLinkedTournament(state.externalId);
    if (linked) {
      requireTournament(isOwner(linked, user), "This Challonge tournament is already linked to another organizer.", 409);
      return linked;
    }
  }
  try {
    const [row] = await tournamentDb("tournaments", { method: "POST", prefer: "return=representation", data: {
      id: input.id, owner_id: user.id, name: state.name, format: state.format,
      phase: state.phase, visibility: state.visibility, external_id: state.externalId, state,
    } });
    return row;
  } catch (error) {
    if (error.status !== 409 || !state.externalId) throw error;
    const linked = await loadLinkedTournament(state.externalId);
    if (linked && isOwner(linked, user)) return linked;
    throw error;
  }
}

function enterTournament(row, user, input) {
  const { state } = row;
  const previous = ownPlayer(state, user);
  requireTournament(!blocksRegistration(row, user, previous), "You already have a place in this tournament.", 409);
  const linked = registrationEntry(row, user, input);
  requireTournament(linked ? state.phase !== "complete" : registrationOpen(row, user, input.invite),
    "Registration is unavailable. Ask the organizer for an invitation.", 403);
  requireTournament(Array.isArray(input.decks) && input.decks.length === 3, "Choose three tournament decks.");
  const decks = input.decks.map(deck => tournamentDeck(deck));
  requireTournament(new Set(decks.map(deck => deck.faction)).size === 3, "Choose three different Chronicles.");
  const guestName = typeof input.name === "string" ? input.name.trim().replace(/\s+/g, " ") : "";
  if (user.guest && !linked) requireTournament(guestName && guestName.length <= 60, "Enter a player name up to 60 characters.");
  if (previous) {
    previous.formerUserId = previous.userId;
    delete previous.userId;
  }
  if (linked) {
    Object.assign(linked, { userId: user.id, guest: user.guest, decks, inviteHash: undefined });
    delete linked.formerUserId;
  } else state.players.push({
    id: randomUUID(), userId: user.id, guest: user.guest, name: user.guest ? guestName : user.name, decks,
    pendingRegistration: Boolean(state.externalId),
  });
  for (const match of state.matches) if (!match.superseded) openMatch(state, match);
}

async function matchAction(row, user, input, backend) {
  const { state } = row;
  const match = matchById(state, input.matchId);
  requireTournament(!match.superseded, "This match has been superseded by a new pairing.", 409);
  if (input.action === "resolve-order") {
    requireTournament(isOwner(row, user) && match.order?.disputed && ["p1", "p2"].includes(input.seat), "The organizer must resolve this draw.", 403);
    match.order = { ...match.order, first: input.seat, disputed: false, resolved: true };
    return;
  }
  if (input.action === "resolve") {
    requireTournament(isOwner(row, user), "Only the organizer can resolve a match.", 403);
    requireTournament(state.phase !== "registration", "Start the tournament first.");
    resolveMatch(state, match, input);
    return;
  }
  if (input.action === "use-remote") {
    requireTournament(isOwner(row, user) && match.sync === "conflict", "A Challonge result must be in conflict.", 403);
    match.preferRemote = true;
    match.sync = "pending";
    return;
  }
  if (["report", "propose", "confirm", "dispute"].includes(input.action)) {
    const game = currentGame(match);
    requireTournament(game && game.id === input.gameId && match.status === "play", "This game is unavailable.", 409);
    if (!Object.keys(gameReports(game)).length) {
      const room = game.roomCode && decodeRoom(await backend.get(game.roomCode));
      requireTournament(room?.started && room.tournament?.gameId === input.gameId, "Start this game before reporting it.");
    }
  }
  requireTournament(!match.remoteState || match.remoteState === "open", "Challonge has not opened this match.", 409);
  actOnMatch(state, match, ownPlayer(state, user) && playerSeat(state, match, user.id), input);
}

export async function tournamentRoomForPlayer(payload) {
  const account = await tournamentUser(payload?.accessToken, false);
  const guest = tournamentGuest(payload?.guestToken);
  requireTournament(account || guest, "Join the tournament to play this game.", 401);
  const row = await loadTournament(payload?.tournamentId);
  requireTournament(row, "Tournament not found.", 404);
  const user = tournamentActor(row, account, guest);
  const match = matchById(row.state, payload?.matchId);
  const seat = ownPlayer(row.state, user) && playerSeat(row.state, match, user.id);
  const game = currentGame(match);
  requireTournament(seat && row.state.phase === "started" && !match.superseded && match.status === "play"
    && (!match.remoteState || match.remoteState === "open") && game?.id === payload?.gameId && game.roomCode,
    "This tournament game is unavailable.", 403);
  const player = participant(row.state, match[seat]);
  const deck = player.decks.find(entry => entry.id === game.decks[seat]);
  requireTournament(deck, "This game has no locked deck.", 409);
  return {
    code: game.roomCode, seat, name: player.name, roomName: row.state.name, deck, guest: Boolean(user.guest),
    tournament: { id: row.id, matchId: match.id, gameId: game.id },
  };
}

function activeRooms(tournament) {
  if (tournament.phase !== "started") return new Set();
  return new Set(tournament.matches.flatMap(match => {
    const game = currentGame(match);
    return !match.superseded && !match.result && (!match.remoteState || match.remoteState === "open")
      && ["play", "disputed"].includes(match.status) && game?.roomCode ? [game.roomCode] : [];
  }));
}

async function closeReplacedRooms(backend, previous, tournament) {
  const remaining = activeRooms(tournament);
  const closed = [...previous].filter(code => !remaining.has(code));
  const results = await Promise.allSettled(closed.map(code => closeTournamentRoom(backend, code)));
  if (results.some(result => result.status === "rejected")) console.error("Could not close a replaced tournament game room.");
}

export function registerTournamentRoutes(app, backend) {
  const router = express.Router();
  router.use(express.json({ limit: "96kb" }));
  router.use((_req, res, next) => {
    res.set({
      "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer",
      "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "Authorization, Content-Type, X-Tournament-Invite, X-Tournament-Guest",
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    });
    if (_req.method === "OPTIONS") { res.sendStatus(204); return; }
    next();
  });
  const identity = (req, required) => tournamentUser(req.get("authorization")?.match(/^Bearer (\S+)$/i)?.[1], required);
  const guestIdentity = req => tournamentGuest(req.get("x-tournament-guest"));
  router.get("/", async (req, res) => {
    const account = await identity(req, false);
    const offset = Number(req.query.offset || 0);
    requireTournament(Number.isSafeInteger(offset) && offset >= 0, "Invalid page.");
    res.json(await listTournaments(account, guestIdentity(req), offset, req.query.archive === "1"));
  });
  router.post("/", async (req, res) => {
    const user = await identity(req);
    const row = await createTournament(user, req.body ?? {});
    res.status(201).json(tournamentView(row, user));
  });
  router.get("/challonge", async (req, res) => {
    const user = await identity(req);
    res.json({ connected: await challongeConnected(user.id) });
  });
  router.post("/challonge", async (req, res) => {
    const user = await identity(req);
    if (req.body?.action === "connect") res.json({ url: await connectChallonge(user.id) });
    else {
      await finishChallongeAuth(user.id, req.body ?? {});
      res.json({ connected: true });
    }
  });
  router.get("/:id", async (req, res) => {
    const account = await identity(req, false);
    let row = await loadTournament(req.params.id);
    const user = row && tournamentActor(row, account, guestIdentity(req));
    const token = req.get("x-tournament-invite");
    requireTournament(row && canView(row, user, token), "Tournament not found or an invitation is required.", 404);
    if (req.query.sync === "1" && (isOwner(row, user) || ownPlayer(row.state, user))
      && row.state.externalId && (row.state.phase !== "complete" || row.state.matches.some(match => match.sync === "pending"))
      && !(row.state.nextSyncAt > Date.now())) {
      const rooms = activeRooms(row.state);
      row = await syncChallonge(row.id);
      await closeReplacedRooms(backend, rooms, row.state);
    }
    res.json(tournamentView(row, user, token));
  });
  router.post("/:id", async (req, res) => {
    const account = await identity(req, false);
    const guest = guestIdentity(req);
    requireTournament(account || guest, "Join as a guest or sign in with Discord to continue.", 401);
    const input = req.body ?? {};
    const token = req.get("x-tournament-invite");
    let share;
    if (input.action === "edit-deck" || input.action === "join") {
      const current = await loadTournament(req.params.id);
      const currentActor = current && tournamentActor(current, account, guest);
      if (current?.state.externalId && canView(current, currentActor, token)) {
        const enrolled = ownPlayer(current.state, currentActor);
        const needsRegistration = input.action === "edit-deck" ? enrolled && enrolled.active !== false
          : !blocksRegistration(current, currentActor, enrolled) && !registrationEntry(current, currentActor, { ...input, invite: token });
        if (needsRegistration && current.state.phase === "registration") {
          await assertChallongeRegistration(current.owner_id, current.state.externalId);
        }
      }
    }
    let previousRooms;
    let row = await updateTournament(req.params.id, async row => {
      const { state } = row;
      previousRooms = activeRooms(state);
      const user = tournamentActor(row, account, guest);
      const owner = isOwner(row, user);
      const player = ownPlayer(state, user);
      requireTournament(canView(row, user, token), "Tournament not found or an invitation is required.", 404);
      switch (input.action) {
        case "join":
          enterTournament(row, user, { ...input, invite: token });
          break;
        case "edit-deck": {
          requireTournament(player && state.phase === "registration" && player.active !== false, "The lineup is locked.", 409);
          const index = player.decks.findIndex(entry => entry.id === input.deckId);
          requireTournament(index >= 0 && player.decks[index].updatedAt === input.version, "Reload the lineup before editing.", 409);
          const updated = tournamentDeck(input.deck, player.decks[index]);
          requireTournament(player.decks.every((entry, slot) => slot === index || entry.faction !== updated.faction), "Choose a different Chronicle.");
          player.decks[index] = updated;
          break;
        }
        case "publish": {
          requireTournament(!user.guest, "Sign in with Discord to publish in Public decks.", 403);
          requireTournament(state.phase !== "registration", "The lineup must be locked before publishing.");
          const ownLineups = state.players.filter(entry => entry === player || (owner && formerRegistration(entry, user)));
          const deck = ownLineups.flatMap(entry => entry.decks).find(entry => entry.id === input.deckId);
          requireTournament(deck && typeof input.published === "boolean", "Choose one of your tournament decks.");
          if (deck.published === input.published) return { skip: true };
          deck.published = input.published;
          return { publication: { ...deck, ownerId: user.id, visibility: deck.published ? "public" : "private" } };
        }
        case "invite": {
          requireTournament(owner && state.phase !== "complete", "Only the organizer can issue this invitation.", 403);
          share = inviteToken();
          if (input.playerId) {
            const invited = participant(state, input.playerId);
            requireTournament(unclaimedChallongePlayer(invited), "Choose an unclaimed Challonge participant.");
            invited.inviteHash = hash(share);
          } else {
            requireTournament(state.phase === "registration", "Registrations are closed.");
            state.joinHash = hash(share);
          }
          break;
        }
        case "visibility":
          requireTournament(owner && !state.externalId && ["public", "private"].includes(input.visibility), "Manage the visibility on the tournament’s host.", 403);
          state.visibility = input.visibility;
          if (input.visibility === "private") delete state.joinHash;
          break;
        case "advance":
          requireTournament(owner && !state.externalId, "Manage rounds on the tournament’s host.", 403);
          advanceTournament(state);
          break;
        case "set-rounds":
          requireTournament(owner && !state.externalId && state.format === "swiss" && state.phase === "registration",
            "The organizer can set Swiss rounds before the tournament starts.", 403);
          validateSwissRounds(input.rounds);
          state.rounds = input.rounds;
          break;
        case "sync":
          requireTournament(owner && state.externalId, "Only the organizer can request synchronization.", 403);
          return { skip: true };
        default:
          await matchAction(row, user, input, backend);
      }
    });
    const match = row.state.matches.find(entry => entry.id === input.matchId);
    if (row.state.externalId && (input.action === "sync" || input.action === "join" || input.action === "use-remote" || match?.sync === "pending")) {
      row = await syncChallonge(row.id, true);
    }
    await closeReplacedRooms(backend, previousRooms, row.state);
    res.json({ tournament: tournamentView(row, tournamentActor(row, account, guest), token), invite: share });
  });
  router.use((error, _req, res, _next) => {
    if (error instanceof TournamentError) res.status(error.status).json({ error: error.message });
    else if (error.status === 413 || error instanceof SyntaxError) res.status(error.status === 413 ? 413 : 400).json({ error: "Invalid tournament request." });
    else {
      console.error("Tournament request failed", error.name);
      res.status(500).json({ error: "The tournament request could not be completed." });
    }
  });
  app.use("/api/game/tournaments", router);
}
