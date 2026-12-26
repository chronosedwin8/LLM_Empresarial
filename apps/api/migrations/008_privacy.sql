-- Protección de datos personales: se ocultan antes de enviar algo a un proveedor.
alter table tenants add column privacy jsonb not null default '{"mode":"hide","off":[],"terms":[]}';
-- La persona decidió enviar este mensaje sin ocultar sus datos.
alter table messages add column share_data boolean not null default false;
