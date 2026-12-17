import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from "node:crypto";
import { newMatch, openMatch, participant, requireTournament, TournamentError, tournamentFormats, wins } from "./tournamentRules.js";
import { tournamentDb, updateTournament } from "./tournamentStore.js";

const origin = "https://api.challonge.com";
const accountTable = "tournament_challonge_accounts";
const scopes = "tournaments:read tournaments:write participants:read participants:write matches:read matches:write";
const registrationStates = ["pending", "checking_in", "checked_in", "accepting_predictions"];
const startedStates = ["underway", "awaiting_review", "group_stages_underway", "group_stages_finalized"];

function settings() {
  const { CHALLONGE_CLIENT_ID: id, CHALLONGE_CLIENT_SECRET: secret, CHALLONGE_REDIRECT_URI: redirect, TOURNAMENT_CREDENTIAL_SECRET: encryption } = process.env;
  requireTournament(id && secret && redirect && encryption?.length >= 32, "Challonge is not configured for this site.", 503);
  return { id, secret, redirect, key: createHash("sha256").update(encryption).digest() };
}

function encodeCredentials(data, key) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(data)), cipher.final()]);
  return [iv, cipher.getAuthTag(), encrypted].map(part => part.toString("base64url")).join(".");
}

function decodeCredentials(value, key) {
  const [iv, tag, body] = value.split(".").map(part => Buffer.from(part, "base64url"));
  const decipher = createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(tag);
  return JSON.parse(Buffer.concat([decipher.update(body), decipher.final()]).toString());
}

export async function connectChallonge(userId) {
  const config = settings();
  const state = randomBytes(32).toString("base64url");
  await tournamentDb(accountTable, {
    method: "POST", query: { on_conflict: "user_id" }, prefer: "resolution=merge-duplicates,return=minimal",
    data: { user_id: userId, oauth_state: state, oauth_expires_at: new Date(Date.now() + 10 * 60000).toISOString() },
  });
  return `${origin}/oauth/authorize?${new URLSearchParams({
    client_id: config.id, redirect_uri: config.redirect, response_type: "code", scope: scopes, state,
  })}`;
}

async function tokenRequest(config, params) {
  const response = await fetch(`${origin}/oauth/token`, {
    method: "POST", body: new URLSearchParams({ client_id: config.id, client_secret: config.secret, ...params }),
    signal: AbortSignal.timeout(8000), redirect: "error",
  });
  requireTournament(response.ok, "Reconnect your organizer’s Challonge account and try again.", 409);
  const token = await response.json();
  requireTournament(token.access_token && token.refresh_token && token.expires_in, "Challonge did not return valid credentials.", 502);
  return { access: token.access_token, refresh: token.refresh_token, expiry: Date.now() + token.expires_in * 1000 };
}

export async function finishChallongeAuth(userId, input) {
  const config = settings();
  requireTournament(typeof input.code === "string" && input.code.length <= 2048
    && typeof input.state === "string" && /^[\w-]{43}$/.test(input.state), "Invalid Challonge authorization.");
  const query = { user_id: `eq.${userId}`, oauth_state: `eq.${input.state}`, oauth_expires_at: `gt.${new Date().toISOString()}` };
  const [claimed] = await tournamentDb(accountTable, {
    method: "PATCH", query, prefer: "return=representation",
    data: { oauth_state: null, oauth_expires_at: null },
  });
  requireTournament(claimed, "This authorization expired. Connect Challonge again.", 409);
  const token = await tokenRequest(config, { grant_type: "authorization_code", code: input.code, redirect_uri: config.redirect });
  await tournamentDb(accountTable, { method: "PATCH", query: { user_id: `eq.${userId}` }, data: { credentials: encodeCredentials(token, config.key) } });
}

export async function challongeConnected(userId) {
  const [account] = await tournamentDb(accountTable, { query: { user_id: `eq.${userId}`, select: "user_id", credentials: "not.is.null" } });
  return Boolean(account);
}

