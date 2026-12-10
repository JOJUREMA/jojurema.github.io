// ══ Núcleo Comisión de Regantes de HUARO — PDA por topos + Anexos G-2/G-3/G-4 ══
//
// Huaro NO usa el modelo cultivo → módulo de riego → volumen del resto del
// sistema. Su padrón (PADRON1_3.xlsx) trae, por hoja/bocatoma:
//   N° · APELLIDO Y NOMBRES · apellidos · nombres · ÁREA(ha) · TOPOS · BOCATOMA
// y el riego se programa así:
//   - 1 topo = 0.33 ha. Turno de cada usuario = nº topos × 1.5 h, en un
//     bloque continuo.
//   - Ventana diaria 04:00 → 20:00 (16 h), los 7 días (Lun–Dom).
//   - Cada bocatoma tiene un caudal (l/s) que el usuario ingresa en pantalla.
//     volumen_m³ = caudal_l/s × tiempo_h × 3.6   (l/s → m³/s = /1000 ; ×3600 s/h)
//   - Los usuarios van en el orden del N° de la columna. Si un bloque no cabe
//     en lo que resta del día, pasa al día siguiente a las 04:00. Lo que no
//     entra en los 7 días queda "pendiente" y encabeza la semana siguiente.
//
// Este módulo es autocontenido y con prefijo huaro*/HUARO_* — no toca el
// motor de cultivo (mostrarAnexoG2/G3/G4, recalcularProgramacionG3Desde, etc.).
// Cargado con <script src="assets/core/huaro.js"></script> en el <head>,
// como el resto de assets/core/*.js (funciones globales, sin IIFE).

'use strict';

// ── Constantes del modelo ──
const HUARO_HA_POR_TOPO    = 0.33;
let HUARO_H_POR_TOPO      = 1.5;        // Patacancha: 3 h (ver HUARO_PERFILES)
let HUARO_MIN_INICIO_DIA  = 4 * 60;     // 04:00 — Patacancha: 06:00
let HUARO_MIN_FIN_DIA     = 20 * 60;    // 20:00 — Patacancha: 16:00
const HUARO_DIAS_SEMANA     = 7;
// Datos institucionales — dependen de la comisión activa (Huaro por defecto);
// cambian con huaroAplicarPerfil(key). Son `let` (no `const`) por eso.
let HUARO_JUNTA  = 'JUNTA DE USUARIOS DEL SECTOR HIDRÁULICO MENOR MEDIO VILCANOTA MAPACHO';
let HUARO_SUBSECTOR = 'SUB SECTOR HIDRÁULICO LAGUNA PUMACOCHA-HUARO';
let HUARO_COMISION_NOMBRE = 'COMISIÓN DE REGANTES DE HUARO';
let HUARO_FUENTE = 'QUEBRADA HUARO';
let HUARO_AAA = 'AUTORIDAD ADMINISTRATIVA DEL AGUA URUBAMBA - VILCANOTA';
let HUARO_ALA = 'ADMINISTRACIÓN LOCAL DE AGUA CUSCO';

// ── Perfiles de comisión que usan este mismo motor por topos ──
// El motor (turno = topos × 1.5 h, ventana 04:00-20:00, programación por
// bocatoma, Anexos G-1/G-2/G-3/G-4) es idéntico; solo cambian los datos
// institucionales, el origen del padrón y cómo se obtienen los topos.
//   toposDesdeArea: 'columna' → el padrón trae una columna TOPOS (Huaro);
//                   'cuarto'  → se calculan del área (área/0.33 al ¼ de topo
//                   más cercano, mínimo ¼) — padrón sin columna de topos.
const HUARO_PERFILES = {
    HUARO: {
        titulo: 'Huaro', archivoPadron: 'PADRON1_3.xlsx', toposDesdeArea: 'columna',
        junta: 'JUNTA DE USUARIOS DEL SECTOR HIDRÁULICO MENOR MEDIO VILCANOTA MAPACHO',
        subsector: 'SUB SECTOR HIDRÁULICO LAGUNA PUMACOCHA-HUARO',
        comisionNombre: 'COMISIÓN DE REGANTES DE HUARO',
        fuente: 'QUEBRADA HUARO',
        aaa: 'AUTORIDAD ADMINISTRATIVA DEL AGUA URUBAMBA - VILCANOTA',
        ala: 'ADMINISTRACIÓN LOCAL DE AGUA CUSCO',
        prefijoStorage: 'huaro',
        horasPorTopo: 1.5, minInicio: 4 * 60, minFin: 20 * 60,
        cicloContinuo: false,
    },
    PATACANCHA: {
        titulo: 'Patacancha', archivoPadron: 'PADDRON - PATACANCHA.xlsx', toposDesdeArea: 'cuarto',
        junta: 'JUNTA DE USUARIOS DEL SECTOR HIDRAULICO MENOR MEDIO VILCANOTA MAPACHO',
        subsector: 'COMISION DE USUARIOS DEL SUB SECTOR HIDRAULICO QUEBRADA PATACANCHA- YURCAMAYU - OLLANTAYTAMBO',
        comisionNombre: 'COMISION DE USUARIOS DEL SUB SECTOR HIDRAULICO QUEBRADA PATACANCHA- YURCAMAYU - OLLANTAYTAMBO',
        fuente: 'RÍOS PATACANCHA Y YURACMAYO',
        aaa: 'AUTORIDAD ADMINISTRATIVA DEL AGUA URUBAMBA - VILCANOTA',
        ala: 'ADMINISTRACIÓN LOCAL DE AGUA CUSCO',
        prefijoStorage: 'patacancha',
        // Regla de los tomeros: 1 topo = 3 h de riego; riegan de 06:00 a 16:00;
        // en TODAS las bocatomas hay usuarios regando a la vez (es un río), con
        // 2 usuarios simultáneos por bocatoma; cada usuario vuelve a regar cada
        // 8 días (a veces 15, según el cultivo — sin dato de cultivo se asume
        // el mismo para todos); campaña de junio a noviembre, programada desde
        // su inicio hasta la fecha actual.
        horasPorTopo: 3, minInicio: 6 * 60, minFin: 16 * 60, refHorasPorTopo: 1.5, // 3 h/topo = valor "sin caudal"; con caudal, ver _huaroPatBoc (regla de tres sobre Huaro)
        cicloContinuo: true, simultaneos: 2, frecuenciaDias: 8, simultaneosReferencia: 2,
        campanaMesIni: 6, campanaMesFin: 11,
    },
    // Comité de Usuarios TIAPARO (Bloque de Riego III) — Comisión de Usuarios de Agua de las Microcuencas
    // Huaytampo y Runtumayo (Ollantaytambo, Urubamba, Cusco). Datos de la R.D. N° 310-2014-ANA/AAA XII.UV
    // (licencia de uso de agua: 388,088.40 m³/año con demanda mensual) y del padrón de predios de la Comunidad.
    // Reglas de la comunidad: riego cada 15 días, 1 topo = 7 h, jornada de 06:00 a 18:00. A diferencia de
    // Patacancha, el caudal por usuario sale del VOLUMEN de la licencia (modeloLicencia), mes por mes.
    TIAPARO: {
        titulo: 'Tiaparo', archivoPadron: 'Predios_Comunidad_Tiaparo.xlsx', toposDesdeArea: 'cuarto',
        junta: 'JUNTA DE USUARIOS DEL SECTOR HIDRAULICO MENOR MEDIO VILCANOTA MAPACHO',
        subsector: 'COMISION DE USUARIOS DE AGUA DE LAS MICROCUENCAS HUAYTAMPO Y RUNTUMAYO',
        comisionNombre: 'COMISION DE USUARIOS DE AGUA DE LAS MICROCUENCAS HUAYTAMPO Y RUNTUMAYO',
        comiteNombre: 'COMITE DE USUARIOS TIAPARO - BLOQUE DE RIEGO III',
        fuente: 'RIOS HUAYTAMPO Y RUNTUMAYO',
        aaa: 'AUTORIDAD ADMINISTRATIVA DEL AGUA URUBAMBA - VILCANOTA',
        ala: 'ADMINISTRACION LOCAL DE AGUA CUSCO',
        prefijoStorage: 'tiaparo',
        horasPorTopo: 7, minInicio: 6 * 60, minFin: 18 * 60, refHorasPorTopo: 7,
        cicloContinuo: true, simultaneos: 2, simultaneosReferencia: 2,
        frecuenciaDias: 15, frecuenciaCortaDias: 15, frecuenciaLargaDias: 15, limiteCortoDias: 15, maxDias: 15,
        ordenMayorPrimero: true, // cada usuario vuelve a regar a los 15 días exactos: turnos largos primero
        programarHastaProximaSemana: true, // solo se programa hasta el domingo de la semana que entra en vigencia (la siguiente a la actual)
        campanaMesIni: 3, campanaMesFin: 11, inicioPrimerLunes: true,
        modeloLicencia: true,
    },
    // Comité de Usuarios de Agua YANACOCHA SINGUNAPAMPA HUAYOCCARI (bloque de riego Singunapampa, quebrada
    // Lambranchayoc-Tincok, captación El Bosque) — Huayllabamba, Urubamba, Cusco. Licencia: R.D. N° 1243-2016-ANA/AAA XII.UV
    // (181,474 m³/año, con caudal de la licencia mes por mes). Reglas del comité: 1 topo = 7–8 h (se usa 7.5), jornada de
    // 06:00 a 17:00, cada predio vuelve a regar a los 25 días, campaña de julio a diciembre.
    YANACOCHA: {
        titulo: 'Yanacocha', archivoPadron: 'PADRON-PDA.xlsx', toposDesdeArea: 'cuarto',
        junta: 'JUNTA DE USUARIOS DEL SECTOR HIDRAULICO MENOR MEDIO VILCANOTA MAPACHO',
        subsector: 'SECTOR HIDRAULICO MENOR MEDIO VILCANOTA MAPACHO',
        comisionNombre: 'SECTOR HIDRAULICO MENOR MEDIO VILCANOTA MAPACHO',
        comiteNombre: 'COMITE DE USUARIOS DE AGUA YANACOCHA SINGUNAPAMPA HUAYOCCARI',
        fuente: 'QUEBRADA LAMBRANCHAYOC - TINCOK',
        aaa: 'AUTORIDAD ADMINISTRATIVA DEL AGUA URUBAMBA - VILCANOTA',
        ala: 'ADMINISTRACION LOCAL DE AGUA CUSCO',
        prefijoStorage: 'yanacocha',
        horasPorTopo: 7.5, minInicio: 6 * 60, minFin: 17 * 60, refHorasPorTopo: 7.5,
        minFinMax: 18 * 60, // el turno debe terminar a las 17:00; como máximo a las 18:00 del MISMO día
        haPorTopo: 0.40, // a indicación del tomero: 0.33 a 0.5 ha se riegan en un día (7.5 h) → 0.40 ha por topo
        cicloContinuo: true, simultaneos: 2, simultaneosReferencia: 2, // los topos de cada predio salen de su área (haPorTopo, al ¼); 7.5 h por topo
        frecuenciaDias: 25, frecuenciaCortaDias: 25, frecuenciaLargaDias: 25, limiteCortoDias: 25, maxDias: 25,
        ordenMayorPrimero: true, // cada predio vuelve a regar a los 25 días exactos: turnos largos primero
        programarHastaProximaSemana: true, // solo hasta el domingo de la semana que entra en vigencia
        campanaMesIni: 7, campanaMesFin: 12, inicioPrimerLunes: true,
        modeloLicencia: true,
    },
};
let HUARO_PERFIL_KEY = 'HUARO';
// Comité cuyo anexo se está generando (Patacancha: cada comité de usuarios
// tiene sus propios G-1…G-4). Vacío = sin comité (Huaro / vista general).
let HUARO_COMITE_ACTIVO = '';
// Aplica datos institucionales leídos de un padrón (Yanacocha): operador → "Sector Hidráulico" de los anexos, sector hidráulico del Excel →
// "Subsector Hidráulico", organización → Comité. Solo cambia lo que el Excel trae.
function huaroSetDatosInstitucionales(d) {
    if (!d) return;
    if (d.operador) HUARO_JUNTA = d.operador;
    if (d.sector) { HUARO_SUBSECTOR = d.sector; HUARO_COMISION_NOMBRE = d.sector; }
    if (d.organizacion && HUARO_PERFILES[HUARO_PERFIL_KEY]) HUARO_PERFILES[HUARO_PERFIL_KEY].comiteNombre = d.organizacion;
}
function huaroSetComiteActivo(nombre) { HUARO_COMITE_ACTIVO = nombre ? String(nombre) : ''; }
function huaroComiteActivo() { return HUARO_COMITE_ACTIVO; }
// Texto del "Subsector hidráulico" de los anexos: el de la comisión + el comité si lo hay.
function huaroSubsectorTexto() {
    return HUARO_COMISION_NOMBRE; // el comité va en su propia línea ("Comité:") debajo del subsector
}
// Caudal de referencia de Huaro (l/s que recibe UN usuario a la vez): promedio del
// caudal otorgado a sus bocatomas (HUARO_MASA_AGUA). Con él y 1.5 h por topo
// (4.55 h/ha) se hace la regla de tres de las horas de riego en otras comisiones.
function huaroCaudalReferenciaHuaro() {
    const v = Object.keys(HUARO_MASA_AGUA).map(k => HUARO_MASA_AGUA[k].caudalLs).filter(x => x > 0);
    return v.length ? v.reduce((a, b) => a + b, 0) / v.length : 7.4;
}
function huaroPerfilActual() { return HUARO_PERFILES[HUARO_PERFIL_KEY] || HUARO_PERFILES.HUARO; }
function huaroAplicarPerfil(key) {
    const p = HUARO_PERFILES[key];
    if (!p) return false;
    HUARO_PERFIL_KEY = key;
    HUARO_JUNTA = p.junta; HUARO_SUBSECTOR = p.subsector; HUARO_COMISION_NOMBRE = p.comisionNombre;
    HUARO_FUENTE = p.fuente; HUARO_AAA = p.aaa; HUARO_ALA = p.ala;
    HUARO_H_POR_TOPO = p.horasPorTopo; HUARO_MIN_INICIO_DIA = p.minInicio; HUARO_MIN_FIN_DIA = p.minFin;
    return true;
}
const HUARO_DIAS_NOMBRE = ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo'];
const HUARO_DIAS_ABREV  = ['LUN', 'MAR', 'MIE', 'JUE', 'VIE', 'SAB', 'DOM'];

