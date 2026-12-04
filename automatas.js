// Malla: analizador léxico generado a partir de expresiones regulares, como lo hace Flex.
// 1. Cada token se describe con una expresión regular (REGLAS, en orden de prioridad).
// 2. Cada expresión se convierte en un AFN con la construcción de Thompson y se unen con un estado inicial nuevo.
// 3. El AFN se convierte en AFD con la construcción de subconjuntos (cerradura-ε y mover).
// 4. El AFD se minimiza refinando particiones (algoritmo de Moore).
// 5. El escáner recorre el texto con el AFD mínimo usando la regla del máximo bocado (maximal munch):
//    el lexema más largo gana y, si dos reglas reconocen el mismo lexema, gana la de mayor prioridad.
// Referencias: Aho, Lam, Sethi y Ullman, Compilers (2.ª ed.), §3.7 (Thompson y subconjuntos) y §3.9
//   (minimización); Thompson (1968); Moore (1956).
// Desarrollado con asistencia de Claude (Anthropic); ver REPORTE.md, sección 8.
(function (root) {
  'use strict';

  // Las reservadas no van como expresiones: se reconoce PALABRA y luego se busca en la tabla de reservadas.
  // Es lo mismo que hace la mayoría de escáneres reales y mantiene el autómata pequeño.
  const REGLAS = [
    { token: 'COMENTARIO', regex: '#[^\\n]*' },
    { token: 'CADENA', regex: '"[^"\\n]*"' },
    { token: 'CADENA_ABIERTA', regex: '"[^"\\n]*', error: true }, // cadena sin cerrar: L001
    { token: 'NUMERO', regex: '[0-9]+' },
    { token: 'DECIMAL', regex: '[0-9]+\\.[0-9]+' }, // notas de la historia académica
    { token: 'PALABRA', regex: '[A-Za-zÁÉÍÓÚÑáéíóúñ_][A-Za-z0-9ÁÉÍÓÚÑáéíóúñ_]*' },
    { token: 'LLAVE_IZQ', regex: '\\{' },
    { token: 'LLAVE_DER', regex: '\\}' },
    { token: 'COMA', regex: ',' },
    { token: 'ESPACIO', regex: '[ \\t\\r]+', ignorar: true },
    { token: 'SALTO', regex: '\\n', ignorar: true },
  ];
  const OTRO = '\u0000otro'; // representa a cualquier carácter que no aparece en ninguna expresión

  // ---------- 1. Expresiones regulares ----------
  // Sintaxis: | concatenación * + ? ( ) [conjunto] [^negado] rangos a-z . y escapes \n \t \r \\ \{ etc.
  function leerRegex(src) {
    let p = 0;
    const esc = (c) => ({ n: '\n', t: '\t', r: '\r' }[c] || c);
    const alt = () => { const ops = [cat()]; while (src[p] === '|') { p++; ops.push(cat()); } return ops.length === 1 ? ops[0] : { t: 'alt', ops }; };
    const cat = () => {
      const xs = [];
      while (p < src.length && src[p] !== '|' && src[p] !== ')') {
        let a = atomo();
        while ('*+?'.includes(src[p]) && p < src.length) a = { t: src[p++], e: a };
        xs.push(a);
      }
      return xs.length === 1 ? xs[0] : { t: 'cat', xs };
    };
    const atomo = () => {
      const c = src[p++];
      if (c === '(') { const e = alt(); if (src[p++] !== ')') throw new Error("Falta ')' en " + src); return e; }
      if (c === '[') {
        const neg = src[p] === '^'; if (neg) p++;
        const chars = new Set();
        while (p < src.length && src[p] !== ']') {
          let a = src[p++]; if (a === '\\') a = esc(src[p++]);
          if (src[p] === '-' && src[p + 1] !== ']' && p + 1 < src.length) {
            p++; let b = src[p++]; if (b === '\\') b = esc(src[p++]);
            for (let k = a.codePointAt(0); k <= b.codePointAt(0); k++) chars.add(String.fromCodePoint(k));
          } else chars.add(a);
        }
        if (src[p++] !== ']') throw new Error("Falta ']' en " + src);
        return { t: 'set', neg, chars };
      }
      if (c === '.') return { t: 'set', neg: true, chars: new Set(['\n']) };
      if (c === '\\') return { t: 'set', neg: false, chars: new Set([esc(src[p++])]) };
      return { t: 'set', neg: false, chars: new Set([c]) };
    };
    const r = alt();
    if (p < src.length) throw new Error(`Sobra '${src.slice(p)}' en ${src}`);
    return r;
  }

  // ---------- 2. Clases de caracteres ----------
  // Dos caracteres son equivalentes si pertenecen exactamente a los mismos conjuntos de todas las expresiones.
  // Así el alfabeto del autómata pasa de miles de caracteres a una docena de clases.
  function clasesDe(conjuntos) {
    const explicitos = new Set();
    for (const s of conjuntos) for (const c of s.chars) explicitos.add(c);
    const simbolos = [...explicitos, OTRO];
    const pertenece = (s, c) => (c === OTRO ? s.neg : s.chars.has(c) !== s.neg);
    const firma = new Map();
    for (const c of simbolos) {
      const f = conjuntos.map((s) => (pertenece(s, c) ? 1 : 0)).join('');
      if (!firma.has(f)) firma.set(f, []);
      firma.get(f).push(c);
    }
    const clases = [...firma.values()].map((chars, id) => ({ id, chars, etiqueta: etiqueta(chars) }));
    // orden legible: letras, dígitos, signos, espacios, otro
    const peso = (c) => { const x = c.chars[0]; return x === OTRO ? 9 : /\p{L}|_/u.test(x) ? 0 : /\d/.test(x) ? 1 : /\s/.test(x) ? 3 : 2; };
    clases.sort((a, b) => peso(a) - peso(b) || a.chars[0].localeCompare(b.chars[0]));
    clases.forEach((c, i) => { c.id = i; });
    const deChar = new Map();
    for (const cl of clases) for (const c of cl.chars) deChar.set(c, cl.id);
    const otro = deChar.get(OTRO);
    return { clases, claseDe: (ch) => (deChar.has(ch) ? deChar.get(ch) : otro), contiene: (s, cl) => pertenece(s, clases[cl].chars[0]) };
  }
  function etiqueta(chars) {
    if (chars.includes(OTRO)) return chars.length > 1 ? 'otro' : 'otro';
    const nombre = { '\n': '\\n', '\t': '\\t', '\r': '\\r', ' ': '␣' };
    if (chars.length > 6 && chars.every((c) => /\p{L}|_/u.test(c))) return 'letra';
    if (chars.length > 1 && chars.every((c) => /\d/.test(c))) return chars.length === 10 ? 'dígito' : chars.join('');
    const cp = chars.map((c) => c.codePointAt(0)).sort((a, b) => a - b), partes = [];
    for (let i = 0; i < cp.length; i++) {
      let j = i; while (j + 1 < cp.length && cp[j + 1] === cp[j] + 1) j++;
      const f = (k) => nombre[String.fromCodePoint(k)] || String.fromCodePoint(k);
      partes.push(j - i >= 2 ? `${f(cp[i])}-${f(cp[j])}` : j > i ? f(cp[i]) + f(cp[j]) : f(cp[i]));
      i = j;
    }
    return partes.join(' ');
  }

  // ---------- 3. Construcción de Thompson ----------
  // Cada fragmento tiene un estado de entrada y uno de salida; los conectores son transiciones ε.
  function thompson(reglas) {
    const trans = [], conjuntos = [];
    let n = 0;
    const nuevo = () => n++;
    const arco = (de, a, conj) => trans.push({ de, a, conj }); // conj = índice del conjunto, o null para ε
    function frag(e) {
      if (e.t === 'set') { const i = nuevo(), f = nuevo(); conjuntos.push(e); arco(i, f, conjuntos.length - 1); return { i, f }; }
      if (e.t === 'cat') { const fs = e.xs.map(frag); for (let k = 0; k + 1 < fs.length; k++) arco(fs[k].f, fs[k + 1].i, null); return { i: fs[0].i, f: fs[fs.length - 1].f }; }
      if (e.t === 'alt') { const i = nuevo(), f = nuevo(); for (const x of e.ops.map(frag)) { arco(i, x.i, null); arco(x.f, f, null); } return { i, f }; }
      const a = frag(e.e), i = nuevo(), f = nuevo();
      arco(i, a.i, null); arco(a.f, f, null);
      if (e.t === '*' || e.t === '?') arco(i, f, null);
      if (e.t === '*' || e.t === '+') arco(a.f, a.i, null);
      return { i, f };
    }
    const inicio = nuevo(), acepta = new Map(), porRegla = [];
    reglas.forEach((r, prioridad) => {
      const desde = n, f = frag(leerRegex(r.regex));
      arco(inicio, f.i, null);
      acepta.set(f.f, prioridad);
      porRegla.push({ inicio: f.i, fin: f.f, estados: n - desde });
    });
    return { n, inicio, trans, conjuntos, acepta, porRegla };
  }

  // ---------- 4. Construcción de subconjuntos ----------
  function subconjuntos(afn, cl) {
    const eps = Array.from({ length: afn.n }, () => []), sim = Array.from({ length: afn.n }, () => []);
    for (const t of afn.trans) (t.conj === null ? eps : sim)[t.de].push(t);
    const cerradura = (S) => {
      const pila = [...S], vistos = new Set(S);
      while (pila.length) for (const t of eps[pila.pop()]) if (!vistos.has(t.a)) { vistos.add(t.a); pila.push(t.a); }
      return [...vistos].sort((a, b) => a - b);
    };
    const mover = (S, c) => { const r = new Set(); for (const s of S) for (const t of sim[s]) if (cl.contiene(afn.conjuntos[t.conj], c)) r.add(t.a); return [...r]; };
    const estados = [], indice = new Map(), mueve = [];
    const agregar = (S) => {
      const k = S.join(',');
      if (!indice.has(k)) {
        indice.set(k, estados.length);
        const prios = S.filter((s) => afn.acepta.has(s)).map((s) => afn.acepta.get(s));
        estados.push({ afn: S, acepta: prios.length ? Math.min(...prios) : null }); mueve.push(null);
      }
      return indice.get(k);
    };
    const inicio = agregar(cerradura([afn.inicio]));
    for (let i = 0; i < estados.length; i++) {
      mueve[i] = new Map();
      for (const c of cl.clases) {
        const M = mover(estados[i].afn, c.id);
        if (M.length) mueve[i].set(c.id, agregar(cerradura(M))); // sin transición = estado de error implícito
      }
    }
    return { estados: estados.map((e, i) => ({ ...e, mueve: mueve[i] })), inicio };
  }

  // ---------- 5. Minimización (Moore) ----------
  // Partición inicial: los estados se agrupan por el token que aceptan (o no aceptan).
  // Se refina mientras dos estados del mismo grupo vayan, con alguna clase, a grupos distintos.
  function minimizar(afd, nClases) {
    let grupo = afd.estados.map((e) => (e.acepta === null ? -1 : e.acepta));
    const normal = (g) => { const m = new Map(); return g.map((x) => { if (!m.has(x)) m.set(x, m.size); return m.get(x); }); };
    grupo = normal(grupo);
    const rondas = [new Set(grupo).size]; // tamaño de la partición inicial y luego de cada ronda
    for (;;) {
      const firma = afd.estados.map((e, i) => grupo[i] + '|' + Array.from({ length: nClases }, (_, c) => (e.mueve.has(c) ? grupo[e.mueve.get(c)] : '-')).join(','));
      const nuevo = normal(firma);
      rondas.push(new Set(nuevo).size);
      if (new Set(nuevo).size === new Set(grupo).size) break;
      grupo = nuevo;
    }
    // renumera por orden de recorrido desde el inicio para que el dibujo sea estable
    const orden = new Map(), cola = [grupo[afd.inicio]];
    orden.set(grupo[afd.inicio], 0);
    const rep = new Map(); afd.estados.forEach((e, i) => { if (!rep.has(grupo[i])) rep.set(grupo[i], i); });
    while (cola.length) {
      const g = cola.shift(), e = afd.estados[rep.get(g)];
      for (const c of [...e.mueve.keys()].sort((a, b) => a - b)) { const h = grupo[e.mueve.get(c)]; if (!orden.has(h)) { orden.set(h, orden.size); cola.push(h); } }
    }
    const estados = [...orden.entries()].sort((a, b) => a[1] - b[1]).map(([g]) => {
      const e = afd.estados[rep.get(g)], mueve = new Map();
      for (const [c, d] of e.mueve) mueve.set(c, orden.get(grupo[d]));
      return { acepta: e.acepta, mueve, de: afd.estados.map((_, i) => i).filter((i) => grupo[i] === g) };
    });
    return { estados, inicio: 0, rondas };
  }

  // ---------- Generador ----------
  function generar(reglas = REGLAS) {
    const afn = thompson(reglas), cl = clasesDe(afn.conjuntos);
    const afd = subconjuntos(afn, cl), min = minimizar(afd, cl.clases.length);
    return { reglas, afn, clases: cl, afd, min };
  }
  // Autómatas de una sola regla (para dibujarlos paso a paso).
  function generarUna(regla) {
    const afn = thompson([regla]), cl = clasesDe(afn.conjuntos);
    const afd = subconjuntos(afn, cl), min = minimizar(afd, cl.clases.length);
    return { reglas: [regla], afn, clases: cl, afd, min };
  }

  // ---------- 6. Escáner ----------
  // Produce exactamente la misma salida que lex() de malla.js: tokens con posición y errores L001/L002.
  function crearEscaner(Malla, A) {
    A = A || generar();
    const { min, clases, reglas } = A;
    return function lex(src) {
      const tokens = [], errors = [];
      let i = 0, line = 1, col = 1;
      while (i < src.length) {
        let s = min.inicio, j = i, ultimo = -1, regla = null;
        while (j < src.length) {
          const d = min.estados[s].mueve.get(clases.claseDe(src[j]));
          if (d === undefined) break;
          s = d; j++;
          if (min.estados[s].acepta !== null) { ultimo = j; regla = reglas[min.estados[s].acepta]; }
        }
        const start = i, l = line, c = col;
        if (ultimo < 0) { // ninguna regla reconoce nada: carácter inválido
          const ch = src[i]; i++; col++;
          tokens.push({ type: 'ERROR', value: ch, start, end: i, line: l, col: c });
          errors.push({ sev: 'error', code: 'L002', fase: 'léxico', msg: `Carácter inesperado '${ch}'`, hint: 'El lenguaje solo usa palabras, números, cadenas, llaves y comas.', line: l, col: c, start, end: i });
          continue;
        }
        i = ultimo;
        const lexema = src.slice(start, i);
        if (regla.token === 'SALTO') { line++; col = 1; continue; }
        col += i - start;
        if (regla.ignorar) continue;
        const push = (type, value) => tokens.push({ type, value, start, end: i, line: l, col: c });
        if (regla.token === 'CADENA') push('CADENA', lexema.slice(1, -1));
        else if (regla.token === 'CADENA_ABIERTA') {
          push('ERROR', lexema);
          errors.push({ sev: 'error', code: 'L001', fase: 'léxico', msg: 'Cadena sin cerrar', hint: 'Agrega la comilla de cierre " antes del fin de línea.', line: l, col: c, start, end: i });
        } else if (regla.token === 'NUMERO' || regla.token === 'DECIMAL') push(regla.token, Number(lexema));
        else if (regla.token === 'PALABRA') {
          const base = Malla.sinTildes(lexema);
          if (lexema === lexema.toLowerCase() && Malla.KEYWORDS.has(base)) push('RESERVADA', base); else push('ID', lexema);
        } else push(regla.token, lexema);
      }
      tokens.push({ type: 'EOF', value: '', start: i, end: i, line, col });
      return { tokens, errors };
    };
  }

  // Recorrido de una palabra por el AFD mínimo (para el simulador de la interfaz).
  function recorrer(A, palabra) {
    const { min, clases, reglas } = A, pasos = [];
    let s = min.inicio, ultimo = null;
    for (let j = 0; j < palabra.length; j++) {
      const c = clases.claseDe(palabra[j]), d = min.estados[s].mueve.get(c);
      pasos.push({ de: s, ch: palabra[j], clase: clases.clases[c].etiqueta, a: d === undefined ? null : d });
      if (d === undefined) break;
      s = d;
      if (min.estados[s].acepta !== null) ultimo = { hasta: j + 1, token: reglas[min.estados[s].acepta].token };
    }
    return { pasos, ultimo, completa: pasos.length === palabra.length && pasos.every((p) => p.a !== null) };
  }

  const api = { REGLAS, OTRO, leerRegex, clasesDe, thompson, subconjuntos, minimizar, generar, generarUna, crearEscaner, recorrer };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Automatas = api;
})(typeof window !== 'undefined' ? window : globalThis);
