// Uses the same isolated Postgres runtime as publicDecks.test.mjs.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { test } from "node:test";

const runtime = process.env.PUBLIC_DECKS_TEST_RUNTIME;
if (!runtime) throw new Error("Set PUBLIC_DECKS_TEST_RUNTIME to a prefix containing @electric-sql/pglite.");
const { PGlite } = await import(pathToFileURL(join(runtime, "node_modules/@electric-sql/pglite/dist/index.js")).href);

test("tournament snapshots publish atomically and stay read-only in My decks", async () => {
  const db = new PGlite();
  const ownerId = randomUUID();
  const tournamentId = randomUUID();
  const deckId = randomUUID();
  try {
    await db.exec(`
      create role anon;
      create role authenticated;
      create role service_role bypassrls;
      create schema auth;
      create schema storage;
      create table auth.users(id uuid primary key, raw_user_meta_data jsonb);
      create function auth.uid() returns uuid language sql stable as
        $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
      create table storage.buckets(id text primary key, name text, public boolean,
        file_size_limit bigint, allowed_mime_types text[]);
      create table storage.objects(bucket_id text, name text);
      alter table storage.objects enable row level security;
      grant usage on schema auth, storage, public to anon, authenticated, service_role;
      grant select, insert, update, delete on storage.objects to anon, authenticated;
    `);
    for (const migration of [
      "202611170001_decks.sql", "202611170002_public_profiles.sql", "202611170003_deck_discussions.sql",
      "202611200004_public_deck_engagement.sql", "202612170001_tournaments.sql",
    ]) {
      await db.exec(await readFile(new URL(`../migrations/${migration}`, import.meta.url), "utf8"));
    }
    await db.query("insert into auth.users (id) values ($1)", [ownerId]);
    const state = { name: "Swiss Night", visibility: "private", phase: "started", format: "swiss" };
    const publication = { id: deckId, ownerId, name: "Original lineup", faction: "blue", protagonist: null, persona: [], deck: [], visibility: "public" };
    await db.query(`insert into public.tournaments (id, owner_id, name, visibility, phase, format, state)
      values ($1, $2, 'Swiss Night', 'private', 'started', 'swiss', $3)`, [tournamentId, ownerId, JSON.stringify(state)]);
    const asRole = (role, callback) => db.transaction(async connection => {
      await connection.exec(`set local role ${role}`);
      if (role === "authenticated") await connection.query("select set_config('request.jwt.claim.sub', $1, true)", [ownerId]);
      return callback(connection);
    });
    const save = (connection, revision, deck) => connection.query(
      "select public.save_tournament($1, $2, $3, $4, $5) as saved",
      [tournamentId, revision, JSON.stringify(state), `{${ownerId}}`, JSON.stringify(deck)],
    );
    await assert.rejects(asRole("authenticated", connection => connection.query("select * from public.tournaments")), /permission denied/);
    await assert.rejects(asRole("authenticated", connection => save(connection, 1, publication)), /permission denied/);
    assert.deepEqual((await asRole("service_role", connection => save(connection, 1, publication))).rows, [{ saved: true }]);
    assert.deepEqual((await asRole("anon", connection => connection.query("select name from public.published_decks where id = $1", [deckId]))).rows,
      [{ name: "Original lineup" }]);
    assert.equal((await asRole("authenticated", connection => connection.query(
      "update public.decks set name = 'Edited' where id = $1", [deckId],
    ))).affectedRows, 0);
    assert.deepEqual((await asRole("service_role", connection => save(connection, 1, { ...publication, visibility: "private" }))).rows, [{ saved: false }]);
    assert.deepEqual((await asRole("service_role", connection => save(connection, 2, { ...publication, visibility: "private" }))).rows, [{ saved: true }]);
    assert.deepEqual((await asRole("anon", connection => connection.query("select name from public.published_decks where id = $1", [deckId]))).rows, []);
  } finally { await db.close(); }
});