const HUARO_MAPA_TOPOS = {
    '1/2 T': 0.5, '1 T': 1, '1 1/2 T': 1.5, '2 T': 2, '2 1/2 T': 2.5,
    '3 T': 3, '3 1/2 T': 3.5, '4 T': 4, '4 1/2 T': 4.5,
    '5 T': 5, '5 1/2 T': 5.5, '6 T': 6, '6 1/2 T': 6.5, '7 T': 7,
};

// ── Masa de agua otorgada por bloque de riego / bocatoma ──
// De las Licencias de Uso de Agua Superficial de la Comisión de Regantes de
// Huaro ("MASA DE AGUA.docx" — una R.D. por bloque, Art. 2°/3°). Es el
// derecho de agua legalmente otorgado: caudal (l/s) y volumen anual (m³).
// Se muestra como referencia en la pantalla del PDA, junto al caudal que el
// sectorista asigna a cada bocatoma para la semana.
// Clave = nombre de la hoja del padrón normalizado (huaroNormNombre).
const HUARO_MASA_AGUA = {
    'PUCRUPAMPA':            { caudalLs: 2.90,  volumenAnualM3: 68907,  bloque: 'Pucrupampa' },
    'ACCOPATA':              { caudalLs: 5.88,  volumenAnualM3: 139704, bloque: 'Accopata' },
    'ACHUMACHINCALLAVEI':    { caudalLs: 6.38,  volumenAnualM3: 151707, bloque: 'Achuma Chincallave 1' },
    'TTIKAPATACARDUNCANCHA': { caudalLs: 6.30,  volumenAnualM3: 149596, bloque: 'Cardoncancha Tticapata' },
    'MANZANAYOC':            { caudalLs: 3.06,  volumenAnualM3: 72686,  bloque: 'Manzanayoc' },
    'AUJIRAY':               { caudalLs: 2.29,  volumenAnualM3: 54348,  bloque: 'Aujiray' },
    'PPUMPU':                { caudalLs: 9.55,  volumenAnualM3: 226950, bloque: 'Ppumpo' },
    'CUNYACQUENKO':          { caudalLs: 16.82, volumenAnualM3: 399551, bloque: 'Cunyac' },
    'LLACTAYARCA':           { caudalLs: 11.96, volumenAnualM3: 284187, bloque: 'Llactayarcca' },
    'BATAN':                 { caudalLs: 15.36, volumenAnualM3: 364987, bloque: 'Batán' },
    'CHINCALLAVEII':         { caudalLs: 1.76,  volumenAnualM3: 41900,  bloque: 'Chincallave 2' },
    'MAYOALCCA':             { caudalLs: 4.23,  volumenAnualM3: 100582, bloque: 'Mayuallcca' },
    'HUAYNACOMUN':           { caudalLs: 9.64,  volumenAnualM3: 229061, bloque: 'Huayna Común', caudalEstimado: true },
};

function huaroNormNombre(s) {
    return String(s == null ? '' : s).toUpperCase()
        .normalize('NFD').replace(/[̀-ͯ]/g, '')
        .replace(/[^A-Z0-9]+/g, '');
}
// Devuelve { caudalLs, volumenAnualM3, bloque, caudalEstimado? } o null.
function huaroMasaDeAgua(bocatoma) {
    if (HUARO_PERFIL_KEY === 'PATACANCHA') {
        const q = HUARO_CAUDAL_ESQUEMA_PATACANCHA[huaroNormNombre(bocatoma)];
        return q != null ? { caudalLs: q, volumenAnualM3: null, bloque: 'Esquema hidráulico', desdeEsquema: true } : null;
    }
    if (HUARO_PERFIL_KEY === 'TIAPARO') {
        const q = HUARO_LICENCIA_TIAPARO.aforoLs[huaroNormNombre(bocatoma)];
        return q != null ? { caudalLs: q, volumenAnualM3: null, bloque: 'Aforo ' + HUARO_LICENCIA_TIAPARO.aforoFecha, desdeAforo: true } : null;
    }
    return HUARO_MASA_AGUA[huaroNormNombre(bocatoma)] || null;
}
// Usuarios que riegan a la vez por defecto: 2 en todas (según los tomeros). Aquí se podrían
// fijar excepciones por bocatoma; con el caudal total fijo, subir los usuarios a la vez no
// acorta el recorrido (cada uno recibe menos caudal y tarda más).
const HUARO_SIMULTANEOS_PATACANCHA = {
    // Choquebamba Pumamarca (164 usuarios, 25 l/s): 3 a la vez + jornada ampliada → recorrido de ~15 días.
    'CHOQUEBAMBAPUMAMARCA': 3,
};
// Jornada diaria por bocatoma cuando NO es la general (06:00–16:00). Choquebamba Pumamarca riega (jornada de 20 h, de 02:00 a 22:00, para terminar antes de medianoche)
// de 04:00 a 23:59 (≈20 h): con 25 l/s no entran sus 164 usuarios en menos de ~16 días con 10 h
// diarias (hacen falta ~54 l/s); ampliando la jornada el recorrido baja a 15–16 días sin subir el caudal.
const HUARO_VENTANA_PATACANCHA = {
    'CHOQUEBAMBAPUMAMARCA': { ini: '02:00', fin: '22:00' },
};
// ── Caudal por bocatoma — PATACANCHA (Esquema Hidráulico "Sub Sector Hidráulico
// Quebrada Patacancha Yuracmayo", asignado por bocatoma por el sectorista) ──
// Es el caudal derivado (l/s) que se precarga en cada bocatoma; se puede editar
// en la pantalla. Clave = nombre de la bocatoma normalizado (huaroNormNombre).
const HUARO_CAUDAL_ESQUEMA_PATACANCHA = {
    'PUCARUMIYOCHUAYRACPUNCO': 90,
    'PUCARUMIYOCMASCABAMBA': 50,
    'MAYUMBAMBA': 15,
    'MURIS02': 15,
    'SEPILLO': 15,
    'MEDIALUNA': 15,
    'CHACCHAPATAJUANDELAYOC': 15,
    'MURIS01': 15,
    'CHOQUEBAMBAPUMAMARCA': 30, // el esquema indica 15 l/s; el sectorista asigna 30 l/s a esta bocatoma
    'MUSCAPUGIO': 15,
    'MUNAYPATA': 15,
    'CAPULIYOCMARGENIZQUIERDA': 30,
    'CCOLLCCARACCAYMARGENDERECHA': 30,
    'CHUSPICHACA': 30,
    'PONGORO': 30,
    'TRANCAPUNCO': 30,
    'UNCATRANCA': 30,
};

// ── TIAPARO — licencia de uso de agua (R.D. N° 310-2014-ANA/AAA XII.UV, 07/04/2014) ──
// areaHa = área del bloque de riego aprobada (40.35 ha, 56 usuarios); volumenAnualM3 = volumen de la licencia;
// mensualM3 = "Demanda M3" por mes (Ene…Dic) del Art. 3°. aforoLs = caudal disponible medido en cada fuente
// (aforo por flotador del 19/11/2026) — solo para avisar si el caudal programado lo supera.
const HUARO_LICENCIA_TIAPARO = {
    resolucion: 'R.D. N° 310-2014-ANA/AAA XII.UV', fecha: '07/04/2014',
    areaHa: 40.35, usuarios: 56, volumenAnualM3: 388088.40,
    mensualM3: [0, 0, 3382.64, 13986.19, 18577.96, 35857.56, 55349.26, 69371.27, 78480.82, 74591.26, 38491.45, 0],
    riegosPorMes: 2, // riego cada 15 días
    aforoLs: { 'RIORUNTUMAYO': 67.517, 'RIOHUAYTAMPO': 38.704 }, aforoFecha: '19/11/2026',
    mesesConAforo: [11], // meses en que se usa el caudal aforado en vez del volumen de la licencia (solo noviembre)
};
// ── YANACOCHA — licencia de uso de agua (R.D. N° 1243-2016-ANA/AAA XII.UV, 27/12/2016) ──
// Bloque Singunapampa: 111 predios, 92 usuarios, 29.0404 ha bajo riego; 181,474 m³/año. La licencia trae el CAUDAL de cada mes
// (l/s, continuo) y su volumen (m³): caudalMensualLs y mensualM3 (Ene…Dic; sin riego de enero a marzo). Con ese caudal se
// programa: caudal por usuario = caudal de la licencia del mes ÷ usuarios que riegan a la vez.
const HUARO_LICENCIA_YANACOCHA = {
    resolucion: 'R.D. N° 1243-2016-ANA/AAA XII.UV', fecha: '27/12/2016',
    areaHa: 29.0404, usuarios: 92, volumenAnualM3: 181474,
    caudalMensualLs: [0, 0, 0, 2.70, 6.95, 8.19, 10.35, 9.12, 7.82, 6.51, 7.82, 9.16],
    mensualM3: [0, 0, 0, 7003, 18604, 21227, 27726, 24423, 20259, 17445, 20259, 24529],
    riegosPorMes: 30 / 25, // riego cada 25 días
    aforoLs: {}, aforoFecha: '', mesesConAforo: [],
    simultaneos: { 'SINGUNAPAMPA': 2 },
};
// Licencia del perfil activo (null en Huaro y Patacancha, que no usan modelo de licencia).
function huaroLicenciaActual() {
    return HUARO_PERFIL_KEY === 'TIAPARO' ? HUARO_LICENCIA_TIAPARO : (HUARO_PERFIL_KEY === 'YANACOCHA' ? HUARO_LICENCIA_YANACOCHA : null);
}
// Usuarios que riegan a la vez por defecto en cada fuente (7 h por topo, jornada de 12 h):
//   · Runtumayo (94.25 topos): 5 → recorrido de 13 días, cada 15 (necesita hasta ~64 l/s ≤ aforo de 67.5).
//   · Huaytampo (57 topos): 3 → recorrido de 14 días con los turnos largos primero (con el orden del padrón eran 16).
const HUARO_SIMULTANEOS_TIAPARO = { 'RIORUNTUMAYO': 5, 'RIOHUAYTAMPO': 3 };
HUARO_LICENCIA_TIAPARO.simultaneos = HUARO_SIMULTANEOS_TIAPARO;
// Caudal (l/s) que recibe UN usuario en cada mes según la licencia: el volumen por hectárea del mes
// (demanda mensual ÷ 40.35 ha) repartido en los riegos del mes, sobre las horas de un topo:
//   q = (V_mes ÷ área_licencia) × ha_por_topo ÷ (riegos_por_mes × horas_por_topo × 3.6)
// Así cada hectárea recibe exactamente el volumen de la licencia sin cambiar el tiempo por topo.
// 'areaHa' = hectáreas entre las que se reparte el volumen: las del padrón actual (si pasan de las 40.35 ha de la
// licencia, el volumen de la licencia se reparte entre todas y NO se programa más de lo permitido).
// Con licencia de CAUDAL (Yanacocha): caudal del mes ÷ usuarios que riegan a la vez ('simultaneos').
function huaroCaudalLicenciaPorTurnoMensual(horasPorTopo, areaHa, simultaneos) {
    const L = huaroLicenciaActual() || HUARO_LICENCIA_TIAPARO;
    if (L.caudalMensualLs) {
        const n = Math.max(1, parseInt(simultaneos, 10) || 1);
        return L.caudalMensualLs.map(c => c / n);
    }
    const A = parseFloat(areaHa) > 0 ? parseFloat(areaHa) : L.areaHa;
    const h = parseFloat(horasPorTopo) > 0 ? parseFloat(horasPorTopo) : 7;
    return L.mensualM3.map(v => (v / A) * HUARO_HA_POR_TOPO / (L.riegosPorMes * h * 3.6));
}

// ── Canal de conducción / derivación por bocatoma ──
// Nombres tal cual el inventario GIS de la comisión (COMISIÓN DE REGANTES
// HUARO.kmz — capas <LineString>). Es el canal que conduce el agua desde la
// captación en la Quebrada Huaro hasta el bloque de riego. Clave = nombre de
// la hoja del padrón normalizado (huaroNormNombre).
const HUARO_CANAL_BOCATOMA = {
    'PUCRUPAMPA':            'CANAL PUCRUPAMPA',
    'ACCOPATA':              'CANAL DE CONDUCCIÓN ACCOPATA',
    'ACHUMACHINCALLAVEI':    'CANAL DE CONDUCCIÓN ACHUMA',
    'TTIKAPATACARDUNCANCHA': 'CANAL DE CONDUCCIÓN CARDONCANCHA TTICAPATA',
    'MANZANAYOC':            'CANAL DE CONDUCCIÓN MANZANAYOC',
    'AUJIRAY':               'CANAL DE CONDUCCIÓN AUJIRAY 1 Y 3',
    'PPUMPU':                'CANAL DE CONDUCCIÓN DE PPUMPO',
    'CUNYACQUENKO':          'CANAL DERIVADOR CUNYAC',
    'LLACTAYARCA':           'CANAL DE LLACTAYARCCA',
    'BATAN':                 'CANAL DE CONDUCCIÓN BATAN',
    'CHINCALLAVEII':         'CANAL DE CONDUCCIÓN CHINCALLAVE 2',
    'MAYOALCCA':             'CANAL DE CONDUCCIÓN MAYUALLCCA',
    'HUAYNACOMUN':           'CANAL DE CONDUCCIÓN HUAYNA COMUN',
};
function huaroCanalBocatoma(bocatoma) {
    return HUARO_CANAL_BOCATOMA[huaroNormNombre(bocatoma)] || String(bocatoma || '');
}

