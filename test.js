// Pruebas automáticas de Malla. Uso: node test.js   (Node 18 o superior)
// Cada prueba hace aserciones; al final se imprime el resumen por fase y el código de salida es 1 si algo falla.
const assert = require('node:assert/strict');
const M = require('./malla.js'), E = require('./ejemplos.js');
const G = require('./gramatica.js'), A = require('./automatas.js');

const resultados = []; // { fase, nombre, ok, error }
let faseActual = '';
const fase = (f) => { faseActual = f; };
function prueba(nombre, fn) {
  try { fn(); resultados.push({ fase: faseActual, nombre, ok: true }); }
  catch (e) { resultados.push({ fase: faseActual, nombre, ok: false, error: e.message.split('\n')[0] }); }
}

// ---------- utilidades ----------
const compilar = (src) => M.compile(src);
const codigos = (r) => r.diags.map((d) => d.code);
const tiene = (r, code, n = 1) => {
  const k = codigos(r).filter((c) => c === code).length;
  assert.equal(k, n, `se esperaban ${n} diagnósticos ${code} y hay ${k}: ${codigos(r).join(', ') || 'ninguno'}`);
};
const sinErrores = (r) => assert.equal(r.errores, 0, 'errores inesperados: ' + r.diags.filter((d) => d.sev === 'error').map((d) => `${d.code} ${d.msg}`).join(' | '));
const tipos = (src) => M.lex(src).tokens.map((t) => t.type);

// Comprobación independiente de un plan generado: tope, prerrequisitos y que estén todas las materias.
function planCorrecto(sem, semestres, tope) {
  const aprobadas = new Set(), creditosPor = new Map();
  const clave = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
  semestres.forEach((s, i) => {
    const carga = s.reduce((a, id) => a + M.info(sem, null, id).creditos, 0);
    assert.ok(carga <= tope, `semestre ${i + 1} con ${carga} créditos supera el tope ${tope}`);
    for (const id of s) {
      const m = sem.sym.get(id);
      if (!m) continue; // bloque de libre elección
      for (const c of m.node.requiere) {
        const ok = c.alts.some((a) => a.type === 'Creditos' ? (creditosPor.get(a.de ? clave(a.de) : '*') || 0) >= a.n : sem.externas.has(a.id) || aprobadas.has(a.id));
        assert.ok(ok, `${id} en el semestre ${i + 1} sin cumplir sus requisitos`);
      }
    }
    for (const id of s) {
      aprobadas.add(id);
      const m = M.info(sem, null, id);
      for (const k of ['*', m.componente && clave(m.componente), m.agrupacion && clave(m.agrupacion)]) if (k) creditosPor.set(k, (creditosPor.get(k) || 0) + m.creditos);
    }
  });
  const todas = semestres.flat();
  assert.equal(todas.length, new Set(todas).size, 'una materia aparece dos veces');
  assert.deepEqual([...todas].sort(), [...sem.orden].sort(), 'el plan no contiene exactamente las materias seleccionadas');
}

// ======================================================================
fase('Léxico');
prueba('Reconoce palabras reservadas, códigos, cadenas, números y signos', () => {
  assert.deepEqual(tipos('materia JS "JavaScript" 4 creditos requiere HTML, CSS { }'),
    ['RESERVADA', 'ID', 'CADENA', 'NUMERO', 'RESERVADA', 'RESERVADA', 'ID', 'COMA', 'ID', 'LLAVE_IZQ', 'LLAVE_DER', 'EOF']);
});
prueba('Las reservadas solo cuentan en minúscula (Materia es un código)', () => {
  const t = M.lex('Materia materia').tokens;
  assert.equal(t[0].type, 'ID'); assert.equal(t[1].type, 'RESERVADA');
});
prueba("Acepta tildes en las reservadas: 'créditos' equivale a 'creditos'", () => {
  const t = M.lex('créditos mínimo').tokens;
  assert.equal(t[0].value, 'creditos'); assert.equal(t[1].value, 'minimo');
});
prueba('Los comentarios se reconocen y el parser los ignora', () => {
  const r = compilar('# comentario\nmateria A "A" 3 creditos # otro\n');
  assert.equal(r.tokens.filter((t) => t.type === 'COMENTARIO').length, 2); sinErrores(r);
});
prueba('Registra línea y columna de cada token', () => {
  const t = M.lex('carrera "X"\n  tope 9 creditos').tokens;
  assert.deepEqual([t[2].line, t[2].col, t[3].line, t[3].col], [2, 3, 2, 8]);
});
prueba('L001: cadena sin cerrar', () => { tiene(compilar('materia A "Sin cierre 3 creditos\n'), 'L001'); });
prueba('L002: carácter inválido', () => { tiene(compilar('materia A "A" 3 creditos;\n'), 'L002'); });
prueba('Un número se guarda como entero', () => { assert.equal(M.lex('165').tokens[0].value, 165); });

