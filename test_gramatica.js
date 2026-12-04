// Pruebas del análisis de la gramática y del parser LL(1). Las ejecuta test.js.
module.exports = function ({ fase, prueba, assert, M, E, G }) {
  const g = G.analizar(M.GRAMATICA);
  const set = (s) => [...s].sort();

  fase('Gramática LL(1)');
  prueba('La gramática EBNF se lee sin errores y se pasa a BNF', () => {
    assert.deepEqual(g.errores, []);
    assert.equal(g.inicial, 'programa');
    assert.ok(g.prods.length > g.reglas.length, 'la BNF debe tener más producciones que la EBNF');
  });
  prueba('Cada operador EBNF genera su no terminal auxiliar', () => {
    assert.equal(g.aux.get('materia_1'), "('codigo' CADENA)?");
    assert.equal(g.aux.get('requisitos_1'), "((',' | 'y') clausula)*");
    assert.equal(g.aux.get('agrupacion_1'), "('agrupacion' | 'area')");
  });
  prueba('Anulables: solo los auxiliares de *, ? y el programa vacío', () => {
    for (const n of g.anulable) assert.ok(g.aux.has(n) || n === 'programa', `${n} no debería ser anulable`);
    assert.ok(g.anulable.has('clausula_1') && !g.anulable.has('clausula'));
  });
  prueba('FIRST de requisitos, cláusula y alternativa = {ID, NUMERO}', () => {
    for (const n of ['requisitos', 'clausula', 'alternativa']) assert.deepEqual(set(g.FIRST.get(n)), ['ID', 'NUMERO']);
    assert.deepEqual(set(g.FIRST.get('clausula_1')), ["'o'", 'ε']);
  });
  prueba('FIRST(decl) son las 12 palabras que abren una declaración', () => {
    assert.equal(g.FIRST.get('decl').size, 12);
    assert.ok(!g.FIRST.get('decl').has("'incluye'") && !g.FIRST.get('decl').has("'semestre'"));
  });
  prueba("FOLLOW(cláusula) contiene ',' 'y', el fin de bloque, el fin de archivo y el inicio de otra declaración", () => {
    const F = g.FOLLOW.get('clausula');
    for (const t of ["','", "'y'", "'}'", '$', "'materia'", "'incluye'"]) assert.ok(F.has(t), `falta ${t}`);
    assert.ok(!F.has("'o'"));
  });
  prueba('FOLLOW(alternativa) = FOLLOW(cláusula) ∪ {o}', () => {
    assert.deepEqual(set(g.FOLLOW.get('alternativa')), set([...g.FOLLOW.get('clausula'), "'o'"]));
  });
  prueba('La gramática de Malla es LL(1): ninguna celda con dos producciones', () => {
    assert.equal(g.conflictos.length, 0, g.conflictos.map((c) => `${c.A},${c.a}`).join(' '));
    assert.ok(g.esLL1);
    assert.deepEqual(g.recursionIzquierda, []);
    assert.deepEqual(g.inalcanzables, []);
  });
  prueba("Celda M[clausula_1, ','] = clausula_1 → ε (decidida por FOLLOW)", () => {
    const p = g.tabla.get('clausula_1').get("','");
    assert.equal(p.length, 1); assert.deepEqual(p[0].rhs, []);
  });
  prueba('Detecta conflicto FIRST/FIRST por recursión por la izquierda', () => {
    const v = G.analizar(M.GRAMATICA.replace(/^requisitos .*$/m, "requisitos  → requisitos ',' clausula | clausula"));
    assert.ok(!v.esLL1); assert.deepEqual(v.recursionIzquierda, ['requisitos']);
    assert.ok(v.conflictos.every((c) => c.A === 'requisitos' && c.tipo === 'FIRST/FIRST'));
  });
  prueba('Detecta conflicto FIRST/FOLLOW con una coma final opcional', () => {
    const v = G.analizar(M.GRAMATICA.replace(/^semestre .*$/m, "semestre    → 'semestre' item (',' item)* ','?"));
    assert.deepEqual(v.conflictos.map((c) => [c.A, c.a, c.tipo]), [['semestre_1', "','", 'FIRST/FOLLOW']]);
  });
  prueba('Reporta un no terminal usado sin regla', () => {
    const v = G.analizar('a → b CADENA');
    assert.ok(v.errores.some((e) => /b/.test(e.msg))); assert.ok(!v.esLL1);
  });
  prueba('Gramática de clase: expresiones aritméticas sin recursión izquierda', () => {
    const w = G.analizar("e → t ep\nep → ('+' t ep)?\nt → f tp\ntp → ('*' f tp)?\nf → '(' e ')' | ID");
    assert.ok(w.esLL1);
    assert.deepEqual(set(w.FIRST.get('e')), ["'('", 'ID']);
    assert.deepEqual(set(w.FOLLOW.get('t')), ["'+'", "')'", '$'].sort());
  });

  fase('Parser LL(1)');
  for (const k of ['mini', 'ficticio', 'unal', 'literal']) {
    prueba(`${k}: el parser por tabla da el mismo AST que el descenso recursivo`, () => {
      const c = G.compararParsers(M, E[k], g);
      assert.ok(c.ll.ok, c.ll.errores.map((e) => e.msg).join(' | '));
      assert.ok(c.iguales, c.diferencia);
    });
  }
  prueba('La traza empieza con la pila [$ programa] y termina en aceptar', () => {
    const r = G.parseLL1(M.lex(E.mini).tokens, g);
    assert.equal(r.traza[0].pila, 'programa $');
    assert.equal(r.traza[r.traza.length - 1].tipo, 'aceptar');
    assert.equal(r.traza.filter((x) => x.tipo === 'emparejar').length, M.lex(E.mini).tokens.filter((t) => t.type !== 'EOF' && t.type !== 'COMENTARIO').length);
  });
  prueba('El ejemplo de la explicación: requiere HTML o JS, BD', () => {
    const r = G.parseLL1(M.lex('materia X "X" 3 creditos requiere HTML o JS, BD').tokens, g);
    assert.ok(r.ok);
    assert.ok(r.traza.some((x) => x.accion === 'clausula_1 → ε' && x.entrada.startsWith(',')), 'debe usar clausula_1 → ε al ver la coma');
  });
  prueba('Error: indica el token esperado y la posición exacta', () => {
    const r = G.parseLL1(M.lex('materia A "A" 3\nmateria B "B" 3 creditos').tokens, g);
    assert.equal(r.errores.length, 1);
    assert.match(r.errores[0].msg, /'creditos'/); assert.equal(r.errores[0].line, 2);
  });
  prueba('Error en una declaración: el modo pánico continúa y encuentra el segundo error', () => {
    const r = G.parseLL1(M.lex('materia "x" 3 creditos\nmateria B "B" 3 creditos\ntope creditos').tokens, g);
    assert.ok(r.errores.length >= 2); assert.ok(r.errores.some((e) => e.line === 3));
  });

  // Prueba de mutaciones: se alteran programas válidos al azar (borrar, duplicar o intercambiar tokens)
  // y los dos parsers deben coincidir: aceptan los mismos programas y, cuando aceptan, dan el mismo árbol.
  prueba('Mutaciones: 600 programas alterados, los dos parsers siempre coinciden', () => {
    let semilla = 7;
    const rnd = () => { semilla = (semilla * 1103515245 + 12345) & 0x7fffffff; return semilla / 0x7fffffff; };
    let aceptados = 0, rechazados = 0;
    for (const k of ['mini', 'ficticio']) {
      const base = M.lex(E[k]).tokens.filter((t) => t.type !== 'COMENTARIO' && t.type !== 'EOF');
      const texto = (t) => (t.type === 'CADENA' ? `"${t.value}"` : String(t.value));
      for (let i = 0; i < 300; i++) {
        const ts = base.slice(), j = Math.floor(rnd() * ts.length), op = Math.floor(rnd() * 3);
        if (op === 0) ts.splice(j, 1);
        else if (op === 1) ts.splice(j, 0, ts[Math.floor(rnd() * ts.length)]);
        else { const h = Math.floor(rnd() * ts.length); [ts[j], ts[h]] = [ts[h], ts[j]]; }
        const src = ts.map(texto).join(' ');
        const c = G.compararParsers(M, src, g), rdOk = c.rd.errors.length === 0;
        assert.equal(rdOk, c.ll.ok, `discrepancia en: ${src.slice(0, 120)}`);
        if (rdOk) { assert.ok(c.iguales, c.diferencia); aceptados++; } else rechazados++;
      }
    }
    assert.ok(aceptados > 15 && rechazados > 50, `cobertura pobre: ${aceptados} aceptados, ${rechazados} rechazados`);
  });
};