// ── Días y horas de riego por bocatoma ──
// 7 entradas (0 = lunes … 6 = domingo): { activo, inicioMin, finMin }.
function huaroDiasRiegoDefault() {
    return HUARO_DIAS_NOMBRE.map(() => ({ activo: true, inicioMin: HUARO_MIN_INICIO_DIA, finMin: HUARO_MIN_FIN_DIA }));
}
// Normaliza lo que venga (array parcial, o los antiguos inicioDiaOffset/
// inicioHoraMin) a 7 entradas válidas y coherentes.
function huaroNormalizarDiasRiego(diasRiego, inicioDiaOffsetLegacy, inicioHoraMinLegacy) {
    const out = huaroDiasRiegoDefault();
    if (Array.isArray(diasRiego) && diasRiego.length) {
        for (let i = 0; i < 7; i++) {
            const d = diasRiego[i] || {};
            let ini = parseInt(d.inicioMin, 10);
            let fin = parseInt(d.finMin, 10);
            if (!Number.isFinite(ini)) ini = HUARO_MIN_INICIO_DIA;
            if (!Number.isFinite(fin)) fin = HUARO_MIN_FIN_DIA;
            ini = Math.max(0, Math.min(ini, 24 * 60 - 15));
            fin = Math.max(ini + 15, Math.min(fin, 24 * 60));
            out[i] = { activo: !!d.activo, inicioMin: ini, finMin: fin };
        }
        return out;
    }
    // Compatibilidad: si vienen los parámetros viejos, arma "desde ese día/hora
    // hasta el domingo, ventana 04:00–20:00".
    let off = parseInt(inicioDiaOffsetLegacy, 10);
    if (Number.isFinite(off) && off >= 0 && off <= 6) {
        let h = parseInt(inicioHoraMinLegacy, 10);
        if (!Number.isFinite(h) || h < HUARO_MIN_INICIO_DIA || h >= HUARO_MIN_FIN_DIA) h = HUARO_MIN_INICIO_DIA;
        for (let i = 0; i < 7; i++) {
            out[i].activo = i >= off;
            out[i].inicioMin = (i === off) ? h : HUARO_MIN_INICIO_DIA;
        }
    }
    return out;
}
// Texto compacto de un horario para mostrar en la tabla del PDA. Si se pasa el
// lunes de la semana, cada día lleva su fecha del mes (LUN 7, MAR 8, …).
function huaroResumenDiasRiego(diasRiego, semanaInicioISO) {
    const dr = huaroNormalizarDiasRiego(diasRiego);
    const activos = dr.map((d, i) => ({ d, i })).filter(x => x.d.activo);
    if (!activos.length) return 'sin días';
    const totalH = activos.reduce((s, x) => s + (x.d.finMin - x.d.inicioMin) / 60, 0);
    const mismaVentana = activos.every(x =>
        x.d.inicioMin === activos[0].d.inicioMin && x.d.finMin === activos[0].d.finMin);
    const etq = x => semanaInicioISO
        ? `${HUARO_DIAS_ABREV[x.i]} ${_huaroDiaDelMes(semanaInicioISO, x.i)}`
        : HUARO_DIAS_ABREV[x.i];
    const dias = activos.map(etq).join(' · ');
    if (mismaVentana) {
        return `${dias} · ${_huaroHHMM(activos[0].d.inicioMin)}–${_huaroHHMM(activos[0].d.finMin)} (${totalH.toFixed(0)} h)`;
    }
    return activos.map(x => `${etq(x)} ${_huaroHHMM(x.d.inicioMin)}–${_huaroHHMM(x.d.finMin)}`).join(' · ');
}

// ── Helpers puros ──
function _huaroEsc(v) {
    return (v == null ? '' : String(v))
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}
function _huaroHHMM(min) {
    const m = Math.round(min);
    const hh = String(Math.floor(m / 60)).padStart(2, '0');
    const mm = String(m % 60).padStart(2, '0');
    return `${hh}:${mm}`;
}
function _huaroHorasTexto(h) {
    // 2.25 -> "2:15"
    const total = Math.round(h * 60);
    const hh = Math.floor(total / 60);
    const mm = String(total % 60).padStart(2, '0');
    return `${hh}:${mm}`;
}
function _huaroFechaISO(d) {
    const dt = (d instanceof Date) ? d : new Date(d + 'T00:00:00');
    return dt.getFullYear() + '-' + String(dt.getMonth() + 1).padStart(2, '0') + '-' + String(dt.getDate()).padStart(2, '0');
}
function _huaroFechaCorta(iso) {
    if (!iso) return '';
    const p = String(iso).slice(0, 10).split('-');
    return p.length === 3 ? `${p[2]}/${p[1]}/${p[0]}` : String(iso);
}
function _huaroSumarDias(iso, n) {
    const dt = new Date(iso + 'T00:00:00');
    dt.setDate(dt.getDate() + n);
    return _huaroFechaISO(dt);
}
// Lunes de la semana que contiene `iso` (o hoy si no se pasa nada)
function huaroLunesDeLaSemana(iso) {
    const dt = iso ? new Date(iso + 'T00:00:00') : new Date();
    const dow = (dt.getDay() + 6) % 7; // 0 = lunes
    dt.setDate(dt.getDate() - dow);
    return _huaroFechaISO(dt);
}
function _huaroFechaLargaEs(d) {
    const dt = (d instanceof Date) ? d : new Date(d);
    if (isNaN(dt.getTime())) return '';
    const meses = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio',
        'agosto', 'setiembre', 'octubre', 'noviembre', 'diciembre'];
    return `${dt.getDate()} de ${meses[dt.getMonth()]} de ${dt.getFullYear()}`;
}
function _huaroNum(v, dec) {
    const n = parseFloat(v);
    return (isFinite(n) ? n : 0).toFixed(dec == null ? 2 : dec);
}

// ── Parser de TOPOS ──
function huaroParsearTopos(textoTopos, areaHa) {
    const t = (textoTopos == null ? '' : String(textoTopos))
        .replace(/\s+/g, ' ').trim().toUpperCase();
    if (t && HUARO_MAPA_TOPOS[t] != null) return HUARO_MAPA_TOPOS[t];
    // "1 1/2" sin "T", "1.5", "1,5", etc.
    if (t) {
        const frac = t.match(/^(\d+)\s+(\d)\/(\d)/);
        if (frac) return Number(frac[1]) + Number(frac[2]) / Number(frac[3]);
        const half = t.match(/^(\d)\/(\d)/);
        if (half) return Number(half[1]) / Number(half[2]);
        const dec = parseFloat(t.replace(',', '.'));
        if (isFinite(dec) && dec > 0) return dec;
    }
    const a = parseFloat(areaHa) || 0;
    return Math.max(0.5, Math.round((a / HUARO_HA_POR_TOPO) * 2) / 2);
}

// ── Parser de una hoja del padrón Huaro ──
// filas2D: matriz (SheetJS sheet_to_json {header:1}); sheetName: nombre de la hoja.
// Nota: SheetJS descarta la columna A cuando está vacía en todo el rango, así
// que la columna del "N°" no está en un índice fijo — se detecta y el resto
// se toma como desplazamiento relativo (nombre = N°+1, apellidos = N°+2,
// nombres = N°+3, área = N°+4, topos = N°+5, bocatoma = N°+6).
function _huaroNormHdr(v) {
    return String(v == null ? '' : v).toUpperCase()
        .normalize('NFD').replace(/[̀-ͯ]/g, '')
        .replace(/[^A-Z0-9]+/g, ' ').trim();
}
function huaroParsearPadronHoja(filas2D, sheetName) {
    const filas = Array.isArray(filas2D) ? filas2D : [];
    let hdr = -1, colNum = -1;
    for (let i = 0; i < Math.min(filas.length, 8) && hdr < 0; i++) {
        const fila = filas[i] || [];
        for (let c = 0; c < fila.length; c++) {
            const n = _huaroNormHdr(fila[c]);
            if (n === 'N' || n === 'N °' || n === 'N°' || n === 'NRO' || n === 'ITEM') { hdr = i; colNum = c; break; }
        }
    }
    if (hdr < 0) { hdr = 1; colNum = 0; } // fallback (SheetJS: N° en col 0, fila 2)

    // Ajuste fino de columnas por encabezado, si se reconocen
    const hSrc = filas[hdr] || [];
    const hRow = [];
    for (let c = 0; c < hSrc.length; c++) hRow[c] = _huaroNormHdr(hSrc[c]);
    const buscar = (...alts) => {
        for (let c = colNum; c < hRow.length; c++) {
            const h = hRow[c] || '';
            if (alts.some(a => h === a || h.indexOf(a) === 0)) return c;
        }
        return -1;
    };
    const cNombre = colNum + 1;
    const cApellidos = colNum + 2;
    const cNombres = colNum + 3;
    let cArea = buscar('AREA'); if (cArea < 0) cArea = colNum + 4;
    let cTopos = buscar('TOPOS', 'TOPO'); if (cTopos < 0) cTopos = colNum + 5;
    let cBoc = buscar('BOCATOMA', 'TOMA', 'CAPTACION'); if (cBoc < 0) cBoc = colNum + 6;

    const usuarios = [];
    let bocatomaDetectada = '';
    for (let i = hdr + 1; i < filas.length; i++) {
        const fila = filas[i] || [];
        const nOrden = Number(fila[colNum]);
        if (!isFinite(nOrden)) continue;

        const apellidos = String(fila[cApellidos] == null ? '' : fila[cApellidos]).replace(/\s+/g, ' ').trim();
        const nombres = String(fila[cNombres] == null ? '' : fila[cNombres]).replace(/\s+/g, ' ').trim();
        const nombreCol = String(fila[cNombre] == null ? '' : fila[cNombre]).replace(/\s+/g, ' ').trim();
        const nombre = nombreCol || (apellidos + ' ' + nombres).replace(/\s+/g, ' ').trim();
        if (!nombre) continue;

        const areaHa = parseFloat(fila[cArea]) || 0;
        const toposTexto = String(fila[cTopos] == null ? '' : fila[cTopos]).replace(/\s+/g, ' ').trim();
        const topos = huaroParsearTopos(toposTexto, areaHa);
        const boc = String(fila[cBoc] == null ? '' : fila[cBoc]).replace(/\s+/g, ' ').trim();
        if (boc && !bocatomaDetectada) bocatomaDetectada = boc;

        usuarios.push({ nOrden, nombre, apellidos, nombres, areaHa, topos, toposTexto });
    }

    const bocatoma = (bocatomaDetectada || String(sheetName || '').replace(/_+$/, '').replace(/\s+/g, ' ').trim() || 'SIN NOMBRE');
    return { bocatoma, usuarios };
}

// ── Topos a partir del ÁREA (padrones sin columna de topos, ej. Patacancha) ──
// 1 topo = 0.33 ha. Se redondea al ¼ de topo más cercano (mínimo ¼): en el
// padrón de Patacancha abundan 0.17 ha (½ topo), 0.33 (1), 0.085 (¼) y
// 1.666 (5 topos); las áreas medidas exactas (0.4199 ha) quedan al ¼ más
// cercano (1¼ topo). Un área ≤ 0 se trata como el mínimo (¼ topo).
function huaroToposDesdeArea(areaHa, haPorTopo) {
    const a = parseFloat(areaHa) || 0;
    const hpt = (parseFloat(haPorTopo) > 0) ? parseFloat(haPorTopo) : HUARO_HA_POR_TOPO; // por perfil (Yanacocha 0.40) o 0.33
    return Math.max(0.25, Math.round((a / hpt) * 4) / 4);
}