// ======================================================================
fase('Sintaxis');
prueba('Construye el AST del ejemplo mini', () => {
  const { ast, errors } = M.parse(M.lex(E.mini).tokens);
  assert.equal(errors.length, 0);
  assert.equal(ast.carrera.nombre, 'Técnico en Desarrollo Web');
  assert.equal(ast.tope.valor, 9);
  assert.equal(ast.cuerpo.length, 6);
  const proy = ast.cuerpo.find((m) => m.id === 'PROY');
  assert.deepEqual(proy.requiere.map((c) => c.alts.map((a) => a.id)), [['BACK'], ['UX'], ['JS']]);
});
prueba("'o' separa alternativas y la coma separa cláusulas", () => {
  const { ast } = M.parse(M.lex('materia C "C" 3 creditos requiere A o B, D y E').tokens);
  assert.deepEqual(ast.cuerpo[0].requiere.map((c) => c.alts.map((a) => a.id)), [['A', 'B'], ['D'], ['E']]);
});
prueba('Requisito por créditos de un ámbito', () => {
  const { ast } = M.parse(M.lex('materia T "T" 3 creditos requiere 40 creditos de "Fundamentación"').tokens);
  assert.deepEqual(ast.cuerpo[0].requiere[0].alts[0], { type: 'Creditos', n: 40, de: 'Fundamentación', line: 1, col: 35, start: 34, end: 36 });
});
prueba('Bloques anidados: componente > agrupación > elige', () => {
  const { ast, errors } = M.parse(M.lex('componente "C" { agrupacion "A" { elige 3 creditos "G" { materia X "X" 3 creditos } } }').tokens);
  assert.equal(errors.length, 0);
  assert.equal(ast.cuerpo[0].hijos[0].hijos[0].hijos[0].id, 'X');
});
prueba("S002: falta 'creditos' y se recupera por inserción (la materia sí se declara)", () => {
  const r = compilar('materia A "A" 3\nmateria B "B" 3 creditos requiere A\n');
  tiene(r, 'S002'); assert.ok(r.sem.sym.has('A') && r.sem.sym.has('B'));
});
prueba('S001: modo pánico, el error no impide leer las declaraciones siguientes', () => {
  const r = compilar('materia "sin código" 3 creditos\nmateria B "B" 3 creditos\nmateria C "C" 3 creditos requiere B\n');
  tiene(r, 'S001'); assert.equal(r.sem.sym.size, 2);
});
prueba('S001: construcción no permitida dentro de un bloque', () => {
  tiene(compilar('elige 3 creditos { libre 3 }\n'), 'S001');
});
prueba('S001: bloque sin cerrar', () => { tiene(compilar('componente "C" { materia A "A" 3 creditos\n'), 'S001'); });
prueba('Un plan escrito a mano se parsea aparte del pénsum', () => {
  const { ast } = M.parse(M.lex('materia A "A" 3 creditos\nplan "P" { semestre A, libre 3 }').tokens);
  assert.equal(ast.planes.length, 1);
  assert.deepEqual(ast.planes[0].hijos[0].items.map((i) => i.type), ['Ref', 'LibreItem']);
});

