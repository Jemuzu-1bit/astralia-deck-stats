// Older card data joins distinct subtypes with a space.
const legacySubtypes = new Map([
  ["Soldier Warlock", "Soldier, Warlock"],
  ["Relic Scroll", "Relic, Scroll"],
  ["Scroll Dragon", "Scroll, Dragon"],
  ["Pilot Drone", "Pilot, Drone"],
  ["Mecha Drone", "Mecha, Drone"],
  ["Soldier Adventurer", "Soldier, Adventurer"],
  ["Mage Engineer", "Mage, Engineer"],
  ["Exorcist Warlock", "Exorcist, Warlock"],
  ["Soldier Hero", "Soldier, Hero"],
  ["Soldier Mage", "Soldier, Mage"],
  ["Soldier King", "Soldier, King"],
]);

export function getCardSubtypes(value: string | undefined): string[] {
  const subtype = value?.trim() ?? "";
  return [...new Set((legacySubtypes.get(subtype) ?? subtype)
    .split(",")
    .map(tag => tag.trim())
    .filter(Boolean))];
}
