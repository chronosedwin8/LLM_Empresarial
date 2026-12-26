-- Prioridad: lista de la persona; si es null, la unión de sus departamentos; si no hay restricciones, todos.
alter table departments add column allowed_models text[];
-- Resultado de la última comprobación real contra el proveedor.
alter table tenant_models add column tested_at timestamptz, add column test_error text;
