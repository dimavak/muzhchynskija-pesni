-- Крок 5: рэдагаванне нот у адмінцы.
-- Выканаць адзін раз: Supabase → SQL Editor → New query → уставіць увесь файл → Run.
-- Файл можна запускаць паўторна: ён нічога не выдаляе.
--
-- Змена нот адной выявы (напрыклад m_473_1.png) захоўваецца ў слупку melody:
--   { img, hash, ev, seq }  — hash: адбітак нот, якія былі ў melodies*.js да змены,
--   ev і seq: новыя ноты ў тым жа фармаце, што ў melodies.js.
-- Штодзённы workflow (scripts/apply-corrections.mjs) уносіць такія праўкі ў melodies*.js і ў PR.
-- Пакуль праўка не ўнесена, новыя змены той жа выявы дапісваюцца ў той жа радок.

alter table public.corrections add column if not exists melody jsonb;
create index if not exists corrections_melody_img_idx on public.corrections ((melody->>'img')) where melody is not null;

create or replace function public.admin_notes(p jsonb) returns bigint
language plpgsql security definer set search_path = '' as $$
declare
  img    text := p->>'img';
  m      jsonb;
  row_id bigint;
  from_id bigint := nullif(p->>'from_id', '')::bigint;
begin
  if not public.is_admin() then raise exception 'not allowed' using errcode = '42501'; end if;
  if coalesce(img, '') !~ '^[A-Za-z0-9_.-]{1,80}\.png$' or jsonb_typeof(p->'ev') <> 'array'
     or jsonb_array_length(p->'ev') > 3000 or coalesce(p->>'hash', '') = '' then
    raise exception 'img, hash і ev абавязковыя' using errcode = '22023';
  end if;
  m := jsonb_build_object('img', img, 'hash', p->>'hash', 'ev', p->'ev');
  if jsonb_typeof(p->'seq') = 'array' then m := m || jsonb_build_object('seq', p->'seq'); end if;

  -- неўнесеная праўка гэтай жа выявы: дапісваем у яе (адбітак застаецца ад зыходных нот)
  select id into row_id from public.corrections
   where status = 'прынята' and melody is not null and melody->>'img' = img
   order by id desc limit 1;
  if row_id is not null then
    update public.corrections
       set melody = m || jsonb_build_object('hash', melody->>'hash'),
           suggestion = nullif(p->>'summary', ''),
           admin_note = coalesce(nullif(p->>'admin_note', ''), admin_note)
     where id = row_id;
  else
    insert into public.corrections (status, song_id, section, kind, quote, suggestion, author_name, source, admin_note, melody)
    values ('прынята', p->>'song_id', coalesce(nullif(p->>'section', ''), 'main'), 'notes', 'Ноты ' || img,
            nullif(p->>'summary', ''), 'адмін', 'admin', nullif(p->>'admin_note', ''), m)
    returning id into row_id;
  end if;

  -- праўка наведвальніка, з якой адкрылі рэдактар, закрываецца: яе змест цяпер у row_id
  if from_id is not null and from_id <> row_id then
    update public.corrections
       set status = 'выпраўлена',
           admin_note = concat_ws(' · ', nullif(admin_note, ''), 'ноты выпраўлены ў #' || row_id)
     where id = from_id and kind = 'notes';
  end if;
  return row_id;
end $$;
revoke all on function public.admin_notes(jsonb) from public, anon;
grant execute on function public.admin_notes(jsonb) to authenticated;
