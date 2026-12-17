import { createHash } from "node:crypto";
import { requireTournament, TournamentError } from "./tournamentRules.js";

export const tournamentIdPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const rowFields = "id,owner_id,visibility,format,phase,created_at,external_id,revision,state";

function config() {
  const url = process.env.VITE_SUPABASE_URL?.replace(/\/+$/, "");
  const key = process.env.SUPABASE_TOURNAMENTS_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
  requireTournament(url && key, "The tournament database is not configured.", 503);
  return { url, key };
}

export async function tournamentUser(accessToken, required = true) {
  if (!accessToken && !required) return null;
  requireTournament(typeof accessToken === "string" && accessToken.length <= 8192, "Sign in with Discord to continue.", 401);
  const { url, key } = config();
  const response = await fetch(`${url}/auth/v1/user`, {
    headers: { apikey: process.env.VITE_SUPABASE_PUBLISHABLE_KEY || key, Authorization: `Bearer ${accessToken}` },
    signal: AbortSignal.timeout(6000),
    redirect: "error",
  });
  requireTournament(response.ok, "Sign in with Discord to continue.", 401);
  const user = await response.json();
  requireTournament(tournamentIdPattern.test(user.id) && user.identities?.some(identity => identity.provider === "discord"),
    "Sign in with Discord to continue.", 401);
  const metadata = user.user_metadata ?? {};
  const discord = user.identities.find(identity => identity.provider === "discord").identity_data ?? {};
  const name = [metadata.full_name, metadata.name, discord.full_name, discord.name, discord.user_name]
    .find(value => typeof value === "string" && value.trim());
  return { id: user.id, name: name?.trim().slice(0, 60) || "Astralia player" };
}

export function tournamentGuest(token) {
  if (typeof token !== "string" || !/^[a-f0-9]{64}$/.test(token)) return null;
  const hash = createHash("sha256").update("astralia-tournament-guest:").update(token).digest();
  // Use the member UUID column without storing the browser's bearer credential.
  hash[6] = (hash[6] & 15) | 128;
  hash[8] = (hash[8] & 63) | 128;
  const hex = hash.subarray(0, 16).toString("hex");
  return { id: `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`, guest: true };
}

export async function tournamentDb(resource, { method = "GET", data, query, prefer } = {}) {
  const { url, key } = config();
  const response = await fetch(`${url}/rest/v1/${resource}${query ? `?${new URLSearchParams(query)}` : ""}`, {
    method,
    headers: {
      apikey: key,
      ...(key.startsWith("ey") ? { Authorization: `Bearer ${key}` } : {}),
      ...(data === undefined ? {} : { "Content-Type": "application/json" }),
      ...(prefer ? { Prefer: prefer } : {}),
    },
    body: data === undefined ? undefined : JSON.stringify(data),
    signal: AbortSignal.timeout(8000),
    redirect: "error",
  });
  if (response.status === 409) throw new TournamentError("This tournament is already linked or saved.", 409);
  if (!response.ok) {
    console.error("Tournament database request failed", resource, response.status);
    throw new TournamentError("The tournament database is temporarily unavailable.", 503);
  }
  const body = await response.text();
  return body ? JSON.parse(body) : null;
}

export async function loadTournament(id) {
  requireTournament(tournamentIdPattern.test(id), "Tournament not found.", 404);
  const [row] = await tournamentDb("tournaments", { query: { id: `eq.${id}`, select: rowFields } });
  return row;
}

export async function loadLinkedTournament(externalId) {
  const [row] = await tournamentDb("tournaments", { query: { external_id: `eq.${externalId}`, select: rowFields } });
  return row;
}

export async function listTournaments(account, guest, offset, archive) {
  const access = ["visibility.eq.public"];
  if (account) access.push(`owner_id.eq.${account.id}`, `member_ids.cs.{${account.id}}`);
  if (guest) access.push(`member_ids.cs.{${guest.id}}`);
  const filters = access.length > 1 ? { or: `(${access.join(",")})` } : { visibility: "eq.public" };
  return tournamentDb("tournaments", { query: {
    select: "id,name,visibility,format,phase,created_at,external_id",
    order: "created_at.desc,id.desc", phase: archive ? "eq.complete" : "neq.complete", offset, limit: 30, ...filters,
  } });
}

export function saveTournament(row, publication = null) {
  return tournamentDb("rpc/save_tournament", { method: "POST", data: {
    p_id: row.id,
    p_revision: row.revision,
    p_state: row.state,
    p_members: row.state.players.flatMap(player => player.userId ? [player.userId] : []),
    p_publication: publication,
  } });
}

export async function updateTournament(id, operation) {
  for (let attempt = 0; attempt < 8; attempt++) {
    const row = await loadTournament(id);
    requireTournament(row, "Tournament not found.", 404);
    const result = await operation(row);
    if (result?.skip) return row;
    if (await saveTournament(row, result?.publication)) return { ...row, revision: row.revision + 1 };
  }
  throw new TournamentError("The tournament changed. Please try again.", 409);
}
