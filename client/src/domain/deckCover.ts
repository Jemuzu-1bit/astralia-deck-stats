import type { Deck, DeckCover } from "../types/Deck.ts";

export const DEFAULT_DECK_COVER: DeckCover = { zoom: 100, x: 50, y: 28 };
export const MAX_DECK_COVER_ZOOM = 300;
export const VERTICAL_DECK_COVER_ASPECT = 5 / 7;

type DeckCards = Pick<Deck, "protagonist" | "persona" | "deck" | "sideboard">;

export function getDeckCoverCrop({ zoom, x, y }: DeckCover, imageAspect: number, coverAspect: number) {
  // Match object-fit: cover and express the crop as fractions of the source image.
  const aspect = coverAspect / imageAspect;
  const width = Math.min(1, aspect) * 100 / zoom;
  const height = Math.min(1, 1 / aspect) * 100 / zoom;
  return { width, height, left: (1 - width) * x / 100, top: (1 - height) * y / 100 };
}

function bounded(value: unknown, fallback: number, min: number, max: number): number {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.max(min, Math.min(max, Math.round(value)))
    : fallback;
}

export function readDeckCover(value: unknown, cards: DeckCards): DeckCover | undefined {
  if (!value || typeof value !== "object") return undefined;
  const { cardId, orientation, zoom, x, y } = value as Partial<DeckCover>;
  if (cardId !== undefined) {
    if (typeof cardId !== "string" || cardId.length < 1 || cardId.length > 100) return undefined;
    const matches = (id: string) => id.toLowerCase() === cardId.toLowerCase();
    const inDeck = (cards.protagonist && matches(cards.protagonist))
      || cards.persona.some(matches)
      || cards.deck.some(entry => entry.qty > 0 && matches(entry.id))
      || cards.sideboard?.some(entry => entry.qty > 0 && matches(entry.id));
    if (!inDeck) return undefined;
  }
  return {
    ...(cardId === undefined ? {} : { cardId }),
    ...(orientation === "horizontal" || orientation === "vertical" ? { orientation } : {}),
    zoom: bounded(zoom, DEFAULT_DECK_COVER.zoom, 100, MAX_DECK_COVER_ZOOM),
    x: bounded(x, DEFAULT_DECK_COVER.x, 0, 100),
    y: bounded(y, DEFAULT_DECK_COVER.y, 0, 100),
  };
}