// ======================================================================
fase('Semántica');
const S = (cuerpo) => compilar('tope 12 creditos\n' + cuerpo);
prueba('E001: materia declarada dos veces', () => { tiene(S('materia A "A" 3 creditos\nmateria A "A2" 3 creditos'), 'E001'); });
prueba('E002: prerrequisito no declarado, con sugerencia por distancia de edición', () => {
  const r = S('materia PROG "P" 3 creditos\nmateria POO "O" 3 creditos requiere PORG');
  tiene(r, 'E002'); assert.match(r.diags[0].hint, /PROG/);
});
prueba('externa resuelve un requisito que se cumple fuera del plan', () => {
  sinErrores(S('externa NIV "Nivelación"\nmateria A "A" 3 creditos requiere NIV'));
});
prueba('E003: una materia se exige a sí misma', () => { tiene(S('materia A "A" 3 creditos requiere A'), 'E003'); });
prueba('E004: ciclo de prerrequisitos', () => {
  const r = S('materia A "A" 3 creditos requiere C\nmateria B "B" 3 creditos requiere A\nmateria C "C" 3 creditos requiere B');
  tiene(r, 'E004'); assert.match(r.diags.find((d) => d.code === 'E004').msg, /A → .* → A|B → .* → B|C → .* → C/);
});
prueba('E005: materia con 0 créditos', () => { tiene(S('materia A "A" 0 creditos'), 'E005'); });
prueba('E006: materia que supera el tope', () => { tiene(S('materia A "A" 14 creditos'), 'E006'); });
prueba('E007: un componente no suma lo que exige', () => { tiene(S('componente "C" exige 10 creditos { materia A "A" 3 creditos }'), 'E007'); });
prueba('E007: la carrera no suma lo que exige', () => { tiene(S('exige 9 creditos\nmateria A "A" 3 creditos'), 'E007'); });
prueba('E008: grupo de optativas sin créditos suficientes', () => { tiene(S('elige 6 creditos "G" { materia A "A" 3 creditos }'), 'E008'); });
prueba('E009: requisito por créditos de un ámbito que no existe', () => { tiene(S('materia A "A" 3 creditos requiere 10 creditos de "Nada"'), 'E009'); });
prueba('E010: requisito que solo cumple una optativa no seleccionada', () => {
  tiene(S('elige 3 creditos "G" { materia X "X" 3 creditos\nmateria Y "Y" 3 creditos }\nmateria Z "Z" 3 creditos requiere Y'), 'E010');
});
prueba('W001: prerrequisito redundante (ya implicado por otro)', () => {
  const r = S('materia A "A" 3 creditos\nmateria B "B" 3 creditos requiere A\nmateria C "C" 3 creditos requiere A, B');
  tiene(r, 'W001'); sinErrores(r);
});
prueba('W002: prerrequisito repetido', () => { tiene(S('materia A "A" 3 creditos\nmateria B "B" 3 creditos requiere A, A'), 'W002'); });
prueba('W003: dos materias con el mismo código oficial', () => {
  tiene(S('materia A "A" 3 creditos codigo "1"\nmateria B "B" 3 creditos codigo "1"'), 'W003');
});
prueba('incluye hace que una materia cuente en otro grupo', () => {
  const r = S('elige 3 creditos "G1" { materia X "X" 3 creditos }\nelige 3 creditos "G2" { incluye X }');
  sinErrores(r); assert.ok(r.sem.grupos[1].opciones.includes('X'));
});
prueba('Selección por defecto: obligatorias más la primera opción de cada grupo', () => {
  const r = S('materia A "A" 3 creditos\nelige 3 creditos "G" { materia X "X" 3 creditos\nmateria Y "Y" 3 creditos }');
  assert.deepEqual(r.sem.ids, ['A', 'X']);
});
prueba('Ruta crítica del ejemplo mini', () => {
  const r = compilar(E.mini);
  assert.deepEqual(r.sem.metrics.rutaCritica, ['HTML', 'JS', 'BACK', 'PROY']);
  assert.equal(r.sem.metrics.totalCreditos, 21);
});

