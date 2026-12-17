-- Competitive records are written only by the authenticated tournament server.
create table public.tournaments (
  id uuid primary key,
  owner_id uuid not null,
  name text not null,
  visibility text not null check (visibility in ('private', 'public')),
  format text not null check (format in ('swiss', 'single elimination')),
  phase text not null check (phase in ('registration', 'started', 'complete')),
  external_id text unique,
  member_ids uuid[] not null default '{}',
  revision integer not null default 1,
  state jsonb not null,
  created_at timestamptz not null default now()
);

alter table public.tournaments enable row level security;
revoke all on public.tournaments from anon, authenticated;
grant select, insert, update on public.tournaments to service_role;
create index tournaments_listing on public.tournaments (visibility, created_at desc);
create index tournaments_members on public.tournaments using gin (member_ids);

create table public.tournament_challonge_accounts (
  user_id uuid primary key references auth.users(id) on delete cascade,
  credentials text,
  oauth_state text,
  oauth_expires_at timestamptz
);

alter table public.tournament_challonge_accounts enable row level security;
revoke all on public.tournament_challonge_accounts from anon, authenticated;
grant select, insert, update on public.tournament_challonge_accounts to service_role;

-- A published tournament list uses the existing Public decks collection.
alter table public.decks add column tournament_id uuid references public.tournaments(id);
grant select, insert, update on public.decks to service_role;
create policy "Tournament snapshots are created by the tournament server" on public.decks
  as restrictive for insert to authenticated with check (tournament_id is null);
create policy "Tournament snapshots are edited by the tournament server" on public.decks
  as restrictive for update to authenticated using (tournament_id is null) with check (tournament_id is null);
create policy "Tournament snapshots are retained" on public.decks
  as restrictive for delete to authenticated using (tournament_id is null);

create function public.save_tournament(
  p_id uuid, p_revision integer, p_state jsonb, p_members uuid[], p_publication jsonb default null
) returns boolean
language plpgsql set search_path = '' as $$
begin
  update public.tournaments
  set state = p_state, revision = revision + 1, member_ids = p_members,
      phase = p_state->>'phase', visibility = p_state->>'visibility',
      name = p_state->>'name', format = p_state->>'format'
  where id = p_id and revision = p_revision;
  if not found then return false; end if;

  if p_publication is not null then
    insert into public.decks (id, owner_id, tournament_id, name, description, faction, protagonist_id, content, visibility)
    values (
      (p_publication->>'id')::uuid, (p_publication->>'ownerId')::uuid, p_id,
      p_publication->>'name', coalesce(p_publication->>'description', ''),
      p_publication->>'faction', p_publication->>'protagonist',
      jsonb_build_object('persona', p_publication->'persona', 'deck', p_publication->'deck'),
      p_publication->>'visibility'
    )
    on conflict (id) do update set visibility = excluded.visibility
    where decks.tournament_id = p_id and decks.owner_id = excluded.owner_id;
    if not found then raise exception 'Could not link the public deck'; end if;
  end if;
  return true;
end;
$$;
revoke all on function public.save_tournament(uuid, integer, jsonb, uuid[], jsonb) from public, anon, authenticated;
grant execute on function public.save_tournament(uuid, integer, jsonb, uuid[], jsonb) to service_role;
