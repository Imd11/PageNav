create extension if not exists pgcrypto;
create extension if not exists citext;

do $$
begin
  if not exists (
    select 1
    from pg_type
    where typname = 'plan_type'
      and typnamespace = 'public'::regnamespace
  ) then
    create type public.plan_type as enum ('free', 'pro');
  end if;

  if not exists (
    select 1
    from pg_type
    where typname = 'connection_status'
      and typnamespace = 'public'::regnamespace
  ) then
    create type public.connection_status as enum ('pending', 'completed', 'expired', 'revoked');
  end if;

  if not exists (
    select 1
    from pg_type
    where typname = 'entitlement_source'
      and typnamespace = 'public'::regnamespace
  ) then
    create type public.entitlement_source as enum ('default', 'trial', 'manual', 'stripe');
  end if;
end
$$;

create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = timezone('utc', now());
  return new;
end;
$$;

create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  email citext,
  full_name text,
  avatar_url text,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create table if not exists public.entitlements (
  user_id uuid primary key references auth.users (id) on delete cascade,
  plan public.plan_type not null default 'free',
  youtube_access boolean not null default false,
  source public.entitlement_source not null default 'default',
  trial_ends_at timestamptz,
  current_period_end timestamptz,
  stripe_customer_id text,
  stripe_subscription_id text,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  constraint pro_requires_youtube_access check (plan = 'free' or youtube_access = true)
);

create table if not exists public.extension_installs (
  id uuid primary key default gen_random_uuid(),
  install_id text not null unique,
  user_id uuid references auth.users (id) on delete set null,
  browser text,
  platform text,
  trial_started_at timestamptz not null default timezone('utc', now()),
  trial_ends_at timestamptz not null default (timezone('utc', now()) + interval '3 days'),
  first_seen_at timestamptz not null default timezone('utc', now()),
  last_seen_at timestamptz not null default timezone('utc', now()),
  linked_at timestamptz,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create table if not exists public.extension_connections (
  id uuid primary key default gen_random_uuid(),
  connect_token text not null unique,
  install_id text not null references public.extension_installs (install_id) on delete cascade,
  user_id uuid references auth.users (id) on delete set null,
  status public.connection_status not null default 'pending',
  expires_at timestamptz not null default (timezone('utc', now()) + interval '15 minutes'),
  completed_at timestamptz,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create index if not exists idx_extension_installs_user_id
  on public.extension_installs (user_id);

create index if not exists idx_extension_connections_install_id
  on public.extension_connections (install_id);

create index if not exists idx_extension_connections_user_id
  on public.extension_connections (user_id);

drop trigger if exists profiles_set_updated_at on public.profiles;
create trigger profiles_set_updated_at
before update on public.profiles
for each row
execute function public.set_updated_at();

drop trigger if exists entitlements_set_updated_at on public.entitlements;
create trigger entitlements_set_updated_at
before update on public.entitlements
for each row
execute function public.set_updated_at();

drop trigger if exists extension_installs_set_updated_at on public.extension_installs;
create trigger extension_installs_set_updated_at
before update on public.extension_installs
for each row
execute function public.set_updated_at();

drop trigger if exists extension_connections_set_updated_at on public.extension_connections;
create trigger extension_connections_set_updated_at
before update on public.extension_connections
for each row
execute function public.set_updated_at();

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, email, full_name, avatar_url)
  values (
    new.id,
    new.email,
    coalesce(new.raw_user_meta_data ->> 'full_name', new.raw_user_meta_data ->> 'name'),
    new.raw_user_meta_data ->> 'avatar_url'
  )
  on conflict (id) do update
  set
    email = excluded.email,
    full_name = coalesce(excluded.full_name, public.profiles.full_name),
    avatar_url = coalesce(excluded.avatar_url, public.profiles.avatar_url),
    updated_at = timezone('utc', now());

  insert into public.entitlements (user_id, plan, youtube_access, source)
  values (new.id, 'free', false, 'default')
  on conflict (user_id) do nothing;

  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
after insert on auth.users
for each row
execute function public.handle_new_user();

alter table public.profiles enable row level security;
alter table public.entitlements enable row level security;
alter table public.extension_installs enable row level security;
alter table public.extension_connections enable row level security;

drop policy if exists "profiles_select_own" on public.profiles;
create policy "profiles_select_own"
on public.profiles
for select
to authenticated
using (auth.uid() = id);

drop policy if exists "profiles_update_own" on public.profiles;
create policy "profiles_update_own"
on public.profiles
for update
to authenticated
using (auth.uid() = id)
with check (auth.uid() = id);

drop policy if exists "entitlements_select_own" on public.entitlements;
create policy "entitlements_select_own"
on public.entitlements
for select
to authenticated
using (auth.uid() = user_id);

drop policy if exists "extension_installs_select_linked" on public.extension_installs;
create policy "extension_installs_select_linked"
on public.extension_installs
for select
to authenticated
using (auth.uid() = user_id);

drop policy if exists "extension_installs_update_linked" on public.extension_installs;
create policy "extension_installs_update_linked"
on public.extension_installs
for update
to authenticated
using (auth.uid() = user_id)
with check (auth.uid() = user_id);

drop policy if exists "extension_connections_select_own" on public.extension_connections;
create policy "extension_connections_select_own"
on public.extension_connections
for select
to authenticated
using (auth.uid() = user_id);

create or replace view public.account_membership
with (security_invoker = true) as
select
  p.id,
  p.email,
  p.full_name,
  p.avatar_url,
  e.plan,
  e.youtube_access,
  e.trial_ends_at,
  e.current_period_end
from public.profiles p
join public.entitlements e on e.user_id = p.id;
