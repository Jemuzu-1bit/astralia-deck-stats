export interface DeckEntry {
  id: string;
  qty: number;
}

export type DeckCoverOrientation = "horizontal" | "vertical";

export interface DeckCover {
  cardId?: string;
  orientation?: DeckCoverOrientation;
  zoom: number;
  x: number;
  y: number;
}

export interface Deck {
  id: string;
  name: string;
  description?: string;
  faction: string;
  protagonist?: string | null;
  persona: string[];
  deck: DeckEntry[];
  sideboard?: DeckEntry[];
  backgroundImage?: string | null;
  cover?: DeckCover;
  updatedAt: number;
  revision?: number;
  visibility?: "private" | "public";
  publishedAt?: number | null;
}