async function accessToken(userId) {
  const config = settings();
  const query = { user_id: `eq.${userId}` };
  const [account] = await tournamentDb(accountTable, { query: { ...query, select: "credentials" } });
  requireTournament(account?.credentials, "The organizer must connect their Challonge account.", 409);
  const token = decodeCredentials(account.credentials, config.key);
  if (token.expiry > Date.now() + 60000) return token.access;
  try {
    const refreshed = await tokenRequest(config, { grant_type: "refresh_token", refresh_token: token.refresh });
    const [saved] = await tournamentDb(accountTable, {
      method: "PATCH", query: { ...query, credentials: `eq.${account.credentials}` }, prefer: "return=representation",
      data: { credentials: encodeCredentials(refreshed, config.key) },
    });
    if (saved) return refreshed.access;
  } catch (error) {
    const [current] = await tournamentDb(accountTable, { query: { ...query, select: "credentials" } });
    if (current?.credentials && current.credentials !== account.credentials) return decodeCredentials(current.credentials, config.key).access;
    throw error;
  }
  const [current] = await tournamentDb(accountTable, { query: { ...query, select: "credentials" } });
  requireTournament(current?.credentials, "Reconnect your Challonge account.", 409);
  return decodeCredentials(current.credentials, config.key).access;
}

async function challonge(token, path, { method = "GET", data, query } = {}) {
  const response = await fetch(`${origin}/v2.1/${path}${query ? `?${new URLSearchParams(query)}` : ""}`, {
    method, redirect: "error", signal: AbortSignal.timeout(8000),
    headers: {
      "Authorization-Type": "v2", Authorization: `Bearer ${token}`,
      Accept: "application/json", "Content-Type": "application/vnd.api+json",
    },
    body: data && JSON.stringify({ data }),
  });
  if (response.status === 429) throw new TournamentError("Challonge’s request limit was reached. Sync will retry later.", 429);
  if (!response.ok) throw new TournamentError(`Challonge returned ${response.status}. Check the tournament and organizer permissions.`, response.status === 404 ? 404 : 502);
  return response.status === 204 ? {} : response.json();
}

async function all(token, path, params) {
  const results = [];
  const pageSize = 25;
  for (let page = 1; ; page++) {
    const { data, links } = await challonge(token, path, { query: { ...params, page, per_page: pageSize } });
    requireTournament(Array.isArray(data), "Challonge returned an invalid list.", 502);
    if (page > 1 && data.length && results.some(item => item.id === data[0].id)) {
      throw new TournamentError("Challonge repeated a page while syncing.", 502);
    }
    results.push(...data);
    if (!data.length || (links ? !links.next : data.length < pageSize)) return results;
  }
}

function challongeReference(value) {
  const input = typeof value === "string" ? value.trim() : "";
  if (/^[\w-]{1,120}$/.test(input)) return input.toLowerCase();
  try {
    const url = new URL(input.includes("://") ? input : `https://${input}`);
    const path = url.pathname.split("/").filter(Boolean);
    if ((url.hostname === "challonge.com" || url.hostname.endsWith(".challonge.com"))
      && path.length === 1 && /^[\w-]{1,120}$/.test(path[0])) {
      return `${url.hostname === "challonge.com" || url.hostname === "www.challonge.com" ? "" : `${url.hostname.split(".")[0]}-`}${path[0]}`.toLowerCase();
    }
  } catch { /* Report a malformed tournament identifier. */ }
  throw new TournamentError("Enter a Challonge tournament URL, slug or numeric ID.");
}

function remotePath(id, resource = "") {
  return `tournaments/${encodeURIComponent(id)}${resource}.json`;
}

