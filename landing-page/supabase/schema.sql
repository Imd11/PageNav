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
    create type public.entitlement_source as enum ('default', 'trial', 'manual', 'stripe', 'promo');
  end if;
end
$$;

do $$
begin
  if not exists (
    select 1
    from pg_enum e
    join pg_type t on t.oid = e.enumtypid
    where t.typname = 'entitlement_source'
      and t.typnamespace = 'public'::regnamespace
      and e.enumlabel = 'promo'
  ) then
    alter type public.entitlement_source add value 'promo';
  end if;
exception
  when duplicate_object then null;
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

create or replace function public.normalize_promo_code(input text)
returns text
language sql
immutable
as $$
  select regexp_replace(upper(coalesce(input, '')), '[^A-Z0-9]', '', 'g')
$$;

create or replace function public.hash_promo_code(input text)
returns text
language sql
immutable
as $$
  select encode(digest(public.normalize_promo_code(input), 'sha256'), 'hex')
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

create table if not exists public.promo_codes (
  id uuid primary key default gen_random_uuid(),
  code_hash text not null unique,
  code_prefix text not null,
  campaign text not null default 'manual',
  grant_days integer not null default 30 check (grant_days > 0 and grant_days <= 366),
  max_redemptions integer check (max_redemptions is null or max_redemptions > 0),
  active boolean not null default true,
  expires_at timestamptz,
  notes text,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create table if not exists public.promo_redemptions (
  id uuid primary key default gen_random_uuid(),
  promo_code_id uuid not null references public.promo_codes (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  campaign text not null,
  granted_until timestamptz not null,
  redemption_origin text not null default 'account',
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  constraint promo_redemptions_unique_code_per_user unique (promo_code_id, user_id)
);

create index if not exists idx_extension_installs_user_id
  on public.extension_installs (user_id);

create index if not exists idx_extension_connections_install_id
  on public.extension_connections (install_id);

create index if not exists idx_extension_connections_user_id
  on public.extension_connections (user_id);

create index if not exists idx_promo_codes_active_expires_at
  on public.promo_codes (active, expires_at);

create index if not exists idx_promo_redemptions_user_id
  on public.promo_redemptions (user_id);

create index if not exists idx_promo_redemptions_promo_code_id
  on public.promo_redemptions (promo_code_id);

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

drop trigger if exists promo_codes_set_updated_at on public.promo_codes;
create trigger promo_codes_set_updated_at
before update on public.promo_codes
for each row
execute function public.set_updated_at();

drop trigger if exists promo_redemptions_set_updated_at on public.promo_redemptions;
create trigger promo_redemptions_set_updated_at
before update on public.promo_redemptions
for each row
execute function public.set_updated_at();

create or replace function public.redeem_promo_code(
  redeeming_user_id uuid,
  raw_code_hash text,
  redemption_origin text default 'account'
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  promo public.promo_codes%rowtype;
  entitlement public.entitlements%rowtype;
  granted_until timestamptz;
  redemption_total integer;
  now_utc timestamptz := timezone('utc', now());
begin
  if redeeming_user_id is null then
    return jsonb_build_object('success', false, 'code', 'unauthorized');
  end if;

  if raw_code_hash is null or btrim(raw_code_hash) = '' then
    return jsonb_build_object('success', false, 'code', 'invalid');
  end if;

  select *
  into promo
  from public.promo_codes
  where code_hash = btrim(raw_code_hash)
  for update;

  if not found then
    return jsonb_build_object('success', false, 'code', 'invalid');
  end if;

  if not promo.active then
    return jsonb_build_object('success', false, 'code', 'inactive');
  end if;

  if promo.expires_at is not null and promo.expires_at <= now_utc then
    return jsonb_build_object('success', false, 'code', 'expired');
  end if;

  select *
  into entitlement
  from public.entitlements
  where user_id = redeeming_user_id
  for update;

  if not found then
    insert into public.entitlements (user_id, plan, youtube_access, source)
    values (redeeming_user_id, 'free', false, 'default')
    on conflict (user_id) do nothing;

    select *
    into entitlement
    from public.entitlements
    where user_id = redeeming_user_id
    for update;
  end if;

  if entitlement.source = 'stripe'
     and entitlement.stripe_subscription_id is not null
     and entitlement.current_period_end is not null
     and entitlement.current_period_end > now_utc then
    return jsonb_build_object('success', false, 'code', 'active_subscription');
  end if;

  if exists (
    select 1
    from public.promo_redemptions
    where promo_code_id = promo.id
      and user_id = redeeming_user_id
  ) then
    return jsonb_build_object('success', false, 'code', 'already_redeemed');
  end if;

  select count(*)
  into redemption_total
  from public.promo_redemptions
  where promo_code_id = promo.id;

  if promo.max_redemptions is not null and redemption_total >= promo.max_redemptions then
    return jsonb_build_object('success', false, 'code', 'exhausted');
  end if;

  granted_until :=
    greatest(coalesce(entitlement.current_period_end, now_utc), now_utc)
    + make_interval(days => promo.grant_days);

  insert into public.promo_redemptions (
    promo_code_id,
    user_id,
    campaign,
    granted_until,
    redemption_origin
  )
  values (
    promo.id,
    redeeming_user_id,
    promo.campaign,
    granted_until,
    coalesce(nullif(btrim(redemption_origin), ''), 'account')
  );

  update public.entitlements
  set
    plan = 'pro',
    youtube_access = true,
    source = 'promo',
    trial_ends_at = granted_until,
    current_period_end = granted_until
  where user_id = redeeming_user_id;

  return jsonb_build_object(
    'success', true,
    'code', 'redeemed',
    'campaign', promo.campaign,
    'grant_days', promo.grant_days,
    'granted_until', granted_until,
    'current_period_end', granted_until,
    'plan', 'pro',
    'youtube_access', true
  );
end;
$$;

revoke all on function public.redeem_promo_code(uuid, text, text) from public;
grant execute on function public.redeem_promo_code(uuid, text, text) to service_role;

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
alter table public.promo_codes enable row level security;
alter table public.promo_redemptions enable row level security;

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
