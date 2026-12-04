// Malla: análisis de la gramática y parser LL(1) dirigido por tabla.
// 1. Lee la gramática EBNF de malla.js (constante GRAMATICA) y la pasa a BNF.
// 2. Calcula anulables, FIRST y FOLLOW por punto fijo y construye la tabla LL(1).
// 3. Si ninguna celda tiene dos producciones, la gramática es LL(1).
// 4. Un parser genérico (pila + tabla) analiza los tokens del léxico, construye el árbol concreto
//    y lo convierte al mismo árbol abstracto que produce el descenso recursivo de malla.js.
// Referencias: Aho, Lam, Sethi y Ullman, Compilers (2.ª ed.), §4.4: FIRST, FOLLOW, tablas LL(1)
//   y recuperación en modo pánico (§4.4.5).
// Desarrollado con asistencia de Claude (Anthropic); ver REPORTE.md, sección 8.
(function (root) {
  'use strict';
  const EPS = 'ε', FIN = '$';

  // ---------- 1. Lectura de la gramática EBNF ----------
  // Terminales: 'palabra' entre comillas o nombre en MAYÚSCULAS (ID, CADENA, NUMERO). No terminales: minúsculas.
  function leerEBNF(texto) {
    const reglas = [], errores = [];
    texto.split('\n').forEach((linea, i) => {
      const sinComentario = linea.replace(/\/\/.*$/, '').trim();
      if (!sinComentario) return;
      const m = sinComentario.match(/^([a-z_][a-z0-9_]*)\s*(?:→|->|::=)\s*(.*)$/);
      if (!m) { errores.push({ linea: i + 1, msg: `No se entiende la línea: ${sinComentario}` }); return; }
      try { reglas.push({ lhs: m[1], expr: expresion(m[2]), texto: m[2].trim(), linea: i + 1 }); }
      catch (e) { errores.push({ linea: i + 1, msg: e.message }); }
    });
    return { reglas, errores };
  }
  function expresion(src) { // descenso recursivo sobre la propia notación EBNF
    const toks = src.match(/'[^']*'|[A-Za-z_][A-Za-z0-9_]*|[|()*?+]|\S/g) || [];
    let p = 0;
    const alt = () => {
      const opciones = [sec()];
      while (toks[p] === '|') { p++; opciones.push(sec()); }
      return { t: 'alt', opciones };
    };
    const sec = () => {
      const items = [];
      while (p < toks.length && toks[p] !== '|' && toks[p] !== ')') {
        let e = atomo();
        while ('*?+'.includes(toks[p]) && toks[p]) e = { t: { '*': 'rep', '?': 'opt', '+': 'mas' }[toks[p++]], e };
        items.push(e);
      }
      return { t: 'sec', items };
    };
    const atomo = () => {
      const x = toks[p++];
      if (x === '(') { const a = alt(); if (toks[p++] !== ')') throw new Error("Falta ')'"); return a; }
      if (x[0] === "'") return { t: 'T', v: x };
      if (/^[A-Z][A-Z0-9_]*$/.test(x)) return { t: 'T', v: x };
      if (/^[a-z_]/.test(x)) return { t: 'N', v: x };
      throw new Error(`Símbolo inesperado: ${x}`);
    };
    const r = alt();
    if (p < toks.length) throw new Error(`Sobra: ${toks.slice(p).join(' ')}`);
    return r;
  }

  // ---------- 2. EBNF → BNF ----------
  // X*  ⇒  N → X N | ε        X?  ⇒  N → X | ε        X+  ⇒  X N  con N → X N | ε        (A | B)  ⇒  N → A | B
  // Los no terminales nuevos se llaman <regla>_<k> y se marcan como auxiliares.
  function aBNF(reglas) {
    const prods = [], aux = new Map(), cuenta = new Map();
    const nuevo = (lhs, origen) => {
      const k = (cuenta.get(lhs) || 0) + 1; cuenta.set(lhs, k);
      const n = `${lhs}_${k}`; aux.set(n, origen); return n;
    };
    const mostrar = (e) => {
      if (e.t === 'T' || e.t === 'N') return e.v;
      if (e.t === 'sec') return e.items.map(mostrar).join(' ');
      if (e.t === 'alt') return e.opciones.length > 1 ? '(' + e.opciones.map(mostrar).join(' | ') + ')' : mostrar(e.opciones[0]);
      const interno = e.e.t === 'alt' && e.e.opciones.length === 1 ? e.e.opciones[0] : e.e;
      const s = mostrar(interno); return (interno.t === 'sec' && interno.items.length > 1 ? '(' + s + ')' : s) + { rep: '*', opt: '?', mas: '+' }[e.t];
    };
    // devuelve la secuencia de símbolos BNF que representa e dentro de una producción de 'base'
    function simbolos(e, base) {
      if (e.t === 'T' || e.t === 'N') return [e.v];
      if (e.t === 'sec') return e.items.flatMap((x) => simbolos(x, base));
      if (e.t === 'alt') {
        if (e.opciones.length === 1) return simbolos(e.opciones[0], base);
        const n = nuevo(base, mostrar(e));
        for (const o of e.opciones) prods.push({ lhs: n, rhs: simbolos(o, base) });
        return [n];
      }
      const n = nuevo(base, mostrar(e));
      const cuerpos = e.e.t === 'alt' ? e.e.opciones : [e.e];
      if (e.t === 'opt') { for (const c of cuerpos) prods.push({ lhs: n, rhs: simbolos(c, base) }); prods.push({ lhs: n, rhs: [] }); return [n]; }
      for (const c of cuerpos) prods.push({ lhs: n, rhs: [...simbolos(c, base), n] });
      prods.push({ lhs: n, rhs: [] });
      return e.t === 'mas' ? [...cuerpos.length === 1 ? simbolos(cuerpos[0], base) : simbolos(e.e, base), n] : [n];
    }
    for (const r of reglas) {
      const ops = r.expr.opciones;
      for (const o of ops) prods.push({ lhs: r.lhs, rhs: simbolos(o, r.lhs) });
    }
    // orden estable: cada regla original seguida de sus auxiliares
    const orden = [];
    for (const r of reglas) { if (!orden.includes(r.lhs)) orden.push(r.lhs); for (const a of aux.keys()) if (a.startsWith(r.lhs + '_') && !orden.includes(a)) orden.push(a); }
    for (const p of prods) if (!orden.includes(p.lhs)) orden.push(p.lhs);
    prods.sort((a, b) => orden.indexOf(a.lhs) - orden.indexOf(b.lhs));
    prods.forEach((p, i) => { p.id = i; });
    return { prods, aux, noTerminales: orden };
  }

  // ---------- 3. Anulables, FIRST, FOLLOW y tabla ----------
  function analizar(texto) {
    const { reglas, errores } = leerEBNF(texto);
    const { prods, aux, noTerminales } = aBNF(reglas);
    const NT = new Set(noTerminales);
    const terminales = new Set();
    for (const p of prods) for (const s of p.rhs) if (!NT.has(s)) terminales.add(s);
    // símbolos usados que no tienen regla
    const indefinidos = [...terminales].filter((s) => /^[a-z]/.test(s));
    for (const s of indefinidos) { errores.push({ msg: `El no terminal ${s} se usa pero no tiene regla` }); terminales.delete(s); }
    const inicial = reglas.length ? reglas[0].lhs : null;

    const anulable = new Set();
    let cambio = true;
    while (cambio) {
      cambio = false;
      for (const p of prods) if (!anulable.has(p.lhs) && p.rhs.every((s) => anulable.has(s))) { anulable.add(p.lhs); cambio = true; }
    }
    const FIRST = new Map(noTerminales.map((n) => [n, new Set()]));
    const firstSec = (sec) => { // FIRST de una secuencia; incluye ε si toda la secuencia es anulable
      const r = new Set();
      for (const s of sec) {
        if (!NT.has(s)) { r.add(s); return r; }
        for (const x of FIRST.get(s)) r.add(x);
        if (!anulable.has(s)) return r;
      }
      r.add(EPS); return r;
    };
    cambio = true;
    let iterFirst = 0;
    while (cambio) {
      cambio = false; iterFirst++;
      for (const p of prods) {
        const F = FIRST.get(p.lhs);
        for (const x of firstSec(p.rhs)) if (x !== EPS && !F.has(x)) { F.add(x); cambio = true; }
      }
    }
    for (const n of anulable) FIRST.get(n).add(EPS);
    const FOLLOW = new Map(noTerminales.map((n) => [n, new Set()]));
    if (inicial) FOLLOW.get(inicial).add(FIN);
    cambio = true;
    let iterFollow = 0;
    while (cambio) {
      cambio = false; iterFollow++;
      for (const p of prods) p.rhs.forEach((s, i) => {
        if (!NT.has(s)) return;
        const resto = firstSec(p.rhs.slice(i + 1)), F = FOLLOW.get(s);
        for (const x of resto) if (x !== EPS && !F.has(x)) { F.add(x); cambio = true; }
        if (resto.has(EPS)) for (const x of FOLLOW.get(p.lhs)) if (!F.has(x)) { F.add(x); cambio = true; }
      });
    }
    // tabla: M[A][a] = producciones
    const tabla = new Map(noTerminales.map((n) => [n, new Map()]));
    const poner = (A, a, p) => { const fila = tabla.get(A); if (!fila.has(a)) fila.set(a, []); if (!fila.get(a).includes(p)) fila.get(a).push(p); };
    for (const p of prods) {
      const F = firstSec(p.rhs);
      for (const a of F) if (a !== EPS) poner(p.lhs, a, p);
      if (F.has(EPS)) for (const b of FOLLOW.get(p.lhs)) poner(p.lhs, b, p);
    }
    const conflictos = [];
    for (const [A, fila] of tabla) for (const [a, ps] of fila) if (ps.length > 1) {
      const tipo = ps.filter((p) => !firstSec(p.rhs).has(EPS) || firstSec(p.rhs).has(a)).length > 1 ? 'FIRST/FIRST' : 'FIRST/FOLLOW';
      conflictos.push({ A, a, prods: ps, tipo });
    }
    // recursión por la izquierda directa (la causa más común de conflictos)
    const recIzq = prods.filter((p) => p.rhs[0] === p.lhs).map((p) => p.lhs);
    const alcanzables = new Set(inicial ? [inicial] : []);
    cambio = true;
    while (cambio) { cambio = false; for (const p of prods) if (alcanzables.has(p.lhs)) for (const s of p.rhs) if (NT.has(s) && !alcanzables.has(s)) { alcanzables.add(s); cambio = true; } }
    const inalcanzables = noTerminales.filter((n) => !alcanzables.has(n));
    const listaT = [...terminales].sort((a, b) => orden(a) - orden(b) || a.localeCompare(b));
    listaT.push(FIN);
    return {
      reglas, errores, prods, aux, noTerminales, terminales: listaT, inicial, anulable, FIRST, FOLLOW, tabla, conflictos,
      recursionIzquierda: [...new Set(recIzq)], inalcanzables, iteraciones: { first: iterFirst, follow: iterFollow },
      esLL1: !conflictos.length && !errores.length, firstSec,
    };
  }
  const orden = (t) => (t[0] === "'" ? (/^'[a-z]/.test(t) ? 1 : 2) : 0); // ID/CADENA/NUMERO, luego palabras, luego signos

  const textoProd = (p) => `${p.lhs} → ${p.rhs.length ? p.rhs.join(' ') : EPS}`;

  // ---------- 4. Parser LL(1) dirigido por tabla ----------
  // Traduce un token del léxico de malla.js al nombre de terminal que usa la gramática.
  function terminal(t) {
    if (t.type === 'RESERVADA') return `'${t.value}'`;
    if (t.type === 'LLAVE_IZQ') return "'{'";
    if (t.type === 'LLAVE_DER') return "'}'";
    if (t.type === 'COMA') return "','";
    if (t.type === 'EOF') return FIN;
    return t.type; // ID, CADENA, NUMERO
  }
  const mostrarTok = (t) => (t.type === 'EOF' ? '$' : t.type === 'CADENA' ? `"${t.value}"` : String(t.value));

  // Recuperación de errores en modo pánico (Aho et al., 4.4.5): si no hay entrada en la tabla,
  // se descartan tokens hasta uno de FOLLOW(A) (y entonces se saca A de la pila) o de FIRST(A) (y se reintenta).
  function parseLL1(tokensLexer, G, opciones = {}) {
    const maxPasos = opciones.maxPasos || 20000, guardarTraza = opciones.traza !== false;
    const toks = tokensLexer.filter((t) => t.type !== 'COMENTARIO' && t.type !== 'ERROR');
    const NT = new Set(G.noTerminales), raiz = { hijos: [] }, errores = [], traza = [];
    const pila = [{ s: FIN }, { s: G.inicial, padre: raiz }];
    let p = 0, pasos = 0;
    const err = (msg, hint, t) => errores.push({ sev: 'error', code: 'S101', fase: 'sintaxis LL(1)', msg, hint, line: t.line, col: t.col, start: t.start, end: Math.max(t.end, t.start + 1) });
    let foto = null; // pila y entrada antes de cada acción, como en la tabla de clase
    const anotar = (accion, extra) => { if (foto) traza.push({ ...foto, accion, ...extra }); };
    while (pasos++ < maxPasos) {
      const X = pila[pila.length - 1], t = toks[p], a = terminal(t);
      foto = guardarTraza && traza.length < (opciones.maxTraza || 4000)
        ? { pila: pila.map((x) => x.s).reverse().join(' '), entrada: toks.slice(p, p + 6).map(mostrarTok).join(' ') + (p + 6 < toks.length ? ' …' : '') } : null;
      if (X.s === FIN) {
        if (a === FIN) { anotar('aceptar', { tipo: 'aceptar' }); break; }
        err(`Sobra ${mostrarTok(t)} después del final del programa`, 'Revisa que todas las llaves estén balanceadas.', t);
        anotar(`error: se descarta ${mostrarTok(t)}`, { tipo: 'error' }); p++; continue;
      }
      if (!NT.has(X.s)) { // terminal en la cima
        if (X.s === a) { anotar(`emparejar ${a}`, { tipo: 'emparejar' }); X.padre.hijos.push({ tok: t, s: a }); pila.pop(); p++; }
        else {
          err(`Se esperaba ${X.s} y se encontró ${mostrarTok(t)}`, `La tabla LL(1) exige ${X.s} en esta posición.`, t);
          anotar(`error: se esperaba ${X.s}; se saca de la pila`, { tipo: 'error' }); pila.pop();
        }
        continue;
      }
      const celda = G.tabla.get(X.s).get(a);
      if (celda && celda.length) {
        const prod = celda[0], nodo = { s: X.s, prod: prod.id, hijos: [] };
        X.padre.hijos.push(nodo); pila.pop();
        for (let i = prod.rhs.length - 1; i >= 0; i--) pila.push({ s: prod.rhs[i], padre: nodo });
        anotar(textoProd(prod), { tipo: 'expandir', prod: prod.id });
        continue;
      }
      const esperados = [...G.tabla.get(X.s).keys()];
      err(`Se encontró ${mostrarTok(t)} y se esperaba ${esperados.length > 6 ? 'una declaración' : 'uno de: ' + esperados.join(', ')}`, `En la fila ${X.s} de la tabla solo hay entradas para: ${esperados.join(' ')}`, t);
      if (G.FOLLOW.get(X.s).has(a) || a === FIN) { anotar(`error: ${a} ∈ FOLLOW(${X.s}); se saca ${X.s}`, { tipo: 'error' }); pila.pop(); }
      else { anotar(`error: se descarta ${mostrarTok(t)}`, { tipo: 'error' }); p++; }
    }
    return { arbol: raiz.hijos[0] || null, errores, traza, pasos: Math.min(pasos, maxPasos), ok: !errores.length };
  }

  // ---------- 5. Árbol concreto → árbol abstracto ----------
  // Los no terminales auxiliares (los creados al pasar a BNF) se aplanan dentro de su padre;
  // así cada nodo queda con la misma forma que la regla EBNF y la conversión es directa.
  function aplanar(n, G) {
    const hijos = [];
    for (const h of n.hijos) {
      if (h.tok) hijos.push(h);
      else if (G.aux.has(h.s)) hijos.push(...aplanar(h, G).hijos);
      else hijos.push(aplanar(h, G));
    }
    return { s: n.s, hijos };
  }
  const pos = (t) => ({ line: t.line, col: t.col, start: t.start, end: t.end });
  function construirAST(arbol, G) {
    const raiz = aplanar(arbol, G);
    const toks = (n) => n.hijos.filter((h) => h.tok).map((h) => h.tok);
    const nodos = (n, s) => n.hijos.filter((h) => !h.tok && (!s || h.s === s));
    const trasPalabra = (n, w) => { const i = n.hijos.findIndex((h) => h.tok && h.tok.type === 'RESERVADA' && h.tok.value === w); return i < 0 ? null : n.hijos[i + 1]; };
    const conv = {
      externa(n) { const [, id, nom] = toks(n); return { type: 'Externa', id: id.value, nombre: nom.value, ...pos(id) }; },
      componente(n) {
        const [kw, nom] = toks(n), ex = nodos(n, 'exige')[0];
        return { type: 'Componente', nombre: nom.value, exige: ex ? { valor: toks(ex)[1].value, ...pos(toks(ex)[1]) } : null, hijos: cuerpo(n), line: kw.line };
      },
      agrupacion(n) {
        const [kw, nom] = toks(n), ex = nodos(n, 'exige')[0];
        return { type: 'Agrupacion', nombre: nom.value, exige: ex ? { valor: toks(ex)[1].value, ...pos(toks(ex)[1]) } : null, hijos: cuerpo(n), line: kw.line };
      },
      elige(n) {
        const t = toks(n), num = t[1], cad = t.find((x) => x.type === 'CADENA');
        return { type: 'Elige', creditos: num.value, nombre: cad ? cad.value : null, hijos: cuerpo(n), ...pos(num) };
      },
      incluye(n) { return { type: 'Incluye', refs: toks(n).filter((t) => t.type === 'ID').map((t) => ({ type: 'Ref', id: t.value, ...pos(t) })) }; },
      materia(n) {
        const [kw, id, nom, cr] = toks(n), cod = trasPalabra(n, 'codigo'), req = nodos(n, 'requisitos')[0], par = nodos(n, 'paridad')[0];
        const iCo = n.hijos.findIndex((h) => h.tok && h.tok.type === 'RESERVADA' && h.tok.value === 'correquisito');
        const correquisitos = iCo < 0 ? [] : n.hijos.slice(iCo + 1).filter((h) => h.tok && h.tok.type === 'ID').map((h) => ({ type: 'Ref', id: h.tok.value, ...pos(h.tok) }));
        const oferta = par ? { valor: toks(par)[0].value, ...pos(toks(par)[0]) } : null;
        return { type: 'Materia', id: id.value, nombre: nom.value, creditos: cr.value, codigo: cod ? cod.tok.value : null, requiere: req ? requisitos(req) : [], correquisitos, oferta,
          line: kw.line, col: id.col, start: id.start, end: id.end, crTok: pos(cr) };
      },
      libre(n) { const num = toks(n)[1]; return { type: 'Libre', creditos: num.value, ...pos(num) }; },
      plan(n) { const cad = toks(n)[1]; return { type: 'Plan', nombre: cad.value, hijos: nodos(n, 'semestre').map(semestre), ...pos(cad) }; },
      equivale(n) {
        const t = toks(n), corte = t.findIndex((x) => x.type === 'RESERVADA' && x.value === 'a');
        const refs = (xs) => xs.filter((x) => x.type === 'ID').map((x) => ({ type: 'Ref', id: x.value, ...pos(x) }));
        return { type: 'Equivale', viejas: refs(t.slice(1, corte)), nuevas: refs(t.slice(corte + 1)), ...pos(t[0]) };
      },
      historia(n) { const cad = toks(n)[1]; return { type: 'Historia', nombre: cad.value, hijos: nodos(n).map((h) => conv[h.s](h)), ...pos(cad) }; },
      aprobada(n) { const [, id, nota] = toks(n); return { type: 'Aprobada', id: id.value, nota: nota ? { valor: nota.value, ...pos(nota) } : null, ...pos(id) }; },
      semestres(n) { const num = toks(n)[1]; return { type: 'Semestres', n: num.value, ...pos(num) }; },
    };
    function cuerpo(n) { return nodos(n).filter((h) => h.s !== 'exige').map((h) => conv[h.s](h)); }
    function requisitos(n) { return nodos(n, 'clausula').map((c) => ({ type: 'Clausula', alts: nodos(c, 'alternativa').map(alternativa) })); }
    function alternativa(n) {
      const t = toks(n);
      if (t[0].type === 'ID') return { type: 'Ref', id: t[0].value, ...pos(t[0]) };
      const de = t.find((x) => x.type === 'CADENA');
      return { type: 'Creditos', n: t[0].value, de: de ? de.value : null, ...pos(t[0]) };
    }
    function semestre(n) {
      const kw = toks(n)[0];
      const items = nodos(n, 'item').map((it) => {
        const t = toks(it);
        return t[0].type === 'ID' ? { type: 'Ref', id: t[0].value, ...pos(t[0]) } : { type: 'LibreItem', n: t[1].value, ...pos(t[1]) };
      });
      return { type: 'Semestre', items, ...pos(kw) };
    }
    const ast = { type: 'Programa', carrera: null, tope: null, minimo: null, exige: null, cuerpo: [], planes: [], equivalencias: [], historias: [] };
    for (const d of nodos(raiz, 'decl')) {
      const h = d.hijos[0], t = toks(h);
      if (h.s === 'carrera') ast.carrera = { type: 'Carrera', nombre: t[1].value, line: t[0].line };
      else if (h.s === 'tope' || h.s === 'minimo' || h.s === 'exige') ast[h.s] = { type: h.s[0].toUpperCase() + h.s.slice(1), valor: t[1].value, ...pos(t[1]) };
      else if (h.s === 'plan') ast.planes.push(conv.plan(h));
      else if (h.s === 'equivale') ast.equivalencias.push(conv.equivale(h));
      else if (h.s === 'historia') ast.historias.push(conv.historia(h));
      else ast.cuerpo.push(conv[h.s](h));
    }
    return ast;
  }

  // Comparación estructural de dos árboles (orden de claves indiferente).
  function canonico(x) {
    if (Array.isArray(x)) return '[' + x.map(canonico).join(',') + ']';
    if (x && typeof x === 'object') return '{' + Object.keys(x).filter((k) => x[k] !== undefined).sort().map((k) => JSON.stringify(k) + ':' + canonico(x[k])).join(',') + '}';
    return JSON.stringify(x);
  }
  // Primer punto donde dos árboles difieren (para depurar).
  function diferencia(a, b, ruta = 'ast') {
    if (canonico(a) === canonico(b)) return null;
    if (a && b && typeof a === 'object' && typeof b === 'object') {
      for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) { const d = diferencia(a[k], b[k], `${ruta}.${k}`); if (d) return d; }
    }
    return `${ruta}: ${canonico(a)} ≠ ${canonico(b)}`;
  }

  // Analiza un programa con los dos parsers y compara los árboles.
  function compararParsers(Malla, src, G) {
    G = G || analizar(Malla.GRAMATICA);
    const lx = Malla.lex(src), rd = Malla.parse(lx.tokens), ll = parseLL1(lx.tokens, G, { traza: false });
    const astLL = ll.arbol && ll.ok ? construirAST(ll.arbol, G) : null;
    return { rd, ll, astLL, iguales: !!astLL && !rd.errors.length && canonico(rd.ast) === canonico(astLL), diferencia: astLL ? diferencia(rd.ast, astLL) : null };
  }

  const api = { analizar, parseLL1, construirAST, compararParsers, canonico, diferencia, textoProd, terminal, EPS, FIN };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Gramatica = api;
})(typeof window !== 'undefined' ? window : globalThis);
