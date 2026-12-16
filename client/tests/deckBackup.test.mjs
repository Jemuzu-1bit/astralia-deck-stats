import assert from "node:assert/strict";
import { test } from "node:test";
import { parseDeckBackup, serializeDeckBackup } from "../src/services/deckBackup.ts";
import { getDeck, listDecks, mergeLocalDecks, saveLocalDeck } from "../src/services/deckService.ts";
import { getDeckCoverCrop, readDeckCover, VERTICAL_DECK_COVER_ASPECT } from "../src/domain/deckCover.ts";

const oldDeck = {
  id: "6c5dc32b-1ae9-4ad6-996b-16f2412e2749",
  name: "Old Render deck",
  faction: "purple",
  protagonist: "aor_05_001_ex",
  persona: ["aor_05_004_ex"],
  deck: [{ id: "aor_05_037_n", qty: 2 }],
  backgroundImage: "data:image/png;base64,AA==",
  updatedAt: 1_700_000_000_000,
};

test("a Render browser backup preserves deck IDs, cards, dates, and backgrounds", () => {
  assert.deepEqual(parseDeckBackup(serializeDeckBackup([oldDeck])), [oldDeck]);
  assert.deepEqual(parseDeckBackup(JSON.stringify([oldDeck])), [oldDeck]);
});

test("backups restore the chosen card and framing, including framing for uploaded covers", () => {
  const framing = { zoom: 165, x: 23, y: 66 };
  const picked = { ...oldDeck, backgroundImage: null, cover: { ...framing, cardId: oldDeck.deck[0].id } };
  assert.deepEqual(parseDeckBackup(serializeDeckBackup([picked])), [picked]);
  const uploaded = { ...oldDeck, cover: framing };
  assert.deepEqual(parseDeckBackup(serializeDeckBackup([uploaded])), [uploaded]);
});

test("cover framing is bounded and selections require a card still in the deck", () => {
  const cover = { cardId: oldDeck.protagonist.toUpperCase(), zoom: 999, x: -20, y: null };
  assert.deepEqual(readDeckCover(cover, oldDeck), { cardId: cover.cardId, zoom: 300, x: 0, y: 28 });
  const reserve = { ...cover, cardId: "reserve" };
  assert.equal(readDeckCover(reserve, { ...oldDeck, sideboard: [{ id: "reserve", qty: 0 }] }), undefined);
  const withReserveCover = { ...oldDeck, sideboard: [{ id: "reserve", qty: 1 }], cover: reserve };
  assert.equal(readDeckCover(reserve, withReserveCover).cardId, "reserve");
  assert.deepEqual(JSON.parse(serializeDeckBackup([withReserveCover])).decks, [oldDeck]);
});

test("backups restore the cover orientation and accept older framing without it", () => {
  const framing = { zoom: 150, x: 25, y: 75 };
  for (const orientation of ["horizontal", "vertical"]) {
    const deck = { ...oldDeck, cover: { ...framing, orientation } };
    assert.deepEqual(parseDeckBackup(serializeDeckBackup([deck])), [deck]);
  }
  assert.deepEqual(readDeckCover(framing, oldDeck), framing);
  assert.deepEqual(readDeckCover({ ...framing, orientation: "square" }, oldDeck), framing);
});

test("the crop frame matches the visible part of portrait and landscape covers", () => {
  assert.deepEqual(getDeckCoverCrop({ zoom: 100, x: 50, y: 28 }, VERTICAL_DECK_COVER_ASPECT, VERTICAL_DECK_COVER_ASPECT), {
    width: 1, height: 1, left: 0, top: 0,
  });
  assert.deepEqual(getDeckCoverCrop({ zoom: 100, x: 50, y: 80 }, 0.5, 2), {
    width: 1, height: 0.25, left: 0, top: 0.6,
  });
  assert.deepEqual(getDeckCoverCrop({ zoom: 200, x: 100, y: 50 }, 4, 2), {
    width: 0.25, height: 0.5, left: 0.75, top: 0.25,
  });
});

