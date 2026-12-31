/**
 * Lector del "PADRÓN DE VOLÚMENES DE AGUA MENSUALES" del SIGA (un archivo por
 * toma): por usuario y predio, el volumen de cada semana (1 a 5) de cada mes.
 * Solo lee y agrupa; guardar es cosa de volumen.js.
 */
(function () {
    'use strict';

    const MESES = ['ENERO', 'FEBRERO', 'MARZO', 'ABRIL', 'MAYO', 'JUNIO', 'JULIO', 'AGOSTO', 'SEPTIEMBRE', 'OCTUBRE', 'NOVIEMBRE', 'DICIEMBRE'];
    const limpio = (t) => String(t ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/\s+/g, ' ').trim();
    const texto = (t) => String(t ?? '').replace(/\s+/g, ' ').trim();
    const dos = (n) => String(n).padStart(2, '0');

    /** matriz: filas de celdas de la primera hoja. Devuelve {toma, anio, registros, errores}. */
    function leer(matriz) {
        const cabecera = matriz.slice(0, 30);
        const fila = (prueba) => cabecera.findIndex((r) => (r || []).some(prueba));
        const col = (i, prueba) => (i < 0 ? -1 : (matriz[i] || []).findIndex((c) => prueba(limpio(c))));
        const fUsuario = fila((c) => limpio(c) === 'USUARIO AGRICOLA');
        const fNombre = fila((c) => limpio(c) === 'NOMBRE');
        const fMeses = fila((c) => limpio(c) === 'ENERO');
        if (fUsuario < 0 || fNombre < 0 || fMeses < 0) {
            return { toma: '', anio: null, registros: [], errores: ['El archivo no es el padrón de volúmenes del SIGA.'] };
        }
        const cUsuario = col(fUsuario, (c) => c === 'USUARIO AGRICOLA');
        const cPredio = col(fUsuario, (c) => c === 'PREDIO');
        const cUC = col(fUsuario, (c) => c === 'UNIDAD CATASTRAL');
        const cCultivo = col(fNombre, (c) => c === 'NOMBRE');
        const cArea = col(fNombre, (c) => c === 'AREA');
        const cFecha = col(fNombre, (c) => c === 'FECHA');
        const meses = MESES.map((m) => col(fMeses, (c) => c === m));

        // "...\[L02] SI6" → SI6
        const canal = cabecera.find((r) => limpio(r?.[1]) === 'CANAL')?.[2];
        const toma = texto(String(canal ?? '').split('\\').pop()).replace(/^\[[^\]]*\]\s*/, '');

        const registros = [], errores = [], anios = {};
        for (let i = fMeses + 1; i < matriz.length; i++) {
            const r = matriz[i] || [];
            const usuario = texto(r[cUsuario]).replace(/^[,;]\s*/, ''), cultivo = texto(r[cCultivo]).toUpperCase();
            if (!usuario || !cultivo || usuario === 'FILTRO') continue;
            const serie = Number(r[cFecha]);
            if (serie > 40000) { const a = new Date(Math.round((serie - 25569) * 86400000)).getUTCFullYear(); anios[a] = (anios[a] || 0) + 1; }
            meses.forEach((c, m) => {
                if (c < 0) return;
                for (let s = 0; s < 5; s++) {
                    const celda = r[c + s];
                    if (celda === undefined || celda === null || celda === '') continue;
                    const volumen = Number(celda);
                    if (!(volumen >= 0)) { errores.push(`Fila ${i + 1}, ${MESES[m]} semana ${s + 1}: «${celda}» no es un volumen.`); continue; }
                    if (volumen > 0) {
                        registros.push({ mes: m + 1, semana: s + 1, cultivo, usuario, predio: texto(r[cPredio]), uc: texto(r[cUC]), area: Number(r[cArea]) || 0, volumen });
                    }
                }
            });
        }
        if (!toma) errores.push('El archivo no indica la toma (fila «Canal»).');
        if (!registros.length && !errores.length) errores.push('El archivo no trae ningún volumen distribuido.');
        const anio = Number(Object.keys(anios).sort((a, b) => anios[b] - anios[a])[0]) || null;
        return { toma, anio, registros, errores };
    }

    /**
     * Agrupa por fecha y cultivo, como se guarda en la base. La semana k del mes
     * empieza el día 1, 8, 15, 22 o 29.
     */
    function agrupar(registros, anio) {
        const mapa = new Map();
        registros.forEach((r) => {
            const semana_inicio = `${anio}-${dos(r.mes)}-${dos(1 + 7 * (r.semana - 1))}`;
            const k = semana_inicio + '|' + r.cultivo;
            const g = mapa.get(k) || { semana_inicio, cultivo: r.cultivo, volumen_m3: 0, detalle: [] };
            g.volumen_m3 = Math.round((g.volumen_m3 + r.volumen) * 100) / 100;
            g.detalle.push({ usuario: r.usuario, predio: r.predio, uc: r.uc, area: r.area, volumen: r.volumen });
            mapa.set(k, g);
        });
        return [...mapa.values()].sort((a, b) => a.semana_inicio.localeCompare(b.semana_inicio) || a.cultivo.localeCompare(b.cultivo, 'es'));
    }

    window.CusshmiSiga = { MESES, leer, agrupar };
})();
