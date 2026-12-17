import type { Deck } from "../types/Deck";
import { supabase } from "./supabaseClient";

export type TournamentFormat = "swiss" | "single elimination";
export type TournamentPhase = "registration" | "started" | "complete";
export type TournamentMode = "independent" | "challonge" | "import";
export type TournamentVisibility = "public" | "private";
export type TournamentSeat = "p1" | "p2";
export type TournamentResult = TournamentSeat | "draw";

export interface TournamentSummary {
  id: string;
  name: string;
  visibility: TournamentVisibility;
  format: TournamentFormat;
  phase: TournamentPhase;
  created_at: string;
  external_id: string | null;
}

export type TournamentDeck = Pick<Deck, "id" | "name" | "faction" | "protagonist"> &
  Partial<Pick<Deck, "description" | "persona" | "deck" | "updatedAt">> & { published: boolean };
export type FullTournamentDeck = TournamentDeck & Pick<Deck, "persona" | "deck" | "updatedAt">;

export interface TournamentPlayer {
  id: string;
  name: string;
  own: boolean;
  claimed: boolean;
  active: boolean;
  pendingRegistration?: boolean;
  decks: TournamentDeck[];
}

export interface TournamentGame {
  id: string;
  decks: Partial<Record<TournamentSeat, string>>;
  roomCode?: string;
  reports?: Partial<Record<TournamentSeat, TournamentResult>>;
  awaitingResult?: boolean;
  reconciliations?: Partial<Record<TournamentSeat, TournamentResult>>;
  result: TournamentResult | null;
  organizerResult?: boolean;
  dispute?: { by: TournamentSeat; reason: string };
}

export interface TournamentMatch {
  id: string;
  round: number;
  p1: string;
  p2: string | null;
  bans: Partial<Record<TournamentSeat, string>>;
  status: "bans" | "decks" | "play" | "complete" | "disputed" | "decision";
  result: TournamentResult | null;
  score: Record<TournamentSeat, number>;
  seat?: TournamentSeat;
  available: string[];
  opponentLineup?: { id: string; persona: string[] }[];
  order?: { first: TournamentSeat; drawn: boolean; sums: [number, number][]; disputed?: boolean; resolved?: boolean };
  sync?: "pending" | "synced" | "conflict";
  superseded?: boolean;
  remoteState?: string;
  games: TournamentGame[];
}

export interface Tournament {
  id: string;
  revision: number;
  name: string;
  description: string;
  format: TournamentFormat;
  phase: TournamentPhase;
  visibility: TournamentVisibility;
  mode: TournamentMode;
  rounds: number;
  automaticRounds: boolean;
  externalUrl?: string;
  syncedAt?: number;
  syncError?: string | null;
  syncing: boolean;
  organizer: boolean;
  viewerId?: string;
  viewerIsGuest: boolean;
  canJoin: boolean;
  canRegisterNew: boolean;
  canClaimChallongeEntry: boolean;
  invitation?: string;
  players: TournamentPlayer[];
  matches: TournamentMatch[];
  standings: { id: string; name: string; rank: number; wins: number; draws: number; losses: number; byes: number; points: number | null; tiebreak: number | null }[];
}

type TournamentDeckInput = Omit<Deck, "id" | "updatedAt">;
type MatchAction = { matchId: string };
export type TournamentAction =
  | { action: "join"; decks: TournamentDeckInput[]; name?: string; challongePlayerId?: string }
  | { action: "edit-deck"; deckId: string; version: number; deck: TournamentDeckInput }
  | { action: "publish"; deckId: string; published: boolean }
  | { action: "advance" | "sync" }
  | { action: "set-rounds"; rounds: number | null }
  | { action: "visibility"; visibility: TournamentVisibility }
  | { action: "invite"; playerId?: string }
  | (MatchAction & { action: "prepare" | "contest-order" | "use-remote" })
  | (MatchAction & { action: "ban" | "pick"; deckId: string })
  | (MatchAction & { action: "report" | "confirm"; gameId: string; result: TournamentResult })
  | (MatchAction & { action: "dispute"; gameId: string; reason: string })
  | (MatchAction & { action: "resolve-order"; seat: TournamentSeat })
  | (MatchAction & { action: "resolve"; scope: "game"; gameId: string; result: TournamentResult })
  | (MatchAction & { action: "resolve"; scope: "match"; result: TournamentResult; p1: number; p2: number });

