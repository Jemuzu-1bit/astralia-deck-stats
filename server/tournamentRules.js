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
export function gameReports(game) {
  if (game.reports) return game.reports;
  const proposal = game.proposal;
  if (!proposal) return {};
  return Object.fromEntries(seats.filter(seat => proposal.by === seat || game.confirmations?.includes(seat))
    .map(seat => [seat, proposal.result]));
}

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
    id: randomUUID(), externalId, round, p1, p2, bans: {}, games: p2 ? [newGame()] : [],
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
  tournament.matches.push(...pairs.map(([p1, p2]) => {
    const match = newMatch(round, p1, p2);
    openMatch(tournament, match);
    return match;
  }));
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

export function openMatch(tournament, match) {
  if (tournament.phase !== "started" || !match.p2 || match.status !== "bans"
    || (match.remoteState && match.remoteState !== "open")) return;
  if (!seats.every(seat => {
    const player = participant(tournament, match[seat]);
    return player?.userId && player.active !== false && player.decks.length === 3;
  })) return;
  match.order ??= banOrder(tournament, match);
  if (!currentGame(match)) match.games.push(newGame());
}

export function availableDecks(tournament, match, seat) {
  const blocked = new Set([match.bans[otherSeat(seat)]]);
  for (const game of match.games) {
    if (game.result === seat || game.result === "draw") blocked.add(game.decks[seat]);
  }
  return deckIds(tournament, match, seat).filter(id => !blocked.has(id));
}

function newGame() {
  return { id: randomUUID(), roomCode: `T${randomBytes(8).toString("hex").toUpperCase()}`, decks: {}, result: null };
}

function chooseDecks(tournament, match, game = newGame()) {
  match.status = "decks";
  // A single eligible deck is the mandatory choice, including after a win or draw.
  for (const seat of seats) {
    const available = availableDecks(tournament, match, seat);
    if (available.length === 1) game.decks[seat] = available[0];
  }
  if (currentGame(match) !== game) match.games.push(game);
  prepareRoom(match);
}

function prepareRoom(match) {
  const game = currentGame(match);
  if (game.decks.p1 && game.decks.p2) {
    game.roomCode ??= `T${randomBytes(8).toString("hex").toUpperCase()}`;
    match.status = "play";
  }
}

function finishMatch(match, result) {
  match.result = result;
  match.status = "complete";
  if (match.externalId) match.sync = "pending";
}

function endSeries(tournament, match) {
  const p1 = wins(match, "p1");
  const p2 = wins(match, "p2");
  if (p1 < 2 && p2 < 2 && seats.every(seat => availableDecks(tournament, match, seat).length)) return false;
  const outcome = p1 === p2 ? "draw" : (p1 > p2 ? "p1" : "p2");
  if (outcome === "draw" && tournament.format !== "swiss") match.status = "decision";
  else finishMatch(match, outcome);
  return true;
}

function saveGameResult(tournament, match, result) {
  currentGame(match).result = result;
  if (!endSeries(tournament, match)) chooseDecks(tournament, match);
}

function correctGame(tournament, match, input) {
  const index = input.gameId ? match.games.findIndex(game => game.id === input.gameId) : match.games.length - 1;
  const game = match.games[index];
  requireTournament(game?.decks.p1 && game.decks.p2, "Choose a game with both decks selected.");
  if (game.result === input.result) return;
  delete match.score;
  match.result = null;
  game.result = input.result;
  game.organizerResult = true;
  const following = match.games.splice(index + 1);
  for (const next of following) {
    if (endSeries(tournament, match) || seats.some(seat => next.decks[seat]
      && !availableDecks(tournament, match, seat).includes(next.decks[seat]))) break;
    match.games.push(next);
    if (!next.result) {
      match.status = next.dispute ? "disputed" : "decks";
      if (!next.dispute) chooseDecks(tournament, match, next);
    }
  }
  const archived = following.slice(match.games.length - index - 1);
  if (archived.length) match.cancelledGames = [...(match.cancelledGames ?? []), ...archived];
  if (currentGame(match).result && !endSeries(tournament, match)) chooseDecks(tournament, match);
}

