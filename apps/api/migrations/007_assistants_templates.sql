-- Asistentes: instrucciones, documentos y modelo sugerido. Sin departamentos asignados, los usa toda la organización.
create table assistants (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants on delete cascade,
  name text not null,
  description text not null default '',
  instructions text not null,
  model_id text references models,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (tenant_id, id),
  unique (tenant_id, name)
);
create table assistant_departments (
  tenant_id uuid not null,
  assistant_id uuid not null,
  department_id uuid not null,
  primary key (assistant_id, department_id),
  foreign key (tenant_id, assistant_id) references assistants (tenant_id, id) on delete cascade,
  foreign key (tenant_id, department_id) references departments (tenant_id, id) on delete cascade
);
-- Copia del texto: no depende de la biblioteca de quien lo subió ni vence con sus archivos.
create table assistant_files (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  assistant_id uuid not null,
  name text not null,
  format text not null,
  size_bytes bigint not null,
  content text not null,
  tokens int not null,
  created_at timestamptz not null default clock_timestamp(),
  foreign key (tenant_id, assistant_id) references assistants (tenant_id, id) on delete cascade
);
create index on assistant_files (assistant_id);
alter table conversations add column assistant_id uuid,
  add foreign key (tenant_id, assistant_id) references assistants (tenant_id, id) on delete set null (assistant_id);

-- Plantillas: personales, o publicadas para toda la organización o un departamento.
create table templates (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  user_id uuid not null,
  title text not null,
  description text not null default '',
  content text not null,
  published boolean not null default false,
  department_id uuid,
  created_at timestamptz not null default now(),
  check (published or department_id is null),
  foreign key (tenant_id, user_id) references memberships (tenant_id, user_id) on delete cascade,
  foreign key (tenant_id, department_id) references departments (tenant_id, id) on delete cascade
);
create index on templates (tenant_id, user_id);

do $$ declare t text; begin
  foreach t in array array['assistants','assistant_departments','assistant_files','templates'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format('grant select, insert, update, delete on %I to aiw_app', t);
  end loop;
  foreach t in array array['assistants','assistant_departments','assistant_files'] loop
    execute format('create policy tenant on %I using (tenant_id = app_tenant()) with check (tenant_id = app_tenant())', t);
  end loop;
end $$;
-- Nadie más, ni un administrador, lee las plantillas personales.
create policy visible on templates using (tenant_id = app_tenant() and (published or user_id = app_user()))
  with check (tenant_id = app_tenant() and (published or user_id = app_user()));
