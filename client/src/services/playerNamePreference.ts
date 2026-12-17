const key = "astralia.playerName";

export function savedPlayerName() {
  try { return localStorage.getItem(key) ?? ""; }
  catch { return ""; }
}

export function savePlayerName(name: string) {
  try { localStorage.setItem(key, name.trim()); }
  catch { /* The browser may disable persistence. */ }
}
