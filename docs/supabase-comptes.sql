-- Carnet prof : comptes des enseignants, dans son PROPRE projet Supabase (séparé de Road2Fit : aucun compte commun).
-- Inscription seulement avec le code d'invitation (déclencheur carnet_check_invite) ; accès réservé aux membres
-- (table carnet_members), que l'inscription remplit ; carnet_join sert si un compte existait sans être membre.
-- Le code lui-même n'est PAS dans ce fichier (dépôt public) : il est dans carnet_config (clé 'invite'), illisible depuis
-- l'application. Le poser : insert into carnet_config values ('invite', '…') on conflict (key) do update set value = excluded.value;

-- 1) Réglages privés (code d'invitation) ----------------------------------------------------------------
create table if not exists public.carnet_config (key text primary key, value text not null);
alter table public.carnet_config enable row level security; -- aucune règle : personne ne le lit depuis l'application
revoke all on public.carnet_config from anon, authenticated;

create or replace function public.carnet_code_ok(p_code text) returns boolean
language sql stable security definer set search_path = public as $$
  -- Espaces et majuscules ignorés (« merci-gabin 123 » = « Merci-Gabin123 »).
  select coalesce(p_code, '') <> '' and exists (
    select 1 from carnet_config where key = 'invite' and value <> ''
      and lower(regexp_replace(value, '\s', '', 'g')) = lower(regexp_replace(p_code, '\s', '', 'g')));
$$;
revoke all on function public.carnet_code_ok(text) from public, anon, authenticated;

-- 2) Membres ---------------------------------------------------------------------------------------------
create table if not exists public.carnet_members (
  user_id    uuid primary key references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);
alter table public.carnet_members enable row level security;
revoke all on public.carnet_members from anon, authenticated;
grant select on public.carnet_members to authenticated;
drop policy if exists carnet_members_select_own on public.carnet_members;
create policy carnet_members_select_own on public.carnet_members for select to authenticated using (user_id = auth.uid());

create or replace function public.carnet_is_member() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from carnet_members where user_id = auth.uid());
$$;
revoke all on function public.carnet_is_member() from public, anon;
grant execute on function public.carnet_is_member() to authenticated;

-- Compte déjà existant (ex. Road2Fit) : il devient membre en donnant le code.
create or replace function public.carnet_join(p_code text) returns boolean
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or not carnet_code_ok(p_code) then
    perform pg_sleep(1); -- ralentit les essais au hasard
    return false;
  end if;
  insert into carnet_members (user_id) values (auth.uid()) on conflict do nothing;
  return true;
end $$;
revoke all on function public.carnet_join(text) from public, anon;
grant execute on function public.carnet_join(text) to authenticated;

