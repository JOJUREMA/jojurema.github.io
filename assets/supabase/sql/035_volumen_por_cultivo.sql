-- ============================================================================
-- CUSSHMI · Volumen distribuido por cultivo (para controlarlo contra su módulo)
-- Ejecutar en: Supabase Dashboard → SQL Editor → New query. Idempotente.
-- Requiere 034. Los registros anteriores quedan con cultivo vacío.
-- ============================================================================

alter table volumen_entregado add column if not exists cultivo text not null default '';

alter table volumen_entregado drop constraint if exists volumen_entregado_comision_id_toma_nombre_semana_inicio_key;
alter table volumen_entregado drop constraint if exists volumen_entregado_toma_semana_cultivo_key;
alter table volumen_entregado add constraint volumen_entregado_toma_semana_cultivo_key
    unique (comision_id, toma_nombre, semana_inicio, cultivo);