function rebuildFollowingRounds(tournament, correctedMatch) {
  const later = tournament.matches.filter(match => !match.superseded && match.round > correctedMatch.round);
  if (!correctedMatch.result) {
    for (const match of later) match.superseded = true;
    tournament.phase = "started";
    return;
  }
  for (const round of new Set(later.map(match => match.round).sort((a, b) => a - b))) {
    const previous = tournament.matches.filter(match => !match.superseded && match.round < round);
    const rebuilt = { ...tournament, phase: "started", matches: [...previous] };
    advanceTournament(rebuilt);
    const old = later.filter(match => match.round === round);
    const replacements = rebuilt.matches.slice(previous.length).map(next => old.find(match =>
      (match.p1 === next.p1 && match.p2 === next.p2) || (match.p1 === next.p2 && match.p2 === next.p1)) ?? next);
    if (replacements.length === old.length && replacements.every(match => old.includes(match))) continue;
    for (const match of later) if (match.round >= round && !replacements.includes(match)) match.superseded = true;
    tournament.matches = [...tournament.matches.filter(match => !replacements.includes(match)), ...replacements];
    tournament.phase = rebuilt.phase;
    return;
  }
}

export function resolveMatch(tournament, match, input) {
  requireTournament(outcomes.includes(input.result), "Choose a valid result.");
  const previous = { result: match.result, p1: wins(match, "p1"), p2: wins(match, "p2") };
  if (input.scope === "game") {
    correctGame(tournament, match, input);
  } else {
    requireTournament(match.p2 && (input.result !== "draw" || tournament.format === "swiss"), "This bracket requires a winner.");
    const scores = seats.map(seat => input[seat]);
    requireTournament(scores.every(score => Number.isInteger(score) && score >= 0 && score <= 2), "Enter scores from zero to two.");
    requireTournament(scores[0] === scores[1] && tournament.format !== "swiss"
      || input.result === (scores[0] === scores[1] ? "draw" : scores[0] > scores[1] ? "p1" : "p2"), "The score must match the result.");
    match.score = { p1: scores[0], p2: scores[1] };
    finishMatch(match, input.result);
  }
  if (previous.result === match.result && seats.every(seat => previous[seat] === wins(match, seat))) return;
  if (match.externalId) {
    match.sync = "pending";
    match.overrideRemote = true;
    delete match.preferRemote;
    if (match.remoteState === "complete" && previous.result !== match.result) match.reopenRemote = true;
  } else if (previous.result) {
    rebuildFollowingRounds(tournament, match);
  }
}

export function actOnMatch(tournament, match, seat, input) {
  requireTournament(seat, "Only the players in this match can do that.", 403);
  requireTournament(tournament.phase === "started" && !match.result, "This match is unavailable.");
  const opponent = otherSeat(seat);
  const game = currentGame(match);
  switch (input.action) {
    case "prepare":
      openMatch(tournament, match);
      requireTournament(match.status === "bans" && match.order, "Both players must claim their place and register three decks.");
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
      if (match.bans[opponent]) chooseDecks(tournament, match, game);
      break;
    case "pick":
      requireTournament(match.status === "decks" && !game.decks[seat] && (match.order.first !== seat || game.decks[opponent]), "It is not your turn to choose.");
      requireTournament(availableDecks(tournament, match, seat).includes(input.deckId), "That deck is unavailable.");
      game.decks[seat] = input.deckId;
      prepareRoom(match);
      break;
    case "propose":
    case "report": {
      requireTournament(match.status === "play" && game?.id === input.gameId, "This game has ended.");
      requireTournament(outcomes.includes(input.result), "Choose a valid result.");
      game.reports = gameReports(game);
      requireTournament(!game.reports[seat], "You already reported this game.");
      game.reports[seat] = input.result;
      if (game.reports[opponent] === input.result) saveGameResult(tournament, match, input.result);
      break;
    }
    case "confirm": {
      requireTournament(match.status === "play" && game?.id === input.gameId, "There is no result to confirm.");
      const reports = gameReports(game);
      requireTournament(reports.p1 && reports.p2 && reports.p1 !== reports.p2, "There are no conflicting reports to confirm.");
      requireTournament(Object.values(reports).includes(input.result), "Choose one of the reported results.");
      game.reconciliations ??= {};
      game.reconciliations[seat] = input.result;
      if (game.reconciliations[opponent] === input.result) saveGameResult(tournament, match, input.result);
      break;
    }
    case "dispute":
      requireTournament(match.status === "play" && game?.id === input.gameId, "This game has ended.");
      match.status = "disputed";
      game.dispute = { by: seat, reason: typeof input.reason === "string" ? input.reason.trim().slice(0, 500) : "" };
      break;
    default:
      throw new TournamentError("Unknown match action.");
  }
}
