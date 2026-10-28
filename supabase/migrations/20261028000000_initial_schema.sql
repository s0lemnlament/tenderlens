-- Initial schema: players, questions, research dossiers and AI predictions.
-- Probabilities are 0..1. Anyone may read; only the server (secret key, bypasses RLS) writes,
-- except a player editing their own profile. Fake rows (dev only) are never publicly readable.
-- After the hosted DB has data, change the schema with new migrations, never by editing this one.

-- Players. One row per auth.users user, created by the trigger below (also for anonymous sign-ins).
create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  display_name text check (char_length(trim(display_name)) between 1 and 40),
  created_at timestamptz not null default now()
);

create function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id) values (new.id);
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- Only the trigger calls it; keep it off the PostgREST /rpc surface.
revoke execute on function public.handle_new_user() from public, anon, authenticated;

-- Yes/no questions. The status/outcome columns are for resolution (step 4).
create table public.questions (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(title) between 1 and 300),
  resolution_criteria text not null check (char_length(resolution_criteria) between 1 and 1000),
  -- Keep in sync with CATEGORIES in src/lib/server/agents/prediction.ts (a test checks this).
  category text not null check (
    category in ('politics', 'economy', 'sports', 'tech', 'games', 'culture', 'world')
  ),
  deadline date not null,
  status text not null default 'open' check (status in ('open', 'closed', 'resolved', 'annulled')),
  outcome boolean,
  resolved_at timestamptz,
  resolution_source text,
  -- Exact case-insensitive lookup key (no LIKE patterns, so titles with % or * can't mismatch).
  title_key text generated always as (lower(title)) stored,
  created_at timestamptz not null default now(),
  -- Resolved questions have an outcome and time; other statuses have neither.
  check (
    (status = 'resolved' and outcome is not null and resolved_at is not null)
    or (status <> 'resolved' and outcome is null and resolved_at is null)
  )
);

create unique index questions_title_deadline_key on public.questions (title_key, deadline);

-- One research run. Re-running a question appends a new dossier, so history is kept.
create table public.dossiers (
  id uuid primary key default gen_random_uuid(),
  question_id uuid not null references public.questions (id) on delete cascade,
  summary text not null check (char_length(summary) <= 600),
  facts jsonb not null check (
    jsonb_typeof(facts) = 'array' and jsonb_array_length(facts) between 1 and 8
  ),
  citations_verified boolean not null,
  dropped_facts integer not null default 0 check (dropped_facts >= 0),
  cleared_dates integer not null default 0 check (cleared_dates >= 0),
  searches integer check (searches >= 0),
  model text not null,
  is_fake boolean not null default false,
  input_tokens integer not null check (input_tokens >= 0),
  output_tokens integer not null check (output_tokens >= 0),
  cost_usd numeric(12, 8),
  latency_ms integer not null check (latency_ms >= 0),
  created_at timestamptz not null default now()
);

create index dossiers_question_idx on public.dossiers (question_id, created_at desc);

-- One forecast by one persona. The current AI forecast is the latest row per persona.
create table public.ai_predictions (
  id uuid primary key default gen_random_uuid(),
  question_id uuid not null references public.questions (id) on delete cascade,
  dossier_id uuid references public.dossiers (id) on delete set null,
  persona_id text not null check (persona_id in ('stats-nerd', 'hype-believer', 'skeptic')),
  model text not null,
  prompt_hash text,
  probability double precision not null check (probability >= 0 and probability <= 1),
  reasoning text not null check (char_length(reasoning) between 1 and 800),
  sources jsonb not null default '[]' check (jsonb_typeof(sources) = 'array'),
  is_fake boolean not null default false,
  input_tokens integer not null check (input_tokens >= 0),
  output_tokens integer not null check (output_tokens >= 0),
  cost_usd numeric(12, 8),
  latency_ms integer not null check (latency_ms >= 0),
  created_at timestamptz not null default now()
);

create index ai_predictions_question_idx
  on public.ai_predictions (question_id, persona_id, created_at desc);

-- Row Level Security on every table.
alter table public.profiles enable row level security;
alter table public.questions enable row level security;
alter table public.dossiers enable row level security;
alter table public.ai_predictions enable row level security;

create policy "Profiles are public" on public.profiles
  for select to anon, authenticated using (true);

create policy "Players update their own profile" on public.profiles
  for update to authenticated
  using ((select auth.uid()) = id)
  with check ((select auth.uid()) = id);

create policy "Questions are public" on public.questions
  for select to anon, authenticated using (true);

create policy "Real dossiers are public" on public.dossiers
  for select to anon, authenticated using (not is_fake);

create policy "Real AI predictions are public" on public.ai_predictions
  for select to anon, authenticated using (not is_fake);

-- Explicit grants, so access doesn't depend on the project's default privileges.
revoke all on public.profiles, public.questions, public.dossiers, public.ai_predictions
  from anon, authenticated;
grant select on public.profiles, public.questions, public.dossiers, public.ai_predictions
  to anon, authenticated;
grant update (display_name) on public.profiles to authenticated;
-- The server's secret key acts as service_role; don't rely on project default privileges.
grant all on public.profiles, public.questions, public.dossiers, public.ai_predictions
  to service_role;