// ── Parser del padrón de YANACOCHA (Formato A-2: relación de personas en proceso de formalización) ──
// Una hoja con encabezados en una fila ("USUARIO", "Area bajo riego (ha)", "Canal de Derivación", "Fuente de Agua"…). Cada FILA es un
// PREDIO y recibe su propio turno (un propietario con varios predios aparece varias veces). La bocatoma es el canal de derivación
// (Singunapampa). Todo en MAYÚSCULAS. Devuelve [{ bocatoma, comite, usuarios:[{nOrden,nombre,apellidos,nombres,areaHa,topos,toposTexto,dni}] }].
function huaroParsearPadronYanacocha(filas2D) {
    const filas = Array.isArray(filas2D) ? filas2D : [];
    const limpiar = (v) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim();
    const norm = (v) => limpiar(v).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase();
    const numero = (v) => { if (typeof v === 'number') return v; const t = limpiar(v).replace(',', '.'); return /^\d+(\.\d+)?$/.test(t) ? parseFloat(t) : NaN; };
    // fila de encabezados: la que tiene "USUARIO" y "AREA BAJO RIEGO"
    let h = -1;
    for (let i = 0; i < Math.min(filas.length, 40) && h < 0; i++) {
        const t = (filas[i] || []).map(norm);
        if (t.indexOf('USUARIO') >= 0 && t.some(x => x.indexOf('AREA BAJO RIEGO') === 0)) h = i;
    }
    if (h < 0) return [];
    const enc = filas[h].map(norm);
    const col = (pred) => enc.findIndex(pred);
    const cUsu = col(x => x === 'USUARIO'), cArea = col(x => x.indexOf('AREA BAJO RIEGO') === 0), cDoc = col(x => x === 'NO DOCUMENTO' || x === 'N DOCUMENTO' || x.indexOf('DOCUMENTO') >= 0 && x.indexOf('ID') < 0 && x !== 'DNI / RUC');
    const cCanal = col(x => x.indexOf('CANAL DE DERIVACION') === 0), cFuente = col(x => x.indexOf('FUENTE DE AGUA') === 0);
    // Datos institucionales del encabezado del Excel: "Nombre del Operador…", "Nombre del Sector Hidráulico:", "Nombre de la Organización
    // de Usuarios de Agua:" y "Derecho de uso de agua otorgado:" (rótulo en la columna A, valor en la primera celda con texto a su derecha).
    const inst = {};
    for (let i = 0; i < h; i++) {
        const f = filas[i] || [];
        const rot = norm(f[0]);
        const val = limpiar(f.slice(1).find(x => limpiar(x) !== '') || '').toUpperCase();
        if (!rot || !val) continue;
        if (rot.indexOf('OPERADOR') >= 0) inst.operador = val;
        else if (rot.indexOf('SECTOR HIDRAULICO') >= 0) inst.sector = val;
        else if (rot.indexOf('ORGANIZACION') >= 0) inst.organizacion = val;
        else if (rot.indexOf('DERECHO DE USO') >= 0) inst.derecho = val;
    }
    const comite = inst.organizacion || HUARO_PERFILES.YANACOCHA.comiteNombre;
    const topoFijo = HUARO_PERFILES.YANACOCHA.topoFijo; // (no definido: los topos salen del área)
    const porCanal = new Map();
    for (let i = h + 1; i < filas.length; i++) {
        const f = filas[i] || [];
        const nombre = limpiar(f[cUsu]), area = numero(f[cArea]);
        if (!nombre || !isFinite(area) || area <= 0) continue; // fila de total o vacía
        const canal = norm(f[cCanal] || f[cFuente] || 'BOCATOMA') || 'BOCATOMA';
        if (!porCanal.has(canal)) porCanal.set(canal, []);
        const lista = porCanal.get(canal);
        lista.push({ nOrden: lista.length + 1, nombre: nombre.toUpperCase(), apellidos: nombre.toUpperCase(), nombres: '',
            areaHa: Math.round(area * 10000) / 10000, topos: topoFijo || huaroToposDesdeArea(area, HUARO_PERFILES.YANACOCHA.haPorTopo), toposTexto: '', dni: limpiar(f[cDoc]) });
    }
    const out = [];
    porCanal.forEach((usuarios, boc) => out.push({ bocatoma: boc, comite, usuarios }));
    out.institucional = inst;
    return out;
}

