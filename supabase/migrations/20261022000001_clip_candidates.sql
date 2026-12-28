-- Milestone 2c: suggested clips (candidate start/end ranges) for a transcribed video.
-- Same pattern as transcripts: clients request through an RPC, only the worker writes rows.

alter table public.render_jobs drop constraint render_jobs_kind_check;
alter table public.render_jobs add constraint render_jobs_kind_check check (kind in ('probe', 'transcribe', 'clips'));

create table public.clip_candidates (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  asset_id uuid not null references public.assets (id) on delete cascade,
  transcript_id uuid not null references public.transcripts (id) on delete cascade,
  start_seconds numeric not null check (start_seconds >= 0),
  end_seconds numeric not null,
  score numeric not null check (score between 0 and 1),
  title text not null check (char_length(title) between 1 and 200),
  reason text not null check (char_length(reason) between 1 and 500),
  provider text not null,
  -- True when produced by the development stand-in, which does not judge content at all.
  is_mock boolean not null default false,
  created_at timestamptz not null default now(),
  check (end_seconds > start_seconds and end_seconds - start_seconds <= 180)
);
create index clip_candidates_asset_idx on public.clip_candidates (asset_id, score desc);

alter table public.clip_candidates enable row level security;
revoke all on public.clip_candidates from anon;
create policy clips_select on public.clip_candidates for select to authenticated using (public.is_member(workspace_id));
create policy clips_insert on public.clip_candidates for insert to authenticated with check (false);
create policy clips_update on public.clip_candidates for update to authenticated using (false);
create policy clips_delete on public.clip_candidates for delete to authenticated using (false);

create function public.request_clip_suggestions(p_asset uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  a public.assets;
  job_id uuid;
begin
  select * into a from public.assets x where x.id = p_asset;
  if a.id is null or not public.has_role(a.workspace_id, array['owner', 'admin', 'editor']::public.workspace_role[]) then
    raise exception 'Video not found.' using errcode = 'P0001';
  end if;
  if not exists (select 1 from public.transcripts t where t.asset_id = a.id) then
    raise exception 'Transcribe the video before asking for clip suggestions.' using errcode = 'P0001';
  end if;

  insert into public.render_jobs (workspace_id, asset_id, kind, created_by)
  values (a.workspace_id, a.id, 'clips', auth.uid())
  on conflict (asset_id, kind) where status in ('queued', 'running') do nothing
  returning id into job_id;

  if job_id is null then
    select j.id into job_id from public.render_jobs j
    where j.asset_id = a.id and j.kind = 'clips' and j.status in ('queued', 'running');
  else
    perform public.write_audit(a.workspace_id, 'asset.clips_requested', a.id, '{}'::jsonb);
  end if;
  return job_id;
end;
$$;

revoke execute on function public.request_clip_suggestions(uuid) from public, anon;
grant execute on function public.request_clip_suggestions(uuid) to authenticated;
