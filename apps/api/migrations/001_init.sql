create function app_tenant() returns uuid language sql stable as
  $$ select nullif(current_setting('app.tenant_id', true), '')::uuid $$;
create function app_user() returns uuid language sql stable as
  $$ select nullif(current_setting('app.user_id', true), '')::uuid $$;
create function app_secret() returns text language sql stable as
  $$ select nullif(current_setting('app.secret', true), '') $$;

create table tenants (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  timezone text not null default 'America/Bogota',
  max_request_nano bigint not null default 500000000 check (max_request_nano > 0),
  created_at timestamptz not null default now()
);
create table users (
  id uuid primary key default gen_random_uuid(),
  email text not null unique check (email = lower(email)),
  name text not null,
  password_hash text not null,
  created_at timestamptz not null default now()
);
create table memberships (
  tenant_id uuid not null references tenants on delete cascade,
  user_id uuid not null references users on delete cascade,
  role text not null check (role in ('admin','manager','member')),
  disabled_at timestamptz,
  created_at timestamptz not null default now(),
  primary key (tenant_id, user_id)
);
create table departments (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants on delete cascade,
  name text not null,
  created_at timestamptz not null default now(),
  unique (tenant_id, name), unique (tenant_id, id)
);
create table department_members (
  tenant_id uuid not null,
  department_id uuid not null,
  user_id uuid not null,
  created_at timestamptz not null default clock_timestamp(),
  primary key (department_id, user_id),
  foreign key (tenant_id, department_id) references departments (tenant_id, id) on delete cascade,
  foreign key (tenant_id, user_id) references memberships (tenant_id, user_id) on delete cascade
);
create table sessions (
  token_hash text primary key,
  user_id uuid not null,
  tenant_id uuid not null,
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  foreign key (tenant_id, user_id) references memberships (tenant_id, user_id) on delete cascade
);
create table invitations (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants on delete cascade,
  email text not null check (email = lower(email)),
  role text not null check (role in ('admin','manager','member')),
  department_id uuid,
  token_hash text not null unique,
  expires_at timestamptz not null,
  accepted_at timestamptz,
  created_at timestamptz not null default now(),
  foreign key (tenant_id, department_id) references departments (tenant_id, id) on delete cascade
);

-- Catálogo global: la aplicación solo lo lee.
create table models (
  id text primary key,
  provider text not null,
  adapter text not null,
  provider_model_id text not null,
  display_name text not null,
  description text not null default '',
  context_window int not null,
  max_output_tokens int not null,
  capabilities jsonb not null default '{}',
  lifecycle text not null default 'active' check (lifecycle in ('active','legacy','retired')),
  notes text not null default ''
);
create table model_prices (
  model_id text not null references models on delete cascade,
  effective_from timestamptz not null,
  min_input_tokens int not null default 0,
  input_nano bigint not null,
  output_nano bigint not null,
  cache_read_nano bigint not null,
  cache_write_nano bigint not null,
  source text not null,
  primary key (model_id, effective_from, min_input_tokens)
);
create table tenant_models (
  tenant_id uuid not null references tenants on delete cascade,
  model_id text not null references models,
  enabled boolean not null default false,
  is_default boolean not null default false,
  primary key (tenant_id, model_id),
  check (enabled or not is_default)
);
create unique index one_default_model on tenant_models (tenant_id) where is_default;

create table conversations (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  user_id uuid not null,
  title text not null default 'Nueva conversación',
  model_id text references models,
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, id),
  foreign key (tenant_id, user_id) references memberships (tenant_id, user_id) on delete cascade
);
create index on conversations (tenant_id, user_id, updated_at desc);
create table messages (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity,
  tenant_id uuid not null,
  conversation_id uuid not null,
  role text not null check (role in ('user','assistant')),
  content text not null default '',
  status text not null default 'complete' check (status in ('streaming','complete','stopped','error')),
  error text,
  model_id text references models,
  request_id uuid,
  superseded_at timestamptz,
  created_at timestamptz not null default now(),
  foreign key (tenant_id, conversation_id) references conversations (tenant_id, id) on delete cascade
);
create index on messages (conversation_id, seq);
-- Una sola respuesta en curso por conversación.
create unique index one_stream_per_conversation on messages (conversation_id) where status = 'streaming';

