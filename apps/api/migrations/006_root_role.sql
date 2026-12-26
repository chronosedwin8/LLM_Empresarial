-- Root: quien opera la plataforma. Es el único que ve importes. Solo hay uno por organización y no se asigna desde la aplicación.
alter table memberships drop constraint memberships_role_check;
alter table memberships add constraint memberships_role_check check (role in ('root','admin','manager','member'));
create unique index one_root_per_tenant on memberships (tenant_id) where role = 'root';
