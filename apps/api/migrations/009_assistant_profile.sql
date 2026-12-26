-- Ficha del asistente: especialidad, icono, estilo (precisión o creatividad) y entregables que se ofrecen al elegirlo.
alter table assistants
  add column area text not null default '',
  add column icon text not null default 'chat',
  add column style text not null default 'balanced' check (style in ('precise','balanced','creative')),
  add column outputs text[] not null default '{}';
