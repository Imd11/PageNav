# PageNav Supabase Promo Setup SQL

把下面这段 SQL 整段复制到 Supabase 的 SQL Editor 里执行。

```sql
create extension if not exists pgcrypto;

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

create index if not exists idx_promo_codes_active_expires_at
  on public.promo_codes (active, expires_at);

create index if not exists idx_promo_redemptions_user_id
  on public.promo_redemptions (user_id);

create index if not exists idx_promo_redemptions_promo_code_id
  on public.promo_redemptions (promo_code_id);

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

alter table public.promo_codes enable row level security;
alter table public.promo_redemptions enable row level security;
```
