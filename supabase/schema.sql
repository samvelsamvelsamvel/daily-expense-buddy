-- Daily Expense Buddy — multi-user schema
-- Run this whole file once in Supabase: SQL Editor -> New query -> paste -> Run.
-- It is safe to run again: tables use IF NOT EXISTS and policies are
-- dropped and recreated, so re-running will not delete your data.
--
-- PRIVACY MODEL (the core of this app):
-- Every expense and every settings row belongs to one user (user_id).
-- Row Level Security (RLS) is ON, and every policy below only allows
-- an authenticated user to touch rows where auth.uid() = user_id.
-- So even though the frontend uses the public anon key, nobody can
-- read, change, or delete another person's expenses.

-- Needed for gen_random_uuid() on older Postgres versions.
create extension if not exists pgcrypto;

-- ---------- Tables ----------

create table if not exists public.expenses (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid()
    references auth.users (id) on delete cascade,
  amount numeric(12, 2) not null check (amount > 0),
  -- Any category name: defaults (Food, Bus, Recharge, Fun, Other) plus
  -- custom categories each user creates by typing a name under Other.
  category text not null
    check (char_length(trim(category)) between 1 and 30),
  note text not null default '',
  expense_date date not null default current_date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.user_settings (
  user_id uuid primary key default auth.uid()
    references auth.users (id) on delete cascade,
  daily_limit numeric(12, 2) not null default 300 check (daily_limit > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Fast lookups of "my expenses, newest first".
create index if not exists expenses_user_date_idx
  on public.expenses (user_id, expense_date desc, created_at desc);

-- ---------- updated_at trigger ----------

create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists expenses_set_updated_at on public.expenses;
create trigger expenses_set_updated_at
  before update on public.expenses
  for each row execute function public.set_updated_at();

drop trigger if exists user_settings_set_updated_at on public.user_settings;
create trigger user_settings_set_updated_at
  before update on public.user_settings
  for each row execute function public.set_updated_at();

-- ---------- Row Level Security ----------

alter table public.expenses enable row level security;
alter table public.user_settings enable row level security;

-- expenses: own rows only, for every operation.
drop policy if exists "expenses_select_own" on public.expenses;
create policy "expenses_select_own"
  on public.expenses
  for select
  to authenticated
  using (auth.uid() = user_id);

drop policy if exists "expenses_insert_own" on public.expenses;
create policy "expenses_insert_own"
  on public.expenses
  for insert
  to authenticated
  with check (auth.uid() = user_id);

drop policy if exists "expenses_update_own" on public.expenses;
create policy "expenses_update_own"
  on public.expenses
  for update
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "expenses_delete_own" on public.expenses;
create policy "expenses_delete_own"
  on public.expenses
  for delete
  to authenticated
  using (auth.uid() = user_id);

-- user_settings: own row only, for every operation.
drop policy if exists "user_settings_select_own" on public.user_settings;
create policy "user_settings_select_own"
  on public.user_settings
  for select
  to authenticated
  using (auth.uid() = user_id);

drop policy if exists "user_settings_insert_own" on public.user_settings;
create policy "user_settings_insert_own"
  on public.user_settings
  for insert
  to authenticated
  with check (auth.uid() = user_id);

drop policy if exists "user_settings_update_own" on public.user_settings;
create policy "user_settings_update_own"
  on public.user_settings
  for update
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "user_settings_delete_own" on public.user_settings;
create policy "user_settings_delete_own"
  on public.user_settings
  for delete
  to authenticated
  using (auth.uid() = user_id);

-- Note: there are deliberately NO policies for the "anon" role,
-- so signed-out visitors cannot read or write any expense data.

-- ---------- Data API grants ----------
-- The frontend talks to these tables through the Supabase Data API as
-- the "authenticated" role. Grant table access explicitly (newer
-- Supabase projects do not expose new tables automatically); the RLS
-- policies above still restrict every row to its owner.

grant usage on schema public to authenticated;
grant select, insert, update, delete on public.expenses to authenticated;
grant select, insert, update, delete on public.user_settings to authenticated;

-- ---------- Custom categories migration (existing projects) ----------
-- Run once in the SQL Editor if your project was created with the old
-- fixed category list, so custom category names can be saved:
--   alter table public.expenses drop constraint if exists expenses_category_check;
--   alter table public.expenses add constraint expenses_category_check
--     check (char_length(trim(category)) between 1 and 30);
