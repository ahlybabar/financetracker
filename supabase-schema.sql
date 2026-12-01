-- Our Finances: Supabase PostgreSQL Schema for Cross-Device Sync
-- Paste and run this script once in Supabase -> SQL Editor.

create table if not exists public.of_users (
  id text primary key,
  name text not null,
  created_at timestamptz not null,
  updated_at timestamptz not null
);

create table if not exists public.of_monthly_records (
  id text primary key,
  user_id text not null,
  year integer not null,
  month integer not null,
  income_centavos bigint not null,
  is_complete boolean not null default false,
  created_at timestamptz not null,
  updated_at timestamptz not null
);

create table if not exists public.of_categories (
  id text primary key,
  user_id text not null,
  name text not null,
  normalized_name text not null,
  is_archived boolean not null default false,
  created_at timestamptz not null,
  updated_at timestamptz not null
);

create table if not exists public.of_expenses (
  id text primary key,
  user_id text not null,
  category_id text not null,
  description text not null default '',
  amount_centavos bigint not null,
  expense_date text not null,
  created_at timestamptz not null,
  updated_at timestamptz not null,
  deleted_at timestamptz null
);

alter table public.of_users enable row level security;
alter table public.of_monthly_records enable row level security;
alter table public.of_categories enable row level security;
alter table public.of_expenses enable row level security;

drop policy if exists "of_users_anon_all" on public.of_users;
create policy "of_users_anon_all" on public.of_users
  for all to anon using (true) with check (true);

drop policy if exists "of_monthly_records_anon_all" on public.of_monthly_records;
create policy "of_monthly_records_anon_all" on public.of_monthly_records
  for all to anon using (true) with check (true);

drop policy if exists "of_categories_anon_all" on public.of_categories;
create policy "of_categories_anon_all" on public.of_categories
  for all to anon using (true) with check (true);

drop policy if exists "of_expenses_anon_all" on public.of_expenses;
create policy "of_expenses_anon_all" on public.of_expenses
  for all to anon using (true) with check (true);