export const tournamentMatchPath = (id: string, matchId: string) => `/tournaments/${id}/matches/${matchId}`;

type CreateTournament = Pick<Tournament, "id" | "name" | "description" | "format" | "visibility" | "mode"> & {
  reference: string;
  rounds: number | null;
};
const endpoint = `${(import.meta.env.VITE_SERVER_URL || "").replace(/\/$/, "")}/api/game/tournaments`;
const guestKey = "astralia.tournaments.guest.v1";

async function tournamentAccessToken() {
  if (!supabase) return undefined;
  const { data, error } = await supabase.auth.getSession();
  if (error) throw new Error(error.message);
  return data.session?.access_token;
}

function readGuestToken(create: boolean): string | undefined {
  try {
    const stored = localStorage.getItem(guestKey);
    if (stored && /^[a-f0-9]{64}$/.test(stored)) return stored;
    if (!create) return undefined;
    const bytes = crypto.getRandomValues(new Uint8Array(32));
    const token = Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("");
    localStorage.setItem(guestKey, token);
    return token;
  } catch {
    if (create) throw new Error("Enable browser storage to register and return as a guest.");
    return undefined;
  }
}

export async function tournamentCredentials(registerGuest = false) {
  const accessToken = await tournamentAccessToken();
  return { accessToken, guestToken: readGuestToken(registerGuest && !accessToken) };
}

async function request<T>(path = "", data?: unknown, invite?: string): Promise<T> {
  const registering = Boolean(data && typeof data === "object" && "action" in data && data.action === "join");
  const { accessToken, guestToken } = await tournamentCredentials(registering);
  const response = await fetch(`${endpoint}${path}`, {
    method: data === undefined ? "GET" : "POST",
    headers: {
      ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
      ...(guestToken ? { "X-Tournament-Guest": guestToken } : {}),
      ...(data === undefined ? {} : { "Content-Type": "application/json" }),
      ...(invite ? { "X-Tournament-Invite": invite } : {}),
    },
    body: data === undefined ? undefined : JSON.stringify(data),
    signal: AbortSignal.timeout(45000),
  });
  const result = await response.json().catch(() => null);
  if (!response.ok || !result) throw new Error(result?.error || "Could not reach the tournament server.");
  return result as T;
}

export const tournamentList = (offset: number, archive: boolean) => request<TournamentSummary[]>(`?offset=${offset}&archive=${Number(archive)}`);
export const getTournament = (id: string, invite?: string, sync = false) => request<Tournament>(`/${id}${sync ? "?sync=1" : ""}`, undefined, invite);
export const createTournament = (input: CreateTournament) => request<Tournament>("", input);
export const tournamentAction = (id: string, input: TournamentAction, invite?: string) =>
  request<{ tournament: Tournament; invite?: string }>(`/${id}`, input, invite);
export const challongeStatus = () => request<{ connected: boolean }>("/challonge");
export const connectChallonge = () => request<{ url: string }>("/challonge", { action: "connect" });
export const finishChallonge = (code: string, state: string) => request<{ connected: boolean }>("/challonge", { action: "finish", code, state });

export const isFullTournamentDeck = (deck: TournamentDeck): deck is FullTournamentDeck => Boolean(deck.deck && deck.persona && deck.updatedAt);
export const formatLabel = (format: TournamentFormat) => format === "swiss" ? "Swiss" : "Single elimination";
export const phaseLabel = (phase: TournamentPhase) => phase === "registration" ? "Registration open" : phase === "started" ? "In progress" : "Completed";

export function resultLabel(result: TournamentResult, p1: string, p2: string) {
  if (result === "draw") return "Draw";
  return `${result === "p1" ? p1 : p2} wins`;
}

export function matchStatus(match: TournamentMatch) {
  if (match.superseded) return "Cancelled";
  if (match.remoteState && !["open", "complete"].includes(match.remoteState)) return "Awaiting Challonge";
  if (match.order?.disputed || match.status === "disputed" || match.status === "decision") return "Organizer needed";
  switch (match.status) {
    case "bans": return "Bans";
    case "decks": return "Deck selection";
    case "play": return match.games.at(-1)?.awaitingResult ? "Awaiting confirmation" : "Ready to play";
    case "complete": return "Complete";
    default: return match.status;
  }
}