export async function setupChallongeTournament(userId, options) {
  const token = await accessToken(userId);
  const reference = options.mode === "import" ? challongeReference(options.reference) : `astralia-${options.id}`;
  // Listing resources with the organizer's credential also proves write ownership
  // for imports, including private tournaments and community tournaments they organize.
  const owned = await all(token, "tournaments.json", { include_community_tournaments: 1 });
  let remote = owned.find(item => [item.id, item.attributes.url, item.attributes.full_url].filter(Boolean).some(value => {
    try { return challongeReference(String(value)) === reference; } catch { return false; }
  }));
  if (!remote && options.mode !== "import") {
    const result = await challonge(token, "tournaments.json", { method: "POST", data: {
      type: "tournament",
      attributes: {
        url: reference, name: options.name, game_name: "Astralia Chronicles", tournament_type: options.format,
        private: options.visibility === "private", description: options.description,
        registration_options: { open_signup: false },
        ...(options.format === "swiss" ? { swiss_options: {
          ...(options.rounds != null ? { rounds: options.rounds } : {}),
          pts_for_match_win: 3, pts_for_match_tie: 1, pts_for_game_win: 0, pts_for_game_tie: 0,
        } } : {}),
      },
    } });
    remote = result.data;
  }
  requireTournament(remote, "Challonge tournament not found in your organizer account.", 404);
  requireTournament(tournamentFormats.includes(remote.attributes?.tournament_type), "Import a Swiss or single-elimination tournament.");
  const [players, matches, standings] = await Promise.all([
    all(token, remotePath(remote.id, "/participants")), all(token, remotePath(remote.id, "/matches")),
    externalStandings(token, remote),
  ]);
  return { remote, players, matches, standings };
}

async function externalStandings(token, remote) {
  if (registrationStates.includes(remote.attributes.state)) return [];
  try {
    const { data } = await challonge(token, remotePath(remote.id, "/participants/standings"));
    return data.filter(entry => entry.attributes?.stage === "final").map(entry => ({
      externalId: String(entry.relationships?.participant?.data?.id),
      rank: entry.attributes.rank,
      stats: entry.attributes.stats ?? {},
    }));
  } catch (error) {
    if (error.status === 404) return null;
    throw error;
  }
}

export async function assertChallongeRegistration(userId, remoteId) {
  const token = await accessToken(userId);
  const { data } = await challonge(token, remotePath(remoteId));
  requireTournament(registrationStates.includes(data.attributes.state), "Challonge has started the tournament. The lineup is locked.", 409);
}

const relationship = (attributes, role) => attributes.relationships?.[role]?.data?.id ?? attributes[`${role}_id`];
const activeParticipantIds = players => new Set(players.filter(player => player.attributes.states?.active !== false)
  .map(player => String(player.id)));
const size = (attributes, role) => attributes.points_by_participant?.find(
  value => String(value.participant_id) === String(relationship(attributes, role)),
)?.scores;

function externalResult(match) {
  const attrs = match.attributes;
  if (attrs.state !== "complete") return null;
  const winner = attrs.winner_id == null ? null : String(attrs.winner_id);
  const p1 = String(relationship(attrs, "player1"));
  const p2 = String(relationship(attrs, "player2"));
  const result = winner === p1 ? "p1" : winner === p2 ? "p2" : "draw";
  const score = [size(attrs, "player1"), size(attrs, "player2")];
  if (score.every(Array.isArray) && score[0].length === score[1].length) {
    return { result, p1: score[0].filter((value, i) => value > score[1][i]).length,
      p2: score[1].filter((value, i) => value > score[0][i]).length };
  }
  const flat = /^\s*(\d+)\s*-\s*(\d+)\s*$/.exec(attrs.scores ?? "");
  return { result, p1: flat ? Number(flat[1]) : Number(result === "p1"), p2: flat ? Number(flat[2]) : Number(result === "p2") };
}

