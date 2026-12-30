# Signal Tracer
Plant branch > units > equipment / junction boxes / signals. Everyone signs in; people only ever see their own branch; only branch admins can edit.

## Setup
1. Supabase: run `sql/schema.sql` (fresh install) or `sql/migration-005-branches.sql` (upgrade; nothing is deleted and it runs as one transaction, but download the Excel from the old admin page and run the count queries below before and after). Edit the `bname` line inside first.
2. `cp .env.example .env`, fill in the Supabase keys. `npm install && npm start` -> http://localhost:3000
3. Authentication > Sign In / Providers: **turn off "Allow new users to sign up"**. Accounts are created by you.

## Branches and people (run in the Supabase SQL Editor)
```sql
insert into branches (name) values ('Gboko'), ('Okpella'), ('Refinery');

-- 1. create the person in Authentication > Users > Add user (tick Auto Confirm), 2. then link them to a branch:
insert into members (user_id, branch_id, role)
select u.id, b.id, 'viewer'            -- or 'admin'
from auth.users u, branches b
where u.email = 'chidi@company.com' and b.name = 'Gboko';

update members set role = 'admin' where user_id = (select id from auth.users where email = 'chidi@company.com');   -- promote
update members set branch_id = (select id from branches where name = 'Okpella') where user_id = (select id from auth.users where email = 'chidi@company.com');  -- move
delete from members where user_id = (select id from auth.users where email = 'chidi@company.com');   -- remove access
```
Units (Packing plant, Cement mill...) are created automatically the first time an admin saves a signal in them, or by the import script.

## Google Sheet (one per branch)
1. Google Cloud: enable the Sheets API, create a service account and a JSON key. **Never commit the key.**
2. Create one Google Sheet per branch and share it (Editor) with the service account's `client_email`.
3. Link it: `update branches set google_sheet_id = 'THE-LONG-ID-FROM-THE-URL' where name = 'Gboko';`
4. Credentials: locally `GOOGLE_SERVICE_ACCOUNT_FILE=./google-service-account.json`; on Vercel put the whole file contents in the env var `GOOGLE_SERVICE_ACCOUNT_JSON`.
The sheet is rewritten from the database after every save/delete. `npm run sync-sheet -- Gboko` forces it. Edit in the app, not in the sheet.

## Importing the master datasheet
`npm run import -- PackingplantIOP1.xlsx --branch "Gboko" --unit "Packing plant" --dry-run` previews; remove `--dry-run` to import (first sheet by default, or `--sheet "Name"`).
Matches on equipment tag + PLCRef inside the unit, fills only empty fields, never touches JB routes/locations. `--overwrite` makes Excel win over hand-typed values.

## Notes
- Excel: the admin page button builds the file in memory and downloads it (works locally and on Vercel). `npm run export -- Gboko` writes a file into exports/ on your own computer.
- Activity log: every create/edit/delete/login/export/import is recorded per branch and cannot be edited from the app. Edits made directly in the Supabase dashboard are not captured.
- Vercel: set the same env vars as `.env` in the project settings. Saves wait for the Google Sheet update before replying.

## Before/after check for the upgrade (counts must not go down)
```sql
select (select count(*) from units) units, (select count(*) from equipment) equipment, (select count(*) from junction_boxes) junction_boxes,
       (select count(*) from signals) signals, (select count(*) from signal_hops) hops;
```
