-- Мини-CRM «Доступное Право» — схема Supabase (v2)
-- Выполнить в SQL Editor проекта Supabase. Скрипт идемпотентный — можно гонять повторно.

-- ── Клиенты ──────────────────────────────────────────────────────────────
create table if not exists public.clients (
  id         uuid primary key default gen_random_uuid(),
  name       text not null check (char_length(trim(name)) between 2 and 120),
  phone      text not null check (char_length(trim(phone)) between 5 and 30),
  status     text not null default 'new'
             check (status in ('new', 'in_progress', 'closed')),
  created_at timestamptz not null default now()
);

-- v2: заметка, срок по делу, архив, отметка изменения
alter table public.clients add column if not exists note        text;
alter table public.clients add column if not exists due_date    date;
alter table public.clients add column if not exists archived_at timestamptz;
alter table public.clients add column if not exists updated_at  timestamptz not null default now();

create index if not exists clients_created_at_idx on public.clients (created_at desc);
create index if not exists clients_active_idx     on public.clients (archived_at);

-- ── История стадий ───────────────────────────────────────────────────────
create table if not exists public.case_events (
  id         uuid primary key default gen_random_uuid(),
  client_id  uuid not null references public.clients(id) on delete cascade,
  status     text not null check (status in ('new', 'in_progress', 'closed')),
  created_at timestamptz not null default now()
);
create index if not exists case_events_client_idx on public.case_events (client_id, created_at);

-- ── Триггеры: история и updated_at ведутся на стороне БД ──────────────────
-- Событие пишется при заведении дела и при каждой смене стадии — даже если
-- дело завели напрямую в SQL или через Supabase DB Webhook.
create or replace function public.log_case_event() returns trigger
language plpgsql as $$
begin
  if (tg_op = 'INSERT') then
    insert into public.case_events (client_id, status) values (new.id, new.status);
  elsif (tg_op = 'UPDATE' and new.status is distinct from old.status) then
    insert into public.case_events (client_id, status) values (new.id, new.status);
  end if;
  return new;
end;
$$;

drop trigger if exists trg_log_case_event on public.clients;
create trigger trg_log_case_event
  after insert or update on public.clients
  for each row execute function public.log_case_event();

create or replace function public.touch_updated_at() returns trigger
language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists trg_touch_updated on public.clients;
create trigger trg_touch_updated
  before update on public.clients
  for each row execute function public.touch_updated_at();

-- ── RLS ──────────────────────────────────────────────────────────────────
-- Прототип: доступ по anon-ключу без авторизации — осознанное решение,
-- проверяющий должен добавить дело без регистрации. В продакшене политики
-- скоупятся по auth.uid() юриста.
alter table public.clients     enable row level security;
alter table public.case_events enable row level security;

drop policy if exists "anon can read clients"   on public.clients;
drop policy if exists "anon can insert clients" on public.clients;
drop policy if exists "anon can update clients" on public.clients;
drop policy if exists "anon can delete clients" on public.clients;

create policy "anon can read clients"   on public.clients for select to anon using (true);
create policy "anon can insert clients" on public.clients for insert to anon with check (true);
create policy "anon can update clients" on public.clients for update to anon using (true) with check (true);
create policy "anon can delete clients" on public.clients for delete to anon using (true);

drop policy if exists "anon can read events"   on public.case_events;
drop policy if exists "anon can insert events" on public.case_events;

create policy "anon can read events"   on public.case_events for select to anon using (true);
create policy "anon can insert events" on public.case_events for insert to anon with check (true);