-- Inscription : refusée sans le bon code (« invitation invalide », message lu par l'application).
create or replace function public.carnet_check_invite() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if not carnet_code_ok(new.raw_user_meta_data ->> 'invite') then
    raise exception 'invitation invalide';
  end if;
  return new;
end $$;
revoke all on function public.carnet_check_invite() from public, anon, authenticated;
drop trigger if exists carnet_check_invite on auth.users;
create trigger carnet_check_invite before insert on auth.users for each row execute function public.carnet_check_invite();

-- Puis membre tout de suite.
create or replace function public.carnet_member_after_signup() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if carnet_code_ok(new.raw_user_meta_data ->> 'invite') then
    insert into carnet_members (user_id) values (new.id) on conflict do nothing;
  end if;
  return new;
end $$;
revoke all on function public.carnet_member_after_signup() from public, anon, authenticated;
drop trigger if exists carnet_member_after_signup on auth.users;
create trigger carnet_member_after_signup after insert on auth.users for each row execute function public.carnet_member_after_signup();

-- 3) Fichiers de chaque compte : « carnet » (JSON du carnet, compressé) et « coffre » (élèves, chiffré sur l'appareil) ----
create table if not exists public.carnet_files (
  user_id    uuid not null references auth.users (id) on delete cascade,
  name       text not null check (name in ('carnet', 'coffre')),
  content    text not null,
  version    integer not null default 1,
  updated_at timestamptz not null default now(),
  primary key (user_id, name),
  constraint carnet_files_taille check (octet_length(content) < 15000000)
);
alter table public.carnet_files enable row level security;
revoke all on public.carnet_files from anon, authenticated;
grant select on public.carnet_files to authenticated;
drop policy if exists carnet_files_select_own on public.carnet_files;
create policy carnet_files_select_own on public.carnet_files for select to authenticated using (user_id = auth.uid() and public.carnet_is_member());

-- Anciennes versions (au plus une toutes les 6 h, 20 par fichier) : pour retrouver ce qui aurait disparu.
create table if not exists public.carnet_files_history (
  id       bigserial primary key,
  user_id  uuid not null references auth.users (id) on delete cascade,
  name     text not null,
  content  text not null,
  version  integer not null,
  saved_at timestamptz not null
);
create index if not exists carnet_files_history_user on public.carnet_files_history (user_id, name, id desc);
alter table public.carnet_files_history enable row level security;
revoke all on public.carnet_files_history from anon, authenticated;
revoke all on sequence public.carnet_files_history_id_seq from anon, authenticated;
grant select on public.carnet_files_history to authenticated;
drop policy if exists carnet_files_history_select_own on public.carnet_files_history;
create policy carnet_files_history_select_own on public.carnet_files_history for select to authenticated using (user_id = auth.uid() and public.carnet_is_member());

-- Écriture : seulement par cette fonction, si la version lue est toujours la dernière (sinon « conflit » : l'appli relit et refusionne).
create or replace function public.carnet_put(p_name text, p_content text, p_version integer) returns integer
language plpgsql security definer set search_path = public as $$
declare
  uid uuid := auth.uid();
  cur carnet_files%rowtype;
  last_saved timestamptz;
begin
  if uid is null or not carnet_is_member() then raise exception 'carnet: acces refuse' using errcode = '42501'; end if;
  if p_name not in ('carnet', 'coffre') then raise exception 'carnet: fichier inconnu' using errcode = '22023'; end if;
  select * into cur from carnet_files where user_id = uid and name = p_name for update;
  if not found then
    if p_version is not null then raise exception 'carnet: conflit' using errcode = '40001'; end if;
    insert into carnet_files (user_id, name, content, version) values (uid, p_name, p_content, 1) on conflict do nothing;
    if not found then raise exception 'carnet: conflit' using errcode = '40001'; end if;
    return 1;
  end if;
  if p_version is distinct from cur.version then raise exception 'carnet: conflit' using errcode = '40001'; end if;
  select max(saved_at) into last_saved from carnet_files_history where user_id = uid and name = p_name;
  if last_saved is null or cur.updated_at > last_saved + interval '6 hours' then
    insert into carnet_files_history (user_id, name, content, version, saved_at) values (uid, p_name, cur.content, cur.version, cur.updated_at);
    delete from carnet_files_history where id in (
      select id from carnet_files_history where user_id = uid and name = p_name order by id desc offset 20);
  end if;
  update carnet_files set content = p_content, version = cur.version + 1, updated_at = now() where user_id = uid and name = p_name;
  return cur.version + 1;
end $$;
revoke all on function public.carnet_put(text, text, integer) from public, anon;
grant execute on function public.carnet_put(text, text, integer) to authenticated;

-- 4) Suivi des appels à Claude (pas de limite : choix de Gabin ; seulement compter) -------------------------
create table if not exists public.carnet_ai_usage (
  user_id uuid not null references auth.users (id) on delete cascade,
  day     date not null default current_date,
  calls   integer not null default 0,
  primary key (user_id, day)
);
alter table public.carnet_ai_usage enable row level security;
revoke all on public.carnet_ai_usage from anon, authenticated;
grant select on public.carnet_ai_usage to authenticated;
drop policy if exists carnet_ai_usage_select_own on public.carnet_ai_usage;
create policy carnet_ai_usage_select_own on public.carnet_ai_usage for select to authenticated using (user_id = auth.uid());

create or replace function public.carnet_ai_log() returns void
language sql security definer set search_path = public as $$
  insert into carnet_ai_usage (user_id, calls) values (auth.uid(), 1)
  on conflict (user_id, day) do update set calls = carnet_ai_usage.calls + 1;
$$;
revoke all on function public.carnet_ai_log() from public, anon;
grant execute on function public.carnet_ai_log() to authenticated;

-- 5) Réveil : appelé deux fois par semaine par GitHub Actions (.github/workflows/reveil.yml), pour que le projet gratuit
--    ne soit pas mis en pause après 7 jours sans activité (vacances).
create or replace function public.carnet_ping() returns integer language sql stable as $$ select 1 $$;
grant execute on function public.carnet_ping() to anon;

-- 6) Bibliothèque collaborative de situations ------------------------------------------------------------
-- Chaque enseignant choisit d'y participer (case à l'inscription, interrupteur dans Réglages). S'il participe, ses
-- situations (bibliothèque de son carnet) y sont publiées par l'application et il voit celles des autres participants.
-- Il ne peut modifier ou retirer que les siennes ; en quittant, les siennes sont retirées.
alter table public.carnet_members add column if not exists shares_library boolean not null default false;

create table if not exists public.carnet_shared_exercises (
  author      uuid not null references auth.users (id) on delete cascade,
  id          text not null check (length(id) between 1 and 40),
  author_name text not null default '' check (length(author_name) <= 80),
  data        jsonb not null,
  updated_at  timestamptz not null default now(),
  primary key (author, id),
  constraint carnet_shared_taille check (octet_length(data::text) < 200000)
);
alter table public.carnet_shared_exercises enable row level security;
revoke all on public.carnet_shared_exercises from anon, authenticated;
grant select on public.carnet_shared_exercises to authenticated;

