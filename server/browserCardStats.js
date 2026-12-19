import { createCardCatalog } from "./cardCatalog.js";

export let isFragmentImage, getCardName, getPrintedCost, setPrintedStats;

export function loadBrowserCardStats(cards) {
  ({ isFragmentImage, getCardName, getPrintedCost, setPrintedStats } = createCardCatalog(cards));
}
