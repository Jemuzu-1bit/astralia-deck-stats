import { randomBytes, randomInt, randomUUID } from "node:crypto";
import { checkTournamentDeck } from "../client/src/domain/tournamentDeck.js";
import { getTournamentCard } from "./cardStats.js";

export const tournamentFormats = ["swiss", "single elimination"];
export const outcomes = ["p1", "p2", "draw"];
const seats = ["p1", "p2"];

export class TournamentError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

export function requireTournament(condition, message, status) {
  if (!condition) throw new TournamentError(message, status);
}

export function tournamentDeck(input, existing, now = Date.now()) {
  const name = typeof input?.name === "string" ? input.name.trim() : "";
  requireTournament(name && name.length <= 100, "Enter a deck name.");
  const legality = checkTournamentDeck(input, getTournamentCard);
  requireTournament(!legality.issue, legality.issue);
  return {
    id: existing?.id ?? randomUUID(),
    name,
    description: typeof input.description === "string" ? input.description.trim().slice(0, 5000) : "",
    faction: input.faction,
    protagonist: input.protagonist.toLowerCase(),
    persona: input.persona.map(id => id.toLowerCase()),
    deck: input.deck.map(({ id, qty }) => ({ id: id.toLowerCase(), qty })),
    updatedAt: Math.max(now, (existing?.updatedAt || 0) + 1),
    initiative: legality.initiative,
    personaCost: legality.personaCost,
    published: false,
  };
}

export function participant(tournament, id) {
  return tournament.players.find(player => player.id === id);
}

export function matchById(tournament, id) {
  const match = tournament.matches.find(entry => entry.id === id);
  requireTournament(match, "Match not found.", 404);
  return match;
}

export function playerSeat(tournament, match, userId) {
  return userId && seats.find(seat => participant(tournament, match[seat])?.userId === userId);
}

const otherSeat = seat => seat === "p1" ? "p2" : "p1";
const deckIds = (tournament, match, seat) => participant(tournament, match[seat])?.decks.map(deck => deck.id) ?? [];
export const currentGame = match => match.games.at(-1);
export const wins = (match, seat) => match.score?.[seat] ?? match.games.filter(game => game.result === seat).length;

export function standings(tournament) {
  const rows = new Map(tournament.players.filter(player => player.active !== false).map(player => [
    player.id, { id: player.id, name: player.name, points: 0, wins: 0, draws: 0, losses: 0, byes: 0, tiebreak: 0, opponents: [] },
  ]));
  for (const match of tournament.matches) {
    if (match.superseded) continue;
    const p1 = rows.get(match.p1);
    const p2 = rows.get(match.p2);
    if (p1 && p2) {
      p1.opponents.push(p2.id);
      p2.opponents.push(p1.id);
    }
    if (!match.result) continue;
    if (match.result === "draw") {
      for (const row of [p1, p2]) if (row) { row.draws++; row.points++; }
    } else {
      const winner = match.result === "p1" ? p1 : p2;
      const loser = match.result === "p1" ? p2 : p1;
      if (winner) {
        winner.wins++;
        winner.points += 3;
        if (!match.p2) winner.byes++;
      }
      if (loser) loser.losses++;
    }
  }
  for (const row of rows.values()) {
    row.tiebreak = row.opponents.reduce((sum, id) => sum + rows.get(id).points, 0);
  }
  return [...rows.values()].sort((a, b) => b.points - a.points || b.tiebreak - a.tiebreak || a.id.localeCompare(b.id));
}

export function newMatch(round, p1, p2, externalId) {
  return {
    id: randomUUID(), externalId, round, p1, p2, bans: {}, games: [],
    status: p2 ? "bans" : "complete", result: p2 ? null : "p1",
  };
}

function swissPairs(rows) {
  // Prefer players closest in the standings and avoid repeat opponents when possible.
  let attempts = 5000;
  function pair(remaining) {
    if (!remaining.length) return [];
    if (--attempts < 0) return null;
    const [first, ...others] = remaining;
    for (const opponent of others) {
      if (first.opponents.includes(opponent.id)) continue;
      const rest = pair(others.filter(row => row !== opponent));
      if (rest) return [[first.id, opponent.id], ...rest];
    }
    return null;
  }
  const pairs = pair(rows);
  if (pairs) return pairs;
  const remaining = [...rows];
  const fallback = [];
  while (remaining.length) {
    const first = remaining.shift();
    const next = remaining.findIndex(row => !first.opponents.includes(row.id));
    const [opponent] = remaining.splice(Math.max(next, 0), 1);
    fallback.push([first.id, opponent.id]);
  }
  return fallback;
}

