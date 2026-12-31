/**
 * Expediente de documentos por usuario de riego (escritorio).
 * Lista base: padrón oficial A-1. Archivos: bucket privado
 * "expedientes-usuarios" (ver assets/supabase/sql/033_expediente_usuarios.sql).
 */
(function () {
    'use strict';

    const TIPOS = [
        ['dni', 'DNI'],
        ['resolucion', 'Resolución de licencia de agua'],
        ['plano', 'Plano del predio'],
        ['memoria', 'Memoria descriptiva'],
    ];
    const BUCKET = 'expedientes-usuarios';
    const MAX_BYTES = 10 * 1024 * 1024;
    const SIN_TOMA = 'SIN TOMA ASIGNADA';

    // ── Datos ──────────────────────────────────────────────────────────────
    const cliente = () => window.CusshmiSupabase.getClient();

    async function comisionId(clave) {
        const { data, error } = await cliente().from('comisiones').select('id').eq('clave', clave).maybeSingle();
        if (error || !data) throw new Error('No se encontró la comisión en la base de datos.');
        return data.id;
    }

    const api = {
        async cargar(clave) {
            const padron = await window.CusshmiDatos.cargarPadronOficialA1(clave);
            if (!padron.ok) throw new Error(padron.error);
            const id = await comisionId(clave);
            const documentos = [];
            for (let desde = 0; ; desde += 1000) {
                const { data, error } = await cliente().from('documentos_usuario')
                    .select('id, padron_id, tipo, detalle, archivo_path, nombre_archivo, subido_en')
                    .eq('comision_id', id).order('subido_en').range(desde, desde + 999);
                if (error) throw new Error(error.message);
                documentos.push(...data);
                if (data.length < 1000) break;
            }
            return { usuarios: padron.resultados, documentos };
        },
        /** Registra un documento adicional exigido a ese usuario, aún sin archivo. */
        async exigir(clave, padronId, detalle) {
            const id = await comisionId(clave);
            const { data: sesion } = await cliente().auth.getSession();
            const { data, error } = await cliente().from('documentos_usuario').insert({
                comision_id: id, padron_id: padronId, tipo: 'otro', detalle, subido_por: sesion?.session?.user?.id || null,
            }).select().single();
            if (error) throw new Error(error.message);
            return data;
        },
        async subir(clave, padronId, tipo, archivo, detalle) {
            const id = await comisionId(clave);
            const limpio = archivo.name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\w.\-]+/g, '_');
            const path = [id, padronId, tipo, Date.now() + '_' + limpio].join('/');
            const bucket = cliente().storage.from(BUCKET);
            const subida = await bucket.upload(path, archivo, { contentType: archivo.type });
            if (subida.error) throw new Error(subida.error.message);
            const { data: sesion } = await cliente().auth.getSession();
            const { data, error } = await cliente().from('documentos_usuario').insert({
                comision_id: id, padron_id: padronId, tipo, detalle: detalle || null, archivo_path: path,
                nombre_archivo: archivo.name, subido_por: sesion?.session?.user?.id || null,
            }).select().single();
            if (error) throw new Error(error.message);
            return data;
        },
        async enlace(path) {
            const { data, error } = await cliente().storage.from(BUCKET).createSignedUrl(path, 300);
            if (error) throw new Error(error.message);
            return data.signedUrl;
        },
        async eliminar(doc) {
            if (doc.archivo_path) {
                const archivo = await cliente().storage.from(BUCKET).remove([doc.archivo_path]);
                if (archivo.error) throw new Error(archivo.error.message);
            }
            const { error } = await cliente().from('documentos_usuario').delete().eq('id', doc.id);
            if (error) throw new Error(error.message);
        },
    };

    // ── Avance ─────────────────────────────────────────────────────────────
    /** Documentos de cada usuario: Map padron_id → filas. */
    function porUsuario(documentos) {
        const mapa = new Map();
        documentos.forEach((d) => {
            if (!mapa.has(d.padron_id)) mapa.set(d.padron_id, []);
            mapa.get(d.padron_id).push(d);
        });
        return mapa;
    }
    /** Lo que se le exige a un usuario: los 4 básicos más sus adicionales, cada uno con sus archivos. */
    function requisitos(docs = []) {
        const basicos = TIPOS.map(([tipo, nombre]) => ({ tipo, nombre, archivos: docs.filter((d) => d.tipo === tipo) }));
        const otros = [...new Set(docs.filter((d) => d.tipo === 'otro').map((d) => d.detalle))].map((detalle) => {
            const filas = docs.filter((d) => d.tipo === 'otro' && d.detalle === detalle);
            return { tipo: 'otro', nombre: detalle, adicional: true, archivos: filas.filter((d) => d.archivo_path), marca: filas.find((d) => !d.archivo_path) };
        });
        return basicos.concat(otros);
    }
    const faltantes = (docs) => requisitos(docs).filter((r) => !r.archivos.length).map((r) => r.nombre);
    /** Porcentaje de documentos entregados sobre los exigidos a ese grupo de usuarios. */
    function avance(usuarios, mapa) {
        let exigidos = 0, entregados = 0, completos = 0;
        usuarios.forEach((u) => {
            const lista = requisitos(mapa.get(u.id));
            const hechos = lista.filter((r) => r.archivos.length).length;
            exigidos += lista.length;
            entregados += hechos;
            if (hechos === lista.length) completos++;
        });
        // floor: nunca muestra 100 % si todavía falta un documento
        return { porcentaje: exigidos ? Math.floor((entregados * 100) / exigidos) : 0, entregados, exigidos, completos, total: usuarios.length };
    }

    // ── Pantalla ───────────────────────────────────────────────────────────
    let estado = null; // { clave, usuarios, documentos, abierto: Set de tomas, busqueda }

    const esc = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const nombreToma = (u) => (u.toma_nombre || '').trim() || SIN_TOMA;
    const barra = (p) => `<div class="exp-barra"><i style="width:${p}%;background:${p === 100 ? '#2e7d32' : p >= 50 ? '#c28a00' : '#c0392b'}"></i></div>`;

    function inyectarEstilo() {
        if (document.getElementById('expStyle')) return;
        const s = document.createElement('style');
        s.id = 'expStyle';
        s.textContent = `
            .exp-caja { max-width:960px; width:95%; max-height:90vh; overflow-y:auto; padding:22px; }
            .exp-barra { height:8px; background:#e2e8f0; border-radius:4px; overflow:hidden; }
            .exp-barra i { display:block; height:100%; }
            .exp-resumen { background:#eef4fb; border-radius:8px; padding:12px 16px; margin:10px 0; }
            .exp-toma { border:1px solid #d9dee5; border-radius:8px; margin-bottom:8px; }
            .exp-toma > button { width:100%; display:grid; grid-template-columns:1fr 160px 190px; gap:12px; align-items:center;
                background:none; border:0; padding:10px 14px; cursor:pointer; text-align:left; font:inherit; }
            .exp-fila { display:grid; grid-template-columns:1fr 130px auto; gap:12px; align-items:center;
                border-top:1px solid #e8ecf1; padding:8px 14px; font-size:13px; }
            .exp-falta { color:#a33; font-size:12px; }
            .exp-ok { color:#2e7d32; font-size:12px; }
            .exp-btn { background:#003876; color:#fff; border:0; border-radius:5px; padding:7px 14px; cursor:pointer; font-size:12px; font-weight:600; }
            .exp-btn.sec { background:#e2e8f0; color:#2d3748; }
            .exp-doc { border:1px solid #d9dee5; border-radius:8px; padding:10px 12px; margin-top:10px; text-align:left; }
            .exp-archivo { display:flex; gap:8px; align-items:center; justify-content:space-between; font-size:12px; margin:6px 0; }
            @media (max-width:640px) { .exp-toma > button, .exp-fila { grid-template-columns:1fr; } }`;
        document.head.appendChild(s);
    }

    function modal(id, html, zIndex) {
        let m = document.getElementById(id);
        if (!m) {
            m = document.createElement('div');
            m.id = id;
            m.className = 'modal-overlay active';
            document.body.appendChild(m);
        }
        m.style.zIndex = zIndex;
        m.innerHTML = `<div class="modal-container exp-caja">${html}</div>`;
        return m;
    }

    async function abrir() {
        const clave = localStorage.getItem('cusshmi_comision') || 'MARGEN_IZQUIERDA';
        inyectarEstilo();
        const m = modal('modalExpediente', '<p>Cargando expedientes…</p>', 9000);
        try {
            const datos = await api.cargar(clave);
            estado = { clave, ...datos, abierto: new Set(), busqueda: '' };
            pintar();
        } catch (e) {
            m.innerHTML = `<div class="modal-container exp-caja"><h3>📁 Expediente de Usuarios</h3>
                <p>No se pudo cargar: ${esc(e.message)}</p><button class="exp-btn sec" data-cerrar>Cerrar</button></div>`;
            m.querySelector('[data-cerrar]').onclick = () => m.remove();
        }
    }

    function pintar() {
        const mapa = porUsuario(estado.documentos);
        const general = avance(estado.usuarios, mapa);
        const m = modal('modalExpediente', `
            <h3>📁 Expediente de Usuarios</h3>
            <div class="exp-resumen">
                <strong>Avance de la comisión: ${general.porcentaje}%</strong> —
                ${general.completos} de ${general.total} usuarios con expediente completo
                ${barra(general.porcentaje)}
            </div>
            <input type="search" data-buscar placeholder="Buscar por nombre, DNI o unidad catastral" value="${esc(estado.busqueda)}"
                style="width:100%;padding:9px;border:1px solid #b7bfca;border-radius:6px;margin-bottom:10px;">
            <div data-tomas></div>
            <button class="exp-btn sec" data-cerrar>Cerrar</button>`, 9000);
        m.querySelector('[data-cerrar]').onclick = () => m.remove();
        m.querySelector('[data-buscar]').oninput = (e) => { estado.busqueda = e.target.value; pintarTomas(); };
        pintarTomas();
    }

    function pintarTomas() {
        const cont = document.querySelector('#modalExpediente [data-tomas]');
        if (!cont) return;
        if (!estado.usuarios.length) {
            cont.innerHTML = '<p>Todavía no hay padrón ANA sincronizado para esta comisión (Administrador → Sincronizar Padrón (ANA)).</p>';
            return;
        }
        const mapa = porUsuario(estado.documentos);
        const texto = estado.busqueda.trim().toLowerCase();
        const tomas = new Map();
        estado.usuarios.forEach((u) => {
            const t = nombreToma(u);
            if (!tomas.has(t)) tomas.set(t, []);
            tomas.get(t).push(u);
        });
        cont.innerHTML = [...tomas.keys()].sort((a, b) => a.localeCompare(b, 'es')).map((toma) => {
            const todos = tomas.get(toma);
            const visibles = texto
                ? todos.filter((u) => [u.apellidos_nombres, u.numero_documento, u.unidad_catastral].join(' ').toLowerCase().includes(texto))
                : todos;
            if (!visibles.length) return '';
            const a = avance(todos, mapa); // el % de la toma no depende de la búsqueda
            const abierta = texto || estado.abierto.has(toma);
            const filas = !abierta ? '' : [...visibles]
                .sort((x, y) => x.apellidos_nombres.localeCompare(y.apellidos_nombres, 'es'))
                .map((u) => {
                    const a1 = avance([u], mapa);
                    const p = a1.porcentaje;
                    const falta = faltantes(mapa.get(u.id));
                    return `<div class="exp-fila">
                        <div><strong>${esc(u.apellidos_nombres)}</strong> · U.C. ${esc(u.unidad_catastral || '-')}<br>
                            ${falta.length ? `<span class="exp-falta">Falta: ${esc(falta.join(', '))}</span>` : '<span class="exp-ok">✅ Expediente completo</span>'}</div>
                        <div>${p}% (${a1.entregados} de ${a1.exigidos})${barra(p)}</div>
                        <button class="exp-btn" data-usuario="${esc(u.id)}">Subir / ver</button>
                    </div>`;
                }).join('');
            return `<div class="exp-toma">
                <button type="button" data-toma="${esc(toma)}">
                    <strong>${abierta ? '▾' : '▸'} ${esc(toma)}</strong>
                    <span>${a.porcentaje}%${barra(a.porcentaje)}</span>
                    <span>${a.completos} de ${a.total} completos</span>
                </button>${filas}</div>`;
        }).join('') || '<p>Ningún usuario coincide con la búsqueda.</p>';
        cont.querySelectorAll('[data-toma]').forEach((b) => {
            b.onclick = () => {
                const t = b.dataset.toma;
                if (!estado.abierto.delete(t)) estado.abierto.add(t);
                pintarTomas();
            };
        });
        cont.querySelectorAll('[data-usuario]').forEach((b) => { b.onclick = () => pintarUsuario(b.dataset.usuario); });
    }

    function pintarUsuario(padronId, aviso) {
        const u = estado.usuarios.find((x) => String(x.id) === String(padronId));
        const mios = estado.documentos.filter((d) => String(d.padron_id) === String(padronId));
        const mapa = porUsuario(estado.documentos);
        const a1 = avance([u], mapa);
        const p = a1.porcentaje;
        const falta = faltantes(mapa.get(u.id));
        const lista = requisitos(mios);
        const puedeEliminar = !!document.body.classList.contains('es-admin');
        const m = modal('modalExpedienteUsuario', `
            <h3>${esc(u.apellidos_nombres)}</h3>
            <p>${esc(u.tipo_documento || 'DNI')} ${esc(u.numero_documento || '-')} · U.C. ${esc(u.unidad_catastral || '-')} · ${esc(nombreToma(u))}</p>
            <div class="exp-resumen"><strong>${p}% completado (${a1.entregados} de ${a1.exigidos} documentos)</strong>${barra(p)}
                ${falta.length ? `<div class="exp-falta">Falta: ${esc(falta.join(', '))}</div>` : '<div class="exp-ok">✅ Expediente completo</div>'}</div>
            ${aviso ? `<p class="exp-falta">${esc(aviso)}</p>` : ''}
            ${lista.map((r, i) => {
                return `<div class="exp-doc">
                    <strong>${r.archivos.length ? '✅' : '⬜'} ${esc(r.nombre)}</strong>${r.adicional ? ' <small>(adicional)</small>' : ''}
                    ${r.adicional && !r.archivos.length && puedeEliminar && r.marca ? `<button class="exp-btn sec" data-quitar="${esc(r.marca.id)}">Quitar</button>` : ''}
                    ${r.archivos.map((d) =>`<div class="exp-archivo"><span>${esc(d.nombre_archivo)}</span><span>
                        <button class="exp-btn sec" data-ver="${esc(d.id)}">Ver</button>
                        ${puedeEliminar ? `<button class="exp-btn sec" data-eliminar="${esc(d.id)}">Eliminar</button>` : ''}</span></div>`).join('')}
                    <label class="exp-archivo"><span>Subir PDF o imagen (máx. 10 MB)</span>
                        <input type="file" data-subir="${i}" accept="application/pdf,image/*" multiple></label>
                </div>`;
            }).join('')}
            <form class="exp-doc" data-agregar>
                <strong>➕ Agregar otro documento a este usuario</strong>
                <div style="display:flex;gap:8px;margin-top:8px;flex-wrap:wrap;">
                    <input type="text" maxlength="80" required list="expSugeridos" placeholder="Nombre del documento"
                        style="flex:1;min-width:200px;padding:8px;border:1px solid #b7bfca;border-radius:6px;">
                    <button class="exp-btn" type="submit">Agregar</button>
                </div>
                <datalist id="expSugeridos"><option value="CAMBIO DE RAZÓN SOCIAL"><option value="CAMBIO DE TITULAR"><option value="CARTA PODER"><option value="CONTRATO DE COMPRA VENTA"><option value="DOCUMENTO QUE ACREDITA LA TRANSFERENCIA DEL PREDIO"><option value="DNI DEL COMPRADOR"></datalist>
            </form>
            <button class="exp-btn sec" data-cerrar style="margin-top:12px;">Volver a la lista</button>`, 9001);

        m.querySelector('[data-cerrar]').onclick = () => { m.remove(); pintar(); };
        m.querySelectorAll('[data-subir]').forEach((input) => {
            input.onchange = async () => {
                const archivos = [...input.files];
                m.querySelectorAll('input[type=file]').forEach((i) => { i.disabled = true; });
                const errores = [];
                for (const archivo of archivos) {
                    if (!(archivo.type === 'application/pdf' || archivo.type.startsWith('image/'))) errores.push(archivo.name + ': no es PDF ni imagen');
                    else if (archivo.size > MAX_BYTES) errores.push(archivo.name + ': pesa más de 10 MB');
                    else {
                        const r = lista[input.dataset.subir];
                        try { estado.documentos.push(await api.subir(estado.clave, u.id, r.tipo, archivo, r.adicional ? r.nombre : null)); }
                        catch (e) { errores.push(archivo.name + ': ' + e.message); }
                    }
                }
                pintarUsuario(u.id, errores.join(' · '));
            };
        });
        m.querySelector('[data-agregar]').onsubmit = async (ev) => {
            ev.preventDefault();
            const campo = ev.target.querySelector('input');
            const detalle = campo.value.trim().replace(/\s+/g, ' ').toUpperCase();
            if (!detalle) return;
            if (lista.some((r) => r.nombre.toUpperCase() === detalle)) return pintarUsuario(u.id, 'Ese documento ya está en la lista.');
            ev.target.querySelector('button').disabled = true;
            try {
                estado.documentos.push(await api.exigir(estado.clave, u.id, detalle));
                pintarUsuario(u.id);
            } catch (e) { pintarUsuario(u.id, 'No se pudo agregar: ' + e.message); }
        };
        m.querySelectorAll('[data-quitar]').forEach((b) => {
            b.onclick = async () => {
                const doc = mios.find((d) => String(d.id) === b.dataset.quitar);
                if (!confirm('¿Quitar "' + doc.detalle + '" de lo exigido a este usuario?')) return;
                try {
                    await api.eliminar(doc);
                    estado.documentos = estado.documentos.filter((d) => d.id !== doc.id);
                    pintarUsuario(u.id);
                } catch (e) { pintarUsuario(u.id, 'No se pudo quitar: ' + e.message); }
            };
        });
        m.querySelectorAll('[data-ver]').forEach((b) => {
            b.onclick = async () => {
                const ventana = window.open('', '_blank'); // abrir antes del await evita el bloqueo de ventanas
                try {
                    const url = await api.enlace(mios.find((d) => String(d.id) === b.dataset.ver).archivo_path);
                    if (ventana) ventana.location = url; else window.location.assign(url);
                } catch (e) { ventana?.close(); alert('No se pudo abrir el archivo: ' + e.message); }
            };
        });
        m.querySelectorAll('[data-eliminar]').forEach((b) => {
            b.onclick = async () => {
                const doc = mios.find((d) => String(d.id) === b.dataset.eliminar);
                if (!confirm('¿Eliminar "' + doc.nombre_archivo + '"? No se puede deshacer.')) return;
                try {
                    await api.eliminar(doc);
                    estado.documentos = estado.documentos.filter((d) => d.id !== doc.id);
                    pintarUsuario(u.id);
                } catch (e) { pintarUsuario(u.id, 'No se pudo eliminar: ' + e.message); }
            };
        });
    }

    window.CusshmiExpediente = { abrir, api, avance, porUsuario, requisitos, faltantes };
})();