export function mergeChallonge(tournament, { remote, players, matches, standings }) {
  const attributes = remote.attributes;
  tournament.externalId = String(remote.id);
  tournament.externalUrl = `https://challonge.com/${encodeURIComponent(attributes.url)}`;
  if (typeof attributes.full_url === "string" && /^https:\/\/(?:[\w-]+\.)?challonge\.com\//i.test(attributes.full_url)) {
    tournament.externalUrl = attributes.full_url;
  }
  tournament.name = attributes.name?.slice(0, 100) || tournament.name;
  tournament.description = attributes.description?.slice(0, 3000) ?? tournament.description;
  tournament.format = attributes.tournament_type;
  if (tournament.format === "swiss" && Object.hasOwn(attributes.swiss_options ?? {}, "rounds")) {
    const rounds = attributes.swiss_options.rounds;
    tournament.rounds = Number.isInteger(rounds) && rounds > 0 ? rounds : null;
  }
  tournament.remoteStandings = standings ?? tournament.remoteStandings;
  if (typeof attributes.private === "boolean") tournament.visibility = attributes.private ? "private" : "public";
  if (attributes.state === "complete") tournament.phase = "complete";
  else if (startedStates.includes(attributes.state)) tournament.phase = "started";
  const active = activeParticipantIds(players);
  for (const player of tournament.players) if (player.externalId) player.active = active.has(player.externalId);
  for (const entry of players) {
    const existing = tournament.players.find(player => player.externalId === String(entry.id)
      || (player.pendingRegistration && entry.attributes.misc === `astralia:${player.id}`));
    const fields = { externalId: String(entry.id), name: (entry.attributes.name || "Player").slice(0, 60), active: active.has(String(entry.id)), pendingRegistration: false };
    if (existing) Object.assign(existing, fields);
    else tournament.players.push({ id: randomUUID(), ...fields, decks: [] });
  }
  const internalId = id => tournament.players.find(player => player.externalId === String(id))?.id;
  const currentIds = new Set(matches.map(match => String(match.id)));
  for (const match of tournament.matches) if (match.externalId) match.superseded = match.retired || !currentIds.has(match.externalId);
  for (const entry of matches) {
    const attrs = entry.attributes;
    const p1 = internalId(relationship(attrs, "player1"));
    const p2 = internalId(relationship(attrs, "player2"));
    let match = tournament.matches.find(item => item.externalId === String(entry.id) && !item.superseded);
    if (match && (match.p1 !== (p1 || p2) || match.p2 !== (p1 ? p2 || null : null))) {
      match.superseded = true;
      match.retired = true;
      match = undefined;
    }
    if (!p1 && !p2 || (!p1 || !p2) && attrs.state !== "complete") continue;
    const withdrawn = [p1, p2].some(id => participant(tournament, id)?.active === false);
    if (withdrawn && attrs.state !== "complete") {
      if (match) match.superseded = true;
      continue;
    }
    if (!match) {
      match = newMatch(attrs.round, p1 || p2, p1 ? p2 || null : null, String(entry.id));
      tournament.matches.push(match);
    }
    const overridesCompletedMatch = match.overrideRemote && match.remoteState === "complete";
    match.remoteState = attrs.state;
    const result = externalResult(entry);
    if (["pending", "conflict"].includes(match.sync) && !match.preferRemote && (!withdrawn || overridesCompletedMatch)) {
      if ((!match.result && attrs.state === "open")
        || (result && result.result === match.result && result.p1 === wins(match, "p1") && result.p2 === wins(match, "p2"))) {
        match.sync = "synced";
        delete match.reopenRemote;
        delete match.overrideRemote;
      }
    } else if (result && match.p2) {
      match.status = "complete";
      match.result = result.result;
      match.score = { p1: result.p1, p2: result.p2 };
      match.sync = "synced";
      delete match.preferRemote;
      delete match.overrideRemote;
      delete match.reopenRemote;
    } else if (match.sync === "synced" && attrs.state === "open" && match.result) {
      // Reopened brackets get a fresh local match. The earlier series stays in the archive.
      match.superseded = true;
      match.retired = true;
      tournament.matches.push({ ...newMatch(attrs.round, p1, p2, String(entry.id)), remoteState: attrs.state });
    }
  }
  for (const match of tournament.matches) if (!match.superseded) openMatch(tournament, match);
  tournament.syncedAt = Date.now();
}

function resultPayload(tournament, match) {
  const completedGames = match.games.filter(game => game.result);
  const submittedScores = seat => match.score
    ? [...Array(wins(match, seat)).fill(1), ...Array(wins(match, seat === "p1" ? "p2" : "p1")).fill(0)]
    : completedGames.map(game => Number(game.result === seat));
  const p1Score = submittedScores("p1");
  const p2Score = submittedScores("p2");
  return { type: "match", attributes: {
    tie: match.result === "draw",
    match: ["p1", "p2"].map(seat => ({
      participant_id: participant(tournament, match[seat]).externalId,
      score_set: ((seat === "p1" ? p1Score : match.score ? [...p2Score].reverse() : p2Score).join(",") || "0"),
      ...(match.result === seat ? { advancing: true } : {}),
    })),
  } };
}

