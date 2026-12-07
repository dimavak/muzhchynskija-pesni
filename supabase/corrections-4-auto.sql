-- Крок 4: аўтаправерка правак па арыгінале і рэдагаванне тэксту адміністратарам.
-- Выканаць адзін раз: Supabase → SQL Editor → New query → уставіць увесь файл → Run.
-- Файл можна запускаць паўторна: ён нічога не выдаляе.

-- ---------- вынік аўтаправеркі (scripts/check-corrections.py) ----------
alter table public.corrections add column if not exists auto_status text;
alter table public.corrections add column if not exists auto_note   text;
alter table public.corrections add column if not exists auto_data   jsonb;
alter table public.corrections add column if not exists auto_at     timestamptz;
-- адкуль праўка: з формы на сайце ці рэдагаванне ў адмінцы
alter table public.corrections add column if not exists source text not null default 'site';
alter table public.corrections drop constraint if exists corrections_auto_status_check;
alter table public.corrections add constraint corrections_auto_status_check
  check (auto_status in ('прынята', 'адхілена', 'незразумела', 'адкочана'));
alter table public.corrections drop constraint if exists corrections_source_check;
alter table public.corrections add constraint corrections_source_check check (source in ('site', 'admin'));
create index if not exists corrections_auto_idx on public.corrections (auto_status, auto_at desc);

-- адміністратар можа адкаціць рашэнне аўтаправеркі
grant update (auto_status) on public.corrections to authenticated;
-- workflow (service_role) піша вынікі праверкі
grant select, update on table public.corrections to service_role;

-- ---------- рэдагаванне тэксту песні ў адмінцы ----------
-- Адна змена = адзін кавалак тэксту з кантэкстам, як у праўкі з сайта; адразу «прынята»,
-- і штодзённы workflow уносіць яе ў PR разам з астатнімі.
create or replace function public.admin_edit(p jsonb) returns bigint
language plpgsql security definer set search_path = '' as $$
declare new_id bigint;
begin
  if not public.is_admin() then raise exception 'not allowed' using errcode = '42501'; end if;
  if coalesce(p->>'quote', '') = '' or p->>'suggestion' is null or (p->>'script') not in ('cyr', 'lat') then
    raise exception 'quote, suggestion і script абавязковыя' using errcode = '22023';
  end if;
  insert into public.corrections (status, song_id, section, kind, script, line_no, quote, context_before, context_after,
                                  suggestion, comment, author_name, source, admin_note)
  values ('прынята', p->>'song_id', coalesce(nullif(p->>'section', ''), 'main'), 'text', p->>'script',
          nullif(p->>'line_no', '')::int, p->>'quote', nullif(p->>'context_before', ''), nullif(p->>'context_after', ''),
          p->>'suggestion', nullif(p->>'comment', ''), 'адмін', 'admin', nullif(p->>'admin_note', ''))
  returning id into new_id;
  return new_id;
end $$;
revoke all on function public.admin_edit(jsonb) from public, anon;
grant execute on function public.admin_edit(jsonb) to authenticated;
