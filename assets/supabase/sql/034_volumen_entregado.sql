-- ============================================================================
-- CUSSHMI · Volumen distribuido: entrega real por toma y semana
-- Ejecutar en: Supabase Dashboard → SQL Editor → New query. Idempotente.
--
-- Lo programado sale de programaciones_semanales / turnos_riego (PDA); aquí
-- solo se guarda lo que realmente se entregó.
-- ============================================================================

create table if not exists volumen_entregado (
    id uuid primary key default gen_random_uuid(),
    comision_id uuid not null references comisiones(id),
    toma_nombre text not null,
    semana_inicio date not null,
    volumen_m3 numeric(14,2) not null check (volumen_m3 >= 0),
    registrado_por uuid references profiles(id),
    registrado_en timestamptz not null default now(),
    unique (comision_id, toma_nombre, semana_inicio)
);

alter table volumen_entregado enable row level security;

drop policy if exists volumen_entregado_select on volumen_entregado;
create policy volumen_entregado_select on volumen_entregado for select
    using (public.rol_actual() = 'admin' or comision_id = public.comision_actual());

drop policy if exists volumen_entregado_write on volumen_entregado;
create policy volumen_entregado_write on volumen_entregado for all
    using (public.rol_actual() = 'admin' or
        (public.rol_actual() = 'programador' and comision_id = public.comision_actual()))
    with check (public.rol_actual() = 'admin' or
        (public.rol_actual() = 'programador' and comision_id = public.comision_actual()));

grant select, insert, update, delete on volumen_entregado to authenticated;
