import { useEffect, useState } from "react";
import { DEFAULT_DECK_COVER } from "../domain/deckCover";
import { getCardFaces } from "../services/cardDataService";
import { getCardImagePath } from "../services/cardImageService";
import type { Card } from "../types/Card";
import type { DeckCover } from "../types/Deck";
import styles from "./DeckCoverArtwork.module.scss";

interface DeckCoverArtworkProps {
  cover?: DeckCover;
  image?: string | null;
  fallback?: string;
  card?: Card;
  hero?: boolean;
}

export default function DeckCoverArtwork({ cover, image, fallback, card, hero }: DeckCoverArtworkProps) {
  const cardId = cover?.cardId;
  const [catalogCard, setCatalogCard] = useState<Card>();

  useEffect(() => {
    if (!cardId || card) return;
    let active = true;
    void getCardFaces(cardId).then(({ front }) => {
      if (active) setCatalogCard(front);
    }).catch(() => { /* Keep the fallback visible if the catalog is unavailable. */ });
    return () => { active = false; };
  }, [cardId, card]);

  const selectedCard = card ?? catalogCard;
  const source = cardId
    ? selectedCard?.id.toLowerCase() === cardId.toLowerCase() ? getCardImagePath(selectedCard, "full") : undefined
    : image || (cover ? fallback : undefined);
  const { zoom, x, y } = cover ?? DEFAULT_DECK_COVER;

  return <span aria-hidden="true" className={hero ? `${styles.artwork} ${styles.hero}` : styles.artwork}
    style={fallback ? { backgroundImage: `url(${JSON.stringify(fallback)})` } : undefined}>
    {source && <img key={source} src={source} alt="" draggable={false} loading={hero ? "eager" : "lazy"}
      style={{
        width: `${zoom}%`,
        height: `${zoom}%`,
        left: `${(100 - zoom) * x / 100}%`,
        top: `${(100 - zoom) * y / 100}%`,
        objectPosition: `${x}% ${y}%`,
      }}
      onError={event => { event.currentTarget.hidden = true; }} />}
  </span>;
}