// ======================================================================
fase('Verificador de planes');
const V = (cuerpo, plan) => {
  const r = compilar('tope 9 creditos\nminimo 4 creditos\n' + cuerpo + '\nplan "P" { ' + plan + ' }');
  return { r, p: r.planes[0], codes: r.planes[0].diags.map((d) => d.code) };
};
const BASE = 'materia A "A" 3 creditos\nmateria B "B" 3 creditos requiere A\nmateria C "C" 6 creditos';
prueba('Un plan correcto es válido', () => { const { p } = V(BASE, 'semestre A, C semestre B'); assert.ok(p.valido, p.diags.map((d) => d.msg).join(' | ')); });
prueba('P001: materia que no está en el pénsum', () => { assert.ok(V(BASE, 'semestre A, C, ZZ semestre B').codes.includes('P001')); });
prueba('P002: materia repetida en el plan', () => { assert.ok(V(BASE, 'semestre A, C semestre B, A').codes.includes('P002')); });
prueba('P003: materia antes de sus prerrequisitos', () => { assert.ok(V(BASE, 'semestre B, C semestre A').codes.includes('P003')); });
prueba('P004: semestre que supera el tope', () => { assert.ok(V(BASE, 'semestre A, B, C').codes.includes('P004')); });
prueba('P005: semestre por debajo del mínimo', () => { assert.ok(V(BASE, 'semestre A semestre B, C').codes.includes('P005')); });
prueba('P006: falta una obligatoria', () => { assert.ok(V(BASE, 'semestre A, C').codes.includes('P006')); });
prueba('P007: grupo de optativas incompleto', () => {
  assert.ok(V('materia A "A" 3 creditos\nelige 3 creditos "G" { materia X "X" 3 creditos }', 'semestre A').codes.includes('P007'));
});
prueba('P008: faltan créditos de libre elección', () => { assert.ok(V('materia A "A" 3 creditos\nlibre 6 creditos', 'semestre A, libre 3').codes.includes('P008')); });
prueba('Los errores de un plan no bloquean la compilación del pénsum', () => { assert.equal(V(BASE, 'semestre B').r.errores, 0); });

// ======================================================================
fase('Planificación');
for (const k of ['mini', 'ficticio', 'unal']) {
  prueba(`${k}: todos los planes respetan tope y prerrequisitos, y nunca bajan de la cota`, () => {
    const r = compilar(E[k]); sinErrores(r);
    for (const t of [10, 12, 14, 16, 18, 20, 24]) for (const modo of ['ingenuo', 'optimizado']) {
      const p = M.plan(r.sem, t, modo); assert.ok(p, `sin plan para tope ${t}`);
      planCorrecto(r.sem, p, t);
      assert.ok(p.length >= M.lowerBound(r.sem, t), `${modo} con tope ${t} baja de la cota inferior`);
    }
  });
  prueba(`${k}: el optimizado nunca es peor que el ingenuo`, () => {
    const r = compilar(E[k]);
    for (const t of [10, 12, 14, 16, 18, 20, 24]) assert.ok(M.plan(r.sem, t, 'optimizado').length <= M.plan(r.sem, t, 'ingenuo').length, `tope ${t}`);
  });
}
prueba('Una materia que supera el tope no tiene plan posible', () => {
  const r = compilar('materia A "A" 6 creditos'); assert.equal(M.plan(r.sem, 3, 'optimizado'), null);
});

