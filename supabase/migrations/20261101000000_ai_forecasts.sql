-- Forecast ensembles: each persona runs several samples on one question + dossier, and the shown
-- forecast is their aggregate (median by default). ai_forecasts holds the aggregate, one row per
-- persona per run; the individual samples stay in ai_predictions, linked by forecast_id.
-- Ids are generated in code (crypto.randomUUID()) so sample rows can be built before inserting.

create table public.ai_forecasts (
  id uuid primary key,
  question_id uuid not null references public.questions (id) on delete cascade,
  dossier_id uuid references public.dossiers (id) on delete set null,
  -- Keep in sync with PERSONA_IDS in src/lib/server/agents/personas.ts (a test checks this).
  persona_id text not null check (persona_id in ('stats-nerd', 'hype-believer', 'skeptic')),
  -- Model of the representative sample.
  model text not null,
  prompt_hash text,
  probability double precision not null check (probability >= 0 and probability <= 1),
  -- Keep in sync with AGGREGATION_METHODS in src/lib/server/agents/ensemble.ts (a test checks this).
  method text not null check (method in ('median', 'mean', 'trimmed-mean', 'logit-mean')),
  samples_requested smallint not null check (samples_requested >= 1),
  samples_ok smallint not null check (samples_ok between 1 and samples_requested),
  -- sample_index of the sample whose reasoning is shown.
  representative_sample smallint not null check (representative_sample >= 0),
  -- Spread of the successful samples. probability is not checked against min/max (a logit-mean
  -- clamps, so it can fall outside them); only the 0..1 range is.
  prob_min double precision not null check (prob_min >= 0 and prob_min <= 1),
  prob_max double precision not null check (prob_max >= 0 and prob_max <= 1),
  prob_sd double precision not null check (prob_sd >= 0),
  is_fake boolean not null default false,
  -- Sums over the successful samples; latency is the slowest sample.
  input_tokens integer not null check (input_tokens >= 0),
  output_tokens integer not null check (output_tokens >= 0),
  cost_usd numeric(12, 8),
  latency_ms integer not null check (latency_ms >= 0),
  created_at timestamptz not null default now()
);

comment on table public.ai_forecasts is
  'The current AI forecast for a persona is its latest ai_forecasts row (per question).';

create index ai_forecasts_question_idx
  on public.ai_forecasts (question_id, persona_id, created_at desc);

-- Samples. Rows written before ensembles have neither column set.
alter table public.ai_predictions
  add column forecast_id uuid references public.ai_forecasts (id) on delete cascade,
  add column sample_index smallint check (sample_index >= 0),
  add constraint ai_predictions_sample_link_check
    check ((forecast_id is null) = (sample_index is null));

-- Also serves lookups by forecast_id. Nulls (old rows) never conflict.
create unique index ai_predictions_forecast_sample_key
  on public.ai_predictions (forecast_id, sample_index);

alter table public.ai_forecasts enable row level security;

create policy "Real AI forecasts are public" on public.ai_forecasts
  for select to anon, authenticated using (not is_fake);

revoke all on public.ai_forecasts from anon, authenticated;
grant select on public.ai_forecasts to anon, authenticated;
grant all on public.ai_forecasts to service_role;
