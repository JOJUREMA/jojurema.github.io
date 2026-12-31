-- ============================================================================
-- CUSSHMI · Expediente de documentos por usuario de riego
-- Ejecutar en: Supabase Dashboard → SQL Editor → New query. Idempotente.
--
-- DNI, resolución de licencia, plano del predio y memoria descriptiva, en PDF
-- o imagen, ligados a cada fila del padrón oficial A-1 (usuario + predio).
-- Son datos personales: bucket PRIVADO, acceso solo por URL firmada, y solo
-- para el administrador o el programador de la misma comisión.
-- ============================================================================

create table if not exists documentos_usuario (
    id uuid primary key default gen_random_uuid(),
    comision_id uuid not null references comisiones(id),
    -- restrict: borrar del padrón a alguien con documentos da error en vez de
    -- perder su expediente sin aviso.
    padron_id uuid not null references padron_oficial_a1(id) on delete restrict,
    -- 'otro' = documento adicional que se le exige solo a ese usuario (cambio de
    -- razón social, de titular, etc.); su nombre va en `detalle`. La fila sin
    -- archivo es el requisito pendiente.
    tipo text not null check (tipo in ('dni','resolucion','plano','memoria','otro')),
    detalle text,
    archivo_path text unique,
    nombre_archivo text,
    subido_por uuid references profiles(id),
    subido_en timestamptz not null default now(),
    check ((tipo = 'otro') = (detalle is not null)),
    check (tipo = 'otro' or archivo_path is not null)
);

create index if not exists idx_documentos_usuario_comision on documentos_usuario (comision_id, padron_id);

alter table documentos_usuario enable row level security;

drop policy if exists documentos_usuario_select on documentos_usuario;
create policy documentos_usuario_select on documentos_usuario for select
    using (public.rol_actual() = 'admin' or
        (public.rol_actual() = 'programador' and comision_id = public.comision_actual()));

drop policy if exists documentos_usuario_insert on documentos_usuario;
create policy documentos_usuario_insert on documentos_usuario for insert
    with check (
        (public.rol_actual() = 'admin' or
            (public.rol_actual() = 'programador' and comision_id = public.comision_actual()))
        and exists (select 1 from padron_oficial_a1 p
                    where p.id = documentos_usuario.padron_id
                      and p.comision_id = documentos_usuario.comision_id));

drop policy if exists documentos_usuario_delete on documentos_usuario;
create policy documentos_usuario_delete on documentos_usuario for delete
    using (public.rol_actual() = 'admin');

grant select, insert, delete on documentos_usuario to authenticated;

-- ── Storage ────────────────────────────────────────────────────────────────
-- Ruta: {comision_id}/{padron_id}/{tipo}/{archivo}. Máximo 10 MB por archivo.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('expedientes-usuarios', 'expedientes-usuarios', false, 10485760, array['application/pdf','image/*'])
on conflict (id) do update
    set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists expedientes_select on storage.objects;
create policy expedientes_select on storage.objects for select
    using (bucket_id = 'expedientes-usuarios' and (
        public.rol_actual() = 'admin' or
        (public.rol_actual() = 'programador' and (storage.foldername(name))[1] = public.comision_actual()::text)));

drop policy if exists expedientes_insert on storage.objects;
create policy expedientes_insert on storage.objects for insert
    with check (bucket_id = 'expedientes-usuarios' and (
        public.rol_actual() = 'admin' or
        (public.rol_actual() = 'programador' and (storage.foldername(name))[1] = public.comision_actual()::text)));

drop policy if exists expedientes_delete on storage.objects;
create policy expedientes_delete on storage.objects for delete
    using (bucket_id = 'expedientes-usuarios' and public.rol_actual() = 'admin');