export function plannedTournamentRounds(tournament) {
  if (tournament.externalId) return tournament.format === "swiss" ? tournament.rounds ?? 0 : 0;
  if (tournament.format === "swiss" && tournament.rounds != null) return tournament.rounds;
  const activePlayers = tournament.players.filter(player => player.active !== false).length;
  return Math.ceil(Math.log2(Math.max(1, activePlayers)));
}

export function advanceTournament(tournament) {
  requireTournament(tournament.phase !== "complete", "This tournament has finished.");
  const activeMatches = tournament.matches.filter(match => !match.superseded);
  const rounds = activeMatches.map(match => match.round);
  const round = Math.max(0, ...rounds) + 1;
  const previous = activeMatches.filter(match => match.round === round - 1);
  requireTournament(previous.every(match => match.result), "Resolve every match before advancing.");
  const rows = standings(tournament);
  if (tournament.phase === "registration") {
    requireTournament(rows.length >= 2, "At least two players must register.");
    requireTournament(tournament.players.every(player => player.decks.length === 3), "Every player needs three eligible decks.");
    if (tournament.format === "swiss") tournament.rounds = plannedTournamentRounds(tournament);
    tournament.phase = "started";
  }
  let pairs;
  if (tournament.format === "swiss") {
    if (round > tournament.rounds) { tournament.phase = "complete"; return; }
    let bye;
    if (rows.length % 2) {
      const fewestByes = Math.min(...rows.map(row => row.byes));
      const index = rows.findLastIndex(row => row.byes === fewestByes);
      [bye] = rows.splice(index, 1);
    }
    pairs = swissPairs(rows);
    if (bye) pairs.push([bye.id, null]);
  } else {
    const remaining = round === 1 ? rows.map(row => row.id) : previous.map(match => match[match.result]);
    if (remaining.length === 1) { tournament.phase = "complete"; return; }
    pairs = [];
    const bracketSize = 2 ** Math.ceil(Math.log2(remaining.length));
    for (let index = 0; index < bracketSize / 2; index++) {
      pairs.push([remaining[index], remaining[bracketSize - index - 1] ?? null]);
    }
  }
  tournament.matches.push(...pairs.map(([p1, p2]) => newMatch(round, p1, p2)));
}

function banOrder(tournament, match) {
  const sums = seats.map(seat => participant(tournament, match[seat]).decks.reduce(
    (total, deck) => [total[0] + deck.initiative, total[1] + deck.personaCost], [0, 0],
  ));
  const difference = sums[0][0] - sums[1][0] || sums[0][1] - sums[1][1];
  return {
    first: difference ? (difference > 0 ? "p1" : "p2") : seats[randomInt(2)],
    drawn: difference === 0,
    sums,
  };
}

export function availableDecks(tournament, match, seat) {
  const blocked = new Set([match.bans[otherSeat(seat)]]);
  for (const game of match.games) {
    if (game.result === seat || game.result === "draw") blocked.add(game.decks[seat]);
  }
  return deckIds(tournament, match, seat).filter(id => !blocked.has(id));
}

function addGame(tournament, match) {
  match.status = "decks";
  const game = { id: randomUUID(), decks: {}, confirmations: [], proposal: null, result: null };
  // A single eligible deck is the mandatory choice, including after a win or draw.
  for (const seat of seats) {
    const available = availableDecks(tournament, match, seat);
    if (available.length === 1) game.decks[seat] = available[0];
  }
  match.games.push(game);
  prepareRoom(match);
}

function prepareRoom(match) {
  const game = currentGame(match);
  if (game.decks.p1 && game.decks.p2) {
    game.roomCode = `T${randomBytes(8).toString("hex").toUpperCase()}`;
    match.status = "play";
  }
}

function finishMatch(match, result) {
  match.result = result;
  match.status = "complete";
  if (match.externalId) match.sync = "pending";
}

