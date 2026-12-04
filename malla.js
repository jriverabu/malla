// Malla v2: compilador de pénsum. Núcleo sin dependencias (navegador y Node).
// Fases: lex -> parse -> analyze -> plan / verifyPlan -> codegen
(function (root) {
  'use strict';

  const KEYWORDS = new Set(['carrera', 'tope', 'minimo', 'exige', 'creditos', 'componente', 'agrupacion', 'area', 'elige', 'incluye',
    'materia', 'codigo', 'requiere', 'o', 'y', 'de', 'libre', 'externa', 'plan', 'semestre']);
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
        col += i - start; push('NUMERO', parseInt(src.slice(start, i), 10), start, l, c); continue;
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
decl        → carrera | tope | minimo | exige | externa | componente | agrupacion | elige | materia | libre | plan
carrera     → 'carrera' CADENA
tope        → 'tope' NUMERO 'creditos'
minimo      → 'minimo' NUMERO 'creditos'
exige       → 'exige' NUMERO 'creditos'
externa     → 'externa' ID CADENA
componente  → 'componente' CADENA exige? '{' (agrupacion | elige | materia | libre)* '}'
agrupacion  → ('agrupacion' | 'area') CADENA exige? '{' (elige | materia)* '}'
elige       → 'elige' NUMERO 'creditos' CADENA? '{' (materia | incluye)* '}'
incluye     → 'incluye' ID (',' ID)*
materia     → 'materia' ID CADENA NUMERO 'creditos' ('codigo' CADENA)? ('requiere' requisitos)?
requisitos  → clausula ((',' | 'y') clausula)*
clausula    → alternativa ('o' alternativa)*
alternativa → ID | NUMERO 'creditos' ('de' CADENA)?
libre       → 'libre' NUMERO 'creditos'
plan        → 'plan' CADENA '{' semestre* '}'
semestre    → 'semestre' item (',' item)*
item        → ID | 'libre' NUMERO`;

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
      if (t.type !== type) fail(`Se esperaba ${what} y se encontró ${show(t)}`, hint);
      p++; return t;
    }
    function creditos(num) { // recuperación por inserción: si falta 'creditos' se reporta y se sigue
      if (isKw(peek(), 'creditos')) { p++; return; }
      errors.push({ sev: 'error', code: 'S002', fase: 'sintaxis', msg: `Falta la palabra 'creditos' después de ${num.value}`, hint: `Escribe: ${num.value} creditos`, ...pos(num) });
    }
    const DECL = ['carrera', 'tope', 'minimo', 'exige', 'componente', 'agrupacion', 'area', 'elige', 'incluye', 'materia', 'libre', 'externa', 'plan', 'semestre'];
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
      return { type: 'Materia', id: id.value, nombre: nombre.value, creditos: cr.value, codigo, requiere, line: kw.line, col: id.col, start: id.start, end: id.end, crTok: pos(cr) };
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
    const ast = { type: 'Programa', carrera: null, tope: null, minimo: null, exige: null, cuerpo: [], planes: [] };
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
      }
    }
    const TOP = ['carrera', 'tope', 'minimo', 'exige', 'externa', 'componente', 'agrupacion', 'area', 'elige', 'materia', 'libre', 'plan'];
    while (peek().type !== 'EOF') {
      try { const d = decl(TOP, null); if (d) (d.type === 'Plan' ? ast.planes : ast.cuerpo).push(d); } catch (e) {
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
  const textoRequisitos = (m) => m.requiere.map(textoClausula).join(', ');

  // Grafo de prerrequisitos de una selección concreta de materias (resuelve las alternativas 'o').
  function buildGraph(base, ids, tope) {
    const { sym, externas } = base, sel = new Set(ids), g = new Map(), imposibles = [];
    for (const id of ids) {
      const node = { req: [], cred: [], desbloquea: [], unica: new Map() };
      for (const c of sym.get(id).node.requiere) {
        if (c.alts.some((a) => a.type === 'Ref' && externas.has(a.id))) continue; // se cumple fuera del plan
        const pick = c.alts.find((a) => a.type === 'Ref' && sel.has(a.id) && a.id !== id);
        const cr = c.alts.find((a) => a.type === 'Creditos');
        if (pick) { if (!node.req.includes(pick.id)) { node.req.push(pick.id); if (c.alts.length === 1) node.unica.set(pick.id, pick); } }
        else if (cr) node.cred.push(cr);
        else if (c.alts.every((a) => a.type === 'Ref' && sym.has(a.id) && a.id !== id)) imposibles.push({ id, clausula: c });
      }
      g.set(id, node);
    }
    for (const id of ids) for (const r of g.get(id).req) g.get(r).desbloquea.push(id);
    // ciclos: DFS con tres colores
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
    let L = 0, ruta = [];
    if (!cycles.length) {
      const anc = (id) => { const n = g.get(id); if (n.anc) return n.anc; n.anc = new Set(); for (const r of n.req) { n.anc.add(r); for (const a of anc(r)) n.anc.add(a); } return n.anc; };
      const desc = (id) => { const n = g.get(id); if (n.desc) return n.desc; n.desc = new Set(); for (const r of n.desbloquea) { n.desc.add(r); for (const a of desc(r)) n.desc.add(a); } return n.desc; };
      // nivel: semestre más temprano posible. Un requisito de N créditos necesita al menos ceil(N/tope) semestres previos.
      const niv = (id) => { const n = g.get(id); if (n.nivel) return n.nivel; n.nivel = 1 + Math.max(0, ...n.req.map(niv), ...n.cred.map((c) => Math.ceil(c.n / tope))); return n.nivel; };
      const alt = (id) => { const n = g.get(id); if (n.altura) return n.altura; n.altura = 1 + Math.max(0, ...n.desbloquea.map(alt)); return n.altura; };
      for (const id of ids) { anc(id); desc(id); L = Math.max(L, niv(id) + alt(id) - 1); }
      for (const id of ids) { const n = g.get(id); n.holgura = L - (n.nivel + n.altura - 1); }
      let cur = ids.find((id) => g.get(id).holgura === 0 && g.get(id).nivel === 1);
      while (cur) { ruta.push(cur); const n = g.get(cur); cur = n.desbloquea.find((x) => g.get(x).holgura === 0 && g.get(x).nivel === n.nivel + 1); }
    }
    return { g, cycles, imposibles, L, ruta };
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
    for (const im of gr.imposibles) D('error', 'E010', `${im.id} requiere ${textoClausula(im.clausula)}, pero ninguna de esas materias está en la selección del plan`, 'Elige una de las alternativas en su grupo (ponla primero) o cambia el requisito.', im.clausula.alts[0]);
    // bloques de libre elección como materias sin requisitos
    const pseudo = new Map();
    for (let rest = libreTotal, k = 1; rest > 0; k++) { const cr = rest >= 6 || rest === 3 ? 3 : rest; rest -= cr; pseudo.set(`libre#${k}`, { id: `libre#${k}`, nombre: 'Libre elección', creditos: cr, libre: true, componente: libreColor, agrupacion: null, color: libreColor }); }
    let metrics = null;
    if (!gr.cycles.length) {
      for (const id of ids) { const n = gr.g.get(id); for (const r of n.req) { if (!n.unica.has(r)) continue; const via = n.req.find((q) => q !== r && gr.g.get(q).anc.has(r)); if (via) D('warn', 'W001', `Prerrequisito redundante: ${id} requiere ${r}, pero ${via} ya lo exige`, `Puedes quitar ${r} de la lista sin cambiar el plan.`, n.unica.get(r)); } }
      for (const id of pseudo.keys()) gr.g.set(id, { req: [], cred: [], desbloquea: [], anc: new Set(), desc: new Set(), nivel: 1, altura: 1, holgura: Math.max(0, gr.L - 1) });
      const orden = [...ids, ...pseudo.keys()];
      metrics = { rutaCritica: gr.ruta, largoCritico: gr.L, totalCreditos: orden.reduce((a, id) => a + (sym.get(id) || pseudo.get(id)).creditos, 0) };
    }
    diags.sort((a, b) => a.line - b.line || a.col - b.col);
    return { ...base, ids, orden: [...ids, ...pseudo.keys()], pseudo, graph: gr.g, colores, cycles: gr.cycles.map((c) => c.ids), metrics, totalDeclarado,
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

  function listSchedule(sem, tope, order) { // planificación por lista con prioridad
    const done = new Set(), cred = new Map(), left = new Set(order), plan = [];
    while (left.size) {
      let load = 0; const pick = [];
      for (const id of order) {
        if (!left.has(id)) continue;
        const s = info(sem, null, id);
        if (load + s.creditos <= tope && !pendiente(sem, s, done, cred)) { pick.push(s); load += s.creditos; }
      }
      if (!pick.length) return null;
      for (const s of pick) { left.delete(s.id); aprobar(s, done, cred); }
      plan.push(pick.map((s) => s.id));
    }
    return plan;
  }
  function lowerBound(sem, tope) { return Math.max(sem.metrics.largoCritico, Math.ceil(sem.metrics.totalCreditos / tope)); }

  function plan(sem, tope, modo) {
    const { orden, graph } = sem;
    if (modo === 'ingenuo') return listSchedule(sem, tope, orden); // orden de declaración
    const key = (id) => { const n = graph.get(id); return n.altura * 1e6 + n.desc.size * 1e3 + info(sem, null, id).creditos; };
    let best = listSchedule(sem, tope, [...orden].sort((a, b) => key(b) - key(a)));
    if (!best) return null;
    const cota = lowerBound(sem, tope), rnd = mulberry(20262);
    for (let k = 0; k < 400 && best.length > cota; k++) { // reinicios aleatorios sobre la prioridad
      const noise = new Map(orden.map((id) => [id, key(id) * (1 + (rnd() - 0.5) * 0.9)]));
      const cand = listSchedule(sem, tope, [...orden].sort((a, b) => noise.get(b) - noise.get(a)));
      if (cand && cand.length < best.length) best = cand;
    }
    return best;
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
    for (const id of pseudo.keys()) gr.g.set(id, { req: [], cred: [], desbloquea: [], anc: new Set(), desc: new Set(), nivel: 1, altura: 1, holgura: Math.max(0, gr.L - 1) });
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
    const diags = [...lx.errors, ...ps.errors, ...sem.diags, ...planes.flatMap((p) => p.diags)].sort((a, b) => a.line - b.line || a.col - b.col);
    const errores = diags.filter((d) => d.sev === 'error' && d.fase !== 'plan').length; // los errores de un plan escrito a mano no bloquean el pénsum
    return { tokens: lx.tokens, ast: ps.ast, sem, planes, diags, errores, ok: errores === 0 && sem.ids.length > 0 && !!sem.metrics };
  }

  const api = { KEYWORDS, sinTildes, lex, parse, analyze, plan, verifyPlan, lowerBound, toMermaid, toJSON, toText, compile, info, textoRequisitos, GRAMATICA };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Malla = api;
})(typeof window !== 'undefined' ? window : globalThis);
