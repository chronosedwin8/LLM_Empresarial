-- null = todos los modelos habilitados en la organización
alter table memberships add column allowed_models text[];

alter table messages add unique (tenant_id, id);
create table attachments (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  user_id uuid not null,
  message_id uuid,
  name text not null,
  kind text not null check (kind in ('text','image','pdf')),
  format text not null,
  size_bytes int not null,
  pages int,
  content text not null default '',
  tokens int not null,
  created_at timestamptz not null default now(),
  foreign key (tenant_id, user_id) references memberships (tenant_id, user_id) on delete cascade,
  foreign key (tenant_id, message_id) references messages (tenant_id, id) on delete cascade
);
create index on attachments (message_id);
create index on attachments (created_at) where message_id is null;
alter table attachments enable row level security;
alter table attachments force row level security;
create policy own on attachments using (tenant_id = app_tenant() and user_id = app_user())
  with check (tenant_id = app_tenant() and user_id = app_user());
grant select, insert, update, delete on attachments to aiw_app;

-- La limpieza periódica necesita ver qué archivos siguen vivos, sin leer su contenido.
create policy housekeeping on attachments for select to aiw_owner using (true);
create function live_files() returns table (tenant_id uuid, id uuid) language sql stable security definer
  set search_path = public as $$ select tenant_id, id from attachments $$;
create function stale_uploads() returns table (tenant_id uuid, user_id uuid, id uuid) language sql stable security definer
  set search_path = public as $$ select tenant_id, user_id, id from attachments
    where message_id is null and created_at < now() - interval '24 hours' $$;