create table budgets (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants on delete cascade,
  scope text not null check (scope in ('tenant','department','user')),
  scope_id uuid not null,
  period text not null check (period in ('day','month')),
  limit_nano bigint not null check (limit_nano >= 0),
  unique (tenant_id, scope, scope_id, period)
);
-- Sin FK a conversaciones ni usuarios: el libro sobrevive a su eliminación.
create table usage_ledger (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants,
  user_id uuid not null,
  department_id uuid,
  conversation_id uuid not null,
  message_id uuid not null,
  idempotency_key text not null,
  model_id text not null references models,
  price_effective_from timestamptz not null,
  simulated boolean not null,
  status text not null default 'reserved' check (status in ('reserved','settled','released')),
  estimated boolean not null default false,
  reserved_nano bigint not null check (reserved_nano >= 0),
  cost_nano bigint not null default 0 check (cost_nano >= 0),
  input_tokens int not null default 0,
  output_tokens int not null default 0,
  cache_read_tokens int not null default 0,
  cache_write_tokens int not null default 0,
  duration_ms int,
  created_at timestamptz not null default now(),
  settled_at timestamptz,
  unique (tenant_id, user_id, idempotency_key)
);
create index on usage_ledger (tenant_id, created_at);
create index on usage_ledger (status) where status = 'reserved';

create table audit_logs (
  id bigint generated always as identity primary key,
  tenant_id uuid not null references tenants,
  user_id uuid,
  action text not null,
  target text,
  detail jsonb not null default '{}',
  created_at timestamptz not null default now()
);
create index on audit_logs (tenant_id, created_at desc);

-- Aislamiento
do $$ declare t text; begin
  foreach t in array array['departments','department_members','tenant_models','budgets','usage_ledger','audit_logs'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format('create policy tenant on %I using (tenant_id = app_tenant()) with check (tenant_id = app_tenant())', t);
  end loop;
  foreach t in array array['users','memberships','sessions','invitations','conversations','messages'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
  end loop;
end $$;
-- Sin FORCE: tenant_ids() (del propietario) debe recorrer organizaciones.
alter table tenants enable row level security;
create policy tenant on tenants using (id = app_tenant());

create policy tenant on memberships using (tenant_id = app_tenant()) with check (tenant_id = app_tenant());
create policy own on memberships for select using (user_id = app_user());
create policy visible on users for select using (
  id = app_user() or email = app_secret()
  or exists (select 1 from memberships m where m.user_id = users.id and m.tenant_id = app_tenant()));
create policy self on users for update using (id = app_user()) with check (id = app_user());
create policy signup on users for insert with check (email = app_secret());
create policy own on sessions using (token_hash = app_secret() or user_id = app_user())
  with check (user_id = app_user());
create policy tenant_end on sessions for all using (tenant_id = app_tenant()) with check (false);
create policy tenant on invitations using (tenant_id = app_tenant()) with check (tenant_id = app_tenant());
create policy token on invitations for select using (token_hash = app_secret());
create policy own on conversations using (tenant_id = app_tenant() and user_id = app_user())
  with check (tenant_id = app_tenant() and user_id = app_user());
create policy own on messages using (tenant_id = app_tenant()
    and exists (select 1 from conversations c where c.id = conversation_id))
  with check (tenant_id = app_tenant()
    and exists (select 1 from conversations c where c.id = conversation_id));

create function tenant_ids() returns setof uuid language sql stable security definer
  set search_path = public as $$ select id from tenants $$;

grant select, insert, update, delete on users, memberships, departments, department_members, sessions,
  invitations, tenant_models, conversations, messages, budgets to aiw_app;
grant select, update on tenants to aiw_app;
grant select, insert, update on usage_ledger to aiw_app;
grant select, insert on audit_logs to aiw_app;
grant select on models, model_prices to aiw_app;
