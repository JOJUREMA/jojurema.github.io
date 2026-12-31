/**
 * Masa de agua aprobada y sus saldos (comisión, toma y usuario). Solo cálculos:
 * la pantalla está en volumen.js.
 *
 * Fuente: Junta de Usuarios del Sector Hidráulico Menor Chira, volúmenes brutos
 * demandados 2026-II / 2027-I, cuadro de la campaña grande (enero–julio), en hm³.
 */
(function () {
    'use strict';

    const MASA = {
        MARGEN_IZQUIERDA: {
            'CAMPAÑA GRANDE 2027-I': {
                meses: ['2027-01', '2027-02', '2027-03', '2027-04', '2027-05', '2027-06', '2027-07'],
                fuentes: [
                    { nombre: 'MARGEN IZQUIERDA · CANAL SUR', hm3: [2.81, 7.90, 8.04, 7.25, 7.07, 5.59, 2.75] },
                    { nombre: 'AGRO AURORA · RÍO', clave: /AGROAURORA/, hm3: [16.20, 17.36, 17.36, 16.20, 16.20, 16.20, 16.20] },
                    { nombre: 'AGRÍCOLA DEL CHIRA · RÍO', clave: /AGRICOLA(DEL)?CHIRA|^ELLOBO/, hm3: [5.86, 6.28, 6.28, 5.86, 5.86, 5.86, 5.86] },
                ],
            },
        },
    };

    const soloLetras = (t) => String(t || '').normalize('NFD').toUpperCase().replace(/[^A-Z]/g, '');

    /** Las dos empresas se reconocen por el nombre de la toma; el resto va al canal. */
    function fuenteDeToma(fuentes, toma) {
        const n = soloLetras(toma);
        return fuentes.find((f) => f.clave && f.clave.test(n)) || fuentes.find((f) => !f.clave);
    }

    // Módulo de los cultivos permanentes por campaña (m³/ha), según el tipo de riego
    const MODULO_PERMANENTE = { CHICA: { GRAVEDAD: 9000, TECNIFICADO: 7000 }, GRANDE: { GRAVEDAD: 13100, TECNIFICADO: 10000 } };
    const CANA_TECNIFICADA = ['SI6', 'AGROAURORA', 'ELLOBO', 'AGRICOLADELCHIRA']; // SD12, SD13 y SD14 riegan por gravedad
    const LIMON_TECNIFICADO = ['AGROAURORA'];

    /** 'GRAVEDAD' o 'TECNIFICADO' para un permanente en esa toma; null si no es permanente. */
    function riegoPermanente(cultivo, toma) {
        const c = String(cultivo || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toUpperCase();
        if (!/^(CANA(?! BRAVA)|PLATANO|BANANO|MANGO|PAPAYA|LIMON|FRUTALES|PALTO)/.test(c)) return null;
        const t = String(toma || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
        const tecnificado = /\bTEC/.test(c)
            || (c.startsWith('CANA') && CANA_TECNIFICADA.includes(t))
            || (c.startsWith('LIMON') && LIMON_TECNIFICADO.includes(t));
        return tecnificado ? 'TECNIFICADO' : 'GRAVEDAD';
    }

    /**
     * Saldo de la masa aprobada por fuente, semana a semana y mes a mes.
     * semanas: [{semana, filas:[{toma, programado}]}]; entregas: registros del año agrícola.
     * Devuelve null si no hay masa aprobada para esa comisión y campaña.
     */
    function saldoComision(clave, campania, inicio, semanas, entregas) {
        const plan = MASA[clave]?.[campania];
        if (!plan) return null;
        const previstas = semanas.filter((s) => s.semana >= inicio);
        const dadas = entregas.filter((e) => e.semana_inicio >= inicio);
        const fechas = [...new Set(previstas.map((s) => s.semana).concat(dadas.map((e) => e.semana_inicio)))].sort();
        return plan.fuentes.map((fuente) => {
            const esDe = (toma) => fuenteDeToma(plan.fuentes, toma) === fuente;
            const aprobado = fuente.hm3.reduce((s, v) => s + v, 0) * 1e6;
            const tomas = new Set();
            let saldo = aprobado;
            const porSemana = fechas.map((semana) => {
                let programado = 0, distribuido = 0;
                previstas.filter((s) => s.semana === semana).forEach((s) => s.filas.forEach((f) => {
                    if (esDe(f.toma)) { programado += f.programado; tomas.add(f.toma); }
                }));
                dadas.filter((e) => e.semana_inicio === semana && esDe(e.toma_nombre)).forEach((e) => {
                    distribuido += Number(e.volumen_m3);
                    tomas.add(e.toma_nombre);
                });
                saldo -= distribuido;
                return { semana, programado, distribuido, saldo };
            }).filter((s) => s.programado || s.distribuido);
            const porMes = plan.meses.map((mes, i) => {
                const del = porSemana.filter((s) => s.semana.startsWith(mes));
                return { mes, aprobado: fuente.hm3[i] * 1e6, programado: del.reduce((s, x) => s + x.programado, 0), distribuido: del.reduce((s, x) => s + x.distribuido, 0) };
            });
            const distribuido = porSemana.reduce((s, x) => s + x.distribuido, 0);
            return {
                nombre: fuente.nombre, aprobado, distribuido, saldo: aprobado - distribuido,
                programado: porSemana.reduce((s, x) => s + x.programado, 0),
                porSemana, porMes, tomas: [...tomas].sort((a, b) => a.localeCompare(b, 'es')),
            };
        });
    }

    // "000000", "000S/C" o "-" no identifican a nadie: ahí manda el nombre
    const claveUsuario = (u) => {
        const uc = String(u.unidadCatastral || '').trim();
        return uc && uc !== '-' && !/^0+(S\/C)?$/i.test(uc) ? 'UC|' + uc : 'NOM|' + String(u.nombre || '').replace(/^[,;\s]+/, '').replace(/\s+/g, ' ').trim().toUpperCase();
    };

    /** Hectáreas del detalle por usuario que trae el SIGA (cada predio una vez). */
    function areaDetalle(detalle) {
        const predios = new Map();
        (detalle || []).forEach((d) => predios.set([d.usuario, d.predio, d.uc].join('|'), Number(d.area) || 0));
        return [...predios.values()].reduce((s, a) => s + a, 0);
    }

    /**
     * Saldo por usuario. Lo programado y lo distribuido a cada toma y cultivo se
     * reparte entre los usuarios del G-3 de esa semana según sus hectáreas.
     * selecciones: [{semana, toma, cultivo, usuarios}]; modulo(cultivo, toma) → m³/ha de la campaña o null.
     */
    function saldoUsuarios(inicio, semanas, entregas, selecciones, modulo) {
        const usuarios = new Map();
        const sinReparto = [];
        const norm = (c) => String(c || '').trim().toUpperCase();
        const grupos = new Map(); // semana|toma|cultivo → {programado, distribuido}
        const grupo = (semana, toma, cultivo) => {
            const k = semana + '|' + toma + '|' + cultivo;
            if (!grupos.has(k)) grupos.set(k, { semana, toma, cultivo, programado: 0, distribuido: 0 });
            return grupos.get(k);
        };
        semanas.filter((s) => s.semana >= inicio).forEach((s) => s.filas.forEach((f) => {
            grupo(s.semana, f.toma, f.cultivo).programado += f.programado;
        }));
        const conDetalle = [];
        entregas.filter((e) => e.semana_inicio >= inicio).forEach((e) => {
            // Con detalle del SIGA ya se sabe cuánto recibió cada uno: no se reparte
            if (e.detalle?.length) conDetalle.push(e);
            else grupo(e.semana_inicio, e.toma_nombre, norm(e.cultivo)).distribuido += Number(e.volumen_m3);
        });
        grupos.forEach((g) => {
            const sel = selecciones.find((s) => s.semana === g.semana && s.toma === g.toma && norm(s.cultivo) === g.cultivo);
            const lista = Array.isArray(sel?.usuarios) ? sel.usuarios : sel?.usuarios?.seleccionados || [];
            const total = lista.reduce((s, u) => s + (parseFloat(u.area) || 0), 0);
            if (total <= 0) { if (g.distribuido) sinReparto.push(g); return; }
            const deLaSemana = new Map(); // un usuario puede venir en varias "islas"
            lista.forEach((u) => {
                const k = g.toma + '|' + g.cultivo + '|' + claveUsuario(u);
                const d = deLaSemana.get(k) || { u, parte: 0, areas: new Map() };
                const area = parseFloat(u.area) || 0;
                d.parte += area / total;
                d.areas.set(u.diaClave || u.claveDia || '', (d.areas.get(u.diaClave || u.claveDia || '') || 0) + area);
                deLaSemana.set(k, d);
            });
            deLaSemana.forEach((d, k) => {
                const x = usuarios.get(k) || { toma: g.toma, cultivo: g.cultivo, nombre: d.u.nombre || '-', uc: d.u.unidadCatastral || '-', area: 0, programado: 0, distribuido: 0 };
                x.area = Math.max(x.area, ...d.areas.values());
                x.programado += g.programado * d.parte;
                x.distribuido += g.distribuido * d.parte;
                usuarios.set(k, x);
            });
        });
        conDetalle.forEach((e) => {
            const cultivo = norm(e.cultivo);
            const porUsuario = new Map();
            e.detalle.forEach((d) => {
                const u = { nombre: d.usuario, unidadCatastral: d.uc };
                const k = e.toma_nombre + '|' + cultivo + '|' + claveUsuario(u);
                const p = porUsuario.get(k) || { u, volumen: 0, detalle: [] };
                p.volumen += Number(d.volumen);
                p.detalle.push(d);
                porUsuario.set(k, p);
            });
            porUsuario.forEach((p, k) => {
                const x = usuarios.get(k) || { toma: e.toma_nombre, cultivo, nombre: p.u.nombre, uc: p.u.unidadCatastral || '-', area: 0, programado: 0, distribuido: 0 };
                x.area = Math.max(x.area, areaDetalle(p.detalle));
                x.distribuido += p.volumen;
                usuarios.set(k, x);
            });
        });
        const lista = [...usuarios.values()].map((x) => {
            const m = modulo(x.cultivo, x.toma);
            const dotacion = m ? x.area * m : null;
            return { ...x, dotacion, saldo: dotacion === null ? null : dotacion - x.distribuido };
        }).sort((a, b) => a.toma.localeCompare(b.toma, 'es') || a.nombre.localeCompare(b.nombre, 'es') || a.cultivo.localeCompare(b.cultivo, 'es'));
        return { lista, sinReparto };
    }

    /** Saldo por toma: la dotación es la suma de módulo × área de sus cultivos. */
    function saldoTomas(inicio, semanas, entregas, modulo) {
        const tomas = new Map();
        const toma = (n) => {
            if (!tomas.has(n)) tomas.set(n, { toma: n, areas: new Map(), programado: 0, distribuido: 0 });
            return tomas.get(n);
        };
        semanas.filter((s) => s.semana >= inicio).forEach((s) => s.filas.forEach((f) => {
            const t = toma(f.toma);
            t.areas.set(f.cultivo, Math.max(t.areas.get(f.cultivo) || 0, f.area));
            t.programado += f.programado;
        }));
        entregas.filter((e) => e.semana_inicio >= inicio).forEach((e) => {
            const t = toma(e.toma_nombre), cultivo = String(e.cultivo || '').trim().toUpperCase(), area = areaDetalle(e.detalle);
            t.distribuido += Number(e.volumen_m3);
            if (area) t.areas.set(cultivo, Math.max(t.areas.get(cultivo) || 0, area));
        });
        return [...tomas.values()].map((t) => {
            let area = 0, dotacion = 0, sinModulo = false;
            t.areas.forEach((a, cultivo) => {
                area += a;
                const m = modulo(cultivo, t.toma);
                if (m) dotacion += a * m; else sinModulo = true;
            });
            const d = sinModulo || !dotacion ? null : dotacion;
            return { toma: t.toma, area, dotacion: d, programado: t.programado, distribuido: t.distribuido, saldo: d === null ? null : d - t.distribuido };
        }).sort((a, b) => a.toma.localeCompare(b.toma, 'es'));
    }

    window.CusshmiMasa = { MASA, areaDetalle, MODULO_PERMANENTE, riegoPermanente, fuenteDeToma, saldoComision, saldoTomas, saldoUsuarios };
})();
