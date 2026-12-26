-- Herramientas del modelo: calculadora de tablas e internet.
alter table tenants add column web_allowed boolean not null default true;      -- interruptor de toda la organización
alter table memberships add column web_allowed boolean not null default true;  -- permiso de una persona, lo decide un administrador
alter table users add column web_access boolean not null default true;         -- preferencia propia
-- Lo que consultó el modelo para responder: búsquedas, páginas y cálculos.
alter table messages add column steps jsonb;
