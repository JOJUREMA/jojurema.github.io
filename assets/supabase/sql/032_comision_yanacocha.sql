-- ============================================================================
-- CUSSHMI · Registrar el Comité Yanacocha Singunapampa Huayoccari en Supabase
-- Ejecutar en: Supabase Dashboard → SQL Editor → New query (pestaña limpia). Idempotente.
-- Permite asignar un usuario (programador / consulta) directamente a esta comisión (profiles.comision_id).
-- ============================================================================
insert into comisiones (clave, nombre) values
    ('YANACOCHA', 'Comité de Usuarios de Agua Yanacocha Singunapampa Huayoccari')
on conflict (clave) do nothing;

-- Verificación: debe aparecer YANACOCHA.
select clave, nombre from comisiones order by clave;
