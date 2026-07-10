-- ── Мини-CRM «Доступное Право»: миграция v1 → v2 ──────────────────────────
-- Фикс ошибки: "Could not find the 'due_date' column of 'clients' in the schema cache"
-- Выполнить в Supabase → проект opuowhyaqkvccinjyzjr → SQL Editor → New query → Run.
-- Скрипт идемпотентный: безопасен для повторного запуска, данные не трогает.

-- 1) Недостающие колонки в clients
alter table public.clients add column if not exists note        text;
alter table public.clients add column if not exists due_date    date;
alter table public.clients add column if not exists archived_at timestamptz;
alter table public.clients add column if not exists updated_at  timestamptz not null default now();

create index if not exists clients_created_at_idx on public.clients (created_at desc);
create index if not exists clients_active_idx     on public.clients (archived_at);

-- 2) История стадий
create table if not exists public.case_events (
  id         uuid primary key default gen_random_uuid(),
  client_id  uuid not null references public.clients(id) on delete cascade,
  status     text not null check (status in ('new', 'in_progress', 'closed')),
  created_at timestamptz not null default now()
);
create index if not exists case_events_client_idx on public.case_events (client_id, created_at);

-- 3) Триггеры: история стадий и updated_at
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

-- 4) RLS для case_events (в clients политики уже есть)
alter table public.case_events enable row level security;
drop policy if exists "anon can read events"   on public.case_events;
drop policy if exists "anon can insert events" on public.case_events;
create policy "anon can read events"   on public.case_events for select to anon using (true);
create policy "anon can insert events" on public.case_events for insert to anon with check (true);

-- 5) Сбросить кэш схемы PostgREST (иначе ошибка про schema cache может остаться)
notify pgrst, 'reload schema';
