-- Lo que ven quienes no administran: consultas de referencia en lugar de dinero. USD 0,005 = una consulta.
alter table tenants add column query_nano bigint not null default 5000000 check (query_nano > 0);
