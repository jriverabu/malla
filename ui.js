// Interfaz de la demo de Malla. Toda la lógica del compilador está en malla.js.
(function () {
  'use strict';
  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const pl = (n, uno, varios) => `${n} ${n === 1 ? uno : varios}`;
  const code = $('#code'), hl = $('#hl'), gutter = $('#gutter'), view = $('#view');
  const TABS = ['lexico', 'sintaxis', 'semantica', 'plan', 'historia', 'codigo'];
  const TCLASS = { RESERVADA: 't-k', ID: 't-i', NUMERO: 't-n', DECIMAL: 't-n', CADENA: 't-s', COMENTARIO: 't-c', ERROR: 't-e', LLAVE_IZQ: 't-p', LLAVE_DER: 't-p', COMA: 't-p' };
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
  // El análisis léxico puede hacerlo el escáner escrito a mano o el generado por autómatas (pestaña Léxico).
  const AUT = { gen: null, lex: null };
  const automata = () => { if (!AUT.gen) { AUT.gen = Automatas.generar(); AUT.lex = Automatas.crearEscaner(Malla, AUT.gen); } return AUT; };
  const compilar = (src) => (st.lexer === 'afd' ? Malla.compile(src, { lex: automata().lex }) : Malla.compile(src));
  function run(animate) {
    const R = st.R = compilar(code.value), s = R.sem;
    st.vistas = null;
    if (R.ok) {
      const mk = (modo) => ({ semestres: Malla.plan(s, s.tope, modo), graph: s.graph, pseudo: s.pseudo });
      st.vistas = { ingenuo: mk('ingenuo'), optimizado: mk('optimizado') };
      R.planes.forEach((p, i) => { st.vistas['plan' + i] = p; });
      if (st.modo === 'optativas') calcularOptativas();
      if (st.modo === 'exacto') calcularExacto();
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
  // Búsqueda de la mejor selección de optativas: se calcula solo cuando se pide (puede tardar hasta un segundo).
  function calcularOptativas() {
    const s = st.R.sem, o = Malla.optimizarOptativas(s, s.tope);
    if (o) st.vistas.optativas = { semestres: o.semestres, graph: o.vista.graph, pseudo: s.pseudo, optim: o };
  }
  // Planificador exacto por ramificación y poda: también se calcula solo cuando se pide.
  const PRESUPUESTO = 100000;
  function calcularExacto() {
    const s = st.R.sem, o = Exacto.planOptimo(Malla, s, s.tope, { presupuesto: PRESUPUESTO });
    if (o && o.semestres) st.vistas.exacto = { semestres: o.semestres, graph: s.graph, pseudo: s.pseudo, exacto: o };
  }
  let deb = 0;
  code.addEventListener('input', () => { clearTimeout(deb); paintEditor(compilar(code.value)); deb = setTimeout(() => run(true), 200); });

  // ----- vistas -----
  function render(animate) {
    document.querySelectorAll('.phase').forEach((b) => b.setAttribute('aria-selected', b.dataset.tab === st.tab));
    ({ lexico: vLexico, sintaxis: vSintaxis, semantica: vSemantica, plan: vPlan, historia: vHistoria, codigo: vCodigo })[st.tab](animate);
  }
  function blocked(titulo) {
    const R = st.R, cyc = R.sem.cycles.map((c) => `<div class="cycle">${esc([...c, c[0]].join(' → '))}</div>`).join(' ');
    return `<div class="empty"><div class="n">${R.errores}</div><h2>${titulo}</h2><p>El compilador se detiene antes de planificar porque el programa tiene ${R.errores === 1 ? 'un error' : R.errores + ' errores'}. Están listados debajo del editor con la corrección sugerida; al hacer clic en uno se selecciona en el código.</p>${cyc ? '<p>Ciclos encontrados:</p>' + cyc : ''}</div>`;
  }

  function vLexico() {
    const sub = st.subLex || 'tokens';
    const seg = [['tokens', 'Tokens'], ['automatas', 'Expresiones regulares y autómatas']]
      .map(([k, n]) => `<button type="button" data-sublex="${k}" aria-pressed="${sub === k}">${n}</button>`).join('');
    view.innerHTML = `<div class="seg subnav">${seg}</div><div id="subview"></div>`;
    (sub === 'tokens' ? vTokens : vAutomatas)();
  }
  function vTokens() {
    const R = st.R, toks = R.tokens.filter((t) => t.type !== 'EOF');
    const counts = {}; for (const t of toks) counts[t.type] = (counts[t.type] || 0) + 1;
    const byLine = new Map(); for (const t of toks) { if (!byLine.has(t.line)) byLine.set(t.line, []); byLine.get(t.line).push(t); }
    let rows = '';
    for (const [ln, ts] of byLine) rows += `<div class="ln">${ln}</div><div class="tks">${ts.map((t) => `<span class="tk ${TCLASS[t.type]}" title="${t.type}, línea ${t.line}, columna ${t.col}">${esc(code.value.slice(t.start, t.end))}</span>`).join('')}</div>`;
    const otro = st.lexer === 'afd' ? Malla.lex(code.value) : automata().lex(code.value);
    const iguales = Gramatica.canonico({ tokens: R.tokens, errors: R.diags.filter((d) => d.fase === 'léxico') }) === Gramatica.canonico({ tokens: otro.tokens, errors: otro.errors });
    const lx = [['mano', 'Escrito a mano'], ['afd', 'Generado (AFD mínimo)']].map(([k, n]) => `<button type="button" data-lexer="${k}" aria-pressed="${(st.lexer || 'mano') === k}">${n}</button>`).join('');
    $('#subview').innerHTML = `<h2>${toks.length} tokens</h2><p class="lead">${st.lexer === 'afd'
      ? 'Este análisis lo hace el escáner generado: recorre el texto con el AFD mínimo que se obtiene de las expresiones regulares y aplica la regla del máximo bocado, como Flex.'
      : 'El analizador léxico recorre el texto una sola vez y lo corta en tokens. Descarta espacios, conserva la posición de cada token y marca los caracteres que no pertenecen al lenguaje.'}</p>
      <div class="code-bar"><span style="color:var(--muted);font-size:12px">Analizador léxico:</span><div class="seg">${lx}</div>
      <span class="status ${iguales ? 'ok' : 'bad'}">${iguales ? 'Los dos producen los mismos tokens' : 'Los analizadores difieren'}</span></div>
      <div class="tok-legend">${Object.entries(counts).map(([k, v]) => `<span><span class="${TCLASS[k]}">■</span> ${k} ${v}</span>`).join('')}</div><div class="tok-lines">${rows}</div>`;
  }

  // ----- autómatas -----
  const descConj = (s) => {
    const et = (chars) => { const cl = Automatas.clasesDe([{ neg: false, chars: new Set(chars) }]).clases.find((c) => !c.chars.includes(Automatas.OTRO)); return cl ? cl.etiqueta : ''; };
    if (s.neg) return `[^${et([...s.chars])}]`;
    return s.chars.size === 1 ? et([...s.chars]) : `[${et([...s.chars])}]`;
  };
  // Devuelve nodos y aristas del autómata elegido en un formato común para dibujarlo.
  function grafoAutomata(A, etapa) {
    const tok = (p) => (p === null || p === undefined ? null : A.reglas[p].token);
    if (etapa === 'afn') {
      const nodos = Array.from({ length: A.afn.n }, (_, i) => ({ id: i, nombre: String(i), acepta: tok(A.afn.acepta.get(i)), info: '' }));
      const aristas = A.afn.trans.map((t) => ({ de: t.de, a: t.a, et: t.conj === null ? 'ε' : descConj(A.afn.conjuntos[t.conj]), eps: t.conj === null }));
      return { nodos, aristas, inicio: A.afn.inicio };
    }
    const D = etapa === 'afd' ? A.afd : A.min, pref = etapa === 'afd' ? 'D' : 'q';
    const nodos = D.estados.map((e, i) => ({ id: i, nombre: pref + i, acepta: tok(e.acepta), info: etapa === 'afd' ? `Estados del AFN: {${e.afn.join(', ')}}` : `Agrupa D${e.de.join(', D')}` }));
    // una arista por par de estados; si cubre más de la mitad del alfabeto se escribe por complemento
    const aristas = [], nc = A.clases.clases.length;
    D.estados.forEach((e, i) => {
      const por = new Map();
      for (const [c, d] of e.mueve) { if (!por.has(d)) por.set(d, []); por.get(d).push(c); }
      for (const [d, cs] of por) {
        const faltan = A.clases.clases.filter((c) => !cs.includes(c.id)).map((c) => c.etiqueta);
        const et = cs.length > nc / 2 && faltan.length ? '≠ ' + faltan.join(', ') : cs.map((c) => A.clases.clases[c].etiqueta).join(', ');
        aristas.push({ de: i, a: d, et });
      }
    });
    return { nodos, aristas, inicio: D.inicio };
  }
  function dibujar(G, resaltar) {
    // capas por distancia desde el inicio (BFS); dentro de cada capa, orden de aparición
    const capa = new Map([[G.inicio, 0]]), cola = [G.inicio], ady = new Map();
    for (const e of G.aristas) { if (!ady.has(e.de)) ady.set(e.de, []); ady.get(e.de).push(e.a); }
    while (cola.length) { const x = cola.shift(); for (const y of ady.get(x) || []) if (!capa.has(y)) { capa.set(y, capa.get(x) + 1); cola.push(y); } }
    for (const n of G.nodos) if (!capa.has(n.id)) capa.set(n.id, 0);
    const filas = new Map(), pos = new Map();
    for (const n of G.nodos) { const c = capa.get(n.id); if (!filas.has(c)) filas.set(c, []); filas.get(c).push(n.id); }
    const DX = 150, DY = 78, R = 17, alto = Math.max(...[...filas.values()].map((f) => f.length));
    for (const [c, f] of filas) f.forEach((id, k) => pos.set(id, { x: 50 + c * DX, y: 40 + (k + (alto - f.length) / 2) * DY }));
    const W = 100 + Math.max(...filas.keys()) * DX + 150, H = 40 + alto * DY + 10;
    // aristas agrupadas por par de estados
    const pares = new Map();
    for (const e of G.aristas) { const k = e.de + '>' + e.a; if (!pares.has(k)) pares.set(k, { ...e, ets: [] }); pares.get(k).ets.push(e.et); }
    const hi = resaltar || { estados: new Set(), aristas: new Set() };
    let svgE = '', svgN = '';
    for (const [k, e] of pares) {
      const a = pos.get(e.de), b = pos.get(e.a), et = esc([...new Set(e.ets)].join(', ')), cls = `e${e.eps ? ' eps' : ''}${hi.aristas.has(k) ? ' hi' : ''}`;
      if (e.de === e.a) {
        svgE += `<path class="${cls}" d="M${a.x + R - 4} ${a.y - 9} C${a.x + 52} ${a.y - 34},${a.x + 52} ${a.y + 34},${a.x + R - 4} ${a.y + 9}" marker-end="url(#fl)"/><text class="lb" x="${a.x + R + 26}" y="${a.y - 20}">${et}</text>`;
        continue;
      }
      const dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy) || 1, ux = dx / d, uy = dy / d;
      const x1 = a.x + ux * R, y1 = a.y + uy * R, x2 = b.x - ux * (R + 3), y2 = b.y - uy * (R + 3);
      const curva = b.x <= a.x || pares.has(e.a + '>' + e.de) ? 28 : 0; // hacia atrás o con arista de vuelta: curva
      const mx = (x1 + x2) / 2 - uy * curva, my = (y1 + y2) / 2 + ux * curva;
      const t = 0.68, lx = (1 - t) ** 2 * x1 + 2 * (1 - t) * t * mx + t * t * x2, ly = (1 - t) ** 2 * y1 + 2 * (1 - t) * t * my + t * t * y2; // etiqueta cerca del destino
      svgE += `<path class="${cls}" d="M${x1} ${y1} Q${mx} ${my} ${x2} ${y2}" marker-end="url(#fl)"/><text class="lb" x="${lx}" y="${ly - 5}" text-anchor="middle">${et}</text>`;
    }
    for (const n of G.nodos) {
      const p = pos.get(n.id), cls = `st${n.acepta ? ' acc' : ''}${n.id === G.inicio ? ' ini' : ''}${hi.estados.has(n.id) ? ' hi' : ''}`;
      svgN += `<g class="${cls}"><title>${esc(n.nombre + (n.acepta ? ' · acepta ' + n.acepta : '') + (n.info ? ' · ' + n.info : ''))}</title><circle cx="${p.x}" cy="${p.y}" r="${R}"/>${n.acepta ? `<circle class="in" cx="${p.x}" cy="${p.y}" r="${R - 4}"/>` : ''}<text class="n" x="${p.x}" y="${p.y + 4}" text-anchor="middle">${esc(n.nombre)}</text>${n.acepta ? `<text class="tk" x="${p.x}" y="${p.y + R + 13}" text-anchor="middle">${esc(n.acepta)}</text>` : ''}</g>`;
    }
    const ini = pos.get(G.inicio);
    return `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="Diagrama del autómata"><defs><marker id="fl" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="var(--muted)"/></marker></defs>
      <path class="e" d="M${ini.x - 46} ${ini.y} L${ini.x - R - 3} ${ini.y}" marker-end="url(#fl)"/>${svgE}${svgN}</svg>`;
  }
  function vAutomatas() {
    const base = automata().gen, regla = st.autRegla || 'todas', etapa = st.autEtapa || 'min';
    const A = regla === 'todas' ? base : Automatas.generarUna(Automatas.REGLAS.find((r) => r.token === regla));
    const palabra = st.autPalabra == null ? 'materia' : st.autPalabra;
    const G = grafoAutomata(A, etapa);
    // simulación sobre el AFD mínimo: se resalta el camino si la etapa visible es el AFD mínimo
    const sim = Automatas.recorrer(A, palabra), hi = { estados: new Set([A.min.inicio]), aristas: new Set() };
    if (etapa === 'min') for (const p of sim.pasos) if (p.a !== null) { hi.estados.add(p.a); hi.aristas.add(p.de + '>' + p.a); }
    const reglas = base.reglas.map((r, i) => `<tr><td class="num">${i + 1}</td><td><code>${r.token}</code></td><td><code>${esc(r.regex)}</code></td><td class="num">${base.afn.porRegla[i].estados}</td><td>${r.ignorar ? 'se descarta' : r.error ? 'error L001' : r.token === 'PALABRA' ? 'RESERVADA o ID según la tabla de reservadas' : 'token'}</td></tr>`).join('');
    const opcR = ['todas', ...Automatas.REGLAS.map((r) => r.token)].map((t) => `<option value="${t}"${t === regla ? ' selected' : ''}>${t === 'todas' ? 'Todas las reglas (el léxico completo)' : t}</option>`).join('');
    const et = [['afn', `AFN (${A.afn.n})`], ['afd', `AFD (${A.afd.estados.length})`], ['min', `AFD mínimo (${A.min.estados.length})`]].map(([k, n]) => `<button type="button" data-etapa="${k}" aria-pressed="${etapa === k}">${n}</button>`).join('');
    const clases = A.clases.clases.map((c) => `<tr><td class="num">${c.id}</td><td><code>${esc(c.etiqueta)}</code></td><td>${c.chars.includes(Automatas.OTRO) ? 'cualquier carácter que no aparece en las expresiones' : esc(c.chars.length > 40 ? c.chars.slice(0, 40).join('') + '…' : c.chars.map((x) => ({ '\n': '\\n', '\t': '\\t', '\r': '\\r', ' ': '␣' }[x] || x)).join(' '))}</td></tr>`).join('');
    const D = etapa === 'afd' ? A.afd : A.min, pref = etapa === 'afd' ? 'D' : 'q';
    const tablaT = etapa === 'afn' ? '' : `<h3>Tabla de transiciones</h3><div class="tbl-wrap alto"><table class="ll"><thead><tr><th>Estado</th>${A.clases.clases.map((c) => `<th>${esc(c.etiqueta)}</th>`).join('')}<th>Acepta</th></tr></thead><tbody>${D.estados.map((e, i) => `<tr><td>${i === D.inicio ? '→ ' : ''}${pref}${i}</td>${A.clases.clases.map((c) => `<td class="c">${e.mueve.has(c.id) ? pref + e.mueve.get(c.id) : ''}</td>`).join('')}<td>${e.acepta === null ? '' : A.reglas[e.acepta].token}</td></tr>`).join('')}</tbody></table></div>`;
    const pasos = sim.pasos.map((p) => `q${p.de} —${esc(p.clase)}→ ${p.a === null ? '<span class="no">sin transición</span>' : 'q' + p.a}`).join(' · ');
    const veredicto = !palabra ? '' : sim.ultimo ? `Máximo bocado: <b>${esc(palabra.slice(0, sim.ultimo.hasta))}</b> → <b>${sim.ultimo.token}</b>${sim.ultimo.hasta < palabra.length ? ` (quedan «${esc(palabra.slice(sim.ultimo.hasta))}» para el siguiente token)` : ''}` : '<span class="no">Ningún prefijo se reconoce: error léxico L002</span>';
    $('#subview').innerHTML = `<h2>Expresiones regulares y autómatas</h2><p class="lead">El léxico también se genera como en Flex: cada token es una expresión regular; la construcción de Thompson da un AFN, la de subconjuntos lo vuelve AFD y la minimización por particiones deja el AFD mínimo. Los caracteres se agrupan en clases equivalentes para que el alfabeto sea pequeño.</p>
      <div class="checks">
        <div class="check pass"><span class="dot">${base.afn.n}</span><div>AFN de Thompson<small>${base.afn.trans.filter((t) => t.conj === null).length} transiciones ε</small></div></div>
        <div class="check pass"><span class="dot">${base.afd.estados.length}</span><div>AFD por subconjuntos<small>cerradura-ε y mover sobre ${base.clases.clases.length} clases</small></div></div>
        <div class="check pass"><span class="dot">${base.min.estados.length}</span><div>AFD mínimo<small>partición inicial de ${base.min.rondas[0]} grupos, ${base.min.rondas.length - 1} ${base.min.rondas.length - 1 === 1 ? 'ronda' : 'rondas'} de refinamiento</small></div></div>
      </div>
      <h3>Reglas, en orden de prioridad</h3><div class="tbl-wrap"><table class="ll"><thead><tr><th class="num">#</th><th>Token</th><th>Expresión regular</th><th class="num">Estados AFN</th><th>Acción</th></tr></thead><tbody>${reglas}</tbody></table></div>
      <h3>Diagrama</h3>
      <div class="aut-bar"><label for="aut-r">Autómata</label><select id="aut-r">${opcR}</select><div class="seg">${et}</div></div>
      <div class="sim"><label for="aut-w" style="color:var(--muted);font-size:12px">Probar una palabra</label><input id="aut-w" value="${esc(palabra)}" spellcheck="false" autocomplete="off"></div>
      <div class="sim-out">${veredicto}${pasos ? `<br><small style="color:var(--muted)">${pasos}</small>` : ''}${etapa !== 'min' ? '<br><small style="color:var(--muted)">El camino se resalta en la vista del AFD mínimo.</small>' : ''}</div>
      <div class="aut-svg">${dibujar(G, hi)}</div>
      ${tablaT}
      <h3>Clases de caracteres</h3><div class="tbl-wrap"><table class="ll"><thead><tr><th class="num">#</th><th>Clase</th><th>Caracteres</th></tr></thead><tbody>${clases}</tbody></table></div>`;
    $('#aut-r').addEventListener('change', (e) => { st.autRegla = e.target.value; vAutomatas(); });
    const w = $('#aut-w');
    w.addEventListener('input', () => { st.autPalabra = w.value; const pos = w.selectionStart; vAutomatas(); const n = $('#aut-w'); n.focus(); n.setSelectionRange(pos, pos); });
  }
  view.addEventListener('click', (e) => {
    const s = e.target.closest('[data-sublex]'); if (s) { st.subLex = s.dataset.sublex; vLexico(); return; }
    const l = e.target.closest('[data-lexer]'); if (l) { st.lexer = l.dataset.lexer; run(false); return; }
    const t = e.target.closest('[data-etapa]'); if (t) { st.autEtapa = t.dataset.etapa; vAutomatas(); }
  });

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
      <div class="checks">${chk('Códigos únicos', 'Ninguna materia se declara dos veces', has('E001'))}${chk('Referencias resueltas', 'Todo prerrequisito está declarado', has('E002', 'E003', 'E009'))}${chk('Créditos cuadran', s.totalDeclarado ? `Componentes y agrupaciones suman ${s.totalDeclarado}` : 'Cada bloque suma lo que exige', has('E007', 'E008'))}${chk('Grafo sin ciclos', 'Toda materia se puede llegar a cursar', has('E004', 'E010', 'E011', 'E012', 'E013'))}${chk('Créditos válidos', 'Cada materia cabe en un semestre', has('E005', 'E006'))}${chk('Sin redundancias', 'Ningún prerrequisito está implícito en otro', has('W001', 'W002', 'W003'), true)}${planes}</div>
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
    const O = V.optativas;
    if (O) {
      const o = O.optim, n = O.semestres.length, cr = o.inicial[1] - o.puntaje[1];
      const que = o.cambios.map((c) => `${c.sale.join(', ') || '—'} → ${c.entra.join(', ') || '—'}`).join('; ');
      frase += !o.cambios.length ? ' La selección de optativas por defecto ya es la mejor que encuentra la búsqueda.'
        : ` Con otras optativas (${esc(que)})${n < nOpt ? ` baja a ${pl(n, 'semestre', 'semestres')}` : ' usa los mismos semestres'}${cr > 0 ? ` y ${pl(cr, 'crédito', 'créditos')} menos` : ''}${n === o.cota ? ', y alcanza la cota de esa selección: óptimo demostrado' : ''}.`;
    }
    const X = V.exacto;
    if (X) {
      const x = X.exacto, n = X.semestres.length, nodos = x.pasos.reduce((a, p) => a + p.nodos, 0);
      frase += x.estado === 'optimo'
        ? (n < nOpt ? ` El planificador exacto encuentra un plan de ${pl(n, 'semestre', 'semestres')}, mejor que la heurística, y es óptimo.` : x.cotaDemostrada > st.cota ? ` El planificador exacto demuestra que ${pl(x.cotaDemostrada - 1, 'semestre no alcanza', 'semestres no alcanzan')}: el plan de ${n} es óptimo.` : '')
        : ` El planificador exacto no terminó en ${PRESUPUESTO.toLocaleString('es')} nodos: el óptimo está entre ${x.cotaDemostrada} y ${n}.`;
      X.sub = x.estado === 'optimo' ? `<span class="good">óptimo demostrado</span>, ${nodos.toLocaleString('es')} nodos, ${x.ms} ms` : `sin respuesta en ${nodos.toLocaleString('es')} nodos`;
    }
    const subOpt = O ? (O.optim.cambios.length ? `${O.optim.evaluadas} selecciones evaluadas, ${O.optim.podadas} podadas por la cota` : 'la selección por defecto ya es la mejor') : 'clic para buscar la mejor selección';
    $('#cmp').innerHTML = fila('ingenuo', 'Ingenuo', 'orden de declaración', nIng) + fila('optimizado', 'Optimizado', 'prioriza la ruta crítica', nOpt)
      + fila('exacto', 'Exacto', X ? X.sub : 'ramificación y poda: clic para demostrar el óptimo', X ? X.semestres.length : '?')
      + (s.grupos.length ? fila('optativas', 'Optativas optimizadas', subOpt, O ? O.semestres.length : '?') : '')
      + R.planes.map((p, i) => fila('plan' + i, esc(p.nombre), p.valido ? '<span class="good">escrito a mano, verificado</span>' : `<span class="bad">${pl(p.diags.filter((d) => d.sev === 'error').length, 'error', 'errores')} de verificación</span>`, p.semestres.length)).join('')
      + `<div class="cmp-row bound"><span class="name">Cota inferior<small>${s.grupos.length ? 'con las optativas por defecto' : 'ningún plan baja de aquí'}</small></span>${cells(st.cota)}<span class="n">${st.cota}</span></div>
       <div class="verdict ${gap ? 'near' : 'ok'}">${frase}</div>`;
    $('#legend').innerHTML = s.colores.map((a, i) => `<span><i style="background:var(--a${i % 6})"></i>${esc(a)}</span>`).join('') + '<span>◆ sin holgura</span><span><span class="opt" style="margin:0">opt</span> optativa elegida</span>';
    drawBoard(v, animate);
    paintDetail(st.pin);
  }
  view.addEventListener('click', (e) => {
    const m = e.target.closest('[data-modo]');
    const perezosas = { optativas: calcularOptativas, exacto: calcularExacto };
    if (m && perezosas[m.dataset.modo] && !st.vistas[m.dataset.modo]) {
      m.querySelector('.n').textContent = '…'; m.querySelector('small').textContent = 'buscando…';
      setTimeout(() => { perezosas[m.dataset.modo](); st.modo = st.vistas[m.dataset.modo] ? m.dataset.modo : 'optimizado'; vPlan(true); }, 30); // deja pintar el aviso antes del cálculo
      return;
    }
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
    for (const id of pos.keys()) for (const r of G(id).co || []) if (pos.has(r) && pos.get(r).r < pos.get(id).l) d += `<path class="co" d="${pathFor(pos.get(r), pos.get(id))}"/>`; // correquisito en un semestre anterior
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

  // ----- historia académica -----
  function vHistoria() {
    const R = st.R;
    if (!R.ok) { view.innerHTML = blocked('No se puede analizar una historia'); return; }
    if (!R.historias.length) {
      view.innerHTML = `<h2>Historia académica</h2><p class="lead">Agrega al programa un bloque <code>historia</code> con lo que un estudiante ya aprobó. El compilador aplica las equivalencias con el plan anterior, valida la historia, calcula el avance y el P.A.P.A., y planifica lo que le falta desde su próximo semestre. El ejemplo «Carrera ficticia» trae uno.</p>
        <pre class="codeout">equivale CAL1 a CALC1          # materia del plan anterior → plan actual

historia "Ana Gómez" {
  semestres 3                  # semestres cursados
  aprobada PROG 4.5            # código y nota (opcional)
  aprobada CAL1 4.0            # código del plan anterior: se homologa
  libre 3 creditos
}</pre>`;
      return;
    }
    const i = Math.min(st.hist || 0, R.historias.length - 1), H = R.historias[i], tope = R.sem.tope;
    const sel = R.historias.length > 1 ? `<div class="seg subnav">${R.historias.map((x, j) => `<button type="button" data-hist="${j}" aria-pressed="${i === j}">${esc(x.nombre)}</button>`).join('')}</div>` : '';
    const X = st.histExacto && st.histExacto.i === i && st.histExacto.src === code.value ? st.histExacto.o : null;
    const semestres = X ? X.semestres : H.restante || [];
    const k0 = H.estado.semestre, pct = H.exigidos ? Math.round((100 * H.aprobadosTotal) / H.exigidos) : 0;
    const cifra = (n, t) => `<div><b>${n}</b><small>${t}</small></div>`;
    const avance = H.avance.map((a) => `<span style="padding-left:${a.nivel * 16}px">${esc(a.nombre)}</span><span class="meter"><i style="width:${a.exigidos ? Math.min(100, (100 * a.aprobados) / a.exigidos) : 0}%"></i></span><span class="n">${a.aprobados}/${a.exigidos}</span>`).join('');
    const homolog = H.homologaciones.length ? `<h3>Homologaciones</h3><div class="tbl-wrap"><table class="ll"><thead><tr><th>Plan anterior</th><th>Plan actual</th><th>Nota</th></tr></thead><tbody>${H.homologaciones.map((e) => `<tr><td>${e.viejas.join(', ')}</td><td>${e.nuevas.map((n) => `${n} · ${esc(R.sem.sym.get(n).nombre)}`).join('<br>')}</td><td class="num">${e.nota === null ? '' : e.nota.toFixed(1)}</td></tr>`).join('')}</tbody></table></div>` : '';
    const nombre = (id) => { const s = Malla.info(R.sem, H.vista, id); return s.libre ? 'Libre elección' : s.nombre; };
    const primero = new Set(semestres[0] || []);
    const chips = H.inscribibles.map((id) => `<span class="h-chip${primero.has(id) ? ' sug' : ''}" title="${esc(nombre(id))}"><code>${esc(id)}</code> ${esc(nombre(id))} · ${Malla.info(R.sem, H.vista, id).creditos}</span>`).join('');
    const cols = semestres.map((s, j) => {
      const cr = s.reduce((a, id) => a + Malla.info(R.sem, H.vista, id).creditos, 0);
      return `<div class="h-sem"><h4>Semestre ${k0 + j}<span>${cr} cr</span></h4><ul>${s.map((id) => `<li><code>${esc(id)}</code> <span>${esc(nombre(id))}</span></li>`).join('') || '<li><span>sin materias que se dicten</span></li>'}</ul></div>`;
    }).join('');
    const estadoX = X ? (X.estado === 'optimo' ? `<span class="good">Óptimo demostrado</span>: ${pl(X.semestres.length, 'semestre', 'semestres')} (${X.pasos.length ? `${X.pasos.reduce((a, p) => a + p.nodos, 0)} nodos, ` : 'el plan ya alcanza la cota, no hizo falta buscar; '}${X.ms} ms).` : `El exacto no terminó: el óptimo está entre ${X.cotaDemostrada} y ${X.semestres.length}.`)
      : `Plan heurístico. <button class="btn" type="button" id="h-exacto">Demostrar el óptimo</button>`;
    const diags = H.diags.map((d) => `<div class="conflict" style="border-color:${d.sev === 'error' ? 'var(--err)' : 'var(--warn, #b7791f)'}">${d.code} · ${esc(d.msg)}</div>`).join('');
    view.innerHTML = `${sel}<h2>${esc(H.nombre)}</h2><p class="lead">Historia académica: se aplican las equivalencias con el plan anterior, se eligen las optativas según lo aprobado y se planifica lo que falta desde el semestre ${k0} (${k0 % 2 ? 'impar' : 'par'}), con tope de ${tope} créditos.</p>
      <div class="h-cifras">${cifra(`${H.aprobadosTotal}<small style="font-size:14px"> / ${H.exigidos}</small>`, `créditos aprobados (${pct} %)`)}${cifra(H.papa === null ? '—' : H.papa.toFixed(2), 'P.A.P.A. (promedio ponderado)')}${cifra(H.cursados, 'semestres cursados')}${cifra(semestres.length, `semestres para graduarse · ${H.creditosFaltan} créditos`)}</div>
      ${diags}
      <h3>Avance por componente</h3><div class="h-avance">${avance}</div>
      ${homolog}
      <h3>Puede inscribir en el semestre ${k0}</h3><p class="lead">Materias con los requisitos cumplidos que se dictan en el semestre ${k0}. Resaltadas, las que propone el plan.</p><div class="h-chips">${chips || '<span class="lead">Ninguna.</span>'}</div>
      <h3>Plan de lo que falta</h3><p class="lead">${estadoX}</p><div class="h-sems">${cols || '<p class="lead">Ya completó el plan.</p>'}</div>`;
    const b = $('#h-exacto');
    if (b) b.addEventListener('click', () => {
      b.textContent = 'Buscando…'; b.disabled = true;
      setTimeout(() => { st.histExacto = { i, src: code.value, o: Exacto.planOptimo(Malla, H.vista, tope, { estado: H.estado, presupuesto: PRESUPUESTO }) }; vHistoria(); }, 30);
    });
  }
  view.addEventListener('click', (e) => { const h = e.target.closest('[data-hist]'); if (h) { st.hist = +h.dataset.hist; vHistoria(); } });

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
