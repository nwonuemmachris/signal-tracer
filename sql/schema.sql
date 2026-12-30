-- FRESH INSTALL. Run in Supabase > SQL Editor.   (Upgrading an older install? Use migration-005-branches.sql instead.)
create extension if not exists "pgcrypto";

create table branches (                       -- Gboko, Okpella, Refinery...
  id uuid primary key default gen_random_uuid(),
  name text unique not null,
  google_sheet_id text                        -- this branch's own live Google Sheet (optional)
);

create table units (                          -- Packing plant, Cement mill... inside a branch
  id uuid primary key default gen_random_uuid(),
  branch_id uuid not null references branches(id) on delete cascade,
  name text not null,
  unique (branch_id, name)
);

create table equipment (
  id uuid primary key default gen_random_uuid(),
  unit_id uuid not null references units(id) on delete cascade,
  tag text not null,
  description text,
  location text,
  unique (unit_id, tag)
);

create table junction_boxes (
  id uuid primary key default gen_random_uuid(),
  unit_id uuid not null references units(id) on delete cascade,
  jb_number text not null,
  type text check (type in ('IJB','CJB')) default 'IJB',
  location text,
  unique (unit_id, jb_number)
);

create table signals (
  id uuid primary key default gen_random_uuid(),
  unit_id uuid not null references units(id) on delete cascade,
  equipment_id uuid not null references equipment(id) on delete cascade,
  io_panel text,
  io_number text not null,                    -- PLCRef
  equipment_terminal text,
  signal_type text,
  description text,
  signal_code text,                           -- e.g. K309_NEW_PWR_ON
  ter_grp text,
  ter_no text,
  updated_at timestamptz,
  updated_by text,
  unique (equipment_id, io_number)
);
create index signals_code_idx on signals (signal_code);
create index signals_unit_idx on signals (unit_id);

create table signal_hops (
  id uuid primary key default gen_random_uuid(),
  signal_id uuid not null references signals(id) on delete cascade,
  seq int not null,
  jb_id uuid references junction_boxes(id),
  jb_tag text,
  unique (signal_id, seq)
);

-- Who may sign in, which branch they belong to, and whether they can edit it
create table members (
  user_id uuid primary key references auth.users(id) on delete cascade,
  branch_id uuid not null references branches(id) on delete cascade,
  role text not null default 'viewer' check (role in ('viewer','admin'))
);

create table audit_log (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  branch_id uuid,                             -- no foreign keys: the log outlives deletions
  user_id uuid,
  user_email text not null,
  action text not null,
  item text,
  summary text,
  details jsonb,
  signal_id uuid
);
create index audit_log_at_idx on audit_log (at desc);

create or replace function audit_log_readonly() returns trigger language plpgsql as $$
begin raise exception 'audit_log is append-only'; end $$;
create trigger audit_log_no_change before update or delete on audit_log for each row execute function audit_log_readonly();

-- Browsers never touch the DB; only the Node backend (service key) does
alter table branches enable row level security;
alter table units enable row level security;
alter table equipment enable row level security;
alter table junction_boxes enable row level security;
alter table signals enable row level security;
alter table signal_hops enable row level security;
alter table members enable row level security;
alter table audit_log enable row level security;
