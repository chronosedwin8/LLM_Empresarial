-- Vigencia de los archivos. null = no se eliminan solos.
alter table tenants add column file_retention_months int default 6 check (file_retention_months between 1 and 120);
-- Resumen de los mensajes hasta summary_seq, que ya no viajan completos al modelo.
alter table conversations add column summary text not null default '', add column summary_seq bigint not null default 0;
alter table messages add column user_id uuid, add column extracted_at timestamptz, add column context jsonb;
alter table usage_ledger add column purpose text not null default 'chat' check (purpose in ('chat','summary'));

-- El propietario rellena los datos existentes sin las restricciones por persona.
alter table conversations no force row level security;
alter table messages no force row level security;
alter table attachments no force row level security;
update messages m set user_id = c.user_id from conversations c where c.id = m.conversation_id;

-- Un archivo pertenece a la biblioteca de una persona y puede usarse en varios mensajes.
create table message_files (
  tenant_id uuid not null,
  message_id uuid not null,
  file_id uuid not null references attachments on delete cascade,
  position int not null default 0,
  primary key (message_id, file_id),
  foreign key (tenant_id, message_id) references messages (tenant_id, id) on delete cascade
);
create index on message_files (file_id);
insert into message_files (tenant_id, message_id, file_id, position)
  select tenant_id, message_id, id, row_number() over (partition by message_id order by created_at) from attachments where message_id is not null;
alter table attachments
  add column origin text not null default 'upload' check (origin in ('upload','generated')),
  add column storage_key text,
  add column deleted_at timestamptz;
update attachments a set storage_key = a.tenant_id || '/' || a.id,
  origin = case when exists (select 1 from messages m where m.id = a.message_id and m.role = 'assistant') then 'generated' else 'upload' end;
drop policy housekeeping on attachments;
drop policy own on attachments;
drop function live_files();
drop function stale_uploads();
alter table attachments drop column message_id;
create index on attachments (tenant_id, user_id, created_at desc);

-- Se comparte con todo un departamento o, si hay user_id, con una persona de ese departamento.
create table shares (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  conversation_id uuid,
  file_id uuid references attachments on delete cascade,
  department_id uuid not null,
  user_id uuid,
  created_by uuid not null,
  created_at timestamptz not null default now(),
  check (num_nonnulls(conversation_id, file_id) = 1),
  unique nulls not distinct (conversation_id, file_id, department_id, user_id),
  foreign key (tenant_id, conversation_id) references conversations (tenant_id, id) on delete cascade,
  foreign key (tenant_id, department_id) references departments (tenant_id, id) on delete cascade,
  foreign key (tenant_id, user_id) references memberships (tenant_id, user_id) on delete cascade,
  foreign key (tenant_id, created_by) references memberships (tenant_id, user_id) on delete cascade
);
create index on shares (file_id);

