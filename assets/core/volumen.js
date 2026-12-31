/**
 * Volumen distribuido: lo programado en el PDA contra la entrega real, por
 * toma y semana. Lo programado se toma igual que en el Anexo G-2
 * (turno.volumenProgramado y, si no hay turno, el volumen autorizado).
 */
(function () {
    'use strict';

    const cliente = () => window.CusshmiSupabase.getClient();

    async function comisionId(clave) {
        const { data, error } = await cliente().from('comisiones').select('id').eq('clave', clave).maybeSingle();
        if (error || !data) throw new Error(error ? error.message : 'La comisión no existe en Supabase.');
        return data.id;
    }

    const api = {
        async semanas(clave) {
            const r = await window.CusshmiDatos.listarSemanasConProgramacion(clave);
            if (!r.ok) throw new Error('No se pudieron leer las semanas programadas.');
            return r.semanas;
        },
        async cargar(clave, semana) {
            const prog = await window.CusshmiDatos.cargarTodasLasProgramaciones(clave, semana);
            if (!prog.ok) throw new Error('No se pudo leer lo programado.');
            const { data, error } = await cliente().from('volumen_entregado')
                .select('toma_nombre, volumen_m3')
                .eq('comision_id', await comisionId(clave)).eq('semana_inicio', semana);
            if (error) throw new Error(error.message);
            return { programaciones: prog.programaciones, entregas: data || [] };
        },
        /** volumen null = borrar el registro de esa toma. */
        async guardar(clave, semana, toma, volumen) {
            const id = await comisionId(clave);
            if (volumen === null) {
                const { error } = await cliente().from('volumen_entregado').delete()
                    .eq('comision_id', id).eq('semana_inicio', semana).eq('toma_nombre', toma);
                if (error) throw new Error(error.message);
                return;
            }
            const { data: sesion } = await cliente().auth.getSession();
            const { error } = await cliente().from('volumen_entregado').upsert({
                comision_id: id, toma_nombre: toma, semana_inicio: semana, volumen_m3: volumen,
                registrado_por: sesion?.session?.user?.id || null, registrado_en: new Date().toISOString(),
            }, { onConflict: 'comision_id,toma_nombre,semana_inicio' });
            if (error) throw new Error(error.message);
        },
    };

    function filas(programaciones, entregas) {
        const mapa = new Map();
        programaciones.forEach((p) => {
            const delTurno = Number(p.turno?.volumenProgramado);
            mapa.set(p.toma, { toma: p.toma, programado: delTurno > 0 ? delTurno : Number(p.datos?.totalVolCorregido) || 0, entregado: null });
        });
        entregas.forEach((e) => {
            const f = mapa.get(e.toma_nombre) || { toma: e.toma_nombre, programado: 0, entregado: null };
            f.entregado = Number(e.volumen_m3);
            mapa.set(e.toma_nombre, f);
        });
        return [...mapa.values()].sort((a, b) => a.toma.localeCompare(b.toma, 'es'));
    }

    /** El porcentaje solo compara las tomas que ya tienen entrega registrada. */
    function totales(lista) {
        const con = lista.filter((f) => f.entregado !== null);
        const suma = (l, k) => l.reduce((s, f) => s + f[k], 0);
        const base = suma(con, 'programado');
        return {
            programado: suma(lista, 'programado'),
            entregado: con.length ? suma(con, 'entregado') : null,
            diferencia: con.length ? suma(con, 'entregado') - base : null,
            porcentaje: base > 0 ? (suma(con, 'entregado') * 100) / base : null,
            registradas: con.length,
        };
    }

    const num = (v) => (v === null ? '-' : v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
    const pct = (v) => (v === null ? '-' : v.toFixed(2) + ' %');
    const esc = (t) => String(t ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
    const fecha = (iso) => iso ? iso.split('-').reverse().join('/') : '';

    /** Acepta "12,345.50" o "12345.5". Vacío = null; lo demás que no sea número = NaN. */
    function leerVolumen(texto) {
        const t = texto.trim();
        if (!t) return null;
        return /^(\d+|\d{1,3}(,\d{3})+)(\.\d+)?$/.test(t) ? Math.round(Number(t.replace(/,/g, '')) * 100) / 100 : NaN;
    }

    let estado = null;

    function cerrar() { document.getElementById('modalVolumen')?.remove(); estado = null; }

    function mensaje(texto, mal) {
        const el = document.getElementById('volEstado');
        if (el) { el.textContent = texto; el.style.color = mal ? '#b42318' : '#2f7d4f'; }
    }

    function diferencia(f) { return f.entregado === null ? null : f.entregado - f.programado; }
    function cumplimiento(f) { return f.entregado === null || f.programado <= 0 ? null : (f.entregado * 100) / f.programado; }

    function actualizarCalculos() {
        const cuerpo = document.querySelector('#modalVolumen tbody');
        estado.filas.forEach((f, i) => {
            const tr = cuerpo.children[i];
            tr.querySelector('[data-dif]').textContent = num(diferencia(f));
            tr.querySelector('[data-pct]').textContent = pct(cumplimiento(f));
        });
        const t = totales(estado.filas);
        document.querySelector('#modalVolumen tfoot').innerHTML = `<tr>
            <td>TOTAL (${t.registradas} de ${estado.filas.length} tomas con entrega)</td>
            <td>${num(t.programado)}</td><td>${num(t.entregado)}</td><td>${num(t.diferencia)}</td><td>${pct(t.porcentaje)}</td></tr>`;
    }

    function pintarTabla() {
        const zona = document.getElementById('volTabla');
        if (!estado.filas.length) { zona.innerHTML = '<p>No hay tomas programadas en esta semana.</p>'; return; }
        const puede = typeof esAdminOProgramador !== 'undefined' && esAdminOProgramador;
        zona.innerHTML = `<div style="overflow-x:auto;"><table class="vol-tabla">
            <thead><tr><th>TOMA</th><th>PROGRAMADO (m³)</th><th>ENTREGADO (m³)</th><th>DIFERENCIA (m³)</th><th>CUMPLIMIENTO</th></tr></thead>
            <tbody>${estado.filas.map((f, i) => `<tr>
                <td>${esc(f.toma)}</td><td>${num(f.programado)}</td>
                <td>${puede ? `<input type="text" inputmode="decimal" data-fila="${i}" value="${f.entregado === null ? '' : num(f.entregado)}" aria-label="Entregado en ${esc(f.toma)}">` : num(f.entregado)}</td>
                <td data-dif></td><td data-pct></td></tr>`).join('')}</tbody>
            <tfoot></tfoot></table></div>`;
        zona.querySelectorAll('input[data-fila]').forEach((input) => {
            input.onchange = async () => {
                const f = estado.filas[input.dataset.fila];
                const volumen = leerVolumen(input.value);
                if (Number.isNaN(volumen)) {
                    input.value = f.entregado === null ? '' : num(f.entregado);
                    return mensaje('Escribe solo el volumen en m³, por ejemplo 12,345.50', true);
                }
                mensaje('Guardando…');
                const { clave, semana } = estado;
                try {
                    await api.guardar(clave, semana, f.toma, volumen);
                    if (!estado) return;
                    f.entregado = volumen;
                    input.value = volumen === null ? '' : num(volumen);
                    actualizarCalculos();
                    mensaje('✔ Guardado: ' + f.toma);
                } catch (e) {
                    input.value = f.entregado === null ? '' : num(f.entregado);
                    mensaje('No se pudo guardar ' + f.toma + ': ' + e.message, true);
                }
            };
        });
        actualizarCalculos();
    }

    async function elegirSemana(semana) {
        estado.semana = semana;
        estado.filas = [];
        document.getElementById('volTabla').innerHTML = '<p>Cargando…</p>';
        mensaje('');
        try {
            const r = await api.cargar(estado.clave, semana);
            if (!estado || estado.semana !== semana) return; // el usuario ya cambió de semana
            estado.filas = filas(r.programaciones, r.entregas);
            pintarTabla();
        } catch (e) {
            const zona = document.getElementById('volTabla');
            if (zona) zona.innerHTML = '';
            mensaje('No se pudo cargar: ' + e.message, true);
        }
    }

    async function abrir() {
        const clave = localStorage.getItem('cusshmi_comision');
        if (!clave) { alert('Selecciona una comisión primero.'); return; }
        cerrar();
        const m = document.createElement('div');
        m.id = 'modalVolumen';
        m.className = 'modal-overlay active';
        m.style.cssText = 'z-index:99990;background:rgba(0,20,50,0.85);';
        m.innerHTML = `<div class="modal-container" style="max-width:900px;max-height:88vh;overflow-y:auto;">
            <style>
                .vol-tabla{width:100%;border-collapse:collapse;font-size:13px}
                .vol-tabla th{background:#003876;color:#fff;padding:8px}
                .vol-tabla td{padding:7px 8px;border-bottom:1px solid #e2e8f0;text-align:right}
                .vol-tabla td:first-child{text-align:left}
                .vol-tabla tfoot td{font-weight:700;background:#eef4fc}
                .vol-tabla input{width:130px;padding:6px;text-align:right;border:1px solid #b7bfca;border-radius:5px}
            </style>
            <h3>💧 Volumen Distribuido</h3>
            <p style="font-size:12px;color:#666;margin-top:-6px;">Programado en el PDA y entrega real, por toma y semana.</p>
            <div style="display:flex;gap:10px;justify-content:center;align-items:center;flex-wrap:wrap;margin-bottom:10px;">
                <label for="volSemana" style="font-weight:600;">Semana</label>
                <select id="volSemana" style="padding:7px;border-radius:6px;"></select>
                <button type="button" id="volCerrar" style="padding:7px 18px;background:#003876;color:#fff;border:none;border-radius:4px;font-weight:600;cursor:pointer;">Cerrar</button>
            </div>
            <div id="volEstado" role="status" style="font-size:12px;min-height:18px;text-align:center;"></div>
            <div id="volTabla"><p>Cargando…</p></div>
        </div>`;
        document.body.appendChild(m);
        document.getElementById('volCerrar').onclick = cerrar;
        estado = { clave, semana: null, filas: [] };
        const sel = document.getElementById('volSemana');
        try {
            const semanas = await api.semanas(clave);
            if (!estado) return;
            if (!semanas.length) {
                document.getElementById('volTabla').innerHTML = '<p>Todavía no hay semanas programadas en el PDA.</p>';
                return;
            }
            sel.innerHTML = semanas.map((s) => `<option value="${esc(s.semanaInicio)}">${fecha(s.semanaInicio)} al ${fecha(s.semanaFin)}</option>`).join('');
            sel.onchange = () => elegirSemana(sel.value);
            await elegirSemana(semanas[0].semanaInicio);
        } catch (e) {
            document.getElementById('volTabla').innerHTML = '';
            mensaje('No se pudo cargar: ' + e.message, true);
        }
    }

    window.CusshmiVolumen = { abrir, api, filas, totales, leerVolumen };
})();
