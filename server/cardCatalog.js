function printedStat(value) {
  if (typeof value !== "string" || !/^\d+$/.test(value.trim())) return undefined;
  const number = Number(value);
  return number <= 999 ? number : undefined;
}

export function createCardCatalog(rows) {
  const cardStats = new Map();
  const cardCosts = new Map();
  const cardNames = new Map();
  const fragmentImageIds = new Set();
  for (const row of rows) {
    if (!row.id) continue;
    const face = Number(row.face);
    if (face !== 1 && face !== 2) continue;
    const key = row.id.toLowerCase();
    if (face === 1 && row.type?.trim().toLowerCase() === "fragment" && row.imageId) fragmentImageIds.add(row.imageId);
    if (face === 1) cardNames.set(key, row.name);
    if (face === 1) cardCosts.set(key, { cost: printedStat(row.cost), section: row.mainDeck, faction: row.faction?.toLowerCase() });
    const faces = cardStats.get(key) || {};
    faces[face] = { atk: printedStat(row.atk), hp: printedStat(row.hp) };
    cardStats.set(key, faces);
  }

  function isFragmentImage(imageId) {
    return typeof imageId === "string" && fragmentImageIds.has(imageId);
  }

  function getCardName(id) {
    return cardNames.get(String(id || "").toLowerCase()) || String(id || "Card");
  }

  function getPrintedCost(id, section) {
    const entry = cardCosts.get(String(id || "").toLowerCase());
    return entry?.section === section ? entry.cost : undefined;
  }

  function getTournamentCard(id) {
    return cardCosts.get(String(id || "").toLowerCase());
  }

  function setPrintedStats(card) {
    const faces = cardStats.get(card.id.toLowerCase());
    const stats = faces?.[card.flipped ? 2 : 1] || faces?.[1] || faces?.[2];
    for (const stat of ["atk", "hp"]) {
      if (stats?.[stat] === undefined) delete card[stat];
      else card[stat] = stats[stat];
    }
  }

  return { isFragmentImage, getCardName, getPrintedCost, getTournamentCard, setPrintedStats };
}