function saveGameResult(tournament, match, result) {
  const game = currentGame(match);
  game.result = result;
  const p1 = wins(match, "p1");
  const p2 = wins(match, "p2");
  if (p1 >= 2 || p2 >= 2 || seats.some(seat => !availableDecks(tournament, match, seat).length)) {
    const outcome = p1 === p2 ? "draw" : (p1 > p2 ? "p1" : "p2");
    if (outcome === "draw" && tournament.format !== "swiss") match.status = "decision";
    else finishMatch(match, outcome);
  } else addGame(tournament, match);
}

export function resolveMatch(tournament, match, input) {
  requireTournament(outcomes.includes(input.result), "Choose a valid result.");
  if (input.scope === "game") {
    requireTournament(["play", "disputed"].includes(match.status) && currentGame(match)?.roomCode, "There is no game to resolve.");
    saveGameResult(tournament, match, input.result);
    return;
  }
  requireTournament(match.p2 && (input.result !== "draw" || tournament.format === "swiss"), "This bracket requires a winner.");
  const scores = seats.map(seat => input[seat]);
  requireTournament(scores.every(score => Number.isInteger(score) && score >= 0 && score <= 2), "Enter scores from zero to two.");
  requireTournament(scores[0] === scores[1] && tournament.format !== "swiss"
    || input.result === (scores[0] === scores[1] ? "draw" : scores[0] > scores[1] ? "p1" : "p2"), "The score must match the result.");
  const subsequent = tournament.matches.filter(entry => !entry.superseded && entry.round > match.round);
  if (tournament.mode === "independent" && subsequent.length && (match.result !== input.result || seats.some(seat => wins(match, seat) !== input[seat]))) {
    requireTournament(subsequent.every(entry => !entry.order && (!entry.p2 || entry.status === "bans")),
      "A later round has started. Its pairings depend on the existing result.", 409);
    for (const entry of subsequent) entry.superseded = true;
  }
  match.score = { p1: scores[0], p2: scores[1] };
  finishMatch(match, input.result);
}

export function actOnMatch(tournament, match, seat, input) {
  requireTournament(seat, "Only the players in this match can do that.", 403);
  requireTournament(tournament.phase === "started" && !match.result, "This match is unavailable.");
  const opponent = otherSeat(seat);
  const game = currentGame(match);
  switch (input.action) {
    case "prepare":
      requireTournament(match.status === "bans" && match.p2 && seats.every(key => {
        const player = participant(tournament, match[key]);
        return player?.userId && player.active !== false && player.decks.length === 3;
      }), "Both players must claim their place and register three decks.");
      match.order ??= banOrder(tournament, match);
      break;
    case "contest-order":
      requireTournament(match.status === "bans" && match.order?.drawn && !Object.keys(match.bans).length, "The draw has already been used.");
      match.order.disputed = true;
      break;
    case "ban":
      requireTournament(match.status === "bans" && match.order && !match.order.disputed && !match.bans[seat]
        && (match.order.first === seat || match.bans[opponent]), "It is not your turn to ban.");
      requireTournament(deckIds(tournament, match, opponent).includes(input.deckId), "Select an opponent’s registered deck.");
      match.bans[seat] = input.deckId;
      if (match.bans[opponent]) addGame(tournament, match);
      break;
    case "pick":
      requireTournament(match.status === "decks" && !game.decks[seat] && (match.order.first !== seat || game.decks[opponent]), "It is not your turn to choose.");
      requireTournament(availableDecks(tournament, match, seat).includes(input.deckId), "That deck is unavailable.");
      game.decks[seat] = input.deckId;
      prepareRoom(match);
      break;
    case "propose":
      requireTournament(match.status === "play" && game?.id === input.gameId && !game.proposal, "This game already has a report or has ended.");
      requireTournament(outcomes.includes(input.result), "Choose a valid result.");
      game.proposal = { result: input.result, by: seat };
      break;
    case "confirm":
      requireTournament(match.status === "play" && game?.id === input.gameId && game.proposal, "There is no report to confirm.");
      game.confirmations = [...new Set([...game.confirmations, seat])];
      if (game.confirmations.length === 2) saveGameResult(tournament, match, game.proposal.result);
      break;
    case "dispute":
      requireTournament(match.status === "play" && game?.id === input.gameId, "This game has ended.");
      match.status = "disputed";
      game.dispute = { by: seat, reason: typeof input.reason === "string" ? input.reason.trim().slice(0, 500) : "" };
      break;
    default:
      throw new TournamentError("Unknown match action.");
  }
}
