-- Adds a sort order to categories so admins can reorder them.
alter table public.categories add column if not exists position integer;

-- Backfill existing rows alphabetically
update public.categories c
set position = sub.rn
from (select id, row_number() over (order by name) - 1 as rn from public.categories) sub
where c.id = sub.id and c.position is null;

alter table public.categories alter column position set default 0;
alter table public.categories alter column position set not null;