create or replace function public.carnet_in_library() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select shares_library from carnet_members where user_id = auth.uid()), false);
$$;
revoke all on function public.carnet_in_library() from public, anon;
grant execute on function public.carnet_in_library() to authenticated;

-- L'auteur doit lui aussi participer encore (pas de ligne orpheline visible).
create or replace function public.carnet_author_shares(p_author uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select shares_library from carnet_members where user_id = p_author), false);
$$;
revoke all on function public.carnet_author_shares(uuid) from public, anon;
grant execute on function public.carnet_author_shares(uuid) to authenticated;

drop policy if exists carnet_shared_select on public.carnet_shared_exercises;
create policy carnet_shared_select on public.carnet_shared_exercises for select to authenticated
  using ((select public.carnet_in_library()) and public.carnet_author_shares(author));

-- Participer ou non. En quittant, ses situations sont retirées de la bibliothèque commune (elles restent dans son carnet).
create or replace function public.carnet_set_library(p_on boolean) returns boolean
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or not carnet_is_member() then raise exception 'carnet: acces refuse' using errcode = '42501'; end if;
  update carnet_members set shares_library = coalesce(p_on, false) where user_id = auth.uid();
  if not coalesce(p_on, false) then delete from carnet_shared_exercises where author = auth.uid(); end if;
  return coalesce(p_on, false);
end $$;
revoke all on function public.carnet_set_library(boolean) from public, anon;
grant execute on function public.carnet_set_library(boolean) to authenticated;

-- Publier ou mettre à jour ses situations : p_items = [{ "id": "…", "data": { …situation… } }, …], 100 au plus par appel.
create or replace function public.carnet_share_put(p_items jsonb, p_name text) returns integer
language plpgsql security definer set search_path = public as $$
declare
  it jsonb;
  v_id text;
  on_lib boolean;
  v_name text := left(coalesce(p_name, ''), 80);
  n integer := 0;
begin
  if auth.uid() is null then raise exception 'carnet: acces refuse' using errcode = '42501'; end if;
  -- Verrou : un « quitter » simultané attend la fin de cet envoi, puis retire aussi ce qui vient d'être écrit.
  select shares_library into on_lib from carnet_members where user_id = auth.uid() for share;
  if not coalesce(on_lib, false) then raise exception 'carnet: acces refuse' using errcode = '42501'; end if;
  if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) > 100 then
    raise exception 'carnet: trop de situations' using errcode = '22023';
  end if;
  for it in select * from jsonb_array_elements(p_items) loop
    v_id := case when jsonb_typeof(it -> 'id') = 'string' then it ->> 'id' end;
    if v_id is null or length(v_id) not between 1 and 40 or jsonb_typeof(it -> 'data') is distinct from 'object' then continue; end if;
    insert into carnet_shared_exercises as t (author, id, author_name, data, updated_at)
      values (auth.uid(), v_id, v_name, it -> 'data', now())
      on conflict (author, id) do update set data = excluded.data, author_name = excluded.author_name, updated_at = now()
      -- La version la plus récente l'emporte (deux appareils du même enseignant).
      where (case when jsonb_typeof(t.data -> 'updatedAt') = 'number' then (t.data ->> 'updatedAt')::numeric else 0 end)
         <= (case when jsonb_typeof(excluded.data -> 'updatedAt') = 'number' then (excluded.data ->> 'updatedAt')::numeric else 0 end);
    n := n + 1;
  end loop;
  update carnet_shared_exercises set author_name = v_name where author = auth.uid() and author_name is distinct from v_name;
  if (select count(*) from carnet_shared_exercises where author = auth.uid()) > 3000
     or (select coalesce(sum(octet_length(data::text)), 0) from carnet_shared_exercises where author = auth.uid()) > 20000000 then
    raise exception 'carnet: bibliotheque pleine' using errcode = '22023';
  end if;
  return n;
end $$;
revoke all on function public.carnet_share_put(jsonb, text) from public, anon;
grant execute on function public.carnet_share_put(jsonb, text) to authenticated;

-- Retirer certaines de ses situations (supprimées de son carnet).
create or replace function public.carnet_share_delete(p_ids text[]) returns integer
language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  if auth.uid() is null then raise exception 'carnet: acces refuse' using errcode = '42501'; end if;
  delete from carnet_shared_exercises where author = auth.uid() and id = any (p_ids);
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.carnet_share_delete(text[]) from public, anon;
grant execute on function public.carnet_share_delete(text[]) to authenticated;

-- À l'inscription : membre, et participation à la bibliothèque si la case était cochée (métadonnée library = 'true').
create or replace function public.carnet_member_after_signup() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if carnet_code_ok(new.raw_user_meta_data ->> 'invite') then
    insert into carnet_members (user_id, shares_library)
      values (new.id, coalesce(new.raw_user_meta_data ->> 'library', '') = 'true') on conflict do nothing;
  end if;
  return new;
end $$;
revoke all on function public.carnet_member_after_signup() from public, anon, authenticated;
