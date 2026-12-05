import type { Card } from "./Card";

export type AugCard = Card & {
  mergedKeywords?: string;
  mergedSubtypes?: string;
  mergedAtk?: string;
  mergedHp?: string;
};