// ── Parser del padrón de TIAPARO ──
// Una sola hoja: N° | PROPIETARIO | NOMBRE PREDIO | ÁREA (ha) | FUENTE DE AGUA (Runtumayo / Huaytampo).
// Cada FUENTE es una bocatoma (riegan en paralelo). Un propietario con varios predios en la MISMA fuente es
// UN usuario (suma sus áreas); si tiene predios en las dos fuentes, queda como usuario en cada una según
// dónde esté su predio. El nombre del predio no se usa. Todo en MAYÚSCULAS.
// Devuelve [{ bocatoma, comite, usuarios:[{nOrden,nombre,apellidos,nombres,areaHa,topos,toposTexto,predios}] }].
function huaroParsearPadronTiaparo(filas2D) {
    const filas = Array.isArray(filas2D) ? filas2D : [];
    const limpiar = (v) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim();
    const clave = (v) => limpiar(v).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/[^A-Z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
    const numero = (v) => { if (typeof v === 'number') return v; const t = limpiar(v).replace(',', '.'); return /^\d+(\.\d+)?$/.test(t) ? parseFloat(t) : NaN; };
    const comite = HUARO_PERFILES.TIAPARO.comiteNombre;
    const porFuente = new Map(); // 'RIO RUNTUMAYO' → Map(claveNombre → usuario)
    filas.forEach(fila => {
        if (!fila) return;
        const c = Array.from(fila);
        // columnas: [n, propietario, predio, área, fuente] (SheetJS puede traer una columna vacía a la izquierda)
        const i0 = c.findIndex(x => typeof x === 'number' && Number.isFinite(x));
        if (i0 < 0) return;
        const nombre = limpiar(c[i0 + 1]), area = numero(c[i0 + 3]), fuente = clave(c[i0 + 4]);
        if (!nombre || !isFinite(area) || area <= 0 || !fuente) return;
        const boc = 'RIO ' + fuente;
        if (!porFuente.has(boc)) porFuente.set(boc, new Map());
        const m = porFuente.get(boc), k = clave(nombre);
        if (m.has(k)) { const u = m.get(k); u.areaHa += area; u.predios++; }
        else m.set(k, { nombre: nombre.toUpperCase(), apellidos: nombre.toUpperCase(), nombres: '', areaHa: area, toposTexto: '', predios: 1 });
    });
    const out = [];
    porFuente.forEach((m, boc) => {
        const usuarios = Array.from(m.values()).map((u, i) => {
            u.areaHa = Math.round(u.areaHa * 10000) / 10000; u.nOrden = i + 1; u.topos = huaroToposDesdeArea(u.areaHa); return u;
        });
        out.push({ bocatoma: boc, comite, usuarios });
    });
    return out;
}

// ── Parser de una hoja del padrón de PATACANCHA ──
// Cada hoja es un comité de usuarios y puede traer VARIAS bocatomas, una tras
// otra, cada una anunciada por una fila "BOCATOMA <nombre>" (o "BOCATOMA - <nombre>"
// bajo un título "BLOQUE DE RIEGO …"). Columnas: A = nombre del usuario, B = área
// (ha; a veces como texto "0.3300"). Se ignoran títulos, encabezados
// ("NOMBRES Y APELLIDOS | AREA (HA)") y filas sin área. SheetJS no repite el valor
// de las celdas combinadas (ExcelJS sí) — se acepta cualquiera de los dos.
// Devuelve [{ bocatoma, comite, usuarios:[{nOrden,nombre,apellidos,nombres,areaHa,topos,toposTexto}] }].
function huaroParsearPadronPatacancha(filas2D, sheetName) {
    const filas = Array.isArray(filas2D) ? filas2D : [];
    // La columna del nombre puede no ser la 0 si SheetJS descartó columnas vacías
    // a la izquierda: se toma la primera columna con texto en la fila.
    const bocatomas = [];
    let actual = null;
    let comite = '';
    const limpiar = (v) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim();
    const numero = (v) => {
        if (typeof v === 'number') return v;
        const t = limpiar(v).replace(',', '.');
        return /^\d+(\.\d+)?$/.test(t) ? parseFloat(t) : NaN;
    };
    for (let i = 0; i < filas.length; i++) {
        const fila = filas[i] || [];
        const celdas = [];
        for (let c = 0; c < fila.length; c++) if (limpiar(fila[c]) !== '') celdas.push({ c, v: fila[c] });
        if (!celdas.length) continue;
        const texto = limpiar(celdas[0].v);
        const area = celdas.length > 1 ? numero(celdas[1].v) : NaN;
        const norm = _huaroNormHdr(texto);
        // Separador de bocatoma
        const mBoc = texto.match(/^BOCATOMA\b\s*[-–:]?\s*(.*)$/i);
        if (mBoc && !isFinite(area)) {
            const nombre = limpiar(mBoc[1]).toUpperCase() || ('BOCATOMA ' + (bocatomas.length + 1));
            actual = { bocatoma: nombre, comite: (comite || limpiar(sheetName)).toUpperCase(), usuarios: [] };
            bocatomas.push(actual);
            continue;
        }
        if (!isFinite(area)) {
            // Primer título de la hoja = nombre del comité
            if (!comite && !actual && /COMIT/i.test(norm)) comite = texto;
            continue; // títulos, "BLOQUE DE RIEGO …", encabezados
        }
        if (!actual) continue; // área suelta antes de cualquier bocatoma
        if (/^(NOMBRES|APELLIDOS)\b/.test(norm) || !texto) continue;
        const n = actual.usuarios.length + 1;
        actual.usuarios.push({
            nOrden: n, nombre: texto, apellidos: texto, nombres: '',
            areaHa: area, topos: huaroToposDesdeArea(area), toposTexto: '',
        });
    }
    bocatomas.forEach(b => { if (!b.comite) b.comite = limpiar(sheetName); b.comite = b.comite.toUpperCase(); });
    return bocatomas.filter(b => b.usuarios.length);
}

// ══ Cronograma de CAMPAÑA con ciclos continuos (Patacancha) ══
// Genera el rol de riego de una bocatoma desde el inicio de la campaña hasta
// una fecha, respetando la regla de los tomeros:
//   · 'simultaneos' usuarios riegan A LA VEZ en la bocatoma (carriles); cada
//     usuario toma el carril que primero se libera, en el orden del padrón.
//   · turno = topos × horasPorTopo, dentro de la ventana diaria [ini, fin]
//     (06:00–16:00). Un turno que cabe en un día NO se parte (si no entra en
//     lo que resta del día, pasa al día siguiente); uno más largo que la
//     ventana continúa los días siguientes desde la hora de inicio.
//   · cada usuario vuelve a regar cada 'frecuenciaDias' (8); si recorrer a todo
//     el padrón toma más días que eso, el ciclo real es esa duración (se avisa
//     con excedeFrecuencia). Todos se tratan con la misma frecuencia (no hay
//     dato de cultivo).
//   · el caudal de la bocatoma se reparte entre los que riegan a la vez
//     (caudal por turno = caudal / simultáneos), así el volumen total es
//     caudal × horas de operación.
// Devuelve { semanas: { 'YYYY-MM-DD'(lunes): {programados, pendientes, agregado} },
//            periodoDias, pasadaDias, excedeFrecuencia, nTurnosPasada, horasPasada }.
function huaroCronogramaCampana(opts) {
    const excluidos = new Set(opts.excluidos || []);
    const usuarios = (opts.usuarios || []).filter(u => !excluidos.has(huaroClaveUsuario(u)))
        .slice().sort((a, b) => a.nOrden - b.nOrden);
    // Turnos más largos primero (Tiaparo): un turno de 150+ horas que empieza tarde alargaría todo el recorrido más allá
    // de los 15 días en que cada usuario debe volver a regar. Con este orden el recorrido es el más corto posible.
    if (opts.mayorPrimero) usuarios.sort((a, b) => ((b.topos || 0) - (a.topos || 0)) || (a.nOrden - b.nOrden));
    const caudalLs = parseFloat(opts.caudalLs) || 0;
    const desdeISO = opts.desdeISO;
    const hastaISO = opts.hastaISO;
    // Regla de los tomeros: si recorrer a TODOS los usuarios dura hasta 'limiteCortoDias' (7)
    // días, se espera hasta completar 'frecCorta' (8) días para volver a regar; si dura más,
    // se espera 'frecLarga' (15) días (o lo que dure el recorrido, si es mayor). 'maxDias'
    // (16) es lo máximo aceptable para el recorrido completo.
    const frecCorta = Math.max(1, parseInt(opts.frecuenciaCortaDias != null ? opts.frecuenciaCortaDias : opts.frecuenciaDias, 10) || 8);
    const frecLarga = Math.max(frecCorta, parseInt(opts.frecuenciaLargaDias, 10) || 15);
    const limiteCorto = Math.max(1, parseInt(opts.limiteCortoDias, 10) || 7);
    const maxDias = Math.max(limiteCorto, parseInt(opts.maxDias, 10) || 16);
    const lanes = Math.max(1, parseInt(opts.simultaneos, 10) || 2);
    const ini = (opts.ventanaIniMin != null) ? opts.ventanaIniMin : HUARO_MIN_INICIO_DIA;
    const fin = (opts.ventanaFinMin != null) ? opts.ventanaFinMin : HUARO_MIN_FIN_DIA;
    const hxt = (opts.horasPorTopo != null) ? opts.horasPorTopo : HUARO_H_POR_TOPO;
    const win = fin - ini;
    // Límite máximo del mismo día (Yanacocha: el turno debe terminar a las 17:00, como máximo a las 18:00). Si no hay, es igual a 'fin'.
    const finMax = Math.max(fin, parseInt(opts.ventanaFinMaxMin, 10) || 0);
    // Caudal por turno MES A MES (Tiaparo: sale del volumen de la licencia). null = caudal fijo.
    const qMes = (iso) => Array.isArray(opts.caudalPorTurnoMensualLs)
        ? (parseFloat(opts.caudalPorTurnoMensualLs[parseInt(String(iso).slice(5, 7), 10) - 1]) || 0) : null;

    // ── 1) Plantilla de UNA pasada (días relativos al inicio de la pasada) ──
    const plantillaPara = (nLanes) => {
        const cursores = Array.from({ length: nLanes }, () => ({ dia: 0, min: ini }));
        const out = [];
        usuarios.forEach(u => {
            let L = 0;
            for (let i = 1; i < nLanes; i++) {
                if (cursores[i].dia * 1440 + cursores[i].min < cursores[L].dia * 1440 + cursores[L].min) L = i;
            }
            const c = cursores[L];
            const total = Math.round(u.topos * hxt * 60);
            let dia = c.dia, min = c.min;
            // Un turno que cabe en un día completo no se parte entre dos días (puede terminar hasta el límite máximo del día).
            if (total <= finMax - ini && total > finMax - min) { dia++; min = ini; }
            const dia0 = dia, min0 = min;
            let resto = total;
            while (resto > finMax - min) { resto -= (fin - min); dia++; min = ini; }
            min += resto;
            out.push({ u, lane: L, dia0, inicioMin: min0, diaFin: dia, finMin: min });
            if (min >= fin) { c.dia = dia + 1; c.min = ini; } else { c.dia = dia; c.min = min; }
        });
        return out;
    };
    const diasDePlantilla = (pl) => pl.reduce((mx, t) => Math.max(mx, t.diaFin + 1), 0);
    const plantilla = plantillaPara(lanes);
    const pasadaDias = diasDePlantilla(plantilla);
    // Usuarios simultáneos que harían falta para que el recorrido completo no pase de
    // 'maxDias' (con el mismo reparto real de turnos, no solo horas ÷ capacidad).
    let simultaneosNecesarios = lanes;
    if (pasadaDias > maxDias) {
        simultaneosNecesarios = null;
        for (let n = lanes + 1; n <= Math.max(usuarios.length, lanes + 1); n++) {
            if (diasDePlantilla(plantillaPara(n)) <= maxDias) { simultaneosNecesarios = n; break; }
        }
    }
    const periodoDias = pasadaDias <= limiteCorto ? frecCorta : Math.max(frecLarga, pasadaDias);
    const frecuencia = periodoDias; // (compatibilidad con usos internos)
    const horasPasada = plantilla.reduce((s, t) => s + t.u.topos * hxt, 0);

    // ── 2) Repetir la pasada cada 'periodoDias' hasta la fecha ──
    const diasTotales = Math.floor((new Date(hastaISO + 'T00:00:00') - new Date(desdeISO + 'T00:00:00')) / 864e5);
    const turnos = [];
    for (let k = 0; plantilla.length && k * periodoDias <= diasTotales; k++) {
        plantilla.forEach(t => {
            const absIni = k * periodoDias + t.dia0;
            if (absIni > diasTotales) return;
            const fechaISO = _huaroSumarDias(desdeISO, absIni);
            // Solo los meses pedidos (opts.mesesIncluidos, 1-12); el ciclo sigue contando desde 'desdeISO'.
            if (Array.isArray(opts.mesesIncluidos) && opts.mesesIncluidos.length &&
                opts.mesesIncluidos.indexOf(parseInt(fechaISO.slice(5, 7), 10)) < 0) return;
            const fechaTerminoISO = _huaroSumarDias(desdeISO, k * periodoDias + t.diaFin);
            const tiempoH = t.u.topos * hxt;
            const qm = qMes(fechaISO);
            const caudalTurno = (qm != null) ? qm : ((opts.caudalPorTurnoLs != null) ? (parseFloat(opts.caudalPorTurnoLs) || 0) : caudalLs / lanes);
            turnos.push({
                nOrden: t.u.nOrden, nombre: t.u.nombre, apellidos: t.u.apellidos, nombres: t.u.nombres,
                areaHa: t.u.areaHa, topos: t.u.topos, toposTexto: t.u.toposTexto,
                fechaISO, fechaTerminoISO,
                inicioMin: t.inicioMin, terminoMin: t.finMin,
                inicioTexto: _huaroHHMM(t.inicioMin), terminoTexto: _huaroHHMM(t.finMin),
                tiempoH, caudalLs: caudalTurno, volumenM3: caudalTurno * tiempoH * 3.6,
                carril: t.lane + 1, ciclo: k + 1,
            });
        });
    }

    // ── 2b) Cada semana es una unidad cerrada: un turno que cruza del domingo al lunes se PARTE en dos tramos ──
    // (el de esta semana termina el domingo al cierre de la jornada; el de la siguiente sigue el lunes desde su apertura).
    // Así el período, las horas, el caudal por día y el volumen de cada semana son SOLO de esa semana, y el G-3 / G-4
    // muestran cada tramo con su propio número de orden. Los dos tramos llevan el mismo usuario (y se marca la continuación).
    const diasEntre = (a, b) => Math.round((new Date(b + 'T00:00:00') - new Date(a + 'T00:00:00')) / 864e5);
    const turnosSeg = [];
    turnos.forEach(t => {
        const lunIni = huaroLunesDeLaSemana(t.fechaISO), lunFin = huaroLunesDeLaSemana(t.fechaTerminoISO);
        if (lunIni === lunFin) { turnosSeg.push(t); return; }
        for (let lun = lunIni, primera = true; lun <= lunFin; lun = _huaroSumarDias(lun, 7), primera = false) {
            const ultima = (lun === lunFin);
            const fIni = primera ? t.fechaISO : lun, fFin = ultima ? t.fechaTerminoISO : _huaroSumarDias(lun, 6);
            const iniMin = primera ? t.inicioMin : ini, finMin = ultima ? t.terminoMin : fin;
            const nD = diasEntre(fIni, fFin);
            let minutos = 0, vol = 0;
            for (let d = 0; d <= nD; d++) {
                const iso = _huaroSumarDias(fIni, d);
                const m = Math.max(0, (d === nD ? finMin : fin) - (d === 0 ? iniMin : ini));
                const qd = qMes(iso);
                minutos += m; vol += ((qd != null) ? qd : t.caudalLs) * (m / 60) * 3.6;
            }
            const q0 = qMes(fIni);
            turnosSeg.push(Object.assign({}, t, {
                fechaISO: fIni, fechaTerminoISO: fFin, inicioMin: iniMin, terminoMin: finMin,
                inicioTexto: _huaroHHMM(iniMin), terminoTexto: _huaroHHMM(finMin),
                tiempoH: minutos / 60, volumenM3: vol, caudalLs: (q0 != null) ? q0 : t.caudalLs,
                continuaDeSemanaAnterior: !primera, continuaSemanaSiguiente: !ultima,
            }));
        }
    });

    // ── 3) Agrupar por semana (lunes–domingo) ──
    const porSemana = {};
    turnosSeg.forEach(t => {
        const lunes = huaroLunesDeLaSemana(t.fechaISO);
        (porSemana[lunes] = porSemana[lunes] || []).push(t);
    });
    const semanas = {};
    Object.keys(porSemana).sort().forEach(lunes => {
        const prog = porSemana[lunes].sort((a, b) =>
            a.fechaISO.localeCompare(b.fechaISO) || (a.inicioMin - b.inicioMin) || (a.carril - b.carril));
        const dow = (iso) => Math.round((new Date(iso + 'T00:00:00') - new Date(lunes + 'T00:00:00')) / 864e5); // 0..6 (puede pasar de 6 si termina la semana siguiente)
        prog.forEach((p, i) => { p.ordenSuministro = i + 1; p.dia = dow(p.fechaISO) + 1; p.nombreDia = HUARO_DIAS_NOMBRE[p.dia - 1]; });

        // Intervalos de funcionamiento por día (para horas de operación y días usados). Cuentan TAMBIÉN los turnos
        // que empezaron en una semana anterior y siguen corriendo en esta (un turno largo, p. ej. 159 h = 13 días de
        // 12 h, ocupa varios días de varias semanas): si no, esos días salían con caudal 0 aunque el agua estaba corriendo.
        const domSemISO = _huaroSumarDias(lunes, 6);
        const turnosDeLaSemana = prog; // cada tramo ya cae dentro de esta semana
        const intervalos = {}; // fechaISO → [[a,b], …]
        turnosDeLaSemana.forEach(p => {
            const nDias = Math.round((new Date(p.fechaTerminoISO + 'T00:00:00') - new Date(p.fechaISO + 'T00:00:00')) / 864e5);
            for (let d = 0; d <= nDias; d++) {
                const iso = _huaroSumarDias(p.fechaISO, d);
                const a = d === 0 ? p.inicioMin : ini;
                const b = d === nDias ? p.terminoMin : fin;
                (intervalos[iso] = intervalos[iso] || []).push([a, b]);
            }
        });
        let minOperacion = 0;
        const caudalPorDia = new Array(HUARO_DIAS_SEMANA).fill(0);
        let diasUsados = 0;
        Object.keys(intervalos).forEach(iso => {
            const arr = intervalos[iso].sort((x, y) => x[0] - y[0]);
            let fin0 = -1, suma = 0;
            arr.forEach(([a, b]) => { if (a > fin0) { suma += b - a; fin0 = b; } else if (b > fin0) { suma += b - fin0; fin0 = b; } });
            const idx = dow(iso);
            if (idx >= 0 && idx < HUARO_DIAS_SEMANA) {
                minOperacion += suma;
                const qd = qMes(iso);
                caudalPorDia[idx] = (qd != null) ? qd * lanes : ((opts.caudalPorTurnoLs != null) ? (parseFloat(opts.caudalPorTurnoLs) || 0) * lanes : caudalLs);
                diasUsados = Math.max(diasUsados, idx + 1);
            }
        });
        // PENDIENTES (igual que en Huaro): los usuarios del padrón de la bocatoma que, en la
        // pasada en curso, todavía no han regado al terminar esta semana quedan "pendientes"
        // (siguen en las semanas siguientes). Se indican en Observaciones del G-2. Si la pasada
        // ya terminó (espera de 8 o 15 días) no hay pendientes.
        let pendientesKeys = [], areaPendienteHa = 0;
        const pendientesFechas = {}; // clave del usuario → fecha (AAAA-MM-DD) en que le toca regar
        {
            const finSemAbs = Math.round((new Date(_huaroSumarDias(lunes, 6) + 'T00:00:00') - new Date(desdeISO + 'T00:00:00')) / 864e5);
            const kEnd = Math.max(0, Math.floor(finSemAbs / periodoDias));
            // En el ORDEN REAL de riego (día y hora de su turno en la vuelta en curso), no en el del padrón.
            plantilla.filter(t => kEnd * periodoDias + t.dia0 > finSemAbs)
                .sort((a, b) => (a.dia0 - b.dia0) || (a.inicioMin - b.inicioMin) || (a.lane - b.lane))
                .forEach(t => {
                    const k = huaroClaveUsuario(t.u);
                    pendientesKeys.push(k); areaPendienteHa += (t.u.areaHa || 0);
                    pendientesFechas[k] = _huaroSumarDias(desdeISO, kEnd * periodoDias + t.dia0);
                });
        }
        const pIni = prog[0], pFin = prog.reduce((m, p) => (p.fechaTerminoISO > m.fechaTerminoISO || (p.fechaTerminoISO === m.fechaTerminoISO && p.terminoMin > m.terminoMin)) ? p : m, prog[0]);
        semanas[lunes] = {
            programados: prog, pendientes: pendientesKeys,
            agregado: {
                bocatoma: opts.bocatoma || '', caudalLs: (qMes(lunes) != null) ? lanes * qMes(_huaroSumarDias(lunes, 3)) : caudalLs, semanaInicioISO: lunes,
                semanaFinISO: _huaroSumarDias(lunes, HUARO_DIAS_SEMANA - 1),
                diasRiego: huaroDiasRiegoDefault(),
                periodoInicioISO: pIni.fechaISO, periodoInicioHora: pIni.inicioTexto,
                periodoFinISO: pFin.fechaTerminoISO, periodoFinHora: pFin.terminoTexto,
                nUsuarios: prog.length,
                areaProgramadaHa: prog.reduce((s, p) => s + (p.areaHa || 0), 0),
                toposTotal: prog.reduce((s, p) => s + (p.topos || 0), 0),
                tiempoTotalH: minOperacion / 60, // horas que el canal estuvo operando (no la suma de turnos simultáneos)
                horasUsuarios: prog.reduce((s, p) => s + (p.tiempoH || 0), 0),
                volumenTotalM3: prog.reduce((s, p) => s + (p.volumenM3 || 0), 0),
                diasUsados, caudalPorDia, nPendientes: pendientesKeys.length, areaPendienteHa, pendientesFechas,
                simultaneos: lanes, cicloContinuo: true, sinUsuarios: false,
                usuariosPadron: usuarios.length, cicloDias: periodoDias, pasadaDias, excedeFrecuencia: pasadaDias > maxDias,
            },
        };
    });

    return {
        semanas, periodoDias, pasadaDias, excedeFrecuencia: pasadaDias > maxDias,
        frecuenciaDias: periodoDias, maxDias, limiteCortoDias: limiteCorto, simultaneos: lanes, simultaneosNecesarios,
        nTurnosPasada: plantilla.length, horasPasada,
    };
}

// clave estable de un usuario dentro de un padrón cargado
function huaroClaveUsuario(u) {
    return u.nOrden + '|' + (u.nombre || '');
}

// ── Programación de una bocatoma para una semana ──
// opts: { usuarios:[...], caudalLs:Number, semanaInicioISO:'YYYY-MM-DD',
//         pendientesPrevios:[key], excluidos:[key] }
// El PDA es SEMANAL: cada semana se programan TODOS los usuarios del padrón
// (menos los excluidos en la Cola). No hay "servidos" que se arrastren de una
// semana a otra; `pendientesPrevios` solo son los que —en el caso extremo de
// que ni con el desborde diario entren en los 7 días— quedaron para encabezar
// la semana siguiente.
// Devuelve { programados:[...], pendientes:[...], agregado:{...} }
function huaroProgramarBocatoma(opts) {
    const usuarios = Array.isArray(opts.usuarios) ? opts.usuarios.slice() : [];
    const caudalLs = parseFloat(opts.caudalLs) || 0;
    const semanaInicioISO = opts.semanaInicioISO || huaroLunesDeLaSemana();
    const pendientesPrevios = (opts.pendientesPrevios || []).slice();
    const excluidos = new Set(opts.excluidos || []);

    // Días y horas de riego de la bocatoma esta semana: 7 entradas (0 = lunes …
    // 6 = domingo), cada una { activo, inicioMin, finMin } (minuto del día). El
    // riego ARRANCA en el primer día activo y encadena turnos dentro de su
    // ventana [inicioMin, finMin]. Si no alcanzan las horas de los días activos,
    // NO se difiere a la otra semana: continúa el/los días siguientes desde las
    // 04:00 (ventana de desborde 04:00–20:00) hasta cumplir las horas. Sin
    // `diasRiego` → los 7 días 04:00–20:00.
    const diasRiego = huaroNormalizarDiasRiego(opts.diasRiego, opts.inicioDiaOffset, opts.inicioHoraMin);

    const porClave = {};
    usuarios.forEach(u => { porClave[huaroClaveUsuario(u)] = u; });

    // Cola: pendientes de la semana anterior primero (en su orden), luego
    // TODOS los usuarios en orden de N°, sin repetir y saltando los excluidos.
    const vistos = new Set();
    const cola = [];
    pendientesPrevios.forEach(k => {
        if (excluidos.has(k) || vistos.has(k)) return;
        const u = porClave[k];
        if (u) { cola.push(u); vistos.add(k); }
    });
    usuarios.slice().sort((a, b) => a.nOrden - b.nOrden).forEach(u => {
        const k = huaroClaveUsuario(u);
        if (vistos.has(k) || excluidos.has(k)) return;
        cola.push(u); vistos.add(k);
    });

    const programados = [];
    const pendientes = [];

    // Ventana efectiva de cada día:
    //  · días anteriores al primer día activo → no se usan (riego aún no empieza)
    //  · días activos → su ventana [inicioMin, finMin] configurada
    //  · días posteriores al primer activo que estén inactivos → DESBORDE:
    //    04:00–20:00, para terminar los turnos que no cupieron en los días
    //    activos (no se difieren a la otra semana).
    const _primerActivoIdx = diasRiego.findIndex(d => d.activo);
    const ventanaDia = (i) => {
        if (_primerActivoIdx < 0 || i < _primerActivoIdx) return null;
        const d = diasRiego[i];
        return d.activo
            ? { ini: d.inicioMin, fin: d.finMin }
            : { ini: HUARO_MIN_INICIO_DIA, fin: HUARO_MIN_FIN_DIA };
    };

    // Puntero al día actual: primer día activo.
    let vIdx = _primerActivoIdx < 0 ? 7 : _primerActivoIdx;
    let cursorMin = vIdx < 7 ? ventanaDia(vIdx).ini : Infinity;

    for (let i = 0; i < cola.length; i++) {
        const u = cola[i];
        const bloqueMin = u.topos * HUARO_H_POR_TOPO * 60;

        // Avanzar al primer día (activo o de desborde) donde el turno entero quepa.
        while (vIdx < 7) {
            const w = ventanaDia(vIdx);
            if (!w) { vIdx++; if (vIdx < 7) { const nw = ventanaDia(vIdx); if (nw) cursorMin = nw.ini; } continue; }
            if (cursorMin + bloqueMin <= w.fin) break; // cabe aquí
            vIdx++;
            const nw = vIdx < 7 ? ventanaDia(vIdx) : null;
            cursorMin = nw ? nw.ini : Infinity;
        }

        if (vIdx >= 7) { // se pasó del domingo: recién ahí queda pendiente
            pendientes.push(huaroClaveUsuario(u));
            continue;
        }

        const dia = vIdx + 1;
        const inicioMin = cursorMin;
        const terminoMin = cursorMin + bloqueMin;
        cursorMin = terminoMin;

        const fechaISO = _huaroSumarDias(semanaInicioISO, dia - 1);
        const tiempoH = u.topos * HUARO_H_POR_TOPO;
        programados.push({
            nOrden: u.nOrden, nombre: u.nombre, apellidos: u.apellidos, nombres: u.nombres,
            areaHa: u.areaHa, topos: u.topos, toposTexto: u.toposTexto,
            dia, fechaISO, nombreDia: HUARO_DIAS_NOMBRE[dia - 1],
            inicioMin, terminoMin,
            inicioTexto: _huaroHHMM(inicioMin), terminoTexto: _huaroHHMM(terminoMin),
            tiempoH,
            volumenM3: caudalLs * tiempoH * 3.6,
        });
    }

    // Renumerar orden de suministro dentro de la semana
    programados.forEach((p, idx) => { p.ordenSuministro = idx + 1; });

    const diasUsados = programados.reduce((mx, p) => Math.max(mx, p.dia), 0);
    const caudalPorDia = new Array(HUARO_DIAS_SEMANA).fill(0);
    programados.forEach(p => { caudalPorDia[p.dia - 1] = caudalLs; });

    const areaProgramadaHa = programados.reduce((s, p) => s + (p.areaHa || 0), 0);
    const toposTotal = programados.reduce((s, p) => s + (p.topos || 0), 0);
    const tiempoTotalH = programados.reduce((s, p) => s + (p.tiempoH || 0), 0);
    const volumenTotalM3 = programados.reduce((s, p) => s + (p.volumenM3 || 0), 0);
    const areaPendienteHa = pendientes.reduce((s, k) => s + ((porClave[k] && porClave[k].areaHa) || 0), 0);

    // Período REAL de operación del canal = del primer turno al último turno
    // programado (lo que también se ve en el G-3). Si no hay nadie programado,
    // cae al primer día/hora activo de diasRiego.
    const primerActivo = diasRiego.findIndex(d => d.activo);
    const pIni = programados[0];
    const pFin = programados[programados.length - 1];
    const periodoInicioISO = pIni ? pIni.fechaISO
        : _huaroSumarDias(semanaInicioISO, primerActivo >= 0 ? primerActivo : 0);
    const periodoInicioHora = pIni ? pIni.inicioTexto
        : _huaroHHMM(primerActivo >= 0 ? diasRiego[primerActivo].inicioMin : HUARO_MIN_INICIO_DIA);
    const periodoFinISO = pFin ? pFin.fechaISO : periodoInicioISO;
    const periodoFinHora = pFin ? pFin.terminoTexto : periodoInicioHora;

    return {
        programados, pendientes,
        agregado: {
            bocatoma: opts.bocatoma || '',
            caudalLs, semanaInicioISO,
            semanaFinISO: _huaroSumarDias(semanaInicioISO, HUARO_DIAS_SEMANA - 1),
            diasRiego,
            periodoInicioISO, periodoInicioHora, periodoFinISO, periodoFinHora,
            nUsuarios: programados.length,
            areaProgramadaHa, toposTotal, tiempoTotalH, volumenTotalM3,
            diasUsados, caudalPorDia,
            nPendientes: pendientes.length, areaPendienteHa,
        },
    };
}

// ════════════════════════ ANEXOS G-2 y G-3 (Huaro) ════════════════════════
// Misma estructura visual que los Anexos G-2 y G-3 oficiales que ya emite el
// sistema para las otras comisiones (formato de la Junta / R.J. 0155-2022-ANA):
//   G-2: agregado por bocatoma — NOMBRE DEL CANAL DE DERIVACIÓN · NOMBRE DE LA
//        TOMA · NOMBRE DEL CANAL DE DISTRIBUCIÓN · N° DE USUARIOS · VOLUMEN DE
//        AGUA PROGRAMADO (m³) · ÁREA BAJO RIEGO (Ha) · TIEMPO DE OPERACIÓN DEL
//        CANAL (HORAS) · PERÍODO (Inicio/Hora/Término/Hora) · CAUDAL PROGRAMADO
//        POR DÍAS (l/s, 2 decimales) LUN..DOM · OBSERVACIONES · fila TOTAL (con
//        la suma del caudal por día).
//   G-3: detalle POR USUARIO, por bocatoma — N° Orden de suministro · Usuario ·
//        Área (has) · Volumen de Agua Programado (m³) · Programación de la
//        Distribución del agua [Tiempo de Uso (hr) · Caudal a Entregar (l/s) ·
//        Inicio (Día/Hora) · Término (Día/Hora)] · Observaciones.
// Mapeo Huaro: Canal de Derivación = QUEBRADA HUARO · Nombre de la Toma =
// bocatoma · Canal de Distribución = bocatoma (el canal lleva el nombre del
// bloque de riego). Identidad = Comisión de Regantes de Huaro.

const HUARO_DIAS_ABREV3 = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];
function _huaroDiaEtiqueta(fechaISO) {
    if (!fechaISO) return '';
    const dt = new Date(fechaISO + 'T00:00:00');
    const dow = (dt.getDay() + 6) % 7; // 0 = lunes
    const dd = String(dt.getDate()).padStart(2, '0');
    const mm = String(dt.getMonth() + 1).padStart(2, '0');
    return `${HUARO_DIAS_ABREV3[dow]} ${dd}/${mm}`;
}
// Día del calendario (1..31) del día `idx` (0 = lunes … 6 = domingo) de la
// semana que arranca el lunes `semanaInicioISO`. P. ej. semana del 07/09:
// idx 0 → 7, idx 1 → 8 … idx 6 → 13.
function _huaroDiaDelMes(semanaInicioISO, idx) {
    if (!semanaInicioISO) return '';
    const d = new Date(semanaInicioISO + 'T00:00:00');
    d.setDate(d.getDate() + (parseInt(idx, 10) || 0));
    return d.getDate();
}

