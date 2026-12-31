-- ============================================================================
-- CUSSHMI · Consumo por usuario dentro de cada volumen distribuido (padrón SIGA)
-- Ejecutar en: Supabase Dashboard → SQL Editor → New query. Idempotente.
-- Requiere 035. No modifica registros existentes.
-- ============================================================================

alter table volumen_entregado add column if not exists detalle jsonb;
