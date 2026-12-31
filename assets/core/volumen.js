/**
 * Volumen distribuido: entrega real por toma, cultivo y semana, contra lo
 * programado en el PDA; y seguimiento del consumo de cada cultivo contra su
 * módulo de riego (assets/core/modulosRiego.js).
 *
 * Campañas: chica agosto–diciembre, grande enero–julio. Los cultivos de 12
 * meses se controlan en el año agrícola completo (agosto–julio).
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
        async programado(clave, semana) {
            const r = await window.CusshmiDatos.cargarTodasLasProgramaciones(clave, semana);
            if (!r.ok) throw new Error('No se pudo leer lo programado.');
            return r.programaciones;
        },
        async entregas(clave, desde, hasta) {
            const { data, error } = await cliente().from('volumen_entregado')
                .select('toma_nombre, cultivo, semana_inicio, volumen_m3')
                .eq('comision_id', await comisionId(clave)).gte('semana_inicio', desde).lte('semana_inicio', hasta);
            if (error) throw new Error(error.message);
            return data || [];
        },
        /** volumen null = borrar el registro. */
        async guardar(clave, semana, toma, cultivo, volumen) {
            const id = await comisionId(clave);
            if (volumen === null) {
                const { error } = await cliente().from('volumen_entregado').delete()
                    .eq('comision_id', id).eq('semana_inicio', semana).eq('toma_nombre', toma).eq('cultivo', cultivo);
                if (error) throw new Error(error.message);
                return;
            }
            const { data: sesion } = await cliente().auth.getSession();
            const { error } = await cliente().from('volumen_entregado').upsert({
                comision_id: id, toma_nombre: toma, cultivo, semana_inicio: semana, volumen_m3: volumen,
                registrado_por: sesion?.session?.user?.id || null, registrado_en: new Date().toISOString(),
            }, { onConflict: 'comision_id,toma_nombre,semana_inicio,cultivo' });
            if (error) throw new Error(error.message);
        },
    };

    const nombreCultivo = (c) => String(c || '').trim().toUpperCase();
    const llave = (toma, cultivo) => toma + '|' + cultivo;

    /** Lo programado de una semana, abierto por cultivo: [{toma, cultivo, area, programado}] */
    function abrirPorCultivo(programaciones) {
        const mapa = new Map();
        programaciones.forEach((p) => {
            const cultivos = p.datos?.cultivos || [];
            const delTurno = Number(p.turno?.volumenProgramado);
            const total = delTurno > 0 ? delTurno : Number(p.datos?.totalVolCorregido) || 0;
            const base = cultivos.reduce((s, c) => s + (Number(c.volCorregido) || 0), 0);
            cultivos.forEach((c) => {
                const cultivo = nombreCultivo(c.cultivo);
                const k = llave(p.toma, cultivo);
                const f = mapa.get(k) || { toma: p.toma, cultivo, area: 0, programado: 0 };
                f.area += Number(c.areaSemana) || 0;
                // Mismo total que el Anexo G-2, repartido según el volumen de cada cultivo
                f.programado += base > 0 ? (total * (Number(c.volCorregido) || 0)) / base : 0;
                mapa.set(k, f);
            });
        });
        return [...mapa.values()];
    }

    /** Filas de la semana elegida: lo programado más lo entregado (aunque no estuviera programado). */
    function filasSemana(programado, entregas) {
        const mapa = new Map(programado.map((f) => [llave(f.toma, f.cultivo), { ...f, entregado: null }]));
        entregas.forEach((e) => {
            const cultivo = nombreCultivo(e.cultivo);
            const k = llave(e.toma_nombre, cultivo);
            const f = mapa.get(k) || { toma: e.toma_nombre, cultivo, area: 0, programado: 0, entregado: null };
            f.entregado = Number(e.volumen_m3);
            mapa.set(k, f);
        });
        return [...mapa.values()].sort((a, b) => a.toma.localeCompare(b.toma, 'es') || a.cultivo.localeCompare(b.cultivo, 'es'));
    }

    /** Año agrícola y campaña de una fecha ISO. */
    function campaniaDe(iso) {
        const anio = Number(iso.slice(0, 4)), mes = Number(iso.slice(5, 7));
        const inicio = mes >= 8 ? anio : anio - 1;
        const chica = mes >= 8;
        return {
            inicioAnio: `${inicio}-08-01`,
            inicioCampania: chica ? `${inicio}-08-01` : `${inicio + 1}-01-01`,
            chica,
            mesAgricola: (mes + 4) % 12, // agosto = 0 … julio = 11
            nombre: chica ? `CAMPAÑA CHICA ${inicio}-II` : `CAMPAÑA GRANDE ${inicio + 1}-I`,
        };
    }

    /**
     * Consumo de cada cultivo hasta la semana elegida.
     * semanas: [{semana, filas (abrirPorCultivo)}]; entregas: registros del año agrícola hasta esa semana.
     * El área de un cultivo en una toma es la mayor programada en una semana.
     */
    function seguimiento(semanas, entregas, semana) {
        const c = campaniaDe(semana);
        const datos = new Map();
        const dato = (cultivo) => {
            if (!datos.has(cultivo)) {
                const ref = window.obtenerReferenciaCultivo ? window.obtenerReferenciaCultivo(cultivo) : null;
                const permanente = !!ref && ref.periodoMeses >= 12;
                datos.set(cultivo, { cultivo, ref, desde: permanente ? c.inicioAnio : c.inicioCampania, permanente, areas: new Map(), consumido: null });
            }
            return datos.get(cultivo);
        };
        semanas.forEach((s) => s.filas.forEach((f) => {
            const d = dato(f.cultivo);
            if (s.semana >= d.desde) d.areas.set(f.toma, Math.max(d.areas.get(f.toma) || 0, f.area));
        }));
        entregas.forEach((e) => {
            const d = dato(nombreCultivo(e.cultivo));
            if (e.semana_inicio >= d.desde) d.consumido = (d.consumido || 0) + Number(e.volumen_m3);
        });
        return [...datos.values()].filter((d) => d.areas.size || d.consumido !== null).map((d) => {
            const area = [...d.areas.values()].reduce((s, a) => s + a, 0);
            const modulo = d.ref ? d.ref.moduloM3Ha : null;
            const dotacion = modulo && area > 0 ? area * modulo : null;
            let alaFecha = null;
            if (dotacion !== null) {
                const curva = window.obtenerCurvaMensual?.(d.cultivo) || Array(12).fill(1);
                const desde = d.permanente || c.chica ? 0 : 5;
                const hasta = d.permanente ? 12 : c.chica ? 5 : 12;
                const total = curva.slice(desde, hasta).reduce((s, v) => s + v, 0);
                const corrido = curva.slice(desde, c.mesAgricola + 1).reduce((s, v) => s + v, 0);
                if (total > 0) alaFecha = (dotacion * corrido) / total;
            }
            const usado = d.consumido;
            let situacion = 'SIN ENTREGAS';
            if (dotacion === null) situacion = modulo ? 'SIN ÁREA' : 'SIN MÓDULO';
            else if (usado !== null) situacion = usado > dotacion ? 'EXCEDIDO' : alaFecha !== null && usado > alaFecha ? 'ADELANTADO' : 'DENTRO DEL MÓDULO';
            return {
                cultivo: d.cultivo || 'SIN CULTIVO', area, modulo, dotacion, alaFecha, consumido: usado,
                porHa: usado !== null && area > 0 ? usado / area : null,
                saldo: dotacion !== null ? dotacion - (usado || 0) : null,
                porcentaje: dotacion !== null && usado !== null ? (usado * 100) / dotacion : null,
                situacion,
            };
        }).sort((a, b) => a.cultivo.localeCompare(b.cultivo, 'es'));
    }

    const hay = (v) => v !== null && v !== undefined;
    const num = (v) => (hay(v) ? v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '-');
    const pct = (v) => (hay(v) ? v.toFixed(2) + ' %' : '-');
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

    function actualizarCalculos() {
        const cuerpo = document.querySelector('#volTabla tbody');
        estado.filas.forEach((f, i) => {
            const tr = cuerpo.children[i];
            tr.querySelector('[data-dif]').textContent = num(hay(f.entregado) ? f.entregado - f.programado : null);
            tr.querySelector('[data-pct]').textContent = pct(hay(f.entregado) && f.programado > 0 ? (f.entregado * 100) / f.programado : null);
        });
        const suma = (l, k) => l.reduce((s, f) => s + f[k], 0);
        const con = estado.filas.filter((f) => hay(f.entregado));
        const base = suma(con, 'programado');
        document.querySelector('#volTabla tfoot').innerHTML = `<tr>
            <td colspan="3">TOTAL (${con.length} de ${estado.filas.length} con entrega)</td>
            <td>${num(suma(estado.filas, 'programado'))}</td><td>${num(con.length ? suma(con, 'entregado') : null)}</td>
            <td>${num(con.length ? suma(con, 'entregado') - base : null)}</td><td>${pct(base > 0 ? (suma(con, 'entregado') * 100) / base : null)}</td></tr>`;
    }

    function pintarSeguimiento() {
        const lista = seguimiento(estado.semanas, estado.entregas, estado.semana);
        const color = { 'EXCEDIDO': '#b42318', 'ADELANTADO': '#a15c00', 'DENTRO DEL MÓDULO': '#2f7d4f' };
        document.getElementById('volSeguimiento').innerHTML = `
            <h4 style="margin:18px 0 4px;">SEGUIMIENTO POR CULTIVO · ${campaniaDe(estado.semana).nombre}</h4>
            <p class="vol-nota">Acumulado hasta la semana elegida. Área: la mayor programada en una semana por toma. Cultivos de 12 meses: desde agosto.</p>
            <div style="overflow-x:auto;"><table class="vol-tabla">
            <thead><tr><th>CULTIVO</th><th>ÁREA (ha)</th><th>MASA DE AGUA / MÓDULO (m³/ha)</th><th>DOTACIÓN (m³)</th><th>A LA FECHA (m³)</th><th>CONSUMIDO (m³)</th><th>CONSUMIDO (m³/ha)</th><th>SALDO (m³)</th><th>AVANCE</th><th>SITUACIÓN</th></tr></thead>
            <tbody>${lista.map((f) => `<tr>
                <td>${esc(f.cultivo)}</td><td>${num(f.area)}</td><td>${num(f.modulo)}</td><td>${num(f.dotacion)}</td><td>${num(f.alaFecha)}</td>
                <td>${num(f.consumido)}</td><td>${num(f.porHa)}</td><td>${num(f.saldo)}</td><td>${pct(f.porcentaje)}</td>
                <td style="font-weight:700;color:${color[f.situacion] || '#666'}">${f.situacion}</td></tr>`).join('')}</tbody>
            </table></div>`;
    }

    /** Refleja en el acumulado lo que se acaba de guardar, sin volver a consultar. */
    function anotarEntrega(semana, f, volumen) {
        estado.entregas = estado.entregas.filter((e) => !(e.semana_inicio === semana && e.toma_nombre === f.toma && nombreCultivo(e.cultivo) === f.cultivo));
        if (volumen !== null) estado.entregas.push({ toma_nombre: f.toma, cultivo: f.cultivo, semana_inicio: semana, volumen_m3: volumen });
    }

    function pintarTabla() {
        const zona = document.getElementById('volTabla');
        if (!estado.filas.length) { zona.innerHTML = '<p>No hay cultivos programados en esta semana.</p>'; pintarSeguimiento(); return; }
        const puede = typeof esAdminOProgramador !== 'undefined' && esAdminOProgramador;
        zona.innerHTML = `<div style="overflow-x:auto;"><table class="vol-tabla">
            <thead><tr><th>TOMA</th><th>CULTIVO</th><th>ÁREA (ha)</th><th>PROGRAMADO (m³)</th><th>ENTREGADO (m³)</th><th>DIFERENCIA (m³)</th><th>CUMPLIMIENTO</th></tr></thead>
            <tbody>${estado.filas.map((f, i) => `<tr>
                <td>${esc(f.toma)}</td><td style="text-align:left">${esc(f.cultivo || 'SIN CULTIVO')}</td><td>${num(f.area)}</td><td>${num(f.programado)}</td>
                <td>${puede ? `<input type="text" inputmode="decimal" data-fila="${i}" value="${hay(f.entregado) ? num(f.entregado) : ''}" aria-label="Entregado en ${esc(f.toma)}, ${esc(f.cultivo)}">` : num(f.entregado)}</td>
                <td data-dif></td><td data-pct></td></tr>`).join('')}</tbody>
            <tfoot></tfoot></table></div>`;
        zona.querySelectorAll('input[data-fila]').forEach((input) => {
            input.onchange = async () => {
                const f = estado.filas[input.dataset.fila];
                const volumen = leerVolumen(input.value);
                const anterior = hay(f.entregado) ? num(f.entregado) : '';
                if (Number.isNaN(volumen)) {
                    input.value = anterior;
                    return mensaje('Escribe solo el volumen en m³, por ejemplo 12,345.50', true);
                }
                mensaje('Guardando…');
                const { clave, semana } = estado;
                try {
                    await api.guardar(clave, semana, f.toma, f.cultivo, volumen);
                    if (!estado) return;
                    f.entregado = volumen;
                    anotarEntrega(semana, f, volumen);
                    if (estado.semana !== semana) return;
                    input.value = volumen === null ? '' : num(volumen);
                    actualizarCalculos();
                    pintarSeguimiento();
                    mensaje('✔ Guardado: ' + f.toma + ' · ' + f.cultivo);
                } catch (e) {
                    input.value = anterior;
                    mensaje('No se pudo guardar ' + f.toma + ': ' + e.message, true);
                }
            };
        });
        actualizarCalculos();
        pintarSeguimiento();
    }

    async function elegirSemana(semana) {
        estado.semana = semana;
        estado.filas = [];
        document.getElementById('volTabla').innerHTML = '<p>Cargando…</p>';
        document.getElementById('volSeguimiento').innerHTML = '';
        mensaje('');
        try {
            const { clave } = estado;
            const desde = campaniaDe(semana).inicioAnio;
            const previas = estado.lista.map((s) => s.semanaInicio).filter((s) => s >= desde && s <= semana);
            const [semanas, entregas] = await Promise.all([
                Promise.all(previas.map(async (s) => ({ semana: s, filas: abrirPorCultivo(await api.programado(clave, s)) }))),
                api.entregas(clave, desde, semana),
            ]);
            if (!estado || estado.semana !== semana) return; // el usuario ya cambió de semana
            estado.semanas = semanas;
            estado.entregas = entregas;
            estado.filas = filasSemana(semanas.find((s) => s.semana === semana)?.filas || [], entregas.filter((e) => e.semana_inicio === semana));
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
        m.innerHTML = `<div class="modal-container" style="max-width:1150px;width:96%;max-height:90vh;overflow-y:auto;">
            <style>
                .vol-tabla{width:100%;border-collapse:collapse;font-size:12px}
                .vol-tabla th{background:#003876;color:#fff;padding:7px 6px}
                .vol-tabla td{padding:6px;border-bottom:1px solid #e2e8f0;text-align:right}
                .vol-tabla td:first-child{text-align:left}
                .vol-tabla tfoot td{font-weight:700;background:#eef4fc}
                .vol-tabla input{width:110px;padding:5px;text-align:right;border:1px solid #b7bfca;border-radius:5px}
                .vol-nota{font-size:11px;color:#666;margin:0 0 8px}
            </style>
            <h3>💧 Volumen Distribuido</h3>
            <p class="vol-nota">Entrega real por toma y cultivo, contra lo programado y contra el módulo de riego.</p>
            <div style="display:flex;gap:10px;justify-content:center;align-items:center;flex-wrap:wrap;margin-bottom:10px;">
                <label for="volSemana" style="font-weight:600;">Semana</label>
                <select id="volSemana" style="padding:7px;border-radius:6px;"></select>
                <button type="button" id="volCerrar" style="padding:7px 18px;background:#003876;color:#fff;border:none;border-radius:4px;font-weight:600;cursor:pointer;">Cerrar</button>
            </div>
            <div id="volEstado" role="status" style="font-size:12px;min-height:18px;text-align:center;"></div>
            <div id="volTabla"><p>Cargando…</p></div>
            <div id="volSeguimiento"></div>
        </div>`;
        document.body.appendChild(m);
        document.getElementById('volCerrar').onclick = cerrar;
        estado = { clave, semana: null, lista: [], filas: [], semanas: [], entregas: [] };
        const sel = document.getElementById('volSemana');
        try {
            const lista = await api.semanas(clave);
            if (!estado) return;
            estado.lista = lista;
            if (!lista.length) {
                document.getElementById('volTabla').innerHTML = '<p>Todavía no hay semanas programadas en el PDA.</p>';
                return;
            }
            sel.innerHTML = lista.map((s) => `<option value="${esc(s.semanaInicio)}">${fecha(s.semanaInicio)} al ${fecha(s.semanaFin)}</option>`).join('');
            sel.onchange = () => elegirSemana(sel.value);
            await elegirSemana(lista[0].semanaInicio);
        } catch (e) {
            document.getElementById('volTabla').innerHTML = '';
            mensaje('No se pudo cargar: ' + e.message, true);
        }
    }

    window.CusshmiVolumen = { abrir, api, abrirPorCultivo, filasSemana, seguimiento, campaniaDe, leerVolumen };
})();
