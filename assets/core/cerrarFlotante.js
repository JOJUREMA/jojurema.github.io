/**
 * "Cerrar" siempre a la vista: en toda ventana emergente que tenga botón de
 * cerrar, se muestra uno fijo junto a su esquina superior derecha, que no se
 * pierde al desplazar el contenido. Pulsarlo equivale a pulsar el original.
 */
// El archivo se carga en el <head>: se espera a que exista la página
document.addEventListener('DOMContentLoaded', function () {
    'use strict';

    const estilo = document.createElement('style');
    estilo.textContent = `
        #cerrarFlotante{position:fixed;display:none;align-items:center;gap:6px;padding:10px 18px;background:#c62828;color:#fff;
            border:2px solid #fff;border-radius:8px;font:600 14px/1 sans-serif;cursor:pointer;box-shadow:0 3px 12px rgba(0,0,0,.35);width:auto;margin:0}
        .cerrar-original{display:none !important}
        @media print{#cerrarFlotante{display:none !important}}`;
    document.head.appendChild(estilo);

    const boton = document.createElement('button');
    boton.type = 'button';
    boton.id = 'cerrarFlotante';
    boton.textContent = '✕ Cerrar';
    document.body.appendChild(boton);

    let original = null;
    boton.addEventListener('click', (e) => {
        e.stopPropagation();
        original?.click();
        programar();
    });

    function esCerrar(b) {
        const texto = b.textContent.trim();
        if (/^(?:[✕✖×❌]\uFE0F?\s*)?cerrar(?:\s*[✕✖×❌])?$/i.test(texto)) return true;
        // Solo el aspa: únicamente si el propio botón dice que cierra (las hay que borran filas)
        return /^[✕✖×❌]\uFE0F?$/.test(texto) && /close|cerrar/i.test(b.id + ' ' + b.className + ' ' + (b.getAttribute('onclick') || ''));
    }

    /** La ventana (elemento fijo) que contiene al botón, o null si no está a la vista. */
    function ventanaDe(b) {
        if (b.style.display === 'none' || !b.parentElement.getClientRects().length) return null;
        for (let el = b.parentElement; el && el !== document.body; el = el.parentElement) {
            const css = getComputedStyle(el);
            if (css.position !== 'fixed') continue;
            if (css.visibility === 'hidden' || css.opacity === '0') return null;
            return { el, z: parseInt(css.zIndex, 10) || 0 };
        }
        return null;
    }

    function actualizar() {
        let mejor = null;
        document.querySelectorAll('button, [role="button"], .close, .modal-close').forEach((b) => {
            if (b === boton || !esCerrar(b)) return;
            const v = ventanaDe(b);
            // La de más arriba: mayor z-index y, a igualdad, la que está después en la página
            if (v && (!mejor || v.z >= mejor.z)) mejor = { ...v, b };
        });

        if (original && original !== mejor?.b) original.classList.remove('cerrar-original');
        original = mejor?.b || null;
        if (!mejor) { boton.style.display = 'none'; return; }
        if (!original.classList.contains('cerrar-original')) original.classList.add('cerrar-original');

        let caja = original;
        while (caja.parentElement !== mejor.el) caja = caja.parentElement;
        // Si el botón cuelga directo de la capa fija, la propia capa es la ventana
        const r = (caja === original ? mejor.el : caja).getBoundingClientRect();
        boton.style.display = 'inline-flex';
        boton.style.zIndex = String(Math.min(mejor.z + 1, 2147483647));
        const ancho = boton.offsetWidth;
        const alto = boton.offsetHeight;
        // Primero al costado; si no hay sitio, encima de la ventana; y si tampoco, en su esquina
        const alCostado = r.right + 8 + ancho <= document.documentElement.clientWidth;
        const encima = !alCostado && r.top >= alto + 4;
        boton.style.left = Math.max(8, alCostado ? r.right + 8 : Math.min(r.right, window.innerWidth) - ancho - (encima ? 0 : 24)) + 'px';
        boton.style.top = Math.max(2, alCostado ? r.top + 40 : encima ? r.top - alto - 2 : r.top + 8) + 'px';
    }

    let pendiente = false;
    function programar() {
        if (pendiente) return;
        pendiente = true;
        setTimeout(() => { pendiente = false; actualizar(); }, 60);
    }

    new MutationObserver((cambios) => {
        if (cambios.some((c) => c.target !== boton)) programar();
    }).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['style', 'class', 'hidden'] });
    window.addEventListener('resize', programar);
    window.addEventListener('scroll', programar, true);
    // Las ventanas entran con animación: se vuelve a medir cuando terminan de moverse
    document.addEventListener('transitionend', programar, true);
    document.addEventListener('animationend', programar, true);
    programar();
});
