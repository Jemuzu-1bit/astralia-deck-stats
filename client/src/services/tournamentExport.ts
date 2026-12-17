import { getAllCards } from "./cardDataService";
import { formatLabel, type Tournament } from "./tournamentService";

export async function exportTournament(tournament: Tournament, format: "json" | "xlsx") {
  const { id, name, description, phase, visibility, players, matches, standings } = tournament;
  const filename = `${name.replace(/[<>:"/\\|?*]/g, "-").replace(/[. ]+$/, "") || "tournament"}.${format}`;
  const tournamentInfo = { id, name, description, phase, visibility, format: formatLabel(tournament.format) };
  const participantNames = new Map(players.map(player => [player.id, player.name]));
  const cards = new Map((await getAllCards({ includePrintings: true })).map(card => [card.id.toLowerCase(), card.name]));
  const decks = new Map(players.flatMap(player => player.decks.map(deck => [deck.id,
    { ...deck, protagonistName: cards.get(deck.protagonist?.toLowerCase() || "") ?? deck.protagonist },
  ] as const)));
  const deckName = (id?: string) => id ? decks.get(id)?.protagonistName || decks.get(id)?.name || "" : "";
  const playerName = (id: string | null) => id ? participantNames.get(id) || "" : "Bye";
  const resultName = (result: "p1" | "p2" | "draw" | null, match: typeof matches[number]) =>
    result === "draw" ? "Draw" : result ? playerName(match[result]) : "";
  let blob: Blob;
  if (format === "json") {
    const records = matches.map(match => ({
      id: match.id, round: match.round, p1: match.p1, p2: match.p2, bans: match.bans,
      result: match.result, score: match.score, status: match.status, superseded: match.superseded,
      games: match.games.map(game => ({ id: game.id, decks: game.decks, result: game.result })),
    }));
    blob = new Blob([JSON.stringify({ ...tournamentInfo, players, matches: records, standings }, null, 2)], { type: "application/json" });
  } else {
    const { default: writeExcelFile } = await import("write-excel-file/universal");
    const grid = (sheet: string, header: string[], rows: (string | number)[][]) => ({
      sheet,
      columns: header.map(() => ({ width: 23 })),
      stickyRowsCount: 1,
      data: [header.map(value => ({ value, fontWeight: "bold" as const, backgroundColor: "#292520", color: "#FFFFFF" })), ...rows],
    });
    blob = await writeExcelFile([
      grid("Players", ["Player", "Protagonist 1", "Protagonist 2", "Protagonist 3", "Points"], players.map(player => [
        player.name, ...[0, 1, 2].map(slot => deckName(player.decks[slot]?.id)), standings.find(row => row.id === player.id)?.points ?? 0,
      ])),
      grid("Matches", ["Round", "Player 1", "Player 2", "Ban by player 1", "Ban by player 2", "P1 wins", "P2 wins", "Result"], matches.filter(match => !match.superseded).map(match => [
        match.round, playerName(match.p1), playerName(match.p2), deckName(match.bans.p1), deckName(match.bans.p2),
        match.score.p1, match.score.p2, resultName(match.result, match),
      ])),
      grid("Games", ["Round", "Game", "Player 1", "Player 1 deck", "Player 2", "Player 2 deck", "Result"], matches.filter(match => !match.superseded).flatMap(match => match.games.filter(game => game.result).map((game, index) => [
        match.round, index + 1, playerName(match.p1), deckName(game.decks.p1), playerName(match.p2), deckName(game.decks.p2), resultName(game.result, match),
      ]))),
    ]).toBlob();
  }
  const url = URL.createObjectURL(blob);
  const anchor = Object.assign(document.createElement("a"), { href: url, download: filename });
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
