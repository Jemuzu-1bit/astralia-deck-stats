import { getCardSubtypes } from "../domain/cardSubtypes.ts";
import Papa from "papaparse";
import type { AugCard } from "../types/AugCard.ts";
import type { Card } from "../types/Card.ts";
import { officialPrintingBaseIds } from "./officialCardPrintings.js";
export { getCardIdentity, getCardPrintingGroup } from "./officialCardPrintings.js";

let cache: Promise<AugCard[]> | undefined;

export function isAlternativeArt(card: Pick<Card, "id" | "setId">): boolean {
  return /\s(?:P|SR|SSR)$/i.test(card.setId) || officialPrintingBaseIds.has(card.id);
}

export function getCardRarity(card: Pick<Card, "setId">): string {
  return card.setId.trim().split(/\s+/).at(-1)?.toUpperCase() ?? "";
}

async function loadCardData(): Promise<AugCard[]> {
  const response = await fetch("/data/cards.csv");
  if (!response.ok) throw new Error("Could not load the card catalog.");
  const csvText = await response.text();

  const result = Papa.parse<Record<string, string>>(csvText, {
    header: true,
    skipEmptyLines: true,
  });

  const cards: AugCard[] = result.data.map((r) => ({
    id: r.id,
    setId: r.setId,
    name: r.name,
    faction: r.faction,
    mainDeck: r.mainDeck,
    cost: r.cost,
    type: r.type,
    subtype: getCardSubtypes(r.subtype).join(", "),
    sets: r.sets,
    atk: r.atk || undefined,
    hp: r.hp || undefined,
    keywords: r.keywords || undefined,
    flip: r.flip?.toLowerCase() === "true",
    face: Number(r.face),
    singularity: r.singularity?.toLowerCase() === "true",
    description: r.description || undefined,
    imageId: r.imageId,
  }));

  const backFaces = new Map(
    cards.filter(card => card.face === 2).map(card => [card.id.toLowerCase(), card])
  );
  for (const card of cards) {
    if (card.face !== 1) continue;

    const back = backFaces.get(card.id.toLowerCase());
    if (!back) continue;

    if (back.keywords) {
      const keywords = [card.keywords, back.keywords].filter(Boolean).join(", ");
      card.mergedKeywords = [...new Set(keywords.split(",").map(keyword => keyword.trim()))].join(", ");
    }
    const subtypes = new Set([...getCardSubtypes(card.subtype), ...getCardSubtypes(back.subtype)]);
    if (subtypes.size > 0) card.mergedSubtypes = [...subtypes].join(", ");
  }
  return cards;
}

export function readCardData(): Promise<AugCard[]> {
  cache ??= loadCardData().catch(error => {
    cache = undefined;
    throw error;
  });
  return cache;
}
