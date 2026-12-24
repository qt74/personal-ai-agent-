-- 0009_synthetic_flag.sql — marks an organisation whose data is generated for
-- development or demonstration. The interface shows a persistent banner for these,
-- so a synthetic figure can never be mistaken for a real financial position.
alter table organisation add column is_synthetic boolean not null default false;
comment on column organisation.is_synthetic is
  'True for generated development/demo data. Must never be set on a real portfolio.';
