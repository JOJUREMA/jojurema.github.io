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
            const id = await comisionId(clave);
            const todas = [];
            // Supabase entrega 1000 filas por consulta: se pide por páginas
            for (let i = 0; ; i += 1000) {
                const { data, error } = await cliente().from('volumen_entregado')
                    .select('toma_nombre, cultivo, semana_inicio, volumen_m3, detalle')
                    .eq('comision_id', id).gte('semana_inicio', desde).lte('semana_inicio', hasta)
                    .order('id').range(i, i + 999);
                if (error) throw new Error(error.message);
                todas.push(...(data || []));
                if (!data || data.length < 1000) return todas;
            }
        },
        /** Fechas con consumo registrado (las del SIGA no tienen por qué estar programadas en el PDA). */
        async fechasEntrega(clave) {
            const id = await comisionId(clave);
            const fechas = new Set();
            for (let i = 0; ; i += 1000) {
                const { data, error } = await cliente().from('volumen_entregado').select('semana_inicio')
                    .eq('comision_id', id).order('id').range(i, i + 999);
                if (error) throw new Error(error.message);
                data.forEach((d) => fechas.add(d.semana_inicio));
                if (data.length < 1000) return [...fechas];
            }
        },
        /** Deja en la base, para esa toma y año, exactamente lo que trae el padrón del SIGA. */
        async reemplazarAnio(clave, toma, anio, grupos) {
            const id = await comisionId(clave);
            const { data: sesion } = await cliente().auth.getSession();
            const marca = new Date().toISOString();
            // Primero se escribe y después se borra lo sobrante: si algo falla, no se pierde nada
            const { error } = await cliente().from('volumen_entregado').upsert(
                grupos.map((g) => ({ ...g, comision_id: id, toma_nombre: toma, registrado_por: sesion?.session?.user?.id || null, registrado_en: marca })),
                { onConflict: 'comision_id,toma_nombre,semana_inicio,cultivo' });
            if (error) throw new Error(error.message);
            const { error: sobra } = await cliente().from('volumen_entregado').delete()
                .eq('comision_id', id).eq('toma_nombre', toma)
                .gte('semana_inicio', `${anio}-01-01`).lte('semana_inicio', `${anio}-12-31`).lt('registrado_en', marca);
            if (sobra) throw new Error(sobra.message);
        },
        /** Usuarios del G-3 de esas programaciones: [{programacion_id, cultivo, usuarios}] */
        async usuarios(ids) {
            const todas = [];
            for (let i = 0; i < ids.length; i += 50) {
                const { data, error } = await cliente().from('usuarios_g3_seleccionados')
                    .select('programacion_id, cultivo, usuarios').in('programacion_id', ids.slice(i, i + 50));
                if (error) throw new Error(error.message);
                todas.push(...(data || []));
            }
            return todas;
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
                comision_id: id, toma_nombre: toma, cultivo, semana_inicio: semana, volumen_m3: volumen, detalle: null,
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
            if (e.detalle?.length) { f.detalle = e.detalle; f.area = f.area || window.CusshmiMasa.areaDetalle(e.detalle); }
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
     * Módulo de UNA campaña en m³/ha. En los permanentes depende del riego de la
     * toma; en los demás sale de la tabla de referencia.
     */
    function moduloCampania(cultivo, toma, chica) {
        const riego = window.CusshmiMasa.riegoPermanente(cultivo, toma);
        if (riego) return window.CusshmiMasa.MODULO_PERMANENTE[chica ? 'CHICA' : 'GRANDE'][riego];
        // Los demás: el total de esa campaña en el Anexo 05
        const curva = window.obtenerCurvaMensual?.(cultivo);
        const total = curva ? (chica ? curva.slice(0, 5) : curva.slice(5)).reduce((s, v) => s + v, 0) : 0;
        if (total > 0) return total;
        const ref = window.obtenerReferenciaCultivo ? window.obtenerReferenciaCultivo(cultivo) : null;
        return ref ? ref.moduloM3Ha : null;
    }

    /**
     * Consumo de cada cultivo hasta la semana elegida.
     * semanas: [{semana, filas (abrirPorCultivo)}]; entregas: registros del año agrícola hasta esa semana.
     * El área de un cultivo en una toma es la mayor programada en una semana.
     */
    function seguimiento(semanas, entregas, semana) {
        const c = campaniaDe(semana);
        const datos = new Map();
        // Un mismo permanente va en filas aparte según su riego, porque cambia el módulo
        const dato = (cultivo, toma) => {
            const riego = window.CusshmiMasa.riegoPermanente(cultivo, toma);
            const k = cultivo + '|' + riego;
            if (!datos.has(k)) datos.set(k, { cultivo, riego, toma, desde: c.inicioCampania, areas: new Map(), consumido: null });
            return datos.get(k);
        };
        semanas.forEach((s) => s.filas.forEach((f) => {
            const d = dato(f.cultivo, f.toma);
            if (s.semana >= d.desde) d.areas.set(f.toma, Math.max(d.areas.get(f.toma) || 0, f.area));
        }));
        entregas.forEach((e) => {
            const d = dato(nombreCultivo(e.cultivo), e.toma_nombre);
            if (e.semana_inicio < d.desde) return;
            d.consumido = (d.consumido || 0) + Number(e.volumen_m3);
            const area = window.CusshmiMasa.areaDetalle(e.detalle);
            if (area) d.areas.set(e.toma_nombre, Math.max(d.areas.get(e.toma_nombre) || 0, area));
        });
        return [...datos.values()].filter((d) => d.areas.size || d.consumido !== null).map((d) => {
            const area = [...d.areas.values()].reduce((s, a) => s + a, 0);
            const modulo = moduloCampania(d.cultivo, d.toma, c.chica);
            const dotacion = modulo && area > 0 ? area * modulo : null;
            let alaFecha = null;
            if (dotacion !== null) {
                const patron = d.riego ? (d.riego === 'TECNIFICADO' ? 'FRUTALES TECNIFICADO' : 'PLATANO') : d.cultivo;
                const curva = window.obtenerCurvaMensual?.(patron) || Array(12).fill(1);
                const desde = c.chica ? 0 : 5;
                const hasta = c.chica ? 5 : 12;
                const total = curva.slice(desde, hasta).reduce((s, v) => s + v, 0);
                const corrido = curva.slice(desde, c.mesAgricola + 1).reduce((s, v) => s + v, 0);
                if (total > 0) alaFecha = (dotacion * corrido) / total;
            }
            const usado = d.consumido;
            let situacion = 'SIN ENTREGAS';
            if (dotacion === null) situacion = modulo ? 'SIN ÁREA' : 'SIN MÓDULO';
            else if (usado !== null) situacion = usado > dotacion ? 'EXCEDIDO' : alaFecha !== null && usado > alaFecha ? 'ADELANTADO' : 'DENTRO DEL MÓDULO';
            return {
                cultivo: (d.cultivo || 'SIN CULTIVO') + (d.riego ? ' · ' + d.riego : ''), area, modulo, dotacion, alaFecha, consumido: usado,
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

    const sinTildes = (t) => String(t ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toUpperCase().replace(/\s+/g, ' ');

    /** Filas de la plantilla de una toma: una por cultivo de la semana. */
    function filasPlantilla(toma, semana, filas) {
        return [['TOMA', toma], ['SEMANA', fecha(semana)], [],
            ['CULTIVO', 'PROGRAMADO (M3)', 'DISTRIBUIDO (M3)'],
            ...filas.filter((f) => f.toma === toma).map((f) => [f.cultivo, Math.round(f.programado * 100) / 100, hay(f.entregado) ? f.entregado : ''])];
    }

    /**
     * Lee el Excel de una toma (matriz de celdas). No guarda nada: devuelve
     * {cambios:[{fila, volumen}], errores:[]}. Las celdas vacías no se tocan.
     */
    function leerExcelToma(matriz, toma, semana, filas) {
        const errores = [], cambios = [];
        const dato = (rotulo) => matriz.find((r) => sinTildes(r?.[0]) === rotulo)?.[1];
        const tomaArchivo = dato('TOMA'), semanaArchivo = dato('SEMANA');
        if (sinTildes(tomaArchivo) !== sinTildes(toma)) errores.push(`El archivo es de la toma «${tomaArchivo ?? 'sin nombre'}», no de «${toma}».`);
        if (String(semanaArchivo ?? '').trim() !== fecha(semana)) errores.push(`El archivo es de la semana «${semanaArchivo ?? 'sin fecha'}», no de la ${fecha(semana)}.`);
        const cab = matriz.findIndex((r) => sinTildes(r?.[0]) === 'CULTIVO');
        const col = cab < 0 ? -1 : matriz[cab].findIndex((c) => sinTildes(c).startsWith('DISTRIBUIDO'));
        if (col < 0) errores.push('No se encontraron las columnas CULTIVO y DISTRIBUIDO. Usa la plantilla.');
        if (errores.length) return { cambios, errores };
        const vistos = new Set();
        matriz.slice(cab + 1).forEach((r) => {
            const nombre = sinTildes(r?.[0]);
            const celda = r?.[col];
            if (!nombre || celda === undefined || celda === null || String(celda).trim() === '') return;
            const fila = filas.find((f) => f.toma === toma && sinTildes(f.cultivo) === nombre);
            const volumen = typeof celda === 'number' ? Math.round(celda * 100) / 100 : leerVolumen(String(celda));
            if (!fila) errores.push(`${r[0]}: no está programado en esta toma y semana.`);
            else if (fila.detalle) errores.push(`${r[0]}: su volumen viene del padrón SIGA; corrígelo allí y vuelve a cargar ese padrón.`);
            else if (vistos.has(nombre)) errores.push(`${r[0]}: está repetido en el archivo.`);
            else if (!(volumen >= 0)) errores.push(`${r[0]}: «${celda}» no es un volumen válido.`);
            else cambios.push({ fila, volumen });
            vistos.add(nombre);
        });
        if (!cambios.length && !errores.length) errores.push('El archivo no trae ningún volumen distribuido.');
        return { cambios, errores };
    }

    function descargarPlantilla(toma) {
        const hoja = XLSX.utils.aoa_to_sheet(filasPlantilla(toma, estado.semana, estado.filas));
        hoja['!cols'] = [{ wch: 34 }, { wch: 20 }, { wch: 20 }];
        const libro = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(libro, hoja, 'DISTRIBUIDO');
        XLSX.writeFile(libro, `DISTRIBUIDO_${toma.replace(/[^\w.-]+/g, '_')}_${estado.semana}.xlsx`);
    }

    async function cargarExcelToma(archivo, toma) {
        const { clave, semana, filas } = estado;
        try {
            const libro = XLSX.read(await archivo.arrayBuffer(), { type: 'array' });
            const matriz = XLSX.utils.sheet_to_json(libro.Sheets[libro.SheetNames[0]], { header: 1, raw: true });
            const { cambios, errores } = leerExcelToma(matriz, toma, semana, filas);
            // Con cualquier observación no se guarda nada: se corrige el archivo y se vuelve a cargar
            if (errores.length) return mensaje('No se cargó. ' + errores.join(' '), true);
            const total = cambios.reduce((s, c) => s + c.volumen, 0);
            if (!confirm(`${toma} · semana ${fecha(semana)}\n${cambios.length} cultivo(s), ${num(total)} m³ distribuidos.\n¿Guardar?`)) return;
            mensaje('Guardando…');
            let guardados = 0;
            try {
                for (const { fila, volumen } of cambios) {
                    await api.guardar(clave, semana, toma, fila.cultivo, volumen);
                    if (!estado) return;
                    fila.entregado = volumen;
                    anotarEntrega(semana, fila, volumen);
                    guardados++;
                }
            } finally {
                if (estado && estado.semana === semana && guardados) pintarTabla();
            }
            mensaje(`✔ Cargado ${toma}: ${guardados} cultivo(s).`);
        } catch (e) {
            mensaje('No se pudo cargar el archivo: ' + e.message, true);
        }
    }

    function pintarCarga(puede) {
        const zona = document.getElementById('volCarga');
        const tomas = [...new Set(estado.filas.map((f) => f.toma))];
        if (!puede || !tomas.length) { zona.innerHTML = ''; return; }
        const anterior = document.getElementById('volTomaExcel')?.value;
        zona.innerHTML = `<div style="display:flex;gap:8px;justify-content:center;align-items:center;flex-wrap:wrap;margin:6px 0 10px;">
            <label for="volTomaExcel" style="font-weight:600;">Excel de la toma</label>
            <select id="volTomaExcel" style="padding:6px;border-radius:6px;">${tomas.map((t) => `<option>${esc(t)}</option>`).join('')}</select>
            <button type="button" class="vol-pest" id="volPlantilla">⬇ Plantilla</button>
            <button type="button" class="vol-pest" id="volSubir">⬆ Cargar Excel</button>
            <input type="file" id="volArchivo" accept=".xlsx,.xls" hidden>
        </div>`;
        const sel = document.getElementById('volTomaExcel'), entrada = document.getElementById('volArchivo');
        if (tomas.includes(anterior)) sel.value = anterior;
        document.getElementById('volPlantilla').onclick = () => descargarPlantilla(sel.value);
        document.getElementById('volSubir').onclick = () => entrada.click();
        entrada.onchange = () => { const a = entrada.files[0]; entrada.value = ''; if (a) cargarExcelToma(a, sel.value); };
    }

    let estado = null;

    async function importarSiga(archivo) {
        const { clave } = estado;
        mensaje('Leyendo el archivo…');
        try {
            const libro = XLSX.read(await archivo.arrayBuffer(), { type: 'array' });
            const matriz = XLSX.utils.sheet_to_json(libro.Sheets[libro.SheetNames[0]], { header: 1, raw: true, defval: '' });
            const r = window.CusshmiSiga.leer(matriz);
            const anio = Number(document.getElementById('volAnio').value) || r.anio;
            if (!anio) r.errores.push('No se pudo saber el año: escríbelo en la casilla Año.');
            if (r.errores.length) return mensaje('No se cargó. ' + r.errores.slice(0, 5).join(' '), true);
            // El nombre de la toma se escribe como ya figura en el PDA
            const igual = (t) => t.toUpperCase().replace(/[^A-Z0-9]/g, '');
            const conocida = estado.filas.find((f) => igual(f.toma) === igual(r.toma));
            const toma = conocida ? conocida.toma : r.toma;
            const grupos = window.CusshmiSiga.agrupar(r.registros, anio);
            const meses = [...new Set(r.registros.map((x) => x.mes))].sort((a, b) => a - b).map((m) => window.CusshmiSiga.MESES[m - 1]);
            const total = r.registros.reduce((s, x) => s + x.volumen, 0);
            const usuarios = new Set(r.registros.map((x) => x.usuario)).size;
            if (!confirm(`TOMA ${toma} · AÑO ${anio}\n${meses.join(', ')}\n${usuarios} usuario(s), ${num(total)} m³ distribuidos.\n\nReemplaza todo lo registrado de ${toma} en ${anio}. ¿Guardar?`)) return mensaje('');
            mensaje('Guardando…');
            await api.reemplazarAnio(clave, toma, anio, grupos);
            if (!estado) return;
            await cargarSemanas(grupos[grupos.length - 1].semana_inicio);
            mensaje(`✔ Cargado ${toma} ${anio}: ${num(total)} m³ de ${usuarios} usuario(s).`);
        } catch (e) {
            mensaje('No se pudo cargar el archivo: ' + e.message, true);
        }
    }

    /** Semanas del PDA más las fechas que solo tienen consumo. */
    async function cargarSemanas(elegida) {
        const { clave } = estado;
        const [programadas, fechas] = await Promise.all([api.semanas(clave), api.fechasEntrega(clave)]);
        if (!estado) return;
        const enPda = new Set(programadas.map((s) => s.semanaInicio));
        const lista = programadas.concat(fechas.filter((f) => !enPda.has(f)).map((f) => ({ semanaInicio: f, semanaFin: null })))
            .sort((a, b) => b.semanaInicio.localeCompare(a.semanaInicio));
        estado.lista = lista;
        const sel = document.getElementById('volSemana');
        if (!lista.length) {
            document.getElementById('volTabla').innerHTML = '<p>Todavía no hay semanas programadas ni consumos cargados.</p>';
            return;
        }
        sel.innerHTML = lista.map((s) => `<option value="${esc(s.semanaInicio)}">${s.semanaFin ? fecha(s.semanaInicio) + ' al ' + fecha(s.semanaFin) : 'Consumo SIGA · ' + fecha(s.semanaInicio)}</option>`).join('');
        sel.onchange = () => elegirSemana(sel.value);
        sel.value = lista.some((s) => s.semanaInicio === elegida) ? elegida : lista[0].semanaInicio;
        await elegirSemana(sel.value);
    }

    function cerrar() { document.getElementById('modalVolumen')?.remove(); estado = null; }

    function mensaje(texto, mal) {
        const el = document.getElementById('volEstado');
        if (el) { el.textContent = texto; el.style.color = mal ? '#b42318' : '#2f7d4f'; }
    }

    function actualizarCalculos() {
        const cuerpo = document.querySelector('#volTabla tbody');
        const lineas = cuerpo.querySelectorAll('tr[data-linea]');
        estado.filas.forEach((f, i) => {
            const tr = lineas[i];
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
        pintarUsuariosSemana();
    }

    /** Usuarios de la campaña (o de lo que se le pase): programado y distribuido de cada uno. */
    function usuariosDe(inicio, semanas, entregas) {
        const c = campaniaDe(estado.semana);
        return window.CusshmiMasa.saldoUsuarios(inicio, semanas, entregas, estado.selecciones, (x, toma) => moduloCampania(x, toma, c.chica)).lista;
    }

    const desplegada = (clave) => (estado.abiertas ||= new Set()).has(clave);
    const flecha = (clave, rotulo) => `<button type="button" class="vol-abrir" data-abrir="${esc(clave)}" aria-expanded="${desplegada(clave)}">${desplegada(clave) ? '▾' : '▸'} ${esc(rotulo)}</button>`;
    const nombreUsuario = (u) => esc(u.nombre) + (u.uc && u.uc !== '-' ? ` <small>· U.C. ${esc(u.uc)}</small>` : '');

    function alternar(clave) {
        if (!estado.abiertas.delete(clave)) estado.abiertas.add(clave);
    }

    /** Debajo de cada fila de la semana, lo de sus usuarios. */
    function pintarUsuariosSemana() {
        const cuerpo = document.querySelector('#volTabla tbody');
        cuerpo.querySelectorAll('tr.vol-usuario').forEach((tr) => tr.remove());
        const semana = estado.semana;
        const usuarios = usuariosDe(semana, estado.semanas.filter((s) => s.semana === semana), estado.entregas.filter((e) => e.semana_inicio === semana));
        cuerpo.querySelectorAll('tr[data-linea]').forEach((tr, i) => {
            const f = estado.filas[i];
            const clave = 'S|' + f.toma + '|' + f.cultivo;
            tr.cells[0].innerHTML = flecha(clave, f.toma);
            tr.cells[0].querySelector('button').onclick = () => { alternar(clave); pintarUsuariosSemana(); };
            if (!desplegada(clave)) return;
            const suyos = usuarios.filter((u) => u.toma === f.toma && u.cultivo === f.cultivo);
            tr.insertAdjacentHTML('afterend', suyos.length ? suyos.map((u) => `<tr class="vol-usuario">
                <td colspan="2">${nombreUsuario(u)}</td><td>${num(u.area)}</td><td>${num(u.programado)}</td><td>${num(u.distribuido)}</td>
                <td>${num(u.distribuido - u.programado)}</td><td>${pct(u.programado > 0 ? (u.distribuido * 100) / u.programado : null)}</td></tr>`).join('')
                : '<tr class="vol-usuario"><td colspan="7">Sin usuarios en el G-3 ni en el padrón SIGA para esta toma y semana.</td></tr>');
        });
    }

    function pintarSeguimiento() {
        const lista = seguimiento(estado.semanas, estado.entregas, estado.semana);
        const color = { 'EXCEDIDO': '#b42318', 'ADELANTADO': '#a15c00', 'DENTRO DEL MÓDULO': '#2f7d4f' };
        document.getElementById('volSeguimiento').innerHTML = `
            <h4 style="margin:18px 0 4px;">SEGUIMIENTO POR CULTIVO · ${campaniaDe(estado.semana).nombre}</h4>
            <p class="vol-nota">Acumulado de la campaña hasta la semana elegida. Área: la mayor programada en una semana por toma.</p>
            <div style="overflow-x:auto;"><table class="vol-tabla">
            <thead><tr><th>CULTIVO</th><th>ÁREA (ha)</th><th>MASA DE AGUA / MÓDULO (m³/ha)</th><th>DOTACIÓN (m³)</th><th>A LA FECHA (m³)</th><th>CONSUMIDO (m³)</th><th>CONSUMIDO (m³/ha)</th><th>SALDO (m³)</th><th>AVANCE</th><th>SITUACIÓN</th></tr></thead>
            <tbody>${lista.map((f) => `<tr>
                <td>${esc(f.cultivo)}</td><td>${num(f.area)}</td><td>${num(f.modulo)}</td><td>${num(f.dotacion)}</td><td>${num(f.alaFecha)}</td>
                <td>${num(f.consumido)}</td><td>${num(f.porHa)}</td><td>${num(f.saldo)}</td><td>${pct(f.porcentaje)}</td>
                <td style="font-weight:700;color:${color[f.situacion] || '#666'}">${f.situacion}</td></tr>`).join('')}</tbody>
            </table></div>`;
    }

    const tabla = (cabeceras, filas, pie) => `<div style="overflow-x:auto;"><table class="vol-tabla">
        <thead><tr>${cabeceras.map((c) => `<th>${c}</th>`).join('')}</tr></thead>
        <tbody>${filas || `<tr><td colspan="${cabeceras.length}">Sin datos en esta campaña.</td></tr>`}</tbody>${pie ? `<tfoot>${pie}</tfoot>` : ''}</table></div>`;
    const celdas = (valores) => valores.map((v) => `<td>${v}</td>`).join('');
    const rojo = (v) => (hay(v) && v < 0 ? `<span style="color:#b42318;font-weight:700">${num(v)}</span>` : num(v));

    function pintarComision() {
        const c = campaniaDe(estado.semana);
        const fuentes = window.CusshmiMasa.saldoComision(estado.clave, c.nombre, c.inicioCampania, estado.semanas, estado.entregas);
        const zona = document.getElementById('volComision');
        if (!fuentes) { zona.innerHTML = `<p>No hay masa de agua aprobada cargada para la ${c.nombre} en esta comisión.</p>`; return; }
        const meses = ['ENERO', 'FEBRERO', 'MARZO', 'ABRIL', 'MAYO', 'JUNIO', 'JULIO', 'AGOSTO', 'SETIEMBRE', 'OCTUBRE', 'NOVIEMBRE', 'DICIEMBRE'];
        zona.innerHTML = `<h4>MASA DE AGUA APROBADA · ${c.nombre} (m³)</h4>`
            + tabla(['FUENTE', 'APROBADO', 'PROGRAMADO', 'DISTRIBUIDO', 'SALDO', 'AVANCE'], fuentes.map((f) => `<tr>${celdas([
                f.nombre, num(f.aprobado), num(f.programado), num(f.distribuido), rojo(f.saldo), pct((f.distribuido * 100) / f.aprobado)])}</tr>`).join(''))
            + fuentes.map((f) => `<h4>${f.nombre}</h4>
                <p class="vol-nota">Tomas: ${f.tomas.length ? f.tomas.map(esc).join(', ') : 'ninguna todavía'}</p>`
                + tabla(['SEMANA', 'PROGRAMADO', 'DISTRIBUIDO', 'SALDO DE LA MASA'], f.porSemana.map((s) => `<tr>${celdas([
                    fecha(s.semana), num(s.programado), num(s.distribuido), rojo(s.saldo)])}</tr>`).join(''))
                + '<div style="height:8px"></div>'
                + tabla(['MES', 'APROBADO', 'PROGRAMADO', 'DISTRIBUIDO', 'SALDO DEL MES'], f.porMes.map((m) => `<tr>${celdas([
                    meses[Number(m.mes.slice(5)) - 1], num(m.aprobado), num(m.programado), num(m.distribuido), rojo(m.aprobado - m.distribuido)])}</tr>`).join(''))).join('');
    }

    function pintarTomas() {
        const c = campaniaDe(estado.semana);
        const lista = window.CusshmiMasa.saldoTomas(c.inicioCampania, estado.semanas, estado.entregas, (x, toma) => moduloCampania(x, toma, c.chica));
        const usuarios = usuariosDe(c.inicioCampania, estado.semanas, estado.entregas);
        const filaUsuarios = (toma) => {
            const suyos = usuarios.filter((u) => u.toma === toma);
            if (!suyos.length) return '<tr class="vol-usuario"><td colspan="6">Sin usuarios en el G-3 ni en el padrón SIGA para esta toma.</td></tr>';
            return suyos.map((u) => `<tr class="vol-usuario"><td>${nombreUsuario(u)} <small>· ${esc(u.cultivo)}</small></td>${celdas([
                num(u.area), num(u.dotacion), num(u.programado), num(u.distribuido), rojo(u.saldo)])}</tr>`).join('');
        };
        const zona = document.getElementById('volTomas');
        zona.innerHTML = `<h4>SALDO POR TOMA Y USUARIO · ${c.nombre} (m³)</h4>
            <p class="vol-nota">Pulsa una toma para ver sus usuarios.</p>`
            + tabla(['TOMA / USUARIO', 'ÁREA (ha)', 'SEGÚN MÓDULO', 'PROGRAMADO', 'DISTRIBUIDO', 'SALDO'], lista.map((t) => `<tr>${celdas([
                flecha('T|' + t.toma, t.toma), num(t.area), num(t.dotacion), num(t.programado), num(t.distribuido), rojo(t.saldo)])}</tr>`
                + (desplegada('T|' + t.toma) ? filaUsuarios(t.toma) : '')).join(''));
        zona.querySelectorAll('[data-abrir]').forEach((b) => { b.onclick = () => { alternar(b.dataset.abrir); pintarTomas(); }; });
    }

    function pintarUsuarios() {
        const c = campaniaDe(estado.semana);
        const r = window.CusshmiMasa.saldoUsuarios(c.inicioCampania, estado.semanas, estado.entregas, estado.selecciones, (x, toma) => moduloCampania(x, toma, c.chica));
        const texto = (document.getElementById('volBuscar')?.value || '').trim().toUpperCase();
        const ver = r.lista.filter((u) => !texto || (u.nombre + ' ' + u.uc + ' ' + u.toma + ' ' + u.cultivo).toUpperCase().includes(texto));
        const zona = document.getElementById('volUsuariosTabla');
        const aviso = r.sinReparto.length
            ? `<p class="vol-nota" style="color:#a15c00">Sin usuarios en el G-3 para repartir: ${r.sinReparto.map((g) => esc(g.toma + ' · ' + g.cultivo + ' (' + fecha(g.semana) + ')')).join(', ')}.</p>` : '';
        zona.innerHTML = aviso + tabla(['TOMA', 'USUARIO', 'U.C.', 'CULTIVO', 'ÁREA (ha)', 'SEGÚN MÓDULO', 'PROGRAMADO', 'DISTRIBUIDO', 'SALDO'],
            ver.slice(0, 300).map((u) => `<tr>${celdas([esc(u.toma), esc(u.nombre), esc(u.uc), esc(u.cultivo), num(u.area), num(u.dotacion), num(u.programado), num(u.distribuido), rojo(u.saldo)])}</tr>`).join(''))
            + (ver.length > 300 ? `<p class="vol-nota">Se muestran 300 de ${ver.length}; usa el buscador.</p>` : '');
    }

    function pintarSaldos() { pintarSeguimiento(); pintarComision(); pintarTomas(); pintarUsuarios(); }

    function verPestania(cual) {
        document.querySelectorAll('#modalVolumen [data-vista]').forEach((d) => { d.hidden = d.dataset.vista !== cual; });
        document.querySelectorAll('#modalVolumen [data-pestania]').forEach((b) => b.classList.toggle('activa', b.dataset.pestania === cual));
    }

    /** Refleja en el acumulado lo que se acaba de guardar, sin volver a consultar. */
    function anotarEntrega(semana, f, volumen) {
        estado.entregas = estado.entregas.filter((e) => !(e.semana_inicio === semana && e.toma_nombre === f.toma && nombreCultivo(e.cultivo) === f.cultivo));
        if (volumen !== null) estado.entregas.push({ toma_nombre: f.toma, cultivo: f.cultivo, semana_inicio: semana, volumen_m3: volumen });
    }

    function pintarTabla() {
        const zona = document.getElementById('volTabla');
        if (!estado.filas.length) { zona.innerHTML = '<p>No hay cultivos programados en esta semana.</p>'; pintarSaldos(); return; }
        const puede = typeof esAdminOProgramador !== 'undefined' && esAdminOProgramador;
        pintarCarga(puede);
        zona.innerHTML = `<div style="overflow-x:auto;"><table class="vol-tabla">
            <thead><tr><th>TOMA</th><th>CULTIVO</th><th>ÁREA (ha)</th><th>PROGRAMADO (m³)</th><th>ENTREGADO (m³)</th><th>DIFERENCIA (m³)</th><th>CUMPLIMIENTO</th></tr></thead>
            <tbody>${estado.filas.map((f, i) => `<tr data-linea>
                <td>${esc(f.toma)}</td><td style="text-align:left">${esc(f.cultivo || 'SIN CULTIVO')}</td><td>${num(f.area)}</td><td>${num(f.programado)}</td>
                <td>${puede && !f.detalle ? `<input type="text" inputmode="decimal" data-fila="${i}" value="${hay(f.entregado) ? num(f.entregado) : ''}" aria-label="Entregado en ${esc(f.toma)}, ${esc(f.cultivo)}">` : num(f.entregado)}</td>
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
                    pintarSaldos();
                    mensaje('✔ Guardado: ' + f.toma + ' · ' + f.cultivo);
                } catch (e) {
                    input.value = anterior;
                    mensaje('No se pudo guardar ' + f.toma + ': ' + e.message, true);
                }
            };
        });
        actualizarCalculos();
        pintarSaldos();
    }

    async function elegirSemana(semana) {
        estado.semana = semana;
        estado.filas = [];
        document.getElementById('volTabla').innerHTML = '<p>Cargando…</p>';
        ['volCarga', 'volSeguimiento', 'volComision','volTomas', 'volUsuariosTabla'].forEach((id) => { document.getElementById(id).innerHTML = ''; });
        mensaje('');
        try {
            const { clave } = estado;
            const desde = campaniaDe(semana).inicioAnio;
            const previas = estado.lista.filter((s) => s.semanaFin).map((s) => s.semanaInicio).filter((s) => s >= desde && s <= semana);
            const origen = new Map(); // programacion_id → {semana, toma}
            const [semanas, entregas] = await Promise.all([
                Promise.all(previas.map(async (s) => {
                    const progs = await api.programado(clave, s);
                    progs.forEach((p) => origen.set(p.programacionId, { semana: s, toma: p.toma }));
                    return { semana: s, filas: abrirPorCultivo(progs) };
                })),
                api.entregas(clave, desde, semana),
            ]);
            const selecciones = (await api.usuarios([...origen.keys()].filter(Boolean)))
                .map((s) => ({ ...origen.get(s.programacion_id), cultivo: s.cultivo, usuarios: s.usuarios }));
            if (!estado || estado.semana !== semana) return; // el usuario ya cambió de semana
            estado.semanas = semanas;
            estado.entregas = entregas;
            estado.selecciones = selecciones;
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
                #modalVolumen h4{margin:14px 0 4px}
                .vol-pest{padding:7px 14px;border:1px solid #003876;background:#fff;color:#003876;border-radius:4px;font-weight:600;cursor:pointer}
                .vol-pest.activa{background:#003876;color:#fff}
                .vol-abrir{background:none;border:0;padding:0;font:inherit;font-weight:700;color:#003876;cursor:pointer;width:auto;margin:0}
                .vol-tabla tr.vol-usuario td{background:#f7f9fc;color:#333}
                .vol-tabla tr.vol-usuario td:first-child{padding-left:26px;text-align:left}
            </style>
            <h3>💧 Volumen Distribuido</h3>
            <p class="vol-nota">Entrega real por toma y cultivo, contra lo programado y contra el módulo de riego.</p>
            <div style="display:flex;gap:10px;justify-content:center;align-items:center;flex-wrap:wrap;margin-bottom:10px;">
                <label for="volSemana" style="font-weight:600;">Semana</label>
                <select id="volSemana" style="padding:7px;border-radius:6px;"></select>
                <button type="button" id="volCerrar" style="padding:7px 18px;background:#003876;color:#fff;border:none;border-radius:4px;font-weight:600;cursor:pointer;">Cerrar</button>
            </div>
            <div id="volEstado" role="status" style="font-size:12px;min-height:18px;text-align:center;"></div>
            <div style="display:flex;gap:6px;justify-content:center;flex-wrap:wrap;margin-bottom:8px;">
                ${[['entrega', 'Entrega semanal'], ['comision', 'Comisión'], ['toma', 'Por toma'], ['usuario', 'Por usuario']]
                    .map(([v, t]) => `<button type="button" class="vol-pest" data-pestania="${v}">${t}</button>`).join('')}
            </div>
            <div data-vista="entrega"><div id="volSiga" style="display:flex;gap:8px;justify-content:center;align-items:center;flex-wrap:wrap;margin:6px 0;">
                <button type="button" class="vol-pest" id="volSubirSiga">⬆ Cargar padrón de volúmenes (SIGA)</button>
                <label for="volAnio" style="font-weight:600;">Año</label>
                <input type="number" id="volAnio" placeholder="del archivo" min="2020" max="2100" style="width:110px;padding:6px;border-radius:6px;border:1px solid #b7bfca;">
                <input type="file" id="volArchivoSiga" accept=".xlsm,.xlsx,.xls" hidden>
            </div><div id="volCarga"></div><div id="volTabla"><p>Cargando…</p></div><div id="volSeguimiento"></div></div>
            <div data-vista="comision"><div id="volComision"></div></div>
            <div data-vista="toma"><div id="volTomas"></div></div>
            <div data-vista="usuario">
                <input type="text" id="volBuscar" placeholder="Buscar por usuario, U.C., toma o cultivo" style="width:100%;padding:8px;margin:6px 0;border:1px solid #b7bfca;border-radius:6px;">
                <p class="vol-nota">Lo del padrón SIGA es lo que recibió cada usuario. Lo registrado por toma se reparte entre los usuarios del G-3 según sus hectáreas.</p>
                <div id="volUsuariosTabla"></div>
            </div>
        </div>`;
        document.body.appendChild(m);
        document.getElementById('volCerrar').onclick = cerrar;
        m.querySelectorAll('[data-pestania]').forEach((b) => { b.onclick = () => verPestania(b.dataset.pestania); });
        document.getElementById('volBuscar').oninput = () => { if (estado?.semana) pintarUsuarios(); };
        verPestania('entrega');
        estado = { clave, semana: null, lista: [], filas: [], semanas: [], entregas: [], selecciones: [] };
        const puede = typeof esAdminOProgramador !== 'undefined' && esAdminOProgramador;
        if (!puede) document.getElementById('volSiga').hidden = true;
        const entrada = document.getElementById('volArchivoSiga');
        document.getElementById('volSubirSiga').onclick = () => entrada.click();
        entrada.onchange = () => { const a = entrada.files[0]; entrada.value = ''; if (a) importarSiga(a); };
        try {
            await cargarSemanas();
        } catch (e) {
            document.getElementById('volTabla').innerHTML = '';
            mensaje('No se pudo cargar: ' + e.message, true);
        }
    }

    window.CusshmiVolumen = { abrir, api, abrirPorCultivo, filasSemana, seguimiento, moduloCampania, campaniaDe, leerVolumen, filasPlantilla, leerExcelToma, importarSiga };
})();