export async function syncChallonge(id, force = false) {
  const lease = randomUUID();
  const row = await updateTournament(id, ({ state }) => {
    if (!state.externalId || state.syncLeaseUntil > Date.now() || state.syncRetryAfter > Date.now()
      || (!force && state.nextSyncAt > Date.now())) return { skip: true };
    state.syncLease = lease;
    state.syncLeaseUntil = Date.now() + 90000;
    state.nextSyncAt = Date.now() + 120000;
  });
  if (row.state.syncLease !== lease) return row;
  const state = row.state;
  try {
    const token = await accessToken(row.owner_id);
    const remoteId = state.externalId;
    const [detail, initialPlayers, initialMatches] = await Promise.all([
      challonge(token, remotePath(remoteId)),
      all(token, remotePath(remoteId, "/participants")),
      all(token, remotePath(remoteId, "/matches")),
    ]);
    const players = [...initialPlayers];
    const matches = [...initialMatches];
    let refreshBracket = false;
    for (const player of state.players.filter(entry => entry.pendingRegistration)) {
      const misc = `astralia:${player.id}`;
      if (players.some(entry => entry.attributes.misc === misc)) continue;
      const { data } = await challonge(token, remotePath(remoteId, "/participants"), { method: "POST",
        data: { type: "participant", attributes: { name: player.name, misc } },
      });
      players.push(data);
    }
    const active = activeParticipantIds(players);
    for (const match of state.matches.filter(entry => entry.sync === "pending" && !entry.superseded && !entry.preferRemote)) {
      const index = matches.findIndex(entry => String(entry.id) === match.externalId);
      if (index < 0) continue;
      const remote = matches[index];
      const result = externalResult(remote);
      if (result && result.result === match.result && result.p1 === wins(match, "p1") && result.p2 === wins(match, "p2")) continue;
      const sameSeats = ["p1", "p2"].every((seat, seatIndex) => participant(state, match[seat])?.externalId
        === String(relationship(remote.attributes, `player${seatIndex + 1}`)));
      if (!sameSeats || (remote.attributes.state !== "open" && !match.overrideRemote)) continue;
      const withdrawn = ["p1", "p2"].some(seat => !active.has(participant(state, match[seat])?.externalId));
      if (withdrawn && (remote.attributes.state !== "complete" || match.remoteState !== "complete")) continue;
      requireTournament(!match.overrideRemote || detail.data.attributes.state !== "complete",
        "Reopen the completed tournament on Challonge, then sync this correction again.", 409);
      const path = `/matches/${encodeURIComponent(match.externalId)}`;
      if (match.reopenRemote && remote.attributes.state === "complete") {
        await challonge(token, remotePath(remoteId, `${path}/change_state`), {
          method: "PUT", data: { type: "MatchState", attributes: { state: "reopen" } },
        });
        refreshBracket = true;
      }
      if (!match.result) continue;
      const { data } = await challonge(token, remotePath(remoteId, path), {
        method: "PUT", data: resultPayload(state, match),
      });
      matches[index] = data;
      refreshBracket = true;
    }
    const [updatedDetail, updatedMatches] = refreshBracket
      ? await Promise.all([challonge(token, remotePath(remoteId)), all(token, remotePath(remoteId, "/matches"))])
      : [detail, matches];
    const standings = await externalStandings(token, updatedDetail.data).catch(() => null);
    return await updateTournament(id, ({ state: latest }) => {
      if (latest.syncLease !== lease) return { skip: true };
      mergeChallonge(latest, { remote: updatedDetail.data, players, matches: updatedMatches, standings });
      for (const match of latest.matches.filter(entry => entry.sync === "pending" && !entry.superseded)) {
        if (match.remoteState === "complete") match.sync = "conflict";
      }
      latest.syncError = null;
      delete latest.syncRetryAfter;
      delete latest.syncLease;
      delete latest.syncLeaseUntil;
    });
  } catch (error) {
    return updateTournament(id, ({ state: latest }) => {
      if (latest.syncLease !== lease) return { skip: true };
      latest.syncError = error instanceof TournamentError ? error.message : "Could not sync Challonge. Try again shortly.";
      if (error.status === 429) latest.syncRetryAfter = latest.nextSyncAt = Date.now() + 15 * 60000;
      delete latest.syncLease;
      delete latest.syncLeaseUntil;
    });
  }
}
