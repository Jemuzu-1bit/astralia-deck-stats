import type { Card } from "../types/Card";

export const officialPrintingBaseIds: ReadonlyMap<string, string>;
export function getCardPrintingGroup(cardOrId: Pick<Card, "id"> | string): string;
export function getCardIdentity(cardOrId: Pick<Card, "id"> | string): string;
