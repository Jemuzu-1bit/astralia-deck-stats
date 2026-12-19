import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Papa from "papaparse";
import { createCardCatalog } from "./cardCatalog.js";

const serverDir = path.dirname(fileURLToPath(import.meta.url));
const cardDataPaths = [
  path.join(serverDir, "../client/public/data/cards.csv"),
  path.join(serverDir, "../client/dist/data/cards.csv"),
];

const cardDataPath = cardDataPaths.find(existsSync);
const rows = cardDataPath
  ? Papa.parse(readFileSync(cardDataPath, "utf8"), { header: true, skipEmptyLines: true }).data
  : [];

export const { isFragmentImage, getCardName, getPrintedCost, getTournamentCard, setPrintedStats } = createCardCatalog(rows);
