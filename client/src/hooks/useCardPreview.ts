import { useCallback, useState } from "react";
import type { Card } from "../types/Card";

export type OpenCardPreview = (card: Card, cards: readonly Card[], index: number) => void;

interface CardPreview {
  card: Card;
  cards: readonly Card[];
  index: number;
}

export function useCardPreview() {
  const [preview, setPreview] = useState<CardPreview | null>(null);
  const openCardDetails: OpenCardPreview = (card, cards, index) => setPreview({ card, cards, index });
  const closeCardDetails = useCallback(() => setPreview(null), []);

  const movePreview = (offset: -1 | 1) => {
    setPreview(current => {
      if (!current) return current;
      const index = current.index + offset;
      const card = current.cards[index];
      return card ? { ...current, card, index } : current;
    });
  };

  const updatePreviewCard = (card: Card) => {
    setPreview(current => {
      if (!current) return current;
      const cards = current.cards.map((entry, index) => index === current.index ? card : entry);
      return { ...current, card, cards };
    });
  };

  return {
    detailCard: preview?.card ?? null,
    openCardDetails,
    closeCardDetails,
    updatePreviewCard,
    onPrevious: preview && preview.index > 0 ? () => movePreview(-1) : undefined,
    onNext: preview && preview.index + 1 < preview.cards.length ? () => movePreview(1) : undefined,
  };
}
