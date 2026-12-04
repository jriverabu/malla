// Interfaz de la demo de Malla. Toda la lógica del compilador está en malla.js.
(function () {
  'use strict';
  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const pl = (n, uno, varios) => `${n} ${n === 1 ? uno : varios}`;
  const code = $('#code'), hl = $('#hl'), gutter = $('#gutter'), view = $('#view');
  const TABS = ['lexico', 'sintaxis', 'semantica', 'plan', 'codigo'];
  const TCLASS = { RESERVADA: 't-k', ID: 't-i', NUMERO: 't-n', CADENA: 't-s', COMENTARIO: 't-c', ERROR: 't-e', LLAVE_IZQ: 't-p', LLAVE_DER: 't-p', COMA: 't-p' };
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const st = { tab: 'plan', modo: 'optimizado', pin: null, fmt: 'mermaid', R: null, vistas: null, cota: 0, edgeTimer: 0, semOf: new Map() };
  const vista = () => st.vistas[st.modo] || st.vistas.optimizado;
  const S = (id) => Malla.info(st.R.sem, vista(), id);
  const G = (id) => vista().graph.get(id) || { req: [], cred: [], desbloquea: [], anc: new Set(), desc: new Set() };
  const colorDe = (m) => `var(--a${Math.max(0, st.R.sem.colores.indexOf(m.color)) % 6})`;

  // ----- editor -----
  function paintEditor(R) {
    const src = code.value;
    let html = '', pos = 0;
    for (const t of R.tokens) {
      if (t.type === 'EOF') break;
      html += esc(src.slice(pos, t.start));
      const d = R.diags.find((x) => t.start >= x.start && t.start < x.end);
      html += `<span class="${TCLASS[t.type] || ''}${d ? ' d-' + d.sev : ''}">${esc(src.slice(t.start, t.end))}</span>`;
      pos = t.end;
    }
    hl.innerHTML = html + esc(src.slice(pos)) + '\n';
    const n = src.split('\n').length, bad = new Map();
    for (const d of R.diags) if (bad.get(d.line) !== 'error') bad.set(d.line, d.sev);
    let g = '';
    for (let i = 1; i <= n; i++) g += `<div class="${bad.has(i) ? 'g-' + bad.get(i) : ''}">${i}</div>`;
    gutter.innerHTML = g;
    syncScroll();
  }
  function syncScroll() { hl.scrollTop = code.scrollTop; hl.scrollLeft = code.scrollLeft; gutter.scrollTop = code.scrollTop; }
  code.addEventListener('scroll', syncScroll);

  function paintDiags(R) {
    const el = $('#diags'), s = R.sem;
    if (!R.diags.length) { el.innerHTML = `<h2>Diagnósticos</h2><div class="clean">Sin errores ni avisos. ${pl(s.sym.size, 'materia declarada', 'materias declaradas')}${s.totalDeclarado ? ', ' + s.totalDeclarado + ' créditos exigidos' : ''}.</div>`; return; }
    el.innerHTML = `<h2>Diagnósticos (${R.diags.length})</h2>` + R.diags.map((d, i) =>
      `<button class="diag" type="button" data-i="${i}"><span class="sev ${d.sev}">${d.sev === 'error' ? 'error' : 'aviso'}</span><span class="msg">${esc(d.msg)}</span><span class="loc">${d.line}:${d.col}</span><span class="hint">${esc(d.hint || '')} <em>(${d.fase}, ${d.code})</em></span></button>`).join('');
  }
  $('#diags').addEventListener('click', (e) => {
    const b = e.target.closest('.diag'); if (!b) return;
    const d = st.R.diags[+b.dataset.i];
    code.focus(); code.setSelectionRange(d.start, d.end);
    code.scrollTop = Math.max(0, (d.line - 4) * 22); syncScroll();
  });

  // ----- compilación -----
  function run(animate) {
    const R = st.R = Malla.compile(code.value), s = R.sem;
    st.vistas = null;
    if (R.ok) {
      const mk = (modo) => ({ semestres: Malla.plan(s, s.tope, modo), graph: s.graph, pseudo: s.pseudo });
      st.vistas = { ingenuo: mk('ingenuo'), optimizado: mk('optimizado') };
      R.planes.forEach((p, i) => { st.vistas['plan' + i] = p; });
      st.cota = Malla.lowerBound(s, s.tope);
      if (!st.vistas[st.modo]) st.modo = 'optimizado';
      if (st.pin && !vista().graph.has(st.pin)) st.pin = null;
    }
    paintEditor(R); paintDiags(R);
    const w = R.diags.filter((d) => d.sev === 'warn').length, malos = R.planes.filter((p) => !p.valido).length, el = $('#status');
    el.className = 'status ' + (R.ok && !malos ? 'ok' : 'bad');
    el.textContent = R.ok ? `Compiló: ${pl(s.sym.size, 'materia', 'materias')}` + (w ? `, ${pl(w, 'aviso', 'avisos')}` : '') + (malos ? `, ${pl(malos, 'plan no válido', 'planes no válidos')}` : '')
      : (R.errores ? pl(R.errores, 'error', 'errores') : 'Programa vacío');
    render(animate);
  }
  let deb = 0;
  code.addEventListener('input', () => { clearTimeout(deb); paintEditor(Malla.compile(code.value)); deb = setTimeout(() => run(true), 200); });

  // ----- vistas -----
  function render(animate) {
    document.querySelectorAll('.phase').forEach((b) => b.setAttribute('aria-selected', b.dataset.tab === st.tab));
    ({ lexico: vLexico, sintaxis: vSintaxis, semantica: vSemantica, plan: vPlan, codigo: vCodigo })[st.tab](animate);
  }
  function blocked(titulo) {
    const R = st.R, cyc = R.sem.cycles.map((c) => `<div class="cycle">${esc([...c, c[0]].join(' → '))}</div>`).join(' ');
    return `<div class="empty"><div class="n">${R.errores}</div><h2>${titulo}</h2><p>El compilador se detiene antes de planificar porque el programa tiene ${R.errores === 1 ? 'un error' : R.errores + ' errores'}. Están listados debajo del editor con la corrección sugerida; al hacer clic en uno se selecciona en el código.</p>${cyc ? '<p>Ciclos encontrados:</p>' + cyc : ''}</div>`;
  }

  function vLexico() {
    const R = st.R, toks = R.tokens.filter((t) => t.type !== 'EOF');
    const counts = {}; for (const t of toks) counts[t.type] = (counts[t.type] || 0) + 1;
    const byLine = new Map(); for (const t of toks) { if (!byLine.has(t.line)) byLine.set(t.line, []); byLine.get(t.line).push(t); }
    let rows = '';
    for (const [ln, ts] of byLine) rows += `<div class="ln">${ln}</div><div class="tks">${ts.map((t) => `<span class="tk ${TCLASS[t.type]}" title="${t.type}, línea ${t.line}, columna ${t.col}">${esc(code.value.slice(t.start, t.end))}</span>`).join('')}</div>`;
    view.innerHTML = `<h2>${toks.length} tokens</h2><p class="lead">El analizador léxico recorre el texto una sola vez y lo corta en tokens. Descarta espacios, conserva la posición de cada token y marca los caracteres que no pertenecen al lenguaje.</p>
      <div class="tok-legend">${Object.entries(counts).map(([k, v]) => `<span><span class="${TCLASS[k]}">■</span> ${k} ${v}</span>`).join('')}</div><div class="tok-lines">${rows}</div>`;
  }

  const OCULTOS = new Set(['type', 'hijos', 'items', 'alts', 'refs', 'requiere', 'line', 'col', 'start', 'end', 'crTok', 'ok', 'tok']);
  function astNode(n) {
    const attrs = [];
    for (const [k, v] of Object.entries(n)) {
      if (OCULTOS.has(k) || v == null) continue;
      if (typeof v === 'object') { if ('valor' in v) attrs.push(`<em>${k}=</em><var>${v.valor}</var>`); continue; }
      attrs.push(typeof v === 'number' ? `<em>${k}=</em><var>${v}</var>` : k === 'id' ? `<em>id=</em>${esc(v)}` : `<em>${k}=</em><q>${esc(v)}</q>`);
    }
    const kids = n.hijos || n.items || n.alts || n.refs || n.requiere || [], head = `<b>${n.type}</b> ${attrs.join(' ')}`;
    if (!kids.length) return `<div class="leaf">${head}</div>`;
    return `<details${n.type === 'Programa' || n.type === 'Componente' ? ' open' : ''}><summary>${head} <em>(${kids.length})</em></summary>${kids.map(astNode).join('')}</details>`;
  }
  // ----- sintaxis: árbol, gramática LL(1) y traza -----
  const GRAM = { texto: null, cache: null, oficial: null };
  const oficial = () => GRAM.oficial || (GRAM.oficial = Gramatica.analizar(Malla.GRAMATICA));
  const VARIANTES = {
    original: () => Malla.GRAMATICA,
    izquierda: () => Malla.GRAMATICA.replace(/^requisitos .*$/m, "requisitos  → requisitos ',' clausula | clausula"),
    coma: () => Malla.GRAMATICA.replace(/^semestre .*$/m, "semestre    → 'semestre' item (',' item)* ','?"),
  };
  function vSintaxis() {
    const sub = st.sub || 'ast';
    const seg = [['ast', 'Árbol sintáctico'], ['gramatica', 'Gramática y tabla LL(1)'], ['traza', 'Parser LL(1) paso a paso']]
      .map(([k, n]) => `<button type="button" data-sub="${k}" aria-pressed="${sub === k}">${n}</button>`).join('');
    view.innerHTML = `<div class="seg subnav">${seg}</div><div id="subview"></div>`;
    ({ ast: vArbol, gramatica: vGramatica, traza: vTraza })[sub]();
  }
  function vArbol() {
    const a = st.R.ast;
    $('#subview').innerHTML = `<h2>Árbol de sintaxis abstracta</h2><p class="lead">Un parser de descenso recursivo construye el árbol: una función por regla de la gramática, que decide con un solo token de anticipación. Ante un error entra en modo pánico, salta hasta la siguiente declaración y sigue, así reporta varios errores en una sola pasada.</p>
      <pre class="codeout" style="margin-bottom:14px">${esc(Malla.GRAMATICA)}</pre>
      <div class="ast">${astNode({ type: 'Programa', hijos: [a.carrera, a.exige, a.tope, a.minimo, ...a.cuerpo, ...a.planes].filter(Boolean) })}</div>`;
  }
  const conj = (s) => [...s].join(' ');
  function vGramatica() {
    if (GRAM.texto == null) GRAM.texto = Malla.GRAMATICA;
    if (!GRAM.cache || GRAM.cache.texto !== GRAM.texto) GRAM.cache = { texto: GRAM.texto, g: Gramatica.analizar(GRAM.texto) };
    const g = GRAM.cache.g, editada = GRAM.texto !== Malla.GRAMATICA;
    const noAux = g.noTerminales.filter((n) => !g.aux.has(n)).length;
    const estado = `<div class="ll-ok ${g.esLL1 ? 'si' : 'no'}"><div class="n">${g.esLL1 ? 'LL(1)' : g.conflictos.length ? pl(g.conflictos.length, 'conflicto', 'conflictos') : 'Error'}</div>
      <div>${g.esLL1 ? 'Ninguna celda de la tabla tiene dos producciones: con un solo token siempre se sabe qué regla aplicar, sin retroceder.' : g.conflictos.length ? 'Hay celdas con más de una producción: un parser LL(1) no sabría cuál aplicar.' : 'La gramática tiene errores.'}
      <small>${g.reglas.length} reglas EBNF → ${g.prods.length} producciones BNF · ${noAux} no terminales + ${g.noTerminales.length - noAux} auxiliares · ${g.terminales.length - 1} terminales · punto fijo: ${g.iteraciones.first} pasadas para FIRST, ${g.iteraciones.follow} para FOLLOW</small></div></div>`;
    const errores = g.errores.map((e) => `<div class="conflict">${e.linea ? 'Línea ' + e.linea + ': ' : ''}${esc(e.msg)}</div>`).join('');
    const conflictos = g.conflictos.map((c) => `<div class="conflict"><b>M[${esc(c.A)}, ${esc(c.a)}]</b> · ${c.tipo}<br>${c.prods.map((p) => '(' + p.id + ') ' + esc(Gramatica.textoProd(p))).join('<br>')}</div>`).join('')
      + (g.recursionIzquierda.length ? `<p class="lead">Recursión por la izquierda en <code>${esc(g.recursionIzquierda.join(', '))}</code>: un parser LL no puede manejarla (Bison, que es LALR, sí). Se elimina reescribiendo la regla con repetición: <code>A → β (α)*</code>.</p>` : '');
    const bnf = g.prods.map((p) => `<tr class="${g.aux.has(p.lhs) ? 'aux' : ''}"><td class="num">${p.id}</td><td>${esc(Gramatica.textoProd(p))}</td><td>${g.aux.has(p.lhs) ? esc(g.aux.get(p.lhs)) : ''}</td></tr>`).join('');
    const ff = g.noTerminales.map((n) => `<tr class="${g.aux.has(n) ? 'aux' : ''}"><td>${esc(n)}</td><td>${g.anulable.has(n) ? 'sí' : ''}</td><td>${esc(conj(g.FIRST.get(n)))}</td><td>${esc(conj(g.FOLLOW.get(n)))}</td></tr>`).join('');
    const T = g.terminales;
    const tabla = `<thead><tr><th></th>${T.map((t) => `<th class="rot">${esc(t)}</th>`).join('')}</tr></thead><tbody>` + g.noTerminales.map((n) => {
      const fila = g.tabla.get(n);
      return `<tr class="${g.aux.has(n) ? 'aux' : ''}"><td>${esc(n)}</td>${T.map((t) => {
        const ps = fila.get(t);
        if (!ps) return '<td class="c"></td>';
        const tip = ps.map((p) => Gramatica.textoProd(p)).join('  |  ');
        return `<td class="c${ps.length > 1 ? ' conf' : ''}" title="${esc(tip)}">${ps.length > 1 ? ps.map((p) => p.id).join('/') : `<b>${ps[0].id}</b>`}</td>`;
      }).join('')}</tr>`;
    }).join('') + '</tbody>';
    $('#subview').innerHTML = `<h2>Gramática y tabla LL(1)</h2><p class="lead">El compilador lee su propia gramática EBNF, la pasa a BNF (cada <code>*</code>, <code>?</code> o grupo crea un no terminal auxiliar), calcula los conjuntos FIRST y FOLLOW por punto fijo y llena la tabla: M[A, a] recibe A → α si a ∈ FIRST(α), o si α es anulable y a ∈ FOLLOW(A). Edita la gramática para ver cómo cambia.</p>
      ${estado}${errores}${conflictos}
      <textarea class="gram-edit" id="gram" spellcheck="false" aria-label="Gramática EBNF">${esc(GRAM.texto)}</textarea>
      <div class="gram-bar"><button class="btn" type="button" data-var="original"${editada ? '' : ' disabled'}>Gramática de Malla</button><button class="btn" type="button" data-var="izquierda">Ejemplo: recursión por la izquierda</button><button class="btn" type="button" data-var="coma">Ejemplo: coma final opcional</button><span>Terminales: 'palabra' o MAYÚSCULAS · no terminales: minúsculas</span></div>
      <h3>Tabla LL(1)</h3><p class="lead">Cada celda indica el número de la producción que se aplica. Pasa el cursor para verla completa. En rojo, las celdas en conflicto.</p>
      <div class="tbl-wrap alto"><table class="ll">${tabla}</table></div>
      <h3>Anulables, FIRST y FOLLOW</h3><div class="tbl-wrap alto"><table class="ll"><thead><tr><th>No terminal</th><th>Anulable</th><th>FIRST</th><th>FOLLOW</th></tr></thead><tbody>${ff}</tbody></table></div>
      <h3>Producciones en BNF</h3><div class="tbl-wrap alto"><table class="ll"><thead><tr><th class="num">#</th><th>Producción</th><th>Viene de</th></tr></thead><tbody>${bnf}</tbody></table></div>`;
    const ta = $('#gram');
    ta.addEventListener('input', () => {
      clearTimeout(GRAM.deb);
      GRAM.deb = setTimeout(() => { GRAM.texto = ta.value; const pos = ta.selectionStart; vGramatica(); const n = $('#gram'); n.focus(); n.setSelectionRange(pos, pos); }, 350);
    });
  }
  function vTraza() {
    const g = oficial(), lx = st.R.tokens, r = Gramatica.parseLL1(lx, g, { maxTraza: 3000 }), rd = st.R.ast;
    const igual = r.ok && !st.R.diags.some((d) => d.fase === 'sintaxis') && Gramatica.canonico(Gramatica.construirAST(r.arbol, g)) === Gramatica.canonico(rd);
    const MAX = 600, filas = r.traza.slice(0, MAX).map((x, i) => `<tr class="${x.tipo}"><td class="num">${i + 1}</td><td class="pila" title="${esc(x.pila)}">${esc(x.pila)}</td><td class="ent" title="${esc(x.entrada)}">${esc(x.entrada)}</td><td class="acc">${esc(x.accion)}</td></tr>`).join('');
    const errs = r.errores.map((e) => `<div class="conflict">${e.line}:${e.col} ${esc(e.msg)}</div>`).join('');
    $('#subview').innerHTML = `<h2>Parser LL(1) dirigido por tabla</h2><p class="lead">Un segundo parser, genérico: no tiene código para cada regla, solo una pila y la tabla LL(1). Si en la cima hay un terminal igual al token, lo empareja; si hay un no terminal A, consulta M[A, token] y lo reemplaza por la producción. Ante un error usa modo pánico con FOLLOW. El árbol que produce se compara con el del descenso recursivo.</p>
      <div class="checks">
        <div class="check ${r.ok ? 'pass' : 'fail'}"><span class="dot">${r.ok ? 'ok' : r.errores.length}</span><div>${r.ok ? 'Programa aceptado' : 'Errores de sintaxis'}<small>${r.pasos} pasos de la pila</small></div></div>
        <div class="check ${igual ? 'pass' : 'warn'}"><span class="dot">${igual ? '=' : '≠'}</span><div>${igual ? 'Mismo árbol' : 'Sin comparación'}<small>${igual ? 'Idéntico al del descenso recursivo, posiciones incluidas' : 'Solo se comparan programas sin errores de sintaxis'}</small></div></div>
        <div class="check pass"><span class="dot">${r.traza.filter((x) => x.tipo === 'expandir').length}</span><div>Expansiones<small>${r.traza.filter((x) => x.tipo === 'emparejar').length} tokens emparejados</small></div></div>
      </div>${errs}
      <div class="tbl-wrap alto"><table class="traza"><thead><tr><th class="num">#</th><th>Pila (cima a la izquierda)</th><th>Entrada</th><th>Acción</th></tr></thead><tbody>${filas}</tbody></table></div>
      ${r.traza.length > MAX ? `<p class="lead">Se muestran los primeros ${MAX} de ${r.traza.length} pasos. Usa el ejemplo «mini» para verla completa.</p>` : ''}`;
  }
  view.addEventListener('click', (e) => {
    const s = e.target.closest('[data-sub]'); if (s) { st.sub = s.dataset.sub; vSintaxis(); return; }
    const v = e.target.closest('[data-var]'); if (v) { GRAM.texto = VARIANTES[v.dataset.var](); vGramatica(); }
  });

  function vSemantica() {
    const R = st.R, s = R.sem, has = (...codes) => R.diags.filter((d) => codes.includes(d.code)).length;
    const chk = (name, desc, n, warn) => `<div class="check ${n ? (warn ? 'warn' : 'fail') : 'pass'}"><span class="dot">${n || 'ok'}</span><div>${name}<small>${desc}</small></div></div>`;
    const planes = R.planes.map((p) => chk(`Plan «${esc(p.nombre)}»`, p.valido ? `Verificado: ${p.semestres.length} semestres, ${p.creditos} créditos` : 'No cumple las reglas del pénsum', p.diags.filter((d) => d.sev === 'error').length)).join('');
    const rows = [...s.sym.values()].map((m) => {
      const g = s.graph.get(m.id);
      return `<tr><td><code>${esc(m.id)}</code></td><td><code>${esc(m.codigo || '—')}</code></td><td>${esc(m.nombre)}</td><td class="num">${m.creditos}</td><td><i class="sw" style="background:${colorDe(m)}"></i>${esc(m.agrupacion || m.componente || '—')}</td><td>${m.obligatoria ? 'Obligatoria' : 'Optativa'}</td><td class="wrap"><code>${esc(Malla.textoRequisitos(m.node)) || '—'}</code></td><td>${g ? 'sí' : '—'}</td><td class="num">${g && g.nivel ? g.nivel : '—'}</td><td class="num">${g && g.holgura != null ? g.holgura : '—'}</td><td class="num">${m.line}</td></tr>`;
    }).join('');
    view.innerHTML = `<h2>Análisis semántico</h2><p class="lead">Cuatro pasadas sobre el árbol: tabla de símbolos y contabilidad de créditos, resolución de nombres, selección de optativas y grafo de prerrequisitos. Cada plan escrito a mano pasa además por el verificador.</p>
      <div class="checks">${chk('Códigos únicos', 'Ninguna materia se declara dos veces', has('E001'))}${chk('Referencias resueltas', 'Todo prerrequisito está declarado', has('E002', 'E003', 'E009'))}${chk('Créditos cuadran', s.totalDeclarado ? `Componentes y agrupaciones suman ${s.totalDeclarado}` : 'Cada bloque suma lo que exige', has('E007', 'E008'))}${chk('Grafo sin ciclos', 'Toda materia se puede llegar a cursar', has('E004', 'E010'))}${chk('Créditos válidos', 'Cada materia cabe en un semestre', has('E005', 'E006'))}${chk('Sin redundancias', 'Ningún prerrequisito está implícito en otro', has('W001', 'W002', 'W003'), true)}${planes}</div>
      <div class="tbl-wrap"><table><thead><tr><th>Id</th><th>Código</th><th>Materia</th><th class="num">Cr</th><th>Agrupación</th><th>Tipo</th><th>Requiere</th><th title="Hace parte de la selección por defecto">En el plan</th><th class="num" title="Semestre más temprano posible">Nivel</th><th class="num" title="Semestres que se puede atrasar sin atrasar el grado">Holgura</th><th class="num">Línea</th></tr></thead><tbody>${rows}</tbody></table></div>`;
  }

  // ----- plan -----
  const carga = (ids) => ids.reduce((a, id) => a + S(id).creditos, 0);
  function vPlan(animate) {
    const R = st.R;
    if (!R.ok) { view.innerHTML = R.errores ? blocked('No hay plan todavía') : '<div class="empty"><h2>Escribe una materia para empezar</h2><p>Ejemplo: materia CALC1 "Cálculo Diferencial" 4 creditos</p></div>'; return; }
    if (!$('#board')) {
      view.innerHTML = `<div class="plan">
        <div class="hero"><div class="big"><span class="num" id="num"></span><span class="unit">semestres<small id="unit-sub"></small></span></div><div class="cmp" id="cmp" role="radiogroup" aria-label="Plan que se muestra"></div></div>
        <div class="controls"><div class="slider"><label for="tope">Tope por semestre</label><input type="range" id="tope" min="6" max="24" step="1"><output id="tope-out" for="tope"></output><span>créditos</span></div><div class="legend" id="legend"></div></div>
        <div class="board-wrap"><div class="board" id="board"></div></div>
        <div class="detail" id="detail"></div></div>`;
      $('#tope').addEventListener('input', (e) => setTope(+e.target.value));
      animate = false;
    }
    const s = R.sem, V = st.vistas, v = vista();
    const maxCr = Math.max(...s.orden.map((id) => Malla.info(s, null, id).creditos));
    const sl = $('#tope'); sl.min = Math.max(6, maxCr, s.minimo || 0); sl.value = s.tope; $('#tope-out').textContent = s.tope;
    $('#num').textContent = v.semestres.length;
    $('#unit-sub').textContent = `${pl(s.ids.length, 'materia', 'materias')} en el plan, ${s.metrics.totalCreditos} créditos`;
    const cells = (n) => '<span class="cells">' + '<i></i>'.repeat(Math.min(n, 30)) + '</span>';
    const fila = (modo, nombre, sub, n) => `<button type="button" class="cmp-row" role="radio" data-modo="${modo}" aria-checked="${st.modo === modo}"><span class="name">${nombre}<small>${sub}</small></span>${cells(n)}<span class="n">${n}</span></button>`;
    const nOpt = V.optimizado.semestres.length, nIng = V.ingenuo.semestres.length, gap = nOpt - st.cota;
    let frase = gap ? `El plan optimizado queda a ${pl(gap, 'semestre', 'semestres')} de la cota.` : 'Óptimo demostrado: el plan optimizado alcanza la cota inferior.';
    if (nIng > nOpt) frase += ` Ahorra ${pl(nIng - nOpt, 'semestre', 'semestres')} frente al ingenuo.`;
    for (const p of R.planes) {
      const k = p.semestres.length;
      frase += p.valido ? (k === nOpt ? ` «${esc(p.nombre)}» cumple todas las reglas y también usa ${k}.` : k > nOpt ? ` «${esc(p.nombre)}» cumple las reglas, pero el optimizado ahorra ${pl(k - nOpt, 'semestre', 'semestres')}.` : ` «${esc(p.nombre)}» cumple las reglas con ${k} semestres.`)
        : ` «${esc(p.nombre)}» no cumple las reglas con este tope.`;
    }
    $('#cmp').innerHTML = fila('ingenuo', 'Ingenuo', 'orden de declaración', nIng) + fila('optimizado', 'Optimizado', 'prioriza la ruta crítica', nOpt)
      + R.planes.map((p, i) => fila('plan' + i, esc(p.nombre), p.valido ? '<span class="good">escrito a mano, verificado</span>' : `<span class="bad">${pl(p.diags.filter((d) => d.sev === 'error').length, 'error', 'errores')} de verificación</span>`, p.semestres.length)).join('')
      + `<div class="cmp-row bound"><span class="name">Cota inferior<small>ningún plan baja de aquí</small></span>${cells(st.cota)}<span class="n">${st.cota}</span></div>
       <div class="verdict ${gap ? 'near' : 'ok'}">${frase}</div>`;
    $('#legend').innerHTML = s.colores.map((a, i) => `<span><i style="background:var(--a${i % 6})"></i>${esc(a)}</span>`).join('') + '<span>◆ sin holgura</span><span><span class="opt" style="margin:0">opt</span> optativa elegida</span>';
    drawBoard(v, animate);
    paintDetail(st.pin);
  }
  view.addEventListener('click', (e) => {
    const m = e.target.closest('[data-modo]');
    if (m) { st.modo = m.dataset.modo; if (st.pin && !vista().graph.has(st.pin)) st.pin = null; vPlan(true); return; }
    const c = e.target.closest('.card');
    if (c) { st.pin = st.pin === c.dataset.id ? null : c.dataset.id; highlight(st.pin); paintDetail(st.pin); return; }
    const f = e.target.closest('[data-fmt]');
    if (f) { st.fmt = f.dataset.fmt; vCodigo(); return; }
    if (e.target.id === 'copy') {
      const b = e.target;
      navigator.clipboard.writeText($('#gen').textContent).then(() => { b.textContent = 'Copiado'; }, () => { b.textContent = 'No se pudo copiar; selecciona el texto'; });
      setTimeout(() => { b.textContent = 'Copiar'; }, 1800);
    }
  });
  view.addEventListener('mouseover', (e) => { const c = e.target.closest('.card'); if (c) { highlight(c.dataset.id); paintDetail(c.dataset.id); } });
  view.addEventListener('mouseout', (e) => { if (e.target.closest('.card') && !(e.relatedTarget && e.relatedTarget.closest && e.relatedTarget.closest('.card'))) { highlight(st.pin); paintDetail(st.pin); } });
  view.addEventListener('focusin', (e) => { const c = e.target.closest('.card'); if (c) { highlight(c.dataset.id); paintDetail(c.dataset.id); } });

  function setTope(v) {
    const a = st.R.ast, src = code.value;
    code.value = a.tope ? src.slice(0, a.tope.start) + v + src.slice(a.tope.end) : `tope ${v} creditos\n` + src;
    run(true);
  }

  function drawBoard(v, animate) {
    const board = $('#board'), s = st.R.sem, old = new Map();
    if (animate && !reduced) board.querySelectorAll('.card').forEach((c) => old.set(c.dataset.id, c.getBoundingClientRect()));
    st.semOf = new Map();
    let html = '<svg id="edges"></svg><svg id="edges-top"></svg>';
    v.semestres.forEach((ids, i) => {
      const cr = carga(ids), cls = cr > s.tope ? 'over' : s.minimo && cr < s.minimo && i < v.semestres.length - 1 ? 'under' : '';
      html += `<div class="col"><div class="col-h">Semestre ${i + 1}<span class="${cls}">${cr}/${s.tope}</span></div><div class="meter"><i style="width:${Math.min(100, (cr / s.tope) * 100)}%"></i></div>`;
      for (const id of ids) {
        const m = S(id), g = G(id); st.semOf.set(id, i + 1);
        html += `<button type="button" class="card${m.libre ? ' libre' : ''}" data-id="${esc(id)}" style="--area:${colorDe(m)}"><span class="id"><b>${g.holgura === 0 && !m.libre ? '<i class="crit" title="Sin holgura">◆</i>' : ''}${m.libre ? 'LIBRE' : esc(id)}${m.grupo ? '<span class="opt" title="Optativa elegida">opt</span>' : ''}</b><span>${m.creditos} cr</span></span><span class="nm">${esc(m.nombre)}</span></button>`;
      }
      html += '</div>';
    });
    board.innerHTML = html;
    clearTimeout(st.edgeTimer);
    if (old.size) {
      board.querySelectorAll('.card').forEach((c) => {
        const o = old.get(c.dataset.id), n = c.getBoundingClientRect();
        if (!o) { c.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 300 }); return; }
        const dx = o.left - n.left, dy = o.top - n.top;
        if (dx || dy) c.animate([{ transform: `translate(${dx}px,${dy}px)` }, { transform: 'none' }], { duration: 420, easing: 'cubic-bezier(.2,.8,.2,1)' });
      });
      st.edgeTimer = setTimeout(() => { drawEdges(); highlight(st.pin); }, 440);
    } else { drawEdges(); highlight(st.pin); }
  }

  function anchors() {
    const board = $('#board'), b = board.getBoundingClientRect(), map = new Map();
    board.querySelectorAll('.card').forEach((c) => { const r = c.getBoundingClientRect(); map.set(c.dataset.id, { l: r.left - b.left, r: r.right - b.left, y: r.top - b.top + r.height / 2 }); });
    return map;
  }
  function pathFor(a, b) { const dx = Math.max(18, (b.l - a.r) / 2); return `M${a.r} ${a.y}C${a.r + dx} ${a.y},${b.l - dx} ${b.y},${b.l} ${b.y}`; }
  function drawEdges() {
    const board = $('#board'); if (!board || !st.vistas) return;
    const pos = anchors();
    let d = '';
    for (const id of pos.keys()) for (const r of G(id).req) if (pos.has(r)) d += `<path d="${pathFor(pos.get(r), pos.get(id))}"/>`;
    for (const svg of board.querySelectorAll('svg')) { svg.setAttribute('width', board.scrollWidth); svg.setAttribute('height', board.scrollHeight); }
    $('#edges').innerHTML = d;
  }
  function highlight(id) {
    const board = $('#board'); if (!board || !st.vistas) return;
    const g = id && vista().graph.get(id), top = $('#edges-top'), anc = g && (g.anc || new Set()), desc = g && (g.desc || new Set());
    board.classList.toggle('hl', !!g);
    board.querySelectorAll('.card').forEach((c) => {
      const k = c.dataset.id;
      c.classList.toggle('is-sel', !!g && k === id); c.classList.toggle('is-pre', !!g && anc.has(k)); c.classList.toggle('is-post', !!g && desc.has(k));
    });
    if (!g) { top.innerHTML = ''; return; }
    const pos = anchors(); let d = '';
    for (const x of pos.keys()) for (const r of G(x).req) {
      const pre = (x === id || anc.has(x)) && anc.has(r), post = (r === id || desc.has(r)) && desc.has(x);
      if ((pre || post) && pos.has(r)) d += `<path class="${post ? 'post' : ''}" d="${pathFor(pos.get(r), pos.get(x))}"/>`;
    }
    top.innerHTML = d;
  }
  function paintDetail(id) {
    const el = $('#detail'); if (!el) return;
    const m = id && vista().graph.has(id) && S(id);
    if (!m) { el.innerHTML = '<div class="idle">Pasa el cursor por una materia, o tócala para fijarla, y verás toda la cadena que exige y todo lo que desbloquea. Mueve el tope y el plan se recalcula; el número también cambia en el código.</div>'; return; }
    if (m.libre) { el.innerHTML = `<div class="t">Libre elección</div><div class="facts"><span>Semestre <b>${st.semOf.get(id)}</b>, ${m.creditos} créditos</span><span>Cualquier asignatura de la universidad. No tiene prerrequisitos, así que el planificador la usa para llenar los semestres.</span></div>`; return; }
    const g = G(id), txt = Malla.textoRequisitos(m.node);
    const hol = g.holgura === 0 ? '<b>Crítica.</b> Atrasarla un semestre atrasa el grado.' : g.holgura != null ? `<b>${pl(g.holgura, 'semestre', 'semestres')}</b> de holgura antes de atrasar el grado.` : '';
    const otras = m.grupo ? m.grupo.opciones.filter((x) => x !== id) : [];
    el.innerHTML = `<div class="t"><code>${esc(m.id)}</code>${esc(m.nombre)}</div><div class="facts">
      <span>Semestre <b>${st.semOf.get(id)}</b>, ${m.creditos} créditos${m.codigo ? ', código ' + esc(m.codigo) : ''}</span>
      <span>${esc(m.agrupacion || m.componente || '')}${m.grupo ? `: optativa de «${esc(m.grupo.nombre)}»${otras.length ? ', en vez de ' + esc(otras.slice(0, 3).join(', ')) + (otras.length > 3 ? ' y ' + (otras.length - 3) + ' más' : '') : ''}` : m.agrupacion || m.componente ? ': obligatoria' : ''}</span>
      <span><i class="key pre"></i>Exige <b>${g.anc.size}</b>${txt ? ' (requisito: ' + esc(txt) + ')' : ''}</span>
      <span><i class="key post"></i>Desbloquea <b>${g.desc.size}</b>${g.desbloquea.length ? ' (directas: ' + esc(g.desbloquea.join(', ')) + ')' : ''}</span>
      <span>${hol}</span></div>`;
  }

  function vCodigo() {
    const R = st.R;
    if (!R.ok) { view.innerHTML = blocked('No se generó código'); return; }
    const v = vista(), gen = { mermaid: Malla.toMermaid, json: Malla.toJSON, texto: Malla.toText }[st.fmt](R.sem, v);
    const nombre = st.modo.startsWith('plan') ? `«${v.nombre}»` : st.modo;
    const seg = [['mermaid', 'Mermaid'], ['json', 'JSON'], ['texto', 'Texto']].map(([k, n]) => `<button type="button" data-fmt="${k}" aria-pressed="${st.fmt === k}">${n}</button>`).join('');
    view.innerHTML = `<h2>Código generado</h2><p class="lead">El back-end emite el plan ${esc(nombre)} (${v.semestres.length} semestres) en tres destinos. El de Mermaid se pega en cualquier README de GitHub y se dibuja solo. Para emitir otro plan, elígelo en Planificación.</p>
      <div class="code-bar"><div class="seg">${seg}</div><button class="btn" id="copy" type="button">Copiar</button></div><pre class="codeout" id="gen">${esc(gen)}</pre>`;
  }

  // ----- navegación -----
  function go(tab, fromHash) {
    if (!TABS.includes(tab)) tab = 'plan';
    st.tab = tab; view.innerHTML = ''; view.scrollTop = 0; render(false);
    if (!fromHash) try { history.replaceState(null, '', '#' + tab); } catch (e) { /* sin historial */ }
  }
  document.querySelector('.phases').addEventListener('click', (e) => { const b = e.target.closest('.phase'); if (b) go(b.dataset.tab); });
  addEventListener('hashchange', () => go(location.hash.slice(1), true));
  $('#ej').addEventListener('change', (e) => { code.value = Ejemplos[e.target.value]; code.scrollTop = 0; st.pin = null; st.modo = 'optimizado'; view.innerHTML = ''; run(false); });
  $('#toggle-src').addEventListener('click', (e) => {
    const solo = $('#app').classList.toggle('solo');
    e.target.setAttribute('aria-pressed', solo); e.target.textContent = solo ? 'Mostrar código' : 'Ocultar código';
    drawEdges(); highlight(st.pin);
  });
  let rz = 0;
  addEventListener('resize', () => { clearTimeout(rz); rz = setTimeout(() => { drawEdges(); highlight(st.pin); }, 80); });
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => { drawEdges(); highlight(st.pin); });

  code.value = Ejemplos.unal;
  st.tab = TABS.includes(location.hash.slice(1)) ? location.hash.slice(1) : 'plan';
  run(false);
})();
