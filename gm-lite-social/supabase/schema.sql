-- G.M LITE Supabase starter schema: profiles and private one-to-one messages.
-- Run in the Supabase SQL Editor only after selecting the correct project.
create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  username text not null unique check (username ~ '^[a-z0-9_]{3,24}$'),
  display_name text not null default '',
  avatar_url text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.profiles enable row level security;
grant select on public.profiles to authenticated;
grant update (display_name, avatar_url, updated_at) on public.profiles to authenticated;

drop policy if exists "Signed-in users can discover public usernames" on public.profiles;
create policy "Signed-in users can discover public usernames"
on public.profiles for select to authenticated using (true);

drop policy if exists "Users update their own profile" on public.profiles;
create policy "Users update their own profile"
on public.profiles for update to authenticated
using ((select auth.uid()) = id)
with check ((select auth.uid()) = id);

create or replace function private.handle_new_gm_lite_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  requested_username text;
begin
  requested_username := lower(coalesce(new.raw_user_meta_data ->> 'username', ''));
  if requested_username !~ '^[a-z0-9_]{3,24}$' then
    requested_username := 'user_' || replace(substr(new.id::text, 1, 13), '-', '');
  end if;
  insert into public.profiles (id, username, display_name)
  values (new.id, requested_username, coalesce(new.raw_user_meta_data ->> 'display_name', requested_username))
  on conflict (id) do nothing;
  return new;
end;
$$;
revoke all on function private.handle_new_gm_lite_user() from public, anon, authenticated;

drop trigger if exists on_gm_lite_auth_user_created on auth.users;
create trigger on_gm_lite_auth_user_created
after insert on auth.users
for each row execute procedure private.handle_new_gm_lite_user();

create table if not exists public.messages (
  id uuid primary key default gen_random_uuid(),
  sender_id uuid not null references public.profiles(id) on delete cascade,
  recipient_id uuid not null references public.profiles(id) on delete cascade,
  body text not null check (char_length(body) between 1 and 4000),
  created_at timestamptz not null default now(),
  read_at timestamptz,
  constraint messages_no_self_chat check (sender_id <> recipient_id)
);

create index if not exists messages_sender_created_idx on public.messages(sender_id, created_at desc);
create index if not exists messages_recipient_created_idx on public.messages(recipient_id, created_at desc);

alter table public.messages enable row level security;
grant select, insert on public.messages to authenticated;
grant update (read_at) on public.messages to authenticated;

drop policy if exists "Participants read their messages" on public.messages;
create policy "Participants read their messages"
on public.messages for select to authenticated
using ((select auth.uid()) = sender_id or (select auth.uid()) = recipient_id);

drop policy if exists "Sender creates their own messages" on public.messages;
create policy "Sender creates their own messages"
on public.messages for insert to authenticated
with check ((select auth.uid()) = sender_id and sender_id <> recipient_id);

drop policy if exists "Recipient marks messages read" on public.messages;
create policy "Recipient marks messages read"
on public.messages for update to authenticated
using ((select auth.uid()) = recipient_id)
with check ((select auth.uid()) = recipient_id);

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'messages'
  ) then
    alter publication supabase_realtime add table public.messages;
  end if;
end $$;
