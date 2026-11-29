-- Threads Analyzer: initial schema + Row Level Security
-- Run with `supabase db push` or paste into the Supabase SQL editor.

create extension if not exists "pgcrypto";

-- ---------------------------------------------------------------------------
-- profiles: one row per auth user
-- ---------------------------------------------------------------------------
create table if not exists public.profiles (
  id           uuid primary key references auth.users (id) on delete cascade,
  email        text not null,
  display_name text,
  created_at   timestamptz not null default now()
);

-- auto-create a profile when a user signs up
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer set search_path = public
as $$
begin
  insert into public.profiles (id, email)
  values (new.id, coalesce(new.email, ''))
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------------------------------------------------------------------------
-- analysis_jobs
-- ---------------------------------------------------------------------------
create table if not exists public.analysis_jobs (
  id                uuid primary key default gen_random_uuid(),
  user_id           uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  username          text not null check (username ~ '^[a-z0-9._]{1,30}$'),
  source_preference text not null default 'auto'
                    check (source_preference in ('auto', 'playwright', 'api', 'mock')),
  target_posts      int  not null default 30 check (target_posts between 30 and 200),
  status            text not null default 'queued'
                    check (status in ('queued', 'running', 'done', 'failed')),
  data_source       text check (data_source in ('playwright', 'api', 'mock', 'cache')),
  error_message     text,
  warnings          text[] not null default '{}',
  attempts          int  not null default 0,
  force_refresh     boolean not null default false,
  created_at        timestamptz not null default now(),
  started_at        timestamptz,
  finished_at       timestamptz
);

create index if not exists analysis_jobs_user_idx on public.analysis_jobs (user_id, created_at desc);
create index if not exists analysis_jobs_queue_idx on public.analysis_jobs (status, created_at) where status = 'queued';

-- prevent duplicate in-flight jobs for the same account per user
create unique index if not exists analysis_jobs_inflight_uniq
  on public.analysis_jobs (user_id, username)
  where status in ('queued', 'running');

-- ---------------------------------------------------------------------------
-- posts
-- ---------------------------------------------------------------------------
create table if not exists public.posts (
  id               bigserial primary key,
  job_id           uuid not null references public.analysis_jobs (id) on delete cascade,
  user_id          uuid not null references public.profiles (id) on delete cascade,
  post_id          text not null,
  url              text,
  published_at     timestamptz not null,
  text             text not null default '',
  views            int,
  likes            int not null default 0,
  replies          int not null default 0,
  reposts          int not null default 0,
  quotes           int not null default 0,
  interactions     int not null default 0,
  engagement_rate  double precision,
  char_count       int not null default 0,
  hashtag_count    int not null default 0,
  mention_count    int not null default 0,
  url_count        int not null default 0,
  post_type        text not null,
  engagement_group text check (engagement_group in ('high', 'mid', 'low')),
  is_outlier       boolean not null default false,
  missing_fields   text[] not null default '{}',
  unique (job_id, post_id)
);

create index if not exists posts_job_idx on public.posts (job_id);

-- ---------------------------------------------------------------------------
-- analysis_results
-- ---------------------------------------------------------------------------
create table if not exists public.analysis_results (
  job_id                uuid primary key references public.analysis_jobs (id) on delete cascade,
  user_id               uuid not null references public.profiles (id) on delete cascade,
  summary               jsonb not null,
  recommendations       jsonb not null default '[]'::jsonb,
  recommendation_source text not null check (recommendation_source in ('llm', 'rule_based')),
  created_at            timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- scrape_cache: worker-only (service role). No policies => no client access.
-- ---------------------------------------------------------------------------
create table if not exists public.scrape_cache (
  username   text primary key,
  source     text not null,
  payload    jsonb not null,
  fetched_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Row Level Security
-- ---------------------------------------------------------------------------
alter table public.profiles         enable row level security;
alter table public.analysis_jobs    enable row level security;
alter table public.posts            enable row level security;
alter table public.analysis_results enable row level security;
alter table public.scrape_cache     enable row level security;

-- profiles
drop policy if exists "profiles: read own"   on public.profiles;
drop policy if exists "profiles: update own" on public.profiles;
create policy "profiles: read own"   on public.profiles for select to authenticated using (id = auth.uid());
create policy "profiles: update own" on public.profiles for update to authenticated using (id = auth.uid()) with check (id = auth.uid());

-- analysis_jobs
drop policy if exists "jobs: read own"   on public.analysis_jobs;
drop policy if exists "jobs: insert own" on public.analysis_jobs;
drop policy if exists "jobs: update own" on public.analysis_jobs;
drop policy if exists "jobs: delete own" on public.analysis_jobs;
create policy "jobs: read own"   on public.analysis_jobs for select to authenticated using (user_id = auth.uid());
create policy "jobs: insert own" on public.analysis_jobs for insert to authenticated with check (user_id = auth.uid() and status = 'queued');
create policy "jobs: update own" on public.analysis_jobs for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy "jobs: delete own" on public.analysis_jobs for delete to authenticated using (user_id = auth.uid());

-- users may only re-queue their own jobs from the client; they may not
-- forge worker-owned columns (data_source, finished_at ...).
create or replace function public.guard_job_update()
returns trigger
language plpgsql
as $$
begin
  if auth.role() = 'authenticated' then
    if new.status <> 'queued' then
      raise exception 'clients may only set status to queued';
    end if;
    new.data_source   := null;
    new.error_message := null;
    new.started_at    := null;
    new.finished_at   := null;
    new.username      := old.username;
    new.user_id       := old.user_id;
  end if;
  return new;
end;
$$;

drop trigger if exists analysis_jobs_guard on public.analysis_jobs;
create trigger analysis_jobs_guard
  before update on public.analysis_jobs
  for each row execute function public.guard_job_update();

-- posts / results: read-only for owners, written by the worker (service role bypasses RLS)
drop policy if exists "posts: read own"   on public.posts;
drop policy if exists "results: read own" on public.analysis_results;
create policy "posts: read own"   on public.posts            for select to authenticated using (user_id = auth.uid());
create policy "results: read own" on public.analysis_results for select to authenticated using (user_id = auth.uid());

-- re-running a job clears its old data; owners may delete their own rows
drop policy if exists "posts: delete own"   on public.posts;
drop policy if exists "results: delete own" on public.analysis_results;
create policy "posts: delete own"   on public.posts            for delete to authenticated using (user_id = auth.uid());
create policy "results: delete own" on public.analysis_results for delete to authenticated using (user_id = auth.uid());
