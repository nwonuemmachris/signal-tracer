-- UPGRADE from the version without branches. SAFE: nothing is deleted.
-- Runs as ONE transaction: if any step fails, everything is undone and your data is exactly as before.
-- All existing data is moved into one branch, and every existing junction box into one unit. Set both names below.

begin;

create table if not exists branches (id uuid primary key default gen_random_uuid(), name text unique not null, google_sheet_id text);
create table if not exists members (
  user_id uuid primary key references auth.users(id) on delete cascade,
  branch_id uuid not null references branches(id) on delete cascade,
  role text not null default 'viewer' check (role in ('viewer','admin'))
);
alter table units add column if not exists branch_id uuid references branches(id) on delete cascade;
alter table junction_boxes add column if not exists unit_id uuid references units(id) on delete cascade;
alter table audit_log add column if not exists branch_id uuid;

-- relax the old "globally unique" rules first (constraints only, no data)
alter table units drop constraint if exists units_name_key;
alter table equipment drop constraint if exists equipment_tag_key;
alter table junction_boxes drop constraint if exists junction_boxes_jb_number_key;

do $$
declare
  bname text := 'Gboko';           -- <-- EDIT: the plant branch your data belongs to
  jbunit text := 'Packing plant';  -- <-- EDIT: the unit ALL your current junction boxes belong to (match the spelling of your existing unit)
  b uuid; u uuid;
begin
  insert into branches (name) values (bname) on conflict (name) do nothing;
  select id into b from branches where name = bname;
  update units set branch_id = b where branch_id is null;

  -- existing admins become admins of that branch (old admin_users table is kept, renamed, below)
  if to_regclass('public.admin_users') is not null then
    insert into members (user_id, branch_id, role) select user_id, b, 'admin' from admin_users on conflict do nothing;
  end if;

  update signals s set unit_id = e.unit_id from equipment e where s.equipment_id = e.id and s.unit_id is null and e.unit_id is not null;

  -- every junction box (used or not) goes to the packing plant unit; the unit is created only if it doesn't exist yet
  select id into u from units where branch_id = b and lower(name) = lower(jbunit) limit 1;
  if u is null then insert into units (branch_id, name) values (b, jbunit) returning id into u; end if;
  update junction_boxes set unit_id = u where unit_id is null;
end $$;

alter table units alter column branch_id set not null;
alter table junction_boxes alter column unit_id set not null;
alter table units add constraint units_branch_name_key unique (branch_id, name);
alter table equipment add constraint equipment_unit_tag_key unique (unit_id, tag);
alter table junction_boxes add constraint junction_boxes_unit_jb_key unique (unit_id, jb_number);

do $$ begin
  if to_regclass('public.admin_users') is not null then alter table admin_users rename to admin_users_old; end if;
end $$;
alter table branches enable row level security;
alter table members enable row level security;

commit;
-- note: audit entries written before this migration have no branch, so they won't appear in the new per-branch Activity log (they are still in the table)
