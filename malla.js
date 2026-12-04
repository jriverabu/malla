// Malla v2: compilador de pénsum. Núcleo sin dependencias (navegador y Node).
// Fases: lex -> parse -> analyze -> plan / verifyPlan -> codegen
// Referencias: Nystrom, Crafting Interpreters (léxico y parser a mano, recuperación de errores);
//   Cooper y Torczon, Engineering a Compiler, cap. 12 (planificación por lista con ruta crítica);
//   Tarjan (1972), componentes fuertemente conexas; Damerau (1964), sugerencias por distancia de edición.
// Desarrollado con asistencia de Claude (Anthropic); ver REPORTE.md, sección 8.
(function (root) {
  'use strict';

  const KEYWORDS = new Set(['carrera', 'tope', 'minimo', 'exige', 'creditos', 'componente', 'agrupacion', 'area', 'elige', 'incluye',
    'materia', 'codigo', 'requiere', 'o', 'y', 'de', 'libre', 'externa', 'plan', 'semestre', 'correquisito', 'oferta', 'par', 'impar', 'equivale', 'a', 'historia', 'aprobada', 'semestres']);
  const sinTildes = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '');
  const clave = (s) => sinTildes(String(s)).toLowerCase().trim();

  // ---------- 1. Análisis léxico ----------
  function lex(src) {
    const tokens = [], errors = [];
    let i = 0, line = 1, col = 1;
    const push = (type, value, start, l, c) => tokens.push({ type, value, start, end: i, line: l, col: c });
    const isIdStart = (ch) => /[A-Za-zÁÉÍÓÚÑáéíóúñ_]/.test(ch);
    const isId = (ch) => /[A-Za-z0-9ÁÉÍÓÚÑáéíóúñ_]/.test(ch);
    while (i < src.length) {
      const ch = src[i], start = i, l = line, c = col;
      if (ch === '\n') { i++; line++; col = 1; continue; }
      if (ch === ' ' || ch === '\t' || ch === '\r') { i++; col++; continue; }
      if (ch === '#') {
        while (i < src.length && src[i] !== '\n') i++;
        col += i - start; push('COMENTARIO', src.slice(start, i), start, l, c); continue;
      }
      if (ch === '"') {
        i++;
        while (i < src.length && src[i] !== '"' && src[i] !== '\n') i++;
        if (src[i] === '"') { i++; col += i - start; push('CADENA', src.slice(start + 1, i - 1), start, l, c); }
        else {
          col += i - start; push('ERROR', src.slice(start, i), start, l, c);
          errors.push({ sev: 'error', code: 'L001', fase: 'léxico', msg: 'Cadena sin cerrar', hint: 'Agrega la comilla de cierre " antes del fin de línea.', line: l, col: c, start, end: i });
        }
        continue;
      }
      if (/[0-9]/.test(ch)) {
        while (i < src.length && /[0-9]/.test(src[i])) i++;
        let tipo = 'NUMERO';
        if (src[i] === '.' && /[0-9]/.test(src[i + 1] || '')) { i++; tipo = 'DECIMAL'; while (i < src.length && /[0-9]/.test(src[i])) i++; } // las notas llevan decimales
        col += i - start; push(tipo, Number(src.slice(start, i)), start, l, c); continue;
      }
      if (isIdStart(ch)) {
        while (i < src.length && isId(src[i])) i++;
        const w = src.slice(start, i); col += i - start;
        // las palabras reservadas van en minúscula; los códigos de materia, en mayúscula
        if (w === w.toLowerCase() && KEYWORDS.has(sinTildes(w))) push('RESERVADA', sinTildes(w), start, l, c); else push('ID', w, start, l, c);
        continue;
      }
      const single = { '{': 'LLAVE_IZQ', '}': 'LLAVE_DER', ',': 'COMA' }[ch];
      i++; col++;
      if (single) push(single, ch, start, l, c);
      else {
        push('ERROR', ch, start, l, c);
        errors.push({ sev: 'error', code: 'L002', fase: 'léxico', msg: `Carácter inesperado '${ch}'`, hint: 'El lenguaje solo usa palabras, números, cadenas, llaves y comas.', line: l, col: c, start, end: i });
      }
    }
    tokens.push({ type: 'EOF', value: '', start: i, end: i, line, col });
    return { tokens, errors };
  }

  // ---------- 2. Análisis sintáctico (descenso recursivo con recuperación) ----------
  const GRAMATICA = `programa    → decl*
decl        → carrera | tope | minimo | exige | externa | componente | agrupacion | elige | materia | libre | plan | equivale | historia
carrera     → 'carrera' CADENA
tope        → 'tope' NUMERO 'creditos'
minimo      → 'minimo' NUMERO 'creditos'
exige       → 'exige' NUMERO 'creditos'
externa     → 'externa' ID CADENA
componente  → 'componente' CADENA exige? '{' (agrupacion | elige | materia | libre)* '}'
agrupacion  → ('agrupacion' | 'area') CADENA exige? '{' (elige | materia)* '}'
elige       → 'elige' NUMERO 'creditos' CADENA? '{' (materia | incluye)* '}'
incluye     → 'incluye' ID (',' ID)*
materia     → 'materia' ID CADENA NUMERO 'creditos' ('codigo' CADENA)? ('requiere' requisitos)? ('correquisito' ID (',' ID)*)? ('oferta' paridad)?
paridad     → 'par' | 'impar'
requisitos  → clausula ((',' | 'y') clausula)*
clausula    → alternativa ('o' alternativa)*
alternativa → ID | NUMERO 'creditos' ('de' CADENA)?
libre       → 'libre' NUMERO 'creditos'
plan        → 'plan' CADENA '{' semestre* '}'
semestre    → 'semestre' item (',' item)*
item        → ID | 'libre' NUMERO
equivale    → 'equivale' ID (',' ID)* 'a' ID (',' ID)*
historia    → 'historia' CADENA '{' (aprobada | libre | semestres)* '}'
aprobada    → 'aprobada' ID (NUMERO | DECIMAL)?
semestres   → 'semestres' NUMERO`;

  function parse(allTokens) {
    const toks = allTokens.filter((t) => t.type !== 'COMENTARIO' && t.type !== 'ERROR');
    const errors = [];
    let p = 0;
    const peek = () => toks[p];
    const isKw = (t, w) => t.type === 'RESERVADA' && t.value === w;
    const show = (t) => (t.type === 'EOF' ? 'el fin del archivo' : `'${t.type === 'CADENA' ? '"' + t.value + '"' : t.value}'`);
    const pos = (t) => ({ line: t.line, col: t.col, start: t.start, end: t.end });
    class ParseError extends Error {}
    function fail(msg, hint, t) {
      t = t || peek();
      errors.push({ sev: 'error', code: 'S001', fase: 'sintaxis', msg, hint, line: t.line, col: t.col, start: t.start, end: Math.max(t.end, t.start + 1) });
      throw new ParseError(msg);
    }
    function expect(type, what, hint) {
      const t = peek();
      if (t.type !== type) fail(`Se esperaba ${what} y se encontró ${show(t)}`, type === 'NUMERO' && t.type === 'DECIMAL' ? 'Los créditos y los semestres son números enteros; los decimales solo van en las notas.' : hint);
      p++; return t;
    }
    function creditos(num) { // recuperación por inserción: si falta 'creditos' se reporta y se sigue
      if (isKw(peek(), 'creditos')) { p++; return; }
      errors.push({ sev: 'error', code: 'S002', fase: 'sintaxis', msg: `Falta la palabra 'creditos' después de ${num.value}`, hint: `Escribe: ${num.value} creditos`, ...pos(num) });
    }
    const DECL = ['carrera', 'tope', 'minimo', 'exige', 'componente', 'agrupacion', 'area', 'elige', 'incluye', 'materia', 'libre', 'externa', 'plan', 'semestre', 'equivale', 'historia', 'aprobada', 'semestres'];
    function sync() { // modo pánico: avanza hasta el inicio de la siguiente declaración
      while (peek().type !== 'EOF') {
        const t = peek();
        if (t.type === 'LLAVE_DER' || (t.type === 'RESERVADA' && DECL.includes(t.value))) return;
        p++;
      }
    }
    function numero(what) { const n = expect('NUMERO', what); creditos(n); return n; }
    function exigeOpt() {
      if (!isKw(peek(), 'exige')) return null;
      p++; const n = numero('los créditos exigidos');
      return { valor: n.value, ...pos(n) };
    }
    function alternativa() {
      const t = peek();
      if (t.type === 'NUMERO') {
        p++; creditos(t);
        let de = null;
        if (isKw(peek(), 'de')) { p++; de = expect('CADENA', 'el nombre del componente o la agrupación entre comillas').value; }
        return { type: 'Creditos', n: t.value, de, ...pos(t) };
      }
      const r = expect('ID', 'el código de un prerrequisito', "Después de requiere van códigos separados por comas; usa 'o' entre alternativas.");
      return { type: 'Ref', id: r.value, ...pos(r) };
    }
    function requisitos() {
      const cl = [];
      do {
        const alts = [];
        do { alts.push(alternativa()); } while (isKw(peek(), 'o') && ++p);
        cl.push({ type: 'Clausula', alts });
      } while ((peek().type === 'COMA' || isKw(peek(), 'y')) && ++p);
      return cl;
    }
    function materia() {
      const kw = peek(); p++;
      const id = expect('ID', 'el código de la materia', 'Ejemplo: materia CALC1 "Cálculo Diferencial" 4 creditos');
      const nombre = expect('CADENA', 'el nombre entre comillas', 'Ejemplo: materia CALC1 "Cálculo Diferencial" 4 creditos');
      const cr = expect('NUMERO', 'el número de créditos', `Escribe los créditos después del nombre: materia ${id.value} "${nombre.value}" 3 creditos`);
      creditos(cr);
      let codigo = null;
      if (isKw(peek(), 'codigo')) { p++; codigo = expect('CADENA', 'el código oficial entre comillas').value; }
      let requiere = [];
      if (isKw(peek(), 'requiere')) { p++; requiere = requisitos(); }
      const correquisitos = []; // se cursan antes o en el mismo semestre
      if (isKw(peek(), 'correquisito')) {
        p++;
        do { const r = expect('ID', 'el código de un correquisito', 'Ejemplo: correquisito FIS1, LAB1'); correquisitos.push({ type: 'Ref', id: r.value, ...pos(r) }); } while (peek().type === 'COMA' && ++p);
      }
      let oferta = null; // la materia solo se dicta en semestres pares o impares
      if (isKw(peek(), 'oferta')) {
        p++; const t = peek();
        if (!isKw(t, 'par') && !isKw(t, 'impar')) fail(`Se esperaba 'par' o 'impar' y se encontró ${show(t)}`, 'Ejemplo: oferta impar (solo se dicta en semestres impares)');
        p++; oferta = { valor: t.value, ...pos(t) };
      }
      return { type: 'Materia', id: id.value, nombre: nombre.value, creditos: cr.value, codigo, requiere, correquisitos, oferta, line: kw.line, col: id.col, start: id.start, end: id.end, crTok: pos(cr) };
    }
    function bloque(ctx, permitidas, node) {
      expect('LLAVE_IZQ', "'{'", `${ctx} agrupa su contenido entre llaves.`);
      while (peek().type !== 'LLAVE_DER') {
        if (peek().type === 'EOF') fail(`No se cerró ${ctx} "${node.nombre || ''}"`, "Agrega '}' al final del bloque.", node.tok);
        try { const d = decl(permitidas, ctx); if (d) node.hijos.push(d); } catch (e) {
          if (!(e instanceof ParseError)) throw e;
          const b = p; sync();
          // si el error fue la propia palabra que abre la declaración, se salta la declaración completa (evita errores en cascada)
          if (p === b && peek().type !== 'LLAVE_DER' && peek().type !== 'EOF') { p++; sync(); }
        }
      }
      p++; delete node.tok;
      return node;
    }
    const ast = { type: 'Programa', carrera: null, tope: null, minimo: null, exige: null, cuerpo: [], planes: [], equivalencias: [], historias: [] };
    function decl(permitidas, ctx) {
      const t = peek();
      if (t.type !== 'RESERVADA' || !permitidas.includes(t.value))
        fail(ctx ? `Dentro de ${ctx} no puede ir ${show(t)}` : `Declaración inesperada: ${show(t)}`, `Aquí se permite: ${permitidas.join(', ')}.`);
      switch (t.value) {
        case 'carrera': { p++; const n = expect('CADENA', 'el nombre de la carrera entre comillas'); ast.carrera = { type: 'Carrera', nombre: n.value, line: t.line }; return null; }
        case 'tope': { p++; const n = numero('el máximo de créditos por semestre'); ast.tope = { type: 'Tope', valor: n.value, ...pos(n) }; return null; }
        case 'minimo': { p++; const n = numero('el mínimo de créditos por semestre'); ast.minimo = { type: 'Minimo', valor: n.value, ...pos(n) }; return null; }
        case 'exige': { p++; const n = numero('el total de créditos de la carrera'); ast.exige = { type: 'Exige', valor: n.value, ...pos(n) }; return null; }
        case 'externa': { p++; const id = expect('ID', 'el código del requisito externo'); const n = expect('CADENA', 'su nombre entre comillas'); return { type: 'Externa', id: id.value, nombre: n.value, ...pos(id) }; }
        case 'componente': { p++; const n = expect('CADENA', 'el nombre del componente entre comillas');
          return bloque('un componente', ['agrupacion', 'area', 'elige', 'materia', 'libre'], { type: 'Componente', nombre: n.value, exige: exigeOpt(), hijos: [], line: t.line, tok: t }); }
        case 'agrupacion': case 'area': { p++; const n = expect('CADENA', 'el nombre de la agrupación entre comillas');
          return bloque('una agrupación', ['elige', 'materia'], { type: 'Agrupacion', nombre: n.value, exige: exigeOpt(), hijos: [], line: t.line, tok: t }); }
        case 'elige': { p++; const n = numero('cuántos créditos hay que elegir');
          const nombre = peek().type === 'CADENA' ? toks[p++].value : null;
          return bloque('un grupo elige', ['materia', 'incluye'], { type: 'Elige', creditos: n.value, nombre, hijos: [], ...pos(n), tok: t }); }
        case 'incluye': { p++; const refs = [];
          do { const r = expect('ID', 'el código de una materia ya declarada'); refs.push({ type: 'Ref', id: r.value, ...pos(r) }); } while (peek().type === 'COMA' && ++p);
          return { type: 'Incluye', refs }; }
        case 'materia': return materia();
        case 'libre': { p++; const n = numero('los créditos de libre elección'); return { type: 'Libre', creditos: n.value, ...pos(n) }; }
        case 'plan': { p++; const n = expect('CADENA', 'el nombre del plan entre comillas');
          return bloque('un plan', ['semestre'], { type: 'Plan', nombre: n.value, hijos: [], ...pos(n), tok: t }); }
        case 'semestre': { p++; const items = [];
          do {
            if (isKw(peek(), 'libre')) { p++; const n = expect('NUMERO', 'los créditos de libre elección'); items.push({ type: 'LibreItem', n: n.value, ...pos(n) }); }
            else { const r = expect('ID', 'el código de una materia', "Un semestre es una lista de códigos separados por comas; 'libre 3' reserva 3 créditos de libre elección."); items.push({ type: 'Ref', id: r.value, ...pos(r) }); }
          } while (peek().type === 'COMA' && ++p);
          return { type: 'Semestre', items, ...pos(t) }; }
        case 'equivale': { p++; // materias del plan anterior → materias del plan actual
          const lista = (que) => { const out = []; do { const r = expect('ID', que, 'Ejemplo: equivale CALC1, CALC2 a CALDIF'); out.push({ type: 'Ref', id: r.value, ...pos(r) }); } while (peek().type === 'COMA' && ++p); return out; };
          const viejas = lista('el código de una materia del plan anterior');
          if (!isKw(peek(), 'a')) fail(`Se esperaba 'a' y se encontró ${show(peek())}`, 'Ejemplo: equivale CALC1 a CALDIF (CALC1 del plan anterior cuenta como CALDIF)');
          p++;
          return { type: 'Equivale', viejas, nuevas: lista('el código de una materia del plan actual'), ...pos(t) }; }
        case 'historia': { p++; const n = expect('CADENA', 'el nombre del estudiante entre comillas');
          return bloque('una historia', ['aprobada', 'libre', 'semestres'], { type: 'Historia', nombre: n.value, hijos: [], ...pos(n), tok: t }); }
        case 'aprobada': { p++; const id = expect('ID', 'el código de la materia aprobada', 'Ejemplo: aprobada PROG 4.2');
          let nota = null;
          if (peek().type === 'NUMERO' || peek().type === 'DECIMAL') nota = { valor: toks[p].value, ...pos(toks[p++]) };
          return { type: 'Aprobada', id: id.value, nota, ...pos(id) }; }
        case 'semestres': { p++; const n = expect('NUMERO', 'cuántos semestres lleva cursados'); return { type: 'Semestres', n: n.value, ...pos(n) }; }
      }
    }
    const TOP = ['carrera', 'tope', 'minimo', 'exige', 'externa', 'componente', 'agrupacion', 'area', 'elige', 'materia', 'libre', 'plan', 'equivale', 'historia'];
    const destino = { Plan: 'planes', Equivale: 'equivalencias', Historia: 'historias' };
    while (peek().type !== 'EOF') {
      try { const d = decl(TOP, null); if (d) ast[destino[d.type] || 'cuerpo'].push(d); } catch (e) {
        if (!(e instanceof ParseError)) throw e;
        const b = p; sync();
        if (p === b && peek().type !== 'EOF') { p++; sync(); } // garantiza avance y salta la declaración no permitida
      }
    }
    return { ast, errors };
  }

  // ---------- 3. Análisis semántico ----------
  function lev(a, b) {
    const d = Array.from({ length: a.length + 1 }, (_, i) => [i]);
    for (let j = 1; j <= b.length; j++) d[0][j] = j;
    for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++)
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1),
        i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1] ? d[i - 2][j - 2] + 1 : Infinity); // Damerau: una transposición cuenta 1
    return d[a.length][b.length];
  }
  const textoClausula = (c) => c.alts.map((a) => (a.type === 'Creditos' ? `${a.n} créditos${a.de ? ' de ' + a.de : ''}` : a.id)).join(' o ');
  const textoRequisitos = (m) => [m.requiere.map(textoClausula).join(', '), m.correquisitos && m.correquisitos.length ? 'correquisito ' + m.correquisitos.map((r) => r.id).join(', ') : '',
    m.oferta ? 'oferta ' + m.oferta.valor : ''].filter(Boolean).join(' · ');
  const ofertaOk = (s, k) => !s.node || !s.node.oferta || (s.node.oferta.valor === 'par') === (k % 2 === 0); // ¿se dicta en el semestre k?

  // Grafo de prerrequisitos de una selección concreta de materias (resuelve las alternativas 'o').
  // Aristas fuertes (req): la materia se cursa en un semestre posterior. Aristas débiles (co): correquisitos,
  // que se cursan antes o en el mismo semestre.
  function buildGraph(base, ids, tope) {
    const { sym, externas } = base, sel = new Set(ids), g = new Map(), imposibles = [], coFaltantes = [];
    for (const id of ids) {
      const node = { req: [], cred: [], co: [], clausulas: [], desbloquea: [], unica: new Map() }, m = sym.get(id).node;
      for (const c of m.requiere) {
        if (c.alts.some((a) => a.type === 'Ref' && externas.has(a.id))) continue; // se cumple fuera del plan
        // todas las alternativas posibles de la cláusula, para que la ruta crítica use la que permite empezar antes
        node.clausulas.push({ refs: c.alts.filter((a) => a.type === 'Ref' && sel.has(a.id) && a.id !== id).map((a) => a.id), cred: c.alts.filter((a) => a.type === 'Creditos') });
        const pick = c.alts.find((a) => a.type === 'Ref' && sel.has(a.id) && a.id !== id);
        const cr = c.alts.find((a) => a.type === 'Creditos');
        if (pick) { if (!node.req.includes(pick.id)) { node.req.push(pick.id); if (c.alts.length === 1) node.unica.set(pick.id, pick); } }
        else if (cr) node.cred.push(cr);
        else if (c.alts.every((a) => a.type === 'Ref' && sym.has(a.id) && a.id !== id)) imposibles.push({ id, clausula: c });
      }
      for (const r of m.correquisitos || []) {
        if (externas.has(r.id) || r.id === id || !sym.has(r.id)) continue;
        if (sel.has(r.id)) { if (!node.co.includes(r.id)) node.co.push(r.id); } else coFaltantes.push({ id, ref: r });
      }
      g.set(id, node);
    }
    for (const id of ids) for (const r of g.get(id).req) g.get(r).desbloquea.push(id);
    // ciclos de requisitos: DFS con tres colores sobre las aristas fuertes
    const color = new Map(), stack = [], cycles = [];
    const visit = (id) => {
      color.set(id, 1); stack.push(id);
      for (const r of g.get(id).req) {
        if (color.get(r) === 1) cycles.push({ ids: stack.slice(stack.indexOf(r)).reverse(), de: id, a: r });
        else if (!color.get(r)) visit(r);
      }
      stack.pop(); color.set(id, 2);
    };
    for (const id of ids) if (!color.get(id)) visit(id);
    // componentes fuertemente conexas (Tarjan) del grafo con aristas fuertes y débiles
    const comp = new Map(), comps = [], idx = new Map(), low = new Map(), pila = [], enPila = new Set();
    let k = 0;
    const tarjan = (v) => {
      idx.set(v, k); low.set(v, k); k++; pila.push(v); enPila.add(v);
      for (const w of [...g.get(v).req, ...g.get(v).co]) {
        if (!idx.has(w)) { tarjan(w); low.set(v, Math.min(low.get(v), low.get(w))); }
        else if (enPila.has(w)) low.set(v, Math.min(low.get(v), idx.get(w)));
      }
      if (low.get(v) === idx.get(v)) {
        const c = []; let w;
        do { w = pila.pop(); enPila.delete(w); comp.set(w, comps.length); c.push(w); } while (w !== v);
        comps.push(c);
      }
    };
    for (const id of ids) if (!idx.has(id)) tarjan(id);
    const enCiclo = new Set(cycles.flatMap((c) => c.ids));
    const mixtos = [], juntas = [];
    for (const c of comps) {
      if (c.length < 2) continue;
      const fuerte = c.some((v) => g.get(v).req.some((w) => comp.get(w) === comp.get(v)));
      if (fuerte) { if (!c.some((v) => enCiclo.has(v))) mixtos.push(c); continue; }
      juntas.push(c); // solo correquisitos mutuos: se cursan en el mismo semestre
    }
    const incompatibles = juntas.filter((c) => {
      const cr = c.reduce((a, v) => a + sym.get(v).creditos, 0), of = new Set(c.map((v) => sym.get(v).node.oferta && sym.get(v).node.oferta.valor).filter(Boolean));
      return cr > tope || of.size > 1;
    });
    let L = 0, ruta = [];
    if (!cycles.length && !mixtos.length && !incompatibles.length) {
      const anc = (id) => { const n = g.get(id); if (n.anc) return n.anc; n.anc = new Set(); for (const r of n.req) { n.anc.add(r); for (const a of anc(r)) n.anc.add(a); } return n.anc; };
      const desc = (id) => { const n = g.get(id); if (n.desc) return n.desc; n.desc = new Set(); for (const r of n.desbloquea) { n.desc.add(r); for (const a of desc(r)) n.desc.add(a); } return n.desc; };
      for (const id of ids) { anc(id); desc(id); }
      // Método de la ruta crítica sobre el grafo condensado (cada componente es un bloque que va junto).
      // Inicio más temprano: después de los requisitos, no antes de los correquisitos, con la paridad de la oferta.
      // Un requisito de N créditos necesita al menos ceil(N/tope) semestres previos.
      const paridad = (c) => { for (const v of comps[c]) { const o = sym.get(v).node.oferta; if (o) return o.valor === 'par' ? 0 : 1; } return null; };
      const sube = (x, p) => (p === null || x % 2 === p ? x : x + 1), baja = (x, p) => (p === null || x % 2 === p ? x : x - 1);
      const temprano = new Map(), tarde = new Map(), enCurso = new Set();
      // Una cláusula con alternativas ('A o B') se cumple con la que termina antes. Si una alternativa lleva de
      // vuelta a la materia (ciclo por una alternativa no elegida), esa alternativa no sirve.
      const E = (c) => {
        if (temprano.has(c)) return temprano.get(c);
        if (enCurso.has(c)) return Infinity;
        enCurso.add(c);
        let x = 1;
        for (const v of comps[c]) {
          const n = g.get(v);
          for (const cl of n.clausulas) {
            let mejor = Infinity;
            for (const r of cl.refs) if (comp.get(r) !== c) mejor = Math.min(mejor, E(comp.get(r)) + 1);
            for (const cr of cl.cred) mejor = Math.min(mejor, 1 + Math.ceil(cr.n / tope));
            if (mejor < Infinity) x = Math.max(x, mejor);
          }
          for (const r of n.co) if (comp.get(r) !== c) x = Math.max(x, E(comp.get(r)));
        }
        enCurso.delete(c);
        x = sube(x, paridad(c)); temprano.set(c, x); return x;
      };
      comps.forEach((_, c) => { L = Math.max(L, E(c)); });
      const succ = comps.map(() => []);
      for (const id of ids) { const n = g.get(id); for (const cl of n.clausulas) if (cl.refs.length === 1 && !cl.cred.length) succ[comp.get(cl.refs[0])].push([comp.get(id), 1]); for (const r of n.co) if (comp.get(r) !== comp.get(id)) succ[comp.get(r)].push([comp.get(id), 0]); }
      const T = (c) => { // inicio más tardío sin atrasar el grado
        if (tarde.has(c)) return tarde.get(c);
        let x = L;
        for (const [d, w] of succ[c]) x = Math.min(x, T(d) - w);
        x = baja(x, paridad(c)); tarde.set(c, x); return x;
      };
      for (const id of ids) {
        const n = g.get(id), c = comp.get(id);
        n.nivel = E(c); n.tardio = T(c); n.holgura = n.tardio - n.nivel; n.altura = L - n.tardio + 1;
      }
      // Ruta crítica: la cadena de requisitos que fija el largo. Se reconstruye hacia atrás desde la materia que
      // termina más tarde, tomando en cada paso el requisito que termina más tarde (puede incluir esperas por la oferta).
      let cur = ids.filter((id) => g.get(id).nivel === L).sort((a, b) => g.get(b).altura - g.get(a).altura)[0];
      while (cur) {
        ruta.unshift(cur); const n = g.get(cur);
        cur = n.clausulas.map((cl) => cl.refs.slice().sort((a, b) => g.get(a).nivel - g.get(b).nivel)[0]).filter(Boolean) // la alternativa que llega antes
          .sort((a, b) => g.get(b).nivel - g.get(a).nivel || g.get(a).holgura - g.get(b).holgura)[0];
      }
    }
    return { g, cycles, imposibles, coFaltantes, mixtos, incompatibles, L, ruta };
  }

  function analyze(ast) {
    const diags = [];
    const D = (sev, code, msg, hint, n) => diags.push({ sev, code, fase: 'semántica', msg, hint, line: n.line, col: n.col, start: n.start, end: n.end });
    const tope = ast.tope ? ast.tope.valor : 18, minimo = ast.minimo ? ast.minimo.valor : 0;
    const sym = new Map(), externas = new Map(), grupos = [], colores = [], ambitos = new Map();
    let libreTotal = 0, libreColor = null;
    const color = (n) => { if (!colores.includes(n)) colores.push(n); return n; };

    // Pasada 1: tabla de símbolos, estructura y contabilidad de créditos
    function addMateria(m, ctx) {
      const previa = sym.get(m.id) || externas.get(m.id);
      if (previa) { D('error', 'E001', `La materia ${m.id} ya fue declarada en la línea ${previa.line}`, ctx.grupo ? `Si la misma materia cuenta para dos grupos, decláralala una vez y en el otro escribe: incluye ${m.id}`.replace('decláralala', 'declárala') : 'Cada código de materia debe ser único. Cambia el código o elimina la declaración repetida.', m); return; }
      sym.set(m.id, { id: m.id, nombre: m.nombre, creditos: m.creditos, codigo: m.codigo, componente: ctx.comp || null, agrupacion: ctx.agr || null, grupo: ctx.grupo || null,
        obligatoria: !ctx.grupo, color: color(ctx.comp || ctx.agr || 'Sin área'), line: m.line, node: m });
      if (ctx.grupo) ctx.grupo.opciones.push(m.id);
      if (m.creditos === 0) D('error', 'E005', `${m.id} tiene 0 créditos`, 'Toda materia debe valer al menos 1 crédito.', m.crTok);
      else if (m.creditos > tope) D('error', 'E006', `${m.id} vale ${m.creditos} créditos y supera el tope de ${tope} por semestre`, `Sube el tope a ${m.creditos} o más, o divide la materia.`, m.crTok);
    }
    function walk(nodes, ctx) { // devuelve los créditos que exige el conjunto de nodos
      let suma = 0;
      for (const n of nodes) {
        if (n.type === 'Materia') { addMateria(n, ctx); suma += ctx.grupo ? 0 : n.creditos; }
        else if (n.type === 'Externa') { if (sym.has(n.id) || externas.has(n.id)) D('error', 'E001', `${n.id} ya fue declarada`, 'Cada código debe ser único.', n); else externas.set(n.id, n); }
        else if (n.type === 'Libre') { libreTotal += n.creditos; suma += n.creditos; libreColor = color(ctx.comp || 'Libre elección'); }
        else if (n.type === 'Incluye') ctx.grupo.incluye.push(...n.refs);
        else if (n.type === 'Elige') {
          const g = { nombre: n.nombre || `grupo de la línea ${n.line}`, creditos: n.creditos, opciones: [], incluye: [], elegidas: [], node: n, comp: ctx.comp, agr: ctx.agr };
          grupos.push(g); walk(n.hijos, { ...ctx, grupo: g }); suma += n.creditos;
        } else { // Componente o Agrupacion
          const esComp = n.type === 'Componente';
          ambitos.set(clave(n.nombre), n.nombre);
          const interna = walk(n.hijos, esComp ? { comp: n.nombre } : { ...ctx, agr: n.nombre });
          if (n.exige && n.exige.valor !== interna)
            D('error', 'E007', `${esComp ? 'El componente' : 'La agrupación'} "${n.nombre}" declara ${n.exige.valor} créditos, pero su contenido suma ${interna}`, 'Revisa las obligatorias y los grupos elige: sus créditos deben sumar lo que exige el bloque.', n.exige);
          suma += n.exige ? n.exige.valor : interna;
        }
      }
      return suma;
    }
    const totalDeclarado = walk(ast.cuerpo, {});
    if (ast.exige && ast.exige.valor !== totalDeclarado)
      D('error', 'E007', `La carrera exige ${ast.exige.valor} créditos, pero los componentes suman ${totalDeclarado}`, 'La suma de lo que exige cada componente debe ser el total de la carrera.', ast.exige);

    // Pasada 2: resolución de nombres
    const todos = [...sym.keys(), ...externas.keys()];
    const sugerir = (id) => { const best = todos.map((x) => [lev(x.toUpperCase(), id.toUpperCase()), x]).sort((a, b) => a[0] - b[0])[0]; return best && best[0] <= 1 ? `¿Quisiste decir ${best[1]}?` : null; };
    for (const s of sym.values()) {
      const vistos = new Set();
      for (const c of s.node.requiere) for (const a of c.alts) {
        if (a.type === 'Creditos') { if (a.de && !ambitos.has(clave(a.de))) D('error', 'E009', `${s.id} exige créditos de "${a.de}", que no es un componente ni una agrupación`, 'Usa el nombre exacto de un componente o una agrupación declarados.', a); continue; }
        if (a.id === s.id) D('error', 'E003', `${s.id} se exige a sí misma como prerrequisito`, 'Elimina la referencia a sí misma.', a);
        else if (!sym.has(a.id) && !externas.has(a.id)) D('error', 'E002', `${s.id} requiere ${a.id}, que no está declarada`, sugerir(a.id) || `Declara la materia ${a.id}; si se cursa fuera de este plan, decláralo con: externa ${a.id} "nombre"`, a);
        else if (vistos.has(a.id)) D('warn', 'W002', `${a.id} aparece dos veces en los prerrequisitos de ${s.id}`, 'Deja una sola mención.', a);
        vistos.add(a.id);
      }
    }
    for (const s of sym.values()) {
      const vistos = new Set();
      for (const r of s.node.correquisitos) {
        if (r.id === s.id) D('error', 'E003', `${s.id} es correquisito de sí misma`, 'Elimina la referencia a sí misma.', r);
        else if (!sym.has(r.id) && !externas.has(r.id)) D('error', 'E002', `${s.id} tiene como correquisito a ${r.id}, que no está declarada`, sugerir(r.id) || `Declara la materia ${r.id}.`, r);
        else if (vistos.has(r.id)) D('warn', 'W002', `${r.id} aparece dos veces en los correquisitos de ${s.id}`, 'Deja una sola mención.', r);
        else if (s.node.requiere.some((c) => c.alts.length === 1 && c.alts[0].id === r.id)) D('warn', 'W004', `${r.id} es requisito y correquisito de ${s.id}`, 'Como requisito ya va antes; quítala de los correquisitos.', r);
        vistos.add(r.id);
      }
    }
    // equivalencias: materias del plan anterior (códigos que ya no existen) → materias del plan actual
    const equivalencias = [], viejasVistas = new Map();
    for (const e of ast.equivalencias || []) {
      let ok = true;
      for (const r of e.nuevas) if (!sym.has(r.id)) { ok = false; D('error', 'E014', `La equivalencia otorga ${r.id}, que no es una materia del pénsum`, sugerir(r.id) || 'A la derecha de \'a\' van materias del plan actual.', r); }
      for (const r of e.viejas) {
        if (sym.has(r.id)) D('warn', 'W005', `${r.id} es una materia del plan actual; en una equivalencia se esperaba un código del plan anterior`, 'Si es la misma materia no necesita equivalencia.', r);
        if (viejasVistas.has(r.id)) D('warn', 'W006', `${r.id} ya aparece en otra equivalencia (línea ${viejasVistas.get(r.id)})`, 'Una materia del plan anterior se homologa una sola vez.', r);
        viejasVistas.set(r.id, r.line);
      }
      if (ok) equivalencias.push({ viejas: e.viejas.map((r) => r.id), nuevas: e.nuevas.map((r) => r.id), node: e });
    }
    for (const g of grupos) {
      for (const r of g.incluye) {
        if (!sym.has(r.id)) D('error', 'E002', `El grupo "${g.nombre}" incluye ${r.id}, que no está declarada`, sugerir(r.id) || `Declara la materia ${r.id} en el grupo al que pertenece.`, r);
        else if (!g.opciones.includes(r.id)) g.opciones.push(r.id);
      }
      const disponible = g.opciones.reduce((a, id) => a + sym.get(id).creditos, 0);
      if (disponible < g.creditos) D('error', 'E008', `El grupo "${g.nombre}" pide elegir ${g.creditos} créditos, pero sus opciones solo suman ${disponible}`, 'Agrega opciones al grupo o reduce los créditos por elegir.', g.node);
    }
    const porCodigo = new Map();
    for (const s of sym.values()) if (s.codigo) { if (porCodigo.has(s.codigo)) D('warn', 'W003', `${s.id} y ${porCodigo.get(s.codigo)} tienen el mismo código oficial ${s.codigo}`, 'Dos materias distintas no deberían compartir código. Si es la misma, usa incluye.', s.node); else porCodigo.set(s.codigo, s.id); }

    // Pasada 3: selección por defecto (obligatorias + primera opción de cada grupo hasta completar créditos)
    const sel = new Set([...sym.values()].filter((s) => s.obligatoria).map((s) => s.id));
    for (const g of grupos) { let acc = 0; for (const id of g.opciones) { if (acc >= g.creditos) break; if (sel.has(id)) continue; sel.add(id); g.elegidas.push(id); acc += sym.get(id).creditos; } }
    const ids = [...sym.keys()].filter((id) => sel.has(id));

    // Pasada 4: grafo resuelto, ciclos, redundancias y métricas
    const base = { sym, externas, ambitos, grupos, libreTotal, libreColor, tope, minimo };
    const gr = buildGraph(base, ids, tope);
    for (const c of gr.cycles) {
      const ref = sym.get(c.de).node.requiere.flatMap((x) => x.alts).find((a) => a.id === c.a);
      D('error', 'E004', `Ciclo de prerrequisitos: ${[...c.ids, c.ids[0]].join(' → ')}`, 'Ninguna de estas materias se podría cursar nunca. Rompe el ciclo quitando uno de los prerrequisitos.', ref);
    }
    for (const f of gr.coFaltantes) D('error', 'E011', `${f.id} tiene como correquisito a ${f.ref.id}, que no está en la selección del plan`, `Selecciona ${f.ref.id} en su grupo de optativas o quita el correquisito.`, f.ref);
    for (const c of gr.mixtos) {
      const m = sym.get(c[0]).node;
      D('error', 'E012', `Requisitos y correquisitos forman un ciclo imposible entre ${c.join(', ')}`, 'Un requisito obliga a cursar antes y un correquisito a cursar a la vez o antes: no pueden apuntarse en círculo.', { line: m.line, col: m.col, start: m.start, end: m.end });
    }
    for (const c of gr.incompatibles) {
      const m = sym.get(c[0]).node, cr = c.reduce((a, v) => a + sym.get(v).creditos, 0);
      D('error', 'E013', `${c.join(', ')} son correquisitos mutuos y deben cursarse juntas, pero ${cr > tope ? `suman ${cr} créditos y superan el tope de ${tope}` : 'tienen ofertas incompatibles (par e impar)'}`, 'Quita uno de los correquisitos o ajusta la oferta y el tope.', { line: m.line, col: m.col, start: m.start, end: m.end });
    }
    for (const im of gr.imposibles) D('error', 'E010', `${im.id} requiere ${textoClausula(im.clausula)}, pero ninguna de esas materias está en la selección del plan`, 'Elige una de las alternativas en su grupo (ponla primero) o cambia el requisito.', im.clausula.alts[0]);
    // bloques de libre elección como materias sin requisitos
    const pseudo = new Map();
    for (let rest = libreTotal, k = 1; rest > 0; k++) { const cr = rest >= 6 || rest === 3 ? 3 : rest; rest -= cr; pseudo.set(`libre#${k}`, { id: `libre#${k}`, nombre: 'Libre elección', creditos: cr, libre: true, componente: libreColor, agrupacion: null, color: libreColor }); }
    let metrics = null;
    if (!gr.cycles.length && !gr.mixtos.length && !gr.incompatibles.length) {
      for (const id of ids) { const n = gr.g.get(id); for (const r of n.req) { if (!n.unica.has(r)) continue; const via = n.req.find((q) => q !== r && gr.g.get(q).anc.has(r)); if (via) D('warn', 'W001', `Prerrequisito redundante: ${id} requiere ${r}, pero ${via} ya lo exige`, `Puedes quitar ${r} de la lista sin cambiar el plan.`, n.unica.get(r)); } }
      for (const id of pseudo.keys()) gr.g.set(id, { req: [], cred: [], co: [], desbloquea: [], anc: new Set(), desc: new Set(), nivel: 1, tardio: gr.L, altura: 1, holgura: Math.max(0, gr.L - 1) });
      const orden = [...ids, ...pseudo.keys()];
      metrics = { rutaCritica: gr.ruta, largoCritico: gr.L, totalCreditos: orden.reduce((a, id) => a + (sym.get(id) || pseudo.get(id)).creditos, 0) };
    }
    diags.sort((a, b) => a.line - b.line || a.col - b.col);
    return { ...base, ids, orden: [...ids, ...pseudo.keys()], pseudo, graph: gr.g, colores, cycles: gr.cycles.map((c) => c.ids), metrics, totalDeclarado, equivalencias,
      carrera: ast.carrera ? ast.carrera.nombre : 'Carrera sin nombre', topeDeclarado: !!ast.tope, diags };
  }

  // ---------- 4. Planificación (la extensión) ----------
  function mulberry(a) { return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

  // ¿Qué cláusula de requisitos no se cumple con lo ya aprobado? (null si todas se cumplen)
  function pendiente(base, s, done, cred) {
    if (!s.node) return null;
    return s.node.requiere.find((c) => !c.alts.some((a) => (a.type === 'Creditos' ? (cred.get(a.de ? clave(a.de) : '*') || 0) >= a.n : base.externas.has(a.id) || done.has(a.id)))) || null;
  }
  function aprobar(s, done, cred) {
    done.add(s.id);
    for (const k of ['*', s.componente && clave(s.componente), s.agrupacion && clave(s.agrupacion)]) if (k) cred.set(k, (cred.get(k) || 0) + s.creditos);
  }
  const info = (sem, vista, id) => sem.sym.get(id) || (vista && vista.pseudo.get(id)) || sem.pseudo.get(id);

  const correquisitosDe = (sem, id) => (sem.graph.get(id) || {}).co || [];
  // Planificación por lista con prioridad. En cada semestre recorre las materias en orden y toma las que caben,
  // tienen sus requisitos aprobados y se dictan en ese semestre. Una materia con correquisitos pendientes entra
  // junto con ellos (su cierre) o no entra.
  // estado (opcional): materias ya aprobadas, créditos por ámbito y número del próximo semestre (historia académica)
  function listSchedule(sem, tope, order, estado) {
    const done = new Set(estado ? estado.done : []), cred = new Map(estado ? estado.cred : []), left = new Set(order.filter((id) => !done.has(id))), plan = [];
    const k0 = estado ? estado.semestre : 1;
    let vacios = 0;
    while (left.size) {
      const k = plan.length + k0, pick = new Set();
      let load = 0;
      const disponible = (id) => { const s = info(sem, null, id); return left.has(id) && !pick.has(id) && ofertaOk(s, k) && !pendiente(sem, s, done, cred); };
      const cierre = (id) => {
        const out = [id];
        for (let i = 0; i < out.length; i++) for (const c of correquisitosDe(sem, out[i])) {
          if (done.has(c) || pick.has(c) || out.includes(c)) continue;
          if (!disponible(c)) return null;
          out.push(c);
        }
        return out;
      };
      for (let cambio = true; cambio;) {
        cambio = false;
        for (const id of order) {
          if (!disponible(id)) continue;
          const grupo = cierre(id); if (!grupo) continue;
          const cr = grupo.reduce((a, x) => a + info(sem, null, x).creditos, 0);
          if (load + cr <= tope) { for (const x of grupo) pick.add(x); load += cr; cambio = true; }
        }
      }
      if (!pick.size) { if (++vacios > 1) return null; plan.push([]); continue; } // un semestre vacío puede deberse a la oferta
      vacios = 0;
      for (const id of pick) { left.delete(id); aprobar(info(sem, null, id), done, cred); }
      plan.push(order.filter((id) => pick.has(id)));
    }
    return plan;
  }
  // Cota inferior: el mayor entre la ruta crítica (recalculada para este tope, porque los requisitos por créditos
  // dependen de él) y los créditos totales divididos por el tope.
  function lowerBound(sem, tope) {
    const L = tope === sem.tope ? sem.metrics.largoCritico : buildGraph(sem, sem.ids, tope).L;
    return Math.max(L, Math.ceil(sem.metrics.totalCreditos / tope));
  }
  // Construye la vista del pénsum para otra selección de optativas (null si la selección no es válida).
  function seleccionar(sem, ids) {
    const gr = buildGraph(sem, ids, sem.tope);
    if (gr.cycles.length || gr.mixtos.length || gr.incompatibles.length || gr.imposibles.length || gr.coFaltantes.length) return null;
    for (const id of sem.pseudo.keys()) gr.g.set(id, { req: [], cred: [], co: [], desbloquea: [], anc: new Set(), desc: new Set(), nivel: 1, tardio: gr.L, altura: 1, holgura: Math.max(0, gr.L - 1) });
    const orden = [...ids, ...sem.pseudo.keys()];
    return { ...sem, ids, orden, graph: gr.g, metrics: { rutaCritica: gr.ruta, largoCritico: gr.L, totalCreditos: orden.reduce((a, id) => a + info(sem, null, id).creditos, 0) } };
  }

  function plan(sem, tope, modo, reinicios = 400, estado) {
    const { orden, graph } = sem;
    if (modo === 'ingenuo') return listSchedule(sem, tope, orden, estado); // orden de declaración
    const key = (id) => { const n = graph.get(id); return n.altura * 1e6 + n.desc.size * 1e3 + info(sem, null, id).creditos; };
    let best = listSchedule(sem, tope, [...orden].sort((a, b) => key(b) - key(a)), estado);
    if (!best) return null;
    const restantes = estado ? orden.filter((id) => !estado.done.has(id)).reduce((a, id) => a + info(sem, null, id).creditos, 0) : 0;
    const cota = estado ? Math.ceil(restantes / tope) : lowerBound(sem, tope), rnd = mulberry(20262);
    for (let k = 0; k < reinicios && best.length > cota; k++) { // reinicios aleatorios sobre la prioridad
      const noise = new Map(orden.map((id) => [id, key(id) * (1 + (rnd() - 0.5) * 0.9)]));
      const cand = listSchedule(sem, tope, [...orden].sort((a, b) => noise.get(b) - noise.get(a)), estado);
      if (cand && cand.length < best.length) best = cand;
    }
    return best;
  }

  // Selección de optativas por búsqueda local. Parte de la selección por defecto (primera opción de cada grupo)
  // y prueba cambiar una optativa por otra del mismo grupo o quitar una que sobra. Acepta el cambio si mejora,
  // en este orden: semestres del plan optimizado, créditos totales y largo de la ruta crítica.
  // Termina cuando ningún cambio mejora (óptimo local) o cuando el plan alcanza la cota de la mejor selección posible.
  function optimizarOptativas(sem, tope, opciones = {}) {
    const obligatorias = sem.ids.filter((id) => sem.sym.get(id).obligatoria);
    const grupos = sem.grupos.map((g) => ({ g, elegidas: [...g.elegidas] }));
    const idsDe = (gs) => [...new Set([...obligatorias, ...gs.flatMap((x) => x.elegidas)])];
    const cumple = (gs) => { // cada grupo completa sus créditos sin contar materias que ya cuentan en otro lado
      const usadas = new Set(obligatorias);
      for (const x of gs) {
        let acc = 0;
        for (const id of x.elegidas) if (!usadas.has(id)) { usadas.add(id); acc += sem.sym.get(id).creditos; }
        if (acc < x.g.creditos) return false;
      }
      return true;
    };
    let evaluadas = 0, podadas = 0;
    // Poda: si la cota inferior de la selección ya es mayor que los semestres actuales, o es igual y no mejora
    // ni créditos ni ruta crítica, no puede ganar y no se planifica.
    const evaluar = (gs, actual) => {
      if (!cumple(gs)) return null;
      const v = seleccionar(sem, idsDe(gs)); if (!v) return null;
      evaluadas++;
      if (actual) {
        const cota = lowerBound(v, tope), [n, cr, L] = actual.puntaje;
        if (cota > n || (cota === n && v.metrics.totalCreditos >= cr && (v.metrics.totalCreditos > cr || v.metrics.largoCritico >= L))) { podadas++; return null; }
      }
      const p = plan(v, tope, 'optimizado', actual ? 25 : 400); if (!p) return null;
      return { v, plan: p, puntaje: [p.length, v.metrics.totalCreditos, v.metrics.largoCritico], gs };
    };
    const mejor = (a, b) => { for (let i = 0; i < 3; i++) if (a.puntaje[i] !== b.puntaje[i]) return a.puntaje[i] < b.puntaje[i]; return false; };
    const inicial = evaluar(grupos);
    if (!inicial) return null;
    let actual = inicial, rondas = 0;
    const max = opciones.maxRondas || 30;
    for (let cambio = true; cambio && rondas < max;) {
      cambio = false; rondas++;
      const enUso = new Set(idsDe(actual.gs));
      for (let gi = 0; gi < actual.gs.length; gi++) {
        const x = actual.gs[gi];
        const vecinos = [];
        for (const sale of x.elegidas) {
          vecinos.push(x.elegidas.filter((id) => id !== sale)); // quitar una que sobra
          for (const entra of x.g.opciones) if (!enUso.has(entra)) vecinos.push(x.elegidas.map((id) => (id === sale ? entra : id))); // cambiar
        }
        for (const el of vecinos) {
          const gs = actual.gs.map((y, j) => (j === gi ? { g: y.g, elegidas: el } : y));
          const r = evaluar(gs, actual);
          if (r && mejor(r, actual)) { actual = r; cambio = true; break; }
        }
        if (cambio) break;
      }
    }
    const cambios = [];
    actual.gs.forEach((x, i) => {
      const antes = grupos[i].elegidas, despues = x.elegidas;
      const sale = antes.filter((id) => !despues.includes(id)), entra = despues.filter((id) => !antes.includes(id));
      if (sale.length || entra.length) cambios.push({ grupo: x.g.nombre, sale, entra });
    });
    // plan final con todos los reinicios
    const final = plan(actual.v, tope, 'optimizado');
    if (final && final.length < actual.plan.length) { actual.plan = final; actual.puntaje[0] = final.length; }
    return { vista: actual.v, semestres: actual.plan, puntaje: actual.puntaje, inicial: inicial.puntaje, cambios, evaluadas, podadas, rondas, cota: lowerBound(actual.v, tope) };
  }

  // ---------- Historia académica ----------
  // Aplica equivalencias, valida la historia, calcula avance y P.A.P.A., elige las optativas según lo aprobado
  // y planifica lo que falta desde el próximo semestre.
  function analizarHistoria(sem, H, indice) {
    const diags = [], { sym, externas } = sem;
    const D = (sev, code, msg, hint, at) => diags.push({ sev, code, fase: 'historia', msg: `${H.nombre}: ${msg}`, hint, line: at.line, col: at.col, start: at.start, end: Math.max(at.end, at.start + 1) });
    const viejas = new Set(sem.equivalencias.flatMap((e) => e.viejas));
    const sugerir = (id) => { const best = [...sym.keys(), ...viejas].map((x) => [lev(x.toUpperCase(), id.toUpperCase()), x]).sort((a, b) => a[0] - b[0])[0]; return best && best[0] <= 1 ? `¿Quisiste decir ${best[1]}?` : null; };
    let cursados = 0, libre = 0;
    const aprobadas = new Map(), anteriores = new Map(), vistos = new Set(); // id → { nota, via }
    for (const r of H.hijos) {
      if (r.type === 'Semestres') { cursados = r.n; continue; }
      if (r.type === 'Libre') { libre += r.creditos; continue; }
      if (vistos.has(r.id)) { D('warn', 'H003', `${r.id} aparece dos veces`, 'Deja un solo registro por materia.', r); continue; }
      vistos.add(r.id);
      const nota = r.nota ? r.nota.valor : null;
      if (nota !== null && (nota < 0 || nota > 5)) { D('error', 'H004', `la nota ${nota} de ${r.id} está fuera de la escala de 0.0 a 5.0`, 'Escribe la nota en la escala de 0.0 a 5.0.', r.nota); continue; }
      if (nota !== null && nota < 3) { D('error', 'H005', `${r.id} tiene nota ${nota}: con menos de 3.0 no está aprobada`, 'Quita el registro o corrige la nota.', r.nota); continue; }
      if (sym.has(r.id)) aprobadas.set(r.id, { nota, via: null, node: r });
      else if (viejas.has(r.id)) anteriores.set(r.id, { nota, node: r });
      else if (externas.has(r.id)) continue; // los requisitos externos ya se consideran cumplidos
      else D('error', 'H001', `${r.id} no es una materia del pénsum ni del plan anterior`, sugerir(r.id) || 'Revisa el código o agrega su equivalencia.', r);
    }
    // homologaciones: si están todas las materias viejas, se otorgan las nuevas con el promedio de sus notas
    const homologaciones = [];
    for (const e of sem.equivalencias) {
      const tiene = e.viejas.filter((v) => anteriores.has(v));
      if (!tiene.length) continue;
      if (tiene.length < e.viejas.length) {
        const falta = e.viejas.filter((v) => !anteriores.has(v));
        D('warn', 'H007', `para homologar ${e.nuevas.join(', ')} falta ${falta.join(', ')} del plan anterior`, `Con ${tiene.join(', ')} solas no se homologa.`, anteriores.get(tiene[0]).node);
        continue;
      }
      const notas = tiene.map((v) => anteriores.get(v).nota).filter((x) => x !== null);
      const nota = notas.length ? Math.round((notas.reduce((a, b) => a + b, 0) / notas.length) * 10) / 10 : null;
      for (const n of e.nuevas) {
        if (aprobadas.has(n)) { D('warn', 'H008', `${n} ya está aprobada y además se homologa por ${e.viejas.join(', ')}`, 'Cuenta una sola vez.', anteriores.get(tiene[0]).node); continue; }
        aprobadas.set(n, { nota, via: e.viejas, node: anteriores.get(tiene[0]).node });
      }
      homologaciones.push({ viejas: e.viejas, nuevas: e.nuevas, nota });
    }
    // optativas: primero las aprobadas de cada grupo, luego las de la selección por defecto
    const obligatorias = sem.ids.filter((id) => sym.get(id).obligatoria), usadas = new Set(obligatorias);
    const ids = [...obligatorias], comoLibre = [];
    for (const g of sem.grupos) {
      let acc = 0;
      for (const id of [...g.opciones.filter((x) => aprobadas.has(x)), ...g.elegidas, ...g.opciones]) {
        if (acc >= g.creditos) break;
        if (usadas.has(id)) continue;
        usadas.add(id); ids.push(id); acc += sym.get(id).creditos;
      }
    }
    for (const id of aprobadas.keys()) if (!ids.includes(id)) comoLibre.push(id); // optativa que sobra: cuenta como libre elección
    const vista = seleccionar(sem, ids) || sem;
    const creditoLibre = libre + comoLibre.reduce((a, id) => a + sym.get(id).creditos, 0);
    const libreNodo = H.hijos.find((x) => x.type === 'Libre');
    if (libreNodo && creditoLibre > sem.libreTotal) D('warn', 'H010', `tiene ${creditoLibre} créditos de libre elección y el pénsum solo exige ${sem.libreTotal}`, 'Los créditos que sobran no acercan al grado.', libreNodo);
    for (const id of comoLibre) D('warn', 'H009', `${id} no hace falta en su grupo y sus ${sym.get(id).creditos} créditos cuentan como libre elección`, null, aprobadas.get(id).node);
    // estado inicial para planificar: aprobadas + bloques de libre elección cubiertos
    const done = new Set(), cred = new Map();
    for (const id of aprobadas.keys()) if (vista.orden.includes(id)) { done.add(id); aprobar(sym.get(id), done, cred); }
    let resto = creditoLibre;
    for (const [id, b] of sem.pseudo) if (resto >= b.creditos) { resto -= b.creditos; done.add(id); aprobar(b, done, cred); }
    // coherencia: materias aprobadas sin sus requisitos (puede pasar con homologaciones o historias mal escritas)
    for (const [id, a] of aprobadas) {
      const c = pendiente(vista, sym.get(id), done, cred);
      if (c) D('warn', 'H002', `${id} está aprobada pero no aparece su requisito ${textoClausula(c)}`, 'Revisa la historia: puede faltar un registro.', a.node);
    }
    // avance y P.A.P.A.
    const total = new Map(); // créditos de la selección por ámbito
    for (const id of vista.orden) aprobar(info(vista, null, id), new Set(), total);
    const avance = [];
    const recorrer = (nodos, nivel) => { for (const n of nodos) if (n.type === 'Componente' || n.type === 'Agrupacion') { avance.push({ nombre: n.nombre, nivel, exigidos: n.exige ? n.exige.valor : total.get(clave(n.nombre)) || 0, aprobados: cred.get(clave(n.nombre)) || 0 }); recorrer(n.hijos, nivel + 1); } };
    recorrer(sem.ast ? sem.ast.cuerpo : [], 0);
    if (sem.libreTotal) avance.push({ nombre: 'Libre elección', nivel: 0, exigidos: sem.libreTotal, aprobados: Math.min(creditoLibre, sem.libreTotal) });
    const aprobadosTotal = [...aprobadas.keys()].reduce((a, id) => a + sym.get(id).creditos, 0) + libre;
    const conNota = [...aprobadas].filter(([, a]) => a.nota !== null);
    const papa = conNota.length ? Math.round((conNota.reduce((a, [id, x]) => a + x.nota * sym.get(id).creditos, 0) / conNota.reduce((a, [id]) => a + sym.get(id).creditos, 0)) * 100) / 100 : null;
    // próximo semestre: qué se puede inscribir y plan de lo que falta
    const estado = { done, cred, semestre: cursados + 1 };
    const inscribibles = vista.orden.filter((id) => !done.has(id) && ofertaOk(info(vista, null, id), estado.semestre) && !pendiente(vista, info(vista, null, id), done, cred)
      && correquisitosDe(vista, id).every((c) => done.has(c) || !pendiente(vista, info(vista, null, c), done, cred)));
    const tope = sem.tope, restante = plan(vista, tope, 'optimizado', 400, estado);
    const faltan = vista.orden.filter((id) => !done.has(id));
    return {
      nombre: H.nombre, indice, diags, cursados, aprobadas, homologaciones, comoLibre, libre: creditoLibre, vista, estado, avance, papa,
      aprobadosTotal, exigidos: sem.totalDeclarado || (sem.metrics && sem.metrics.totalCreditos) || 0, inscribibles, restante, faltan,
      creditosFaltan: faltan.reduce((a, id) => a + info(vista, null, id).creditos, 0),
    };
  }

  // Verificador: comprueba un plan escrito a mano (bloque 'plan') contra todas las reglas del pénsum.
  function verifyPlan(sem, P, idx) {
    const { sym, grupos, tope, minimo } = sem, diags = [], pseudo = new Map(), sems = [], visto = new Map();
    const D = (sev, code, msg, hint, n) => diags.push({ sev, code, fase: 'plan', msg: `Plan "${P.nombre}": ${msg}`, hint, line: n.line, col: n.col, start: n.start, end: n.end });
    let k = 0, libres = 0;
    for (const S of P.hijos) {
      const ids = [];
      for (const it of S.items) {
        if (it.type === 'LibreItem') { const id = `libre@${idx}#${++k}`; pseudo.set(id, { id, nombre: 'Libre elección', creditos: it.n, libre: true, componente: sem.libreColor, agrupacion: null, color: sem.libreColor || 'Libre elección' }); ids.push(id); libres += it.n; }
        else if (!sym.has(it.id)) D('error', 'P001', `${it.id} no está declarada`, 'Solo se pueden planear materias declaradas en el pénsum.', it);
        else if (visto.has(it.id)) D('error', 'P002', `${it.id} aparece dos veces (semestres ${visto.get(it.id)} y ${sems.length + 1})`, 'Cada materia se cursa una sola vez.', it);
        else { visto.set(it.id, sems.length + 1); ids.push(it.id); it.ok = true; }
      }
      sems.push(ids);
    }
    const done = new Set(), cred = new Map();
    P.hijos.forEach((S, i) => {
      const cur = sems[i].map((id) => sym.get(id) || pseudo.get(id)), load = cur.reduce((a, s) => a + s.creditos, 0);
      for (const s of cur) {
        if (!ofertaOk(s, i + 1)) D('error', 'P010', `${s.id} solo se ofrece en semestres ${s.node.oferta.valor === 'par' ? 'pares' : 'impares'} y está en el semestre ${i + 1}`, 'Muévela a un semestre con la paridad de su oferta.', S);
        for (const r of (s.node && s.node.correquisitos) || []) {
          if (sem.externas.has(r.id) || !sym.has(r.id)) continue;
          if (!done.has(r.id) && !sems[i].includes(r.id)) D('error', 'P009', `${s.id} va en el semestre ${i + 1} sin su correquisito ${r.id} (antes o en el mismo semestre)`, `Pon ${r.id} en el mismo semestre o antes.`, S);
        }
      }
      for (const s of cur) { const c = pendiente(sem, s, done, cred); if (c) D('error', 'P003', `${s.id} va en el semestre ${i + 1} sin haber cumplido: ${textoClausula(c)}`, 'Mueve la materia a un semestre posterior al de su requisito.', S.items.find((it) => it.id === s.id)); }
      if (load > tope) D('error', 'P004', `el semestre ${i + 1} suma ${load} créditos y supera el tope de ${tope}`, 'Mueve una materia a otro semestre o sube el tope.', S);
      else if (minimo && load < minimo && i < sems.length - 1) D('warn', 'P005', `el semestre ${i + 1} suma ${load} créditos, menos del mínimo de ${minimo}`, 'Inscribir menos del mínimo requiere autorización.', S);
      for (const s of cur) aprobar(s, done, cred);
    });
    const faltan = [...sym.values()].filter((s) => s.obligatoria && !visto.has(s.id)).map((s) => s.id);
    if (faltan.length) D('error', 'P006', `faltan ${faltan.length} obligatoria${faltan.length > 1 ? 's' : ''}: ${faltan.slice(0, 8).join(', ')}${faltan.length > 8 ? '…' : ''}`, 'Todas las materias obligatorias deben estar en el plan.', P);
    const usadas = new Set();
    for (const g of grupos) {
      let acc = 0;
      for (const id of g.opciones) { if (acc >= g.creditos) break; if (visto.has(id) && !usadas.has(id)) { usadas.add(id); acc += sym.get(id).creditos; } }
      if (acc < g.creditos) D('error', 'P007', `el grupo "${g.nombre}" exige ${g.creditos} créditos y el plan tiene ${acc}`, `Agrega una de sus opciones: ${g.opciones.slice(0, 4).join(', ')}.`, P);
    }
    // todo lo cursado que no es obligatorio ni cubre un grupo cuenta como libre elección
    for (const id of visto.keys()) if (!sym.get(id).obligatoria && !usadas.has(id)) libres += sym.get(id).creditos;
    if (libres < sem.libreTotal) D('error', 'P008', `tiene ${libres} créditos de libre elección y se exigen ${sem.libreTotal}`, "Agrega créditos con 'libre N' u optativas adicionales.", P);
    const reales = [...visto.keys()], gr = buildGraph(sem, reales, tope);
    for (const id of pseudo.keys()) gr.g.set(id, { req: [], cred: [], co: [], desbloquea: [], anc: new Set(), desc: new Set(), nivel: 1, tardio: gr.L, altura: 1, holgura: Math.max(0, gr.L - 1) });
    return { nombre: P.nombre, semestres: sems, pseudo, graph: gr.g, diags, valido: !diags.some((d) => d.sev === 'error'), line: P.line,
      creditos: [...reales, ...pseudo.keys()].reduce((a, id) => a + (sym.get(id) || pseudo.get(id)).creditos, 0) };
  }

  // ---------- 5. Generación de código ----------
  const cargaDe = (sem, v, s) => s.reduce((a, id) => a + info(sem, v, id).creditos, 0);
  function toMermaid(sem, v) {
    const mid = (id) => id.replace(/[^A-Za-z0-9_]/g, '_'), out = ['flowchart LR'];
    v.semestres.forEach((s, i) => {
      out.push(`  subgraph S${i + 1}["Semestre ${i + 1} (${cargaDe(sem, v, s)} créditos)"]`);
      for (const id of s) { const m = info(sem, v, id); out.push(`    ${mid(id)}["${m.libre ? 'Libre elección' : id + '<br/>' + m.nombre}"]`); }
      out.push('  end');
    });
    for (const s of v.semestres) for (const id of s) for (const r of v.graph.get(id).req) out.push(`  ${mid(r)} --> ${mid(id)}`);
    return out.join('\n');
  }
  function toJSON(sem, v) {
    return JSON.stringify({ carrera: sem.carrera, tope: sem.tope, semestres: v.semestres.map((s, i) => ({ numero: i + 1, creditos: cargaDe(sem, v, s),
      materias: s.map((id) => { const m = info(sem, v, id); return m.libre ? { libreEleccion: true, creditos: m.creditos } : { id, codigo: m.codigo || undefined, nombre: m.nombre, creditos: m.creditos, agrupacion: m.agrupacion || undefined, requiere: v.graph.get(id).req }; }) })) }, null, 2);
  }
  function toText(sem, v) {
    const out = [`${sem.carrera}: ${v.semestres.length} semestres, tope de ${sem.tope} créditos`, ''];
    v.semestres.forEach((s, i) => {
      out.push(`Semestre ${i + 1} (${cargaDe(sem, v, s)} créditos)`);
      for (const id of s) { const m = info(sem, v, id); out.push(m.libre ? `  ${'--'.padEnd(9)} Libre elección (${m.creditos})` : `  ${id.padEnd(9)} ${m.nombre} (${m.creditos})`); }
      out.push('');
    });
    return out.join('\n');
  }

  function compile(src, opciones) { // opciones.lex permite usar otro analizador léxico (el generado por autómatas)
    const lx = (opciones && opciones.lex ? opciones.lex : lex)(src), ps = parse(lx.tokens), sem = analyze(ps.ast);
    const planes = ps.ast.planes.map((P, i) => verifyPlan(sem, P, i));
    sem.ast = ps.ast;
    const historias = sem.metrics ? ps.ast.historias.map((H, i) => analizarHistoria(sem, H, i)) : [];
    const diags = [...lx.errors, ...ps.errors, ...sem.diags, ...planes.flatMap((p) => p.diags), ...historias.flatMap((h) => h.diags)].sort((a, b) => a.line - b.line || a.col - b.col);
    // los errores de un plan escrito a mano o de una historia no bloquean el pénsum
    const errores = diags.filter((d) => d.sev === 'error' && d.fase !== 'plan' && d.fase !== 'historia').length;
    return { tokens: lx.tokens, ast: ps.ast, sem, planes, historias, diags, errores, ok: errores === 0 && sem.ids.length > 0 && !!sem.metrics };
  }

  const api = { KEYWORDS, sinTildes, lex, parse, analyze, analizarHistoria, plan, verifyPlan, lowerBound, seleccionar, optimizarOptativas, pendiente, aprobar, ofertaOk, clave, toMermaid, toJSON, toText, compile, info, textoRequisitos, GRAMATICA };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Malla = api;
})(typeof window !== 'undefined' ? window : globalThis);