// Formatea un número con hasta 2 decimales y separador de miles por comas
// (ej. 1234.5 -> "1,234.50") — pedido explícito para todas las columnas
// numéricas de los Anexos (Volumen, Área, Tiempo, Caudal por día) EXCEPTO
// "N° de Usuarios", que es un conteo entero y se muestra tal cual.
// Caudal (l/s): siempre con 3 decimales y coma de miles.
function _huaroFmtQ(n) {
    return (Number(n) || 0).toLocaleString('en-US', { minimumFractionDigits: 3, maximumFractionDigits: 3 });
}
function _huaroFmtNum(n) {
    return (Number(n) || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

// ── ANEXO G-1 ──
// Formato G-1: Programación de Distribución del Agua a Nivel de Canales de
// Derivación (R.J. N° 0155-2022-ANA, Anexo G) — un nivel por ENCIMA del G-2:
// en Huaro cada bocatoma capta directo de la Quebrada Huaro por su propio
// canal de derivación (huaroCanalBocatoma), así que tiene la misma
// granularidad por bocatoma que el G-2 — mismo `datos.filas` (agregado por
// bocatoma), solo cambian las columnas mostradas (sin "Toma"/"Canal de
// Distribución", que no aplican a este nivel) y los días van con el número
// de día del mes (sin abreviatura), así los pide el formato oficial de
// este anexo.
// datos: { semanaInicioISO, semanaFinISO, mesTexto, filas: [agregado por bocatoma] }
function huaroConstruirG1Html(datos) {
    const th = 'border:1px solid #000;padding:5px;font-weight:700;';
    const th2 = 'border:1px solid #000;padding:4px;font-weight:700;font-size:9px;';
    const td = 'border:1px solid #000;padding:5px;color:#000;text-align:center;';
    const tdL = 'border:1px solid #000;padding:5px;color:#000;text-align:left;';
    const totalBg = 'background:#00B0F0;color:#000;';
    const perTxt = 'DEL ' + _huaroFechaCorta(datos.semanaInicioISO) + ' AL ' + _huaroFechaCorta(datos.semanaFinISO);

    let body = '';
    let tU = 0, tVol = 0, tArea = 0, tTiempoMax = 0;
    const tDia = new Array(HUARO_DIAS_SEMANA).fill(0);

    (datos.filas || []).forEach(f => {
        tU += f.nUsuarios; tVol += f.volumenTotalM3; tArea += f.areaProgramadaHa;
        tTiempoMax = Math.max(tTiempoMax, f.tiempoTotalH);
        (f.caudalPorDia || []).forEach((c, i) => { tDia[i] += c; });

        const dias = (f.caudalPorDia || []).map(c =>
            `<td style="${td}">${_huaroFmtQ(c || 0)}</td>`).join('');
        const obs = f.nPendientes > 0
            ? `Pendientes: ${f.nPendientes} usuario(s) / ${_huaroFmtNum(f.areaPendienteHa)} ha` : '';
        body += `
        <tr>
            <td style="${tdL}">${_huaroEsc(huaroSubsectorTexto())}</td>
            <td style="${tdL}font-weight:600;">${_huaroEsc(f.bocatoma)}</td>
            <td style="${tdL}${f.canalTexto != null ? 'font-size:9px;' : ''}">${_huaroEsc(f.canalTexto != null ? f.canalTexto : huaroCanalBocatoma(f.bocatoma))}</td>
            <td style="${td}">${f.nUsuarios > 0 ? f.nUsuarios : '-'}</td>
            <td style="${td}">${_huaroFmtNum(f.volumenTotalM3)}</td>
            <td style="${td}">${_huaroFmtNum(f.areaProgramadaHa)}</td>
            <td style="${td}">${_huaroFmtNum(f.tiempoTotalH)}</td>
            <td style="${td}font-size:9px;white-space:nowrap;">${_huaroFechaCorta(f.periodoInicioISO || f.semanaInicioISO)}</td>
            <td style="${td}">${f.periodoInicioHora || '04:00'}</td>
            <td style="${td}font-size:9px;white-space:nowrap;">${_huaroFechaCorta(f.periodoFinISO || f.semanaFinISO)}</td>
            <td style="${td}">${f.periodoFinHora || '20:00'}</td>
            ${dias}
            <td style="${tdL}">${_huaroEsc(obs)}</td>
        </tr>`;
    });
    const totDias = tDia.map(c => `<td style="${td}${totalBg}font-weight:700;">${_huaroFmtQ(c || 0)}</td>`).join('');

    return `
    <div style="text-align:center;font-family:Arial,sans-serif;color:#000;font-weight:700;font-size:13px;margin-bottom:2px;">
        ANEXO G:&nbsp;&nbsp;PROGRAMA DE DISTRIBUCION DE AGUA EN LOS SECTORES HIDRAULICOS
    </div>
    <div style="text-align:center;font-family:Arial,sans-serif;color:#000;font-weight:700;font-size:12px;margin-bottom:8px;">
        Formato G-1:&nbsp;&nbsp;Programación de Distribución del Agua a Nivel de Canales de Derivación
    </div>
    <div style="font-family:Arial,sans-serif;color:#000;font-size:10px;line-height:1.7;margin:6px 0 10px;">
        <div><strong>AAA</strong>&nbsp;&nbsp;${HUARO_AAA}</div>
        <div><strong>ALA</strong>&nbsp;&nbsp;${HUARO_ALA}</div>
        <div><strong>Sector Hidráulico</strong>&nbsp;&nbsp;${HUARO_JUNTA}</div>
        <div><strong style="color:#C00000;">Periodo</strong>&nbsp;&nbsp;<span style="color:#C00000;">${perTxt}</span></div>
    </div>
    <div style="overflow-x:auto;margin-top:10px;">
    <table style="border-collapse:collapse;font-family:Arial,sans-serif;font-size:10px;min-width:1100px;width:100%;">
        <thead>
            <tr style="background:#E6E6E6;color:#000;">
                <th rowspan="2" style="${th}">SUB SECTOR<br>HIDRÁULICO</th>
                ${datos.nivelComite
                    ? `<th rowspan="2" style="${th}">NOMBRE DEL COMITÉ<br>DE USUARIOS</th>
                <th rowspan="2" style="${th}">BOCATOMAS Y CANALES<br>DE DERIVACIÓN<br>QUE LO CONFORMAN</th>`
                    : `<th rowspan="2" style="${th}">NOMBRE DE LA BOCATOMA<br>O TOMA DIRECTA EN LA<br>FUENTE NATURAL O<br>INFRAESTRUCTURA<br>HIDRÁULICA MAYOR</th>
                <th rowspan="2" style="${th}">NOMBRE DEL CANAL<br>DE DERIVACIÓN</th>`}
                <th rowspan="2" style="${th}">N° DE<br>USUARIOS</th>
                <th rowspan="2" style="${th}">VOLUMEN DE<br>AGUA<br>PROGRAMADO<br>(m³)</th>
                <th rowspan="2" style="${th}">ÁREA BAJO<br>RIEGO ATENDER<br>(Ha)</th>
                <th rowspan="2" style="${th}">TIEMPO DE<br>OPERACIÓN DEL<br>CANAL (HORAS)</th>
                <th colspan="4" style="${th}">PERÍODO</th>
                <th colspan="7" style="${th}">CAUDAL PROGRAMADO POR DÍAS (l/seg)</th>
                <th rowspan="2" style="${th}">OBSERVACIONES</th>
            </tr>
            <tr style="background:#E6E6E6;color:#000;">
                <th style="${th2}">INICIO</th><th style="${th2}">HORA</th>
                <th style="${th2}">TÉRMINO</th><th style="${th2}">HORA</th>
                ${[0, 1, 2, 3, 4, 5, 6].map(i => `<th style="${th2}">${_huaroDiaDelMes(datos.semanaInicioISO, i)}</th>`).join('')}
            </tr>
        </thead>
        <tbody>
            ${body}
            <tr style="${totalBg}font-weight:bold;">
                <td style="${td}${totalBg}" colspan="3">TOTAL</td>
                <td style="${td}${totalBg}">${tU}</td>
                <td style="${td}${totalBg}">${_huaroFmtNum(tVol)}</td>
                <td style="${td}${totalBg}">${_huaroFmtNum(tArea)}</td>
                <td style="${td}${totalBg}">${_huaroFmtNum(tTiempoMax)}</td>
                <td style="${td}${totalBg}">-</td><td style="${td}${totalBg}">-</td>
                <td style="${td}${totalBg}">-</td><td style="${td}${totalBg}">-</td>
                ${totDias}
                <td style="${td}${totalBg}">-</td>
            </tr>
        </tbody>
    </table>
    </div>`;
}

// ── ANEXO G-2 ──
// datos: { semanaInicioISO, semanaFinISO, mesTexto, filas: [agregado por bocatoma] }
function huaroConstruirG2Html(datos) {
    const th = 'border:1px solid #000;padding:5px;font-weight:700;';
    const th2 = 'border:1px solid #000;padding:4px;font-weight:700;font-size:9px;';
    const td = 'border:1px solid #000;padding:5px;color:#000;text-align:center;';
    const tdL = 'border:1px solid #000;padding:5px;color:#000;text-align:left;';
    const semTxt = 'DEL ' + _huaroFechaCorta(datos.semanaInicioISO) + ' AL ' + _huaroFechaCorta(datos.semanaFinISO);

    let body = '';
    let tU = 0, tVol = 0, tArea = 0, tTiempoMax = 0;
    const tDia = new Array(HUARO_DIAS_SEMANA).fill(0);

    (datos.filas || []).forEach(f => {
        tU += f.nUsuarios; tVol += f.volumenTotalM3; tArea += f.areaProgramadaHa;
        tTiempoMax = Math.max(tTiempoMax, f.tiempoTotalH);
        (f.caudalPorDia || []).forEach((c, i) => { tDia[i] += c; });

        const dias = (f.caudalPorDia || []).map(c =>
            `<td style="${td}">${_huaroFmtQ((c || 0))}</td>`).join('');
        const obs = f.nPendientes > 0
            ? `Pendientes: ${f.nPendientes} usuario(s) / ${_huaroFmtNum(f.areaPendienteHa)} ha` : '';
        body += `
        <tr>
            <td style="${tdL}font-weight:600;">${_huaroEsc(HUARO_FUENTE)}</td>
            <td style="${tdL}">${_huaroEsc(f.bocatoma)}</td>
            <td style="${tdL}">${_huaroEsc(huaroCanalBocatoma(f.bocatoma))}</td>
            <td style="${td}">${f.nUsuarios > 0 ? f.nUsuarios : '-'}</td>
            <td style="${td}">${_huaroFmtNum(f.volumenTotalM3)}</td>
            <td style="${td}">${_huaroFmtNum(f.areaProgramadaHa)}</td>
            <td style="${td}">${_huaroFmtNum(f.tiempoTotalH)}</td>
            <td style="${td}font-size:9px;white-space:nowrap;">${_huaroFechaCorta(f.periodoInicioISO || f.semanaInicioISO)}</td>
            <td style="${td}">${f.periodoInicioHora || '04:00'}</td>
            <td style="${td}font-size:9px;white-space:nowrap;">${_huaroFechaCorta(f.periodoFinISO || f.semanaFinISO)}</td>
            <td style="${td}">${f.periodoFinHora || '20:00'}</td>
            ${dias}
            <td style="${tdL}">${_huaroEsc(obs)}</td>
        </tr>`;
    });
    const totDias = tDia.map(c => `<td style="${td}font-weight:700;">${_huaroFmtQ((c || 0))}</td>`).join('');

    return `
    <div style="text-align:center;font-family:Arial,sans-serif;color:#000;font-weight:700;font-size:13px;margin-bottom:8px;">
        ANEXO G2: Programación de Distribución del Agua a nivel de canales de distribución
    </div>
    <div style="font-family:Arial,sans-serif;color:#000;font-size:10px;display:flex;justify-content:space-between;gap:20px;margin:6px 0;">
        <div style="line-height:1.6;">
            <div><strong>AAA:</strong> ${HUARO_AAA}</div>
            <div><strong>ALA:</strong> ${HUARO_ALA}</div>
            <div><strong>Sector Hidráulico:</strong> ${HUARO_JUNTA}</div>
            <div><strong>Subsector Hidráulico:</strong> ${_huaroEsc(huaroSubsectorTexto())}</div>
            ${HUARO_COMITE_ACTIVO ? `<div><strong>Comité:</strong> ${_huaroEsc(HUARO_COMITE_ACTIVO)}</div>` : ''}
        </div>
        <div style="line-height:1.6;white-space:nowrap;">
            <div><strong>Mes:</strong> ${_huaroEsc(datos.mesTexto || '')}</div>
            <div><strong>Semana:</strong> ${semTxt}</div>
        </div>
    </div>
    <div style="overflow-x:auto;margin-top:10px;">
    <table style="border-collapse:collapse;font-family:Arial,sans-serif;font-size:10px;min-width:1150px;width:100%;">
        <thead>
            <tr style="background:#E6E6E6;color:#000;">
                <th rowspan="2" style="${th}">NOMBRE DEL<br>CANAL DE<br>DERIVACIÓN</th>
                <th rowspan="2" style="${th}">NOMBRE DE<br>LA TOMA</th>
                <th rowspan="2" style="${th}">NOMBRE DEL<br>CANAL DE<br>DISTRIBUCIÓN</th>
                <th rowspan="2" style="${th}">N° DE<br>USUARIOS</th>
                <th rowspan="2" style="${th}">VOLUMEN<br>DE AGUA<br>PROGRAMADO<br>(m³)</th>
                <th rowspan="2" style="${th}">ÁREA<br>BAJO<br>RIEGO<br>(Ha)</th>
                <th rowspan="2" style="${th}">TIEMPO DE<br>OPERACIÓN<br>DEL CANAL<br>(HORAS)</th>
                <th colspan="4" style="${th}">PERÍODO</th>
                <th colspan="7" style="${th}">CAUDAL PROGRAMADO POR DÍAS (l/s)</th>
                <th rowspan="2" style="${th}">OBSERVACIONES</th>
            </tr>
            <tr style="background:#E6E6E6;color:#000;">
                <th style="${th2}">INICIO</th><th style="${th2}">HORA</th>
                <th style="${th2}">TÉRMINO</th><th style="${th2}">HORA</th>
                ${HUARO_DIAS_ABREV.map((ab, i) => `<th style="${th2}">${ab}<br>${_huaroDiaDelMes(datos.semanaInicioISO, i)}</th>`).join('')}
            </tr>
        </thead>
        <tbody>
            ${body}
            <tr style="background:#E6E6E6;color:#000;font-weight:bold;">
                <td style="${td}" colspan="3">TOTAL</td>
                <td style="${td}">${tU}</td>
                <td style="${td}">${_huaroFmtNum(tVol)}</td>
                <td style="${td}">${_huaroFmtNum(tArea)}</td>
                <td style="${td}">${_huaroFmtNum(tTiempoMax)}</td>
                <td style="${td}">-</td><td style="${td}">-</td>
                <td style="${td}">-</td><td style="${td}">-</td>
                ${totDias}
                <td style="${td}">-</td>
            </tr>
        </tbody>
    </table>
    </div>`;
}

// ── ANEXO G-3 ──
// datos: { semanaInicioISO, semanaFinISO, mesTexto,
//          bloques: [ { bocatoma, caudalLs, programados:[...], pendientesUsuarios:[...] } ] }
function huaroConstruirG3Html(datos) {
    const th = 'border:1px solid #000;padding:4px 5px;font-weight:700;text-align:center;vertical-align:middle;';
    const td = 'border:1px solid #000;padding:4px 5px;color:#000;text-align:center;';
    const tdL = 'border:1px solid #000;padding:4px 5px;color:#000;text-align:left;';
    const perTxt = _huaroFechaCorta(datos.semanaInicioISO) + ' al ' + _huaroFechaCorta(datos.semanaFinISO);
    const bloques = datos.bloques || [];
    const multi = bloques.length > 1;
    const bl0 = bloques[0] || null;
    const canalCab = bl0 ? huaroCanalBocatoma(bl0.bocatoma) : '';
    const caudalCab = bl0 ? _huaroFmtQ(bl0.caudalLs || 0) + ' (l/s)' : '';

    const bloquesHtml = bloques.map(bl => {
        const prog = (bl.programados || []).slice().sort((a, b) => (a.dia - b.dia) || (a.inicioMin - b.inicioMin));
        const caudalLs = (bl.caudalLs || 0);

        let filas = prog.map((p, i) => `
            <tr>
                <td style="${td}">${i + 1}</td>
                <td style="${tdL}">${_huaroEsc(p.nombre)}</td>
                <td style="${td}">${_huaroFmtNum((p.areaHa || 0))}</td>
                <td style="${td}">${_huaroFmtNum((p.volumenM3 || 0))}</td>
                <td style="${td}">${_huaroFmtNum((p.tiempoH || 0))}</td>
                <td style="${td}">${_huaroFmtQ((p.caudalLs != null ? p.caudalLs : caudalLs))}</td>
                <td style="${td}white-space:nowrap;">${_huaroFechaCorta(p.fechaISO)}</td>
                <td style="${td}">${p.inicioTexto}</td>
                <td style="${td}white-space:nowrap;">${_huaroFechaCorta(p.fechaTerminoISO || p.fechaISO)}</td>
                <td style="${td}">${p.terminoTexto}</td>
                <td style="${td}font-size:8.5px;">${p.continuaSemanaSiguiente ? 'Continúa la semana siguiente' : (p.continuaDeSemanaAnterior ? 'Viene de la semana anterior' : '')}</td>
            </tr>`).join('');
        if (!filas) filas = `<tr><td style="${td}" colspan="11">Sin usuarios programados.</td></tr>`;

        const tArea = prog.reduce((s, p) => s + (p.areaHa || 0), 0);
        const tVol = prog.reduce((s, p) => s + (p.volumenM3 || 0), 0);
        const tTiempo = prog.reduce((s, p) => s + (p.tiempoH || 0), 0);

        const pend = bl.pendientesUsuarios || [];
        const pendHtml = pend.length ? `
            <div style="font-size:9.5px;color:#000;margin:4px 0 16px;">
                <strong>Pendientes para la próxima semana (${pend.length} · ${_huaroFmtNum(pend.reduce((s, u) => s + (u.areaHa || 0), 0))} ha):</strong>
                ${pend.map(u => 'N°' + u.nOrden + ' ' + _huaroEsc(u.nombre) + (u.fechaISO ? ' (' + u.fechaISO.slice(8) + '/' + u.fechaISO.slice(5, 7) + ')' : '')).join(' · ')}
            </div>` : '<div style="margin-bottom:16px;"></div>';

        return `
        ${multi ? `<div style="font-family:Arial,sans-serif;color:#000;font-size:10px;margin:12px 0 4px;line-height:1.5;font-weight:700;">
            Canal de abastecimiento de agua: ${_huaroEsc(huaroCanalBocatoma(bl.bocatoma))} &nbsp;·&nbsp; Caudal: ${_huaroFmtQ(caudalLs)} (l/s)
        </div>` : ''}
        <div style="overflow-x:auto;">
        <table style="border-collapse:collapse;font-family:Arial,sans-serif;font-size:10px;width:100%;">
            <thead>
                <tr style="background:#E6E6E6;color:#000;">
                    <th style="${th}">N° Orden<br>de suministro</th>
                    <th style="${th}">Usuario<br>(nombres y apellidos)</th>
                    <th style="${th}">Área<br>(has)</th>
                    <th style="${th}">Volumen de Agua<br>Programado (m³)</th>
                    <th style="${th}">Tiempo de Uso del<br>Agua (hr)</th>
                    <th style="${th}">Caudal a<br>Entregar (l/s)</th>
                    <th style="${th}">Inicio — Día</th>
                    <th style="${th}">Inicio — Hora</th>
                    <th style="${th}">Término — Día</th>
                    <th style="${th}">Término — Hora</th>
                    <th style="${th}">Observaciones</th>
                </tr>
            </thead>
            <tbody>
                ${filas}
                <tr style="background:#E6E6E6;color:#000;font-weight:bold;">
                    <td style="${td}" colspan="2">TOTAL</td>
                    <td style="${td}">${_huaroFmtNum(tArea)}</td>
                    <td style="${td}">${_huaroFmtNum(tVol)}</td>
                    <td style="${td}">${_huaroFmtNum(tTiempo)}</td>
                    <td style="${td}" colspan="5">-</td>
                </tr>
            </tbody>
        </table>
        </div>
        ${pendHtml}`;
    }).join('');

    const _lbl = 'font-weight:700;padding:1px 14px 1px 0;white-space:nowrap;vertical-align:top;';
    return `
    <div style="text-align:center;font-family:Arial,sans-serif;color:#000;font-weight:700;font-size:13px;margin-bottom:10px;">
        Formato G-3: Parte diario de Distribución de Agua a los Usuarios
    </div>
    <table style="font-family:Arial,sans-serif;color:#000;font-size:10px;border-collapse:collapse;margin:6px 0 10px;">
        <tr><td style="${_lbl}">Sector hidráulico:</td><td>${HUARO_JUNTA}</td></tr>
        <tr><td style="${_lbl}">Subsector hidráulico:</td><td>${_huaroEsc(huaroSubsectorTexto())}</td></tr>
        ${HUARO_COMITE_ACTIVO ? `<tr><td style="${_lbl}">Comité:</td><td>${_huaroEsc(HUARO_COMITE_ACTIVO)}</td></tr>` : ''}
        <tr><td style="${_lbl}">Canal de abastecimiento de agua:</td><td>${_huaroEsc(canalCab)}</td></tr>
        <tr><td style="${_lbl}">Caudal:</td><td>${_huaroEsc(caudalCab)}</td></tr>
        <tr><td style="${_lbl}">Mes:</td><td>${_huaroEsc(datos.mesTexto || '')}</td></tr>
        <tr><td style="${_lbl}">Periodo:</td><td>${perTxt}</td></tr>
    </table>
    ${bloquesHtml}`;
}

// ════════════════════════ ANEXO G-4 (Huaro) — orden individual ════════════════════════
// Fiel al Formato G-4 oficial (R.J. N° 0155-2022-ANA, Anexo G, pág. 97):
// N° · "El Usuario Sr.(a)..." · Nombre del canal · Caudal (l/s) · A partir del
// día/hora hasta el día/hora · Horas total del uso del agua · Volumen de agua a
// entregar (m³) · fecha · firmas (Tomero / Usuario) · Observaciones.
// p: usuario programado (de huaroProgramarBocatoma); ctx: { bocatoma, caudalLs,
// fechaInicioSemanaISO } — la fecha es el lunes de la semana programada, no la
// fecha en que se imprime/exporta.
function huaroConstruirG4Html(p, ctx) {
    const caudalLs = (p.caudalLs != null) ? p.caudalLs : (parseFloat(ctx.caudalLs) || 0);
    const line = 'border-bottom:1.6px solid #111;display:inline-block;min-width:150px;padding:0 6px;';
    const box = 'display:inline-block;width:11px;height:11px;border:1.5px solid #111;margin-right:8px;vertical-align:middle;';
    return `
    <div style="font-family:Arial,sans-serif;color:#111;page-break-after:always;">
        <div style="border:1.8px solid #111;padding:8px 14px;text-align:center;margin-bottom:10px;">
            <div style="font-weight:800;font-size:13px;">Formato G-4.</div>
            <div style="font-weight:800;font-size:13px;margin-top:2px;">Orden de Suministro de Agua</div>
        </div>
        <div style="border:2px solid #111;padding:12px 14px;background:#fff;">
        <div style="margin:0 0 6px;font-size:11px;">N° <span style="${line}min-width:120px;">${p.ordenSuministro != null ? p.ordenSuministro : ''}</span></div>
        <div style="margin:8px 0;font-size:11px;line-height:1.4;">
            El Usuario Sr.(a): <span style="${line}min-width:260px;">${_huaroEsc(p.nombre)}</span>,
            según el Plan de Aprovechamiento de la Disponibilidad Hídrica aprobado, utilizará el agua según el detalle siguiente:
        </div>
        <div style="margin:7px 0;font-size:11px;"><span style="${box}"></span> Nombre del canal: <span style="${line}">${_huaroEsc(ctx.bocatoma)}</span></div>
        <div style="margin:7px 0;font-size:11px;"><span style="${box}"></span> Caudal: <span style="${line}">${_huaroFmtQ(caudalLs)}</span> l/s.</div>
        <div style="margin:7px 0;font-size:11px;">
            <span style="${box}"></span> A partir del día:
            <span style="${line}">${_huaroFechaCorta(p.fechaISO)}</span> hora: <span style="${line}min-width:70px;">${p.inicioTexto}</span>
            hasta el día: <span style="${line}">${_huaroFechaCorta(p.fechaTerminoISO || p.fechaISO)}</span> hora: <span style="${line}min-width:70px;">${p.terminoTexto}</span>
        </div>
        <div style="margin:7px 0;font-size:11px;"><span style="${box}"></span> Horas total del uso del agua: <span style="${line}">${_huaroFmtNum((p.tiempoH || 0))}</span></div>
        <div style="margin:7px 0;font-size:11px;"><span style="${box}"></span> Volumen de agua a entregar (m³): <span style="${line}">${_huaroFmtNum((p.volumenM3 || 0))}</span></div>
        <div style="text-align:right;margin-top:24px;font-size:11px;">
            ${_huaroFechaLargaEs(ctx.fechaInicioSemanaISO ? new Date(ctx.fechaInicioSemanaISO + 'T00:00:00') : new Date())}
        </div>
        <div style="text-align:center;margin-top:26px;font-size:11px;">
            <div style="border-bottom:1.6px solid #111;width:260px;margin:0 auto;height:22px;"></div>
            <div style="margin-top:6px;">Jefe de Subsector Hidráulico</div>
        </div>
        <table style="width:100%;border-collapse:collapse;margin-top:30px;font-size:11px;"><tr>
            <td style="text-align:center;width:50%;padding:0 8px;">
                <div style="border-bottom:1.6px solid #111;width:92%;margin:0 auto;height:22px;"></div>
                <div style="margin-top:8px;font-size:10px;">Entregué conforme — Tomero (firma)</div>
            </td>
            <td style="text-align:center;width:50%;padding:0 8px;">
                <div style="border-bottom:1.6px solid #111;width:92%;margin:0 auto;height:22px;"></div>
                <div style="margin-top:8px;font-size:10px;">Recibí conforme — Usuario (firma)</div>
            </td>
        </tr></table>
        <div style="margin-top:20px;font-size:11px;">
            <strong>Observaciones:</strong>
            <div style="border-bottom:1.6px solid #111;height:20px;margin-top:4px;"></div>
        </div>
        </div>
    </div>`;
}

// Envuelve un fragmento en un documento imprimible autónomo (window.open + document.write)
function huaroDocumentoImprimible(titulo, fragmentoHtml, orientacion) {
    return `<!doctype html><html lang="es"><head><meta charset="utf-8">
    <title>${_huaroEsc(titulo)}</title>
    <style>
        @page { size: A4 ${orientacion || 'landscape'}; margin: 10mm; }
        body { font-family: Arial, sans-serif; color:#000; margin:0; padding:14px; text-transform:uppercase; }
        table { border-collapse: collapse; }
        .barra-print { position:sticky; top:0; background:#003876; padding:8px 12px; margin:-14px -14px 14px; text-align:right; }
        .btn-print { background:#c8a84b; color:#1a1a1a; border:none; padding:8px 18px; border-radius:4px; font-weight:700; cursor:pointer; font-size:13px; }
        @media print {
            .barra-print { display:none; }
            body { padding:0; }
            /* Las tablas anchas (Anexo G-1/G-2) van en un div con
               overflow-x:auto para poder desplazarlas en pantalla — al
               imprimir eso solo RECORTA lo que no entra en el ancho de
               la hoja (un contenedor con scroll no se reajusta al
               imprimir). Se fuerza a que la tabla quepa en el ancho
               impreso en vez de desbordarse/cortarse. */
            *[style*="overflow-x"] { overflow: visible !important; }
            table[style*="min-width"] { min-width: 0 !important; width: 100% !important; }
            table[style*="min-width"] td, table[style*="min-width"] th { font-size: 7px !important; padding: 2px !important; }
        }
    </style></head><body>
        <div class="barra-print"><button class="btn-print" onclick="window.print()">🖨️ Imprimir</button></div>
        ${fragmentoHtml}
    </body></html>`;
}

// ── Exponer en window (para pruebas y para el HTML del escritorio) ──
if (typeof window !== 'undefined') {
    window.HuaroCore = {
        HUARO_HA_POR_TOPO, HUARO_DIAS_SEMANA,
        get HUARO_H_POR_TOPO() { return HUARO_H_POR_TOPO; },
        get HUARO_MIN_INICIO_DIA() { return HUARO_MIN_INICIO_DIA; }, get HUARO_MIN_FIN_DIA() { return HUARO_MIN_FIN_DIA; },
        // Datos institucionales: getters (cambian con huaroAplicarPerfil).
        get HUARO_JUNTA() { return HUARO_JUNTA; }, get HUARO_SUBSECTOR() { return HUARO_SUBSECTOR; },
        get HUARO_COMISION_NOMBRE() { return HUARO_COMISION_NOMBRE; }, get HUARO_FUENTE() { return HUARO_FUENTE; },
        get HUARO_AAA() { return HUARO_AAA; }, get HUARO_ALA() { return HUARO_ALA; },
        HUARO_VENTANA_PATACANCHA, HUARO_SIMULTANEOS_PATACANCHA, huaroCaudalReferenciaHuaro, huaroSetComiteActivo, huaroComiteActivo, huaroSubsectorTexto, huaroParsearTopos, huaroParsearPadronHoja, huaroParsearPadronPatacancha, huaroParsearPadronTiaparo, huaroParsearPadronYanacocha, huaroSetDatosInstitucionales, HUARO_LICENCIA_TIAPARO, HUARO_LICENCIA_YANACOCHA, huaroLicenciaActual, HUARO_SIMULTANEOS_TIAPARO, huaroCaudalLicenciaPorTurnoMensual, huaroCronogramaCampana, HUARO_CAUDAL_ESQUEMA_PATACANCHA, huaroToposDesdeArea, huaroAplicarPerfil, huaroPerfilActual, HUARO_PERFILES, huaroClaveUsuario, huaroMasaDeAgua, huaroNormNombre, HUARO_MASA_AGUA, huaroCanalBocatoma, HUARO_CANAL_BOCATOMA,
        huaroDiasRiegoDefault, huaroNormalizarDiasRiego, huaroResumenDiasRiego,
        HUARO_DIAS_NOMBRE, HUARO_DIAS_ABREV,
        huaroProgramarBocatoma, huaroLunesDeLaSemana,
        huaroConstruirG1Html, huaroConstruirG2Html, huaroConstruirG3Html, huaroConstruirG4Html,
        _huaroDiaDelMes, _huaroFmtNum,
        huaroDocumentoImprimible,
    };
}
if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
        HUARO_HA_POR_TOPO, HUARO_H_POR_TOPO, HUARO_DIAS_SEMANA,
        HUARO_JUNTA, HUARO_SUBSECTOR, HUARO_COMISION_NOMBRE, HUARO_FUENTE, HUARO_AAA, HUARO_ALA,
        HUARO_VENTANA_PATACANCHA, HUARO_SIMULTANEOS_PATACANCHA, huaroCaudalReferenciaHuaro, huaroSetComiteActivo, huaroComiteActivo, huaroSubsectorTexto, huaroParsearTopos, huaroParsearPadronHoja, huaroParsearPadronPatacancha, huaroParsearPadronTiaparo, huaroParsearPadronYanacocha, huaroSetDatosInstitucionales, HUARO_LICENCIA_TIAPARO, HUARO_LICENCIA_YANACOCHA, huaroLicenciaActual, HUARO_SIMULTANEOS_TIAPARO, huaroCaudalLicenciaPorTurnoMensual, huaroCronogramaCampana, HUARO_CAUDAL_ESQUEMA_PATACANCHA, huaroToposDesdeArea, huaroAplicarPerfil, huaroPerfilActual, HUARO_PERFILES, huaroClaveUsuario, huaroMasaDeAgua, huaroNormNombre, HUARO_MASA_AGUA, huaroCanalBocatoma, HUARO_CANAL_BOCATOMA,
        huaroDiasRiegoDefault, huaroNormalizarDiasRiego, huaroResumenDiasRiego, HUARO_MIN_INICIO_DIA, HUARO_MIN_FIN_DIA,
        HUARO_DIAS_NOMBRE, HUARO_DIAS_ABREV,
        huaroProgramarBocatoma, huaroLunesDeLaSemana,
        huaroConstruirG1Html, huaroConstruirG2Html, huaroConstruirG3Html, huaroConstruirG4Html,
        _huaroDiaDelMes, _huaroFmtNum,
        huaroDocumentoImprimible,
    };
}