// ======================================================================
fase('Pénsum real');
prueba('ISC UNAL compila sin errores y suma los 165 créditos exigidos', () => {
  const r = compilar(E.unal); sinErrores(r); assert.equal(r.sem.totalDeclarado, 165); assert.equal(r.sem.metrics.totalCreditos, 165);
});
prueba('La malla estándar 2A74 es válida en 10 semestres', () => {
  const p = compilar(E.unal).planes[0]; assert.ok(p.valido); assert.equal(p.semestres.length, 10); assert.equal(p.creditos, 165);
});
prueba('Tope 18: 10 semestres, igual a la cota inferior', () => {
  const r = compilar(E.unal); assert.equal(M.plan(r.sem, 18, 'optimizado').length, 10); assert.equal(M.lowerBound(r.sem, 18), 10);
});
prueba('Tope 24: 7 semestres, la ruta crítica', () => {
  const r = compilar(E.unal); assert.equal(M.plan(r.sem, 24, 'optimizado').length, 7); assert.equal(r.sem.metrics.largoCritico, 7);
});
prueba('La transcripción literal tiene exactamente 2 E001 y 2 E002', () => {
  const r = compilar(E.literal); assert.equal(r.errores, 4); tiene(r, 'E001', 2); tiene(r, 'E002', 2);
});
prueba('errores.malla dispara un error de cada fase', () => {
  const r = compilar(E.errores);
  for (const c of ['L002', 'S002', 'E001', 'E002', 'E004', 'E006']) assert.ok(codigos(r).includes(c), `falta ${c}`);
});

// ======================================================================
fase('Generación de código');
const vista = () => { const r = compilar(E.mini); return { r, v: { semestres: M.plan(r.sem, 9, 'optimizado'), graph: r.sem.graph, pseudo: r.sem.pseudo } }; };
prueba('JSON válido con todos los créditos', () => {
  const { r, v } = vista(), j = JSON.parse(M.toJSON(r.sem, v));
  assert.equal(j.semestres.reduce((a, s) => a + s.creditos, 0), 21);
});
prueba('Mermaid con un subgrafo por semestre y una arista por prerrequisito', () => {
  const { v } = vista(), { r } = vista(), out = M.toMermaid(r.sem, v);
  assert.ok(out.startsWith('flowchart LR'));
  assert.equal((out.match(/subgraph/g) || []).length, v.semestres.length);
  assert.equal((out.match(/-->/g) || []).length, 7); // un arco por cada prerrequisito declarado, incluido el redundante JS>PROY
});
prueba('Texto con una sección por semestre', () => {
  const { r, v } = vista(); assert.equal((M.toText(r.sem, v).match(/^Semestre /gm) || []).length, v.semestres.length);
});

// ======================================================================
require('./test_gramatica.js')({ fase, prueba, assert, M, E, G });
require('./test_automatas.js')({ fase, prueba, assert, M, E, G, A });

// ---------- resumen ----------
const fases = [...new Set(resultados.map((r) => r.fase))];
console.log('\nPruebas de Malla\n');
for (const f of fases) {
  const rs = resultados.filter((r) => r.fase === f), ok = rs.filter((r) => r.ok).length;
  console.log(`${ok === rs.length ? '✔' : '✘'} ${f.padEnd(24)} ${ok}/${rs.length}`);
  for (const r of rs) if (!r.ok) console.log(`    ✘ ${r.nombre}\n      ${r.error}`);
}
const ok = resultados.filter((r) => r.ok).length;
console.log(`\nTotal: ${ok}/${resultados.length} pruebas pasaron`);

// Comparación informativa de planificadores (no son aserciones)
if (process.argv.includes('--planes')) {
  for (const k of ['mini', 'ficticio', 'unal']) {
    const r = compilar(E[k]);
    console.log(`\n${k}: tope  ingenuo  optimizado  cota`);
    for (const t of [10, 12, 14, 15, 16, 17, 18, 19, 20, 21, 22, 24])
      console.log(`      ${String(t).padStart(4)}  ${String(M.plan(r.sem, t, 'ingenuo').length).padStart(7)}  ${String(M.plan(r.sem, t, 'optimizado').length).padStart(10)}  ${String(M.lowerBound(r.sem, t)).padStart(4)}`);
  }
}
process.exitCode = ok === resultados.length ? 0 : 1;