do $$ declare t text; begin
  foreach t in array array['conversations','messages','attachments','message_files','shares'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    -- Solo para las funciones de abajo, que se ejecutan como propietario.
    execute format('create policy housekeeping on %I for select to aiw_owner using (true)', t);
  end loop;
end $$;

-- El acceso termina cuando quien comparte o quien recibe deja el departamento.
create function shared_conversations() returns setof uuid language sql stable security definer set search_path = public as $$
  select c.id from shares s join conversations c on c.id = s.conversation_id
    join department_members me on me.department_id = s.department_id and me.user_id = app_user()
    join department_members ow on ow.department_id = s.department_id and ow.user_id = c.user_id
  where s.tenant_id = app_tenant() and c.user_id <> app_user() and (s.user_id is null or s.user_id = app_user()) $$;
create function visible_files() returns setof uuid language sql stable security definer set search_path = public as $$
  select f.id from shares s join attachments f on f.id = s.file_id
    join department_members me on me.department_id = s.department_id and me.user_id = app_user()
    join department_members ow on ow.department_id = s.department_id and ow.user_id = f.user_id
  where s.tenant_id = app_tenant() and (s.user_id is null or s.user_id = app_user())
  union
  select mf.file_id from message_files mf join messages m on m.id = mf.message_id join conversations c on c.id = m.conversation_id
  where mf.tenant_id = app_tenant() and (c.user_id = app_user() or c.id in (select shared_conversations())) $$;

drop policy own on conversations;
drop policy own on messages;
create policy visible on conversations for select to aiw_app
  using (tenant_id = app_tenant() and (user_id = app_user() or id in (select shared_conversations())));
create policy collaborate on conversations for update to aiw_app
  using (tenant_id = app_tenant() and (user_id = app_user() or id in (select shared_conversations())))
  with check (tenant_id = app_tenant() and (user_id = app_user() or id in (select shared_conversations())));
create policy own_insert on conversations for insert to aiw_app with check (tenant_id = app_tenant() and user_id = app_user());
create policy own_delete on conversations for delete to aiw_app using (tenant_id = app_tenant() and user_id = app_user());
create policy visible on messages to aiw_app
  using (tenant_id = app_tenant() and exists (select 1 from conversations c where c.id = conversation_id))
  with check (tenant_id = app_tenant() and exists (select 1 from conversations c where c.id = conversation_id));

create policy visible on attachments for select to aiw_app
  using (tenant_id = app_tenant() and (user_id = app_user() or id in (select visible_files())));
create policy own_insert on attachments for insert to aiw_app with check (tenant_id = app_tenant() and user_id = app_user());
create policy own_update on attachments for update to aiw_app
  using (tenant_id = app_tenant() and user_id = app_user()) with check (tenant_id = app_tenant() and user_id = app_user());
create policy own_delete on attachments for delete to aiw_app using (tenant_id = app_tenant() and user_id = app_user());
-- Para adjuntar hay que poder ver tanto el mensaje como el archivo.
create policy visible on message_files to aiw_app
  using (tenant_id = app_tenant() and exists (select 1 from messages m where m.id = message_id))
  with check (tenant_id = app_tenant() and exists (select 1 from messages m where m.id = message_id)
    and exists (select 1 from attachments a where a.id = file_id));
create policy own on shares to aiw_app
  using (tenant_id = app_tenant() and created_by = app_user())
  with check (tenant_id = app_tenant() and created_by = app_user()
    and exists (select 1 from department_members d where d.department_id = shares.department_id and d.user_id = app_user())
    and (exists (select 1 from conversations c where c.id = conversation_id and c.user_id = app_user())
      or exists (select 1 from attachments a where a.id = file_id and a.user_id = app_user())));
grant select, insert, update, delete on message_files, shares to aiw_app;

-- Tareas del servidor: devuelven identificadores, nunca contenido.
create function conversation_owner(conv uuid) returns uuid language sql stable security definer set search_path = public as $$
  select user_id from conversations where id = conv and tenant_id = app_tenant() $$;
create function pending_extractions() returns table (tenant_id uuid, owner_id uuid, user_id uuid, id uuid) language sql stable security definer set search_path = public as $$
  select m.tenant_id, c.user_id, coalesce(m.user_id, c.user_id), m.id from messages m join conversations c on c.id = m.conversation_id
  where m.role = 'assistant' and m.status <> 'streaming' and m.extracted_at is null and strpos(m.content, repeat(chr(96), 3)) > 0 order by m.seq limit 500 $$;
create function expired_files() returns table (tenant_id uuid, user_id uuid, id uuid) language sql stable security definer set search_path = public as $$
  select a.tenant_id, a.user_id, a.id from attachments a join tenants t on t.id = a.tenant_id
  where a.deleted_at is null and a.created_at < now() - make_interval(months => t.file_retention_months) $$;
create function purgeable_files() returns table (tenant_id uuid, user_id uuid, id uuid, storage_key text) language sql stable security definer set search_path = public as $$
  select tenant_id, user_id, id, storage_key from attachments where deleted_at is not null and storage_key is not null $$;
-- Totales para el administrador, por meses de antigüedad.
create function storage_summary() returns table (months int, files int, bytes bigint) language sql stable security definer set search_path = public as $$
  select (extract(year from age(now(), created_at)) * 12 + extract(month from age(now(), created_at)))::int, count(*)::int, sum(size_bytes)::bigint
  from attachments where tenant_id = app_tenant() and deleted_at is null group by 1 $$;
