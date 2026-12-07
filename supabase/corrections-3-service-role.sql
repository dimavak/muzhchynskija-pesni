-- Дазвол для штодзённага workflow «Apply corrections» (scripts/apply-corrections.mjs).
-- Ён ходзіць у Supabase з сакрэтным ключом (sb_secret_…), гэта роля service_role.
-- Новыя праекты Supabase больш не даюць service_role доступ да табліц аўтаматычна,
-- таму без гэтага workflow падае з «permission denied for table corrections».
-- Выканаць адзін раз: Supabase → SQL Editor → устаўце гэты файл → Run.
grant usage on schema public to service_role;
grant select, update on table public.corrections to service_role;