test("backups retain private deck descriptions and reject invalid descriptions", () => {
  const deck = { ...oldDeck, description: "Private notes\nSecond line" };
  assert.deepEqual(parseDeckBackup(serializeDeckBackup([deck])), [deck]);
  assert.throws(() => parseDeckBackup(JSON.stringify([{ ...oldDeck, description: "x".repeat(5001) }])));
  assert.throws(() => parseDeckBackup(JSON.stringify([{ ...oldDeck, description: {} }])));
});

test("reimporting a backup keeps existing local edits and adds only missing decks", (t) => {
  const originalStorage = globalThis.localStorage;
  const saved = new Map();
  globalThis.localStorage = {
    getItem: (key) => saved.get(key) ?? null,
    setItem: (key, value) => saved.set(key, value),
  };
  t.after(() => { globalThis.localStorage = originalStorage; });

  const newer = { ...oldDeck, name: "Edited on this device" };
  saved.set("astralia.decks", JSON.stringify([newer]));
  const other = { ...oldDeck, id: "52f6ee3a-bb14-4a6f-948e-4e519a5d4774", name: "Another deck" };
  assert.equal(mergeLocalDecks(parseDeckBackup(serializeDeckBackup([oldDeck, other]))), 1);
  assert.equal(mergeLocalDecks(parseDeckBackup(serializeDeckBackup([oldDeck, other]))), 0);
  assert.equal(listDecks().length, 2);
  assert.equal(listDecks().find((deck) => deck.id === oldDeck.id).name, newer.name);
});

test("invalid and duplicate backups are rejected before importing", () => {
  assert.throws(() => parseDeckBackup("not json"), /not a valid JSON/);
  assert.throws(() => parseDeckBackup(serializeDeckBackup([oldDeck, oldDeck])), /same deck ID/);
  assert.throws(() => parseDeckBackup(JSON.stringify([{ ...oldDeck, deck: [{ id: "x", qty: 50 }] }])), /unsupported format/);
});

test("JSON exports omit the sideboard without changing the source deck", () => {
  const sideboard = [{ id: "apx_01_001_b_n", qty: 3 }];
  const deck = { ...oldDeck, sideboard };
  const backup = serializeDeckBackup([deck]);
  assert.deepEqual(JSON.parse(backup).decks, [oldDeck]);
  assert.deepEqual(parseDeckBackup(backup), [oldDeck]);
  assert.deepEqual(deck.sideboard, sideboard);
});

test("JSON imports ignore sideboard fields in wrapped and legacy backups", () => {
  const backup = JSON.parse(serializeDeckBackup([oldDeck]));
  for (const sideboard of [null, {}, [{ id: oldDeck.persona[0], qty: 1 }]]) {
    const decks = [{ ...oldDeck, sideboard }];
    assert.deepEqual(parseDeckBackup(JSON.stringify({ ...backup, decks })), [oldDeck]);
    assert.deepEqual(parseDeckBackup(JSON.stringify(decks)), [oldDeck]);
  }
});

test("saving and reopening a browser deck preserves its sideboard, and transfers omit it", async (t) => {
  const original = globalThis.localStorage;
  const storage = new Map();
  globalThis.localStorage = { getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value) };
  t.after(() => { globalThis.localStorage = original; });

  const deck = { ...oldDeck, sideboard: [{ id: "side-card", qty: 1 }] };
  const created = await saveLocalDeck(deck);
  assert.deepEqual(getDeck(created.id).sideboard, deck.sideboard);
  const edited = await saveLocalDeck({ ...created, sideboard: [{ id: "side-card", qty: 0 }] }, created);
  assert.equal(edited.id, created.id);
  assert.equal(getDeck(created.id).sideboard, undefined);
  assert.equal(JSON.parse(storage.get("astralia.decks"))[0].sideboard, undefined);
  assert.equal(mergeLocalDecks([deck]), 1);
  assert.deepEqual(getDeck(deck.id), oldDeck);
});

test("browser decks with legacy zero-copy sideboard rows only load their remaining cards", t => {
  const original = globalThis.localStorage;
  const legacy = { ...oldDeck, sideboard: [{ id: "used-up", qty: 0 }, { id: "reserve", qty: 2 }] };
  globalThis.localStorage = { getItem: () => JSON.stringify([legacy]) };
  t.after(() => { globalThis.localStorage = original; });

  assert.deepEqual(getDeck(legacy.id).sideboard, [{ id: "reserve", qty: 2 }]);
});
