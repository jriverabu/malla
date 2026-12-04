// Pruebas del léxico generado por autómatas. Las ejecuta test.js.
module.exports = function ({ fase, prueba, assert, M, E, G, A }) {
  const gen = A.generar(), lex = A.crearEscaner(M, gen);
  const acepta = (Aut, w) => { const r = A.recorrer(Aut, w); return r.completa && r.ultimo && r.ultimo.hasta === w.length ? r.ultimo.token : null; };
  const una = (regex) => A.generarUna({ token: 'T', regex });

  fase('Autómatas (léxico)');
  prueba('Lee expresiones con conjuntos, rangos, negación, escapes y operadores', () => {
    const r = A.leerRegex('[a-c]x*|\\{[^"\\n]?');
    assert.equal(r.t, 'alt');
    assert.deepEqual([...r.ops[0].xs[0].chars], ['a', 'b', 'c']);
    assert.ok(r.ops[1].xs[1].e.neg);
    assert.throws(() => A.leerRegex('(ab'), /Falta/);
  });
  prueba('Thompson: un carácter da 2 estados; a* da 4; a|b da 6', () => {
    assert.equal(A.thompson([{ regex: 'a' }]).porRegla[0].estados, 2);
    assert.equal(A.thompson([{ regex: 'a*' }]).porRegla[0].estados, 4);
    assert.equal(A.thompson([{ regex: 'a|b' }]).porRegla[0].estados, 6);
  });
  prueba('Clases de caracteres: 11 clases y las letras quedan en una sola', () => {
    const cl = gen.clases;
    assert.equal(cl.clases.length, 11);
    assert.equal(cl.claseDe('a'), cl.claseDe('Ñ')); assert.equal(cl.claseDe('a'), cl.claseDe('_'));
    assert.notEqual(cl.claseDe('a'), cl.claseDe('7'));
    assert.equal(cl.claseDe('ü'), cl.claseDe(';')); // ambos son "otro"
  });
  prueba('Libro del dragón: (a|b)*abb se minimiza a 4 estados', () => {
    const Aut = una('(a|b)*abb');
    assert.equal(Aut.min.estados.length, 4);
    assert.ok(Aut.afd.estados.length >= 4);
    for (const w of ['abb', 'aabb', 'babb', 'ababb']) assert.equal(acepta(Aut, w), 'T', w);
    for (const w of ['ab', 'abba', 'bbb', '']) assert.equal(acepta(Aut, w), null, w);
  });
  prueba('El AFD mínimo nunca tiene más estados que el AFD', () => {
    for (const r of A.REGLAS) { const Aut = A.generarUna(r); assert.ok(Aut.min.estados.length <= Aut.afd.estados.length, r.token); }
    assert.ok(gen.min.estados.length < gen.afd.estados.length);
  });
  prueba('Autómata del léxico: AFN 53, AFD 16, AFD mínimo 13 estados', () => {
    assert.deepEqual([gen.afn.n, gen.afd.estados.length, gen.min.estados.length], [53, 16, 13]);
  });
  prueba('Cada token tiene exactamente un estado de aceptación en el AFD mínimo', () => {
    const tokens = gen.min.estados.filter((e) => e.acepta !== null).map((e) => e.acepta);
    assert.equal(tokens.length, new Set(tokens).size);
    assert.equal(tokens.length, A.REGLAS.length);
  });
  prueba('El refinamiento separa el inicio del estado "después del punto" (ninguno acepta)', () => {
    assert.deepEqual(gen.min.rondas, [12, 13, 13]);
    const tras = A.recorrer(gen, '12.').pasos.at(-1).a;
    assert.equal(gen.min.estados[tras].acepta, null); assert.notEqual(tras, gen.min.inicio);
  });
  prueba('NUMERO y DECIMAL: "4.25" es DECIMAL; "1." es NUMERO seguido de un error', () => {
    assert.equal(acepta(gen, '4.25'), 'DECIMAL'); assert.equal(acepta(gen, '425'), 'NUMERO');
    assert.deepEqual(lex('1. 3').tokens.map((x) => x.type), ['NUMERO', 'ERROR', 'NUMERO', 'EOF']);
  });
  for (const k of Object.keys(E)) {
    prueba(`${k}: mismos tokens y errores que el léxico escrito a mano`, () => {
      assert.equal(G.canonico(lex(E[k])), G.canonico(M.lex(E[k])));
    });
  }
  prueba('2000 textos aleatorios: los dos léxicos dan siempre la misma salida', () => {
    const alfabeto = 'aZñÁ_x09 \t\r\n\n"""#{},;üé-.materia creditos requiere ';
    let semilla = 11;
    const rnd = () => { semilla = (semilla * 1103515245 + 12345) & 0x7fffffff; return semilla / 0x7fffffff; };
    for (let k = 0; k < 2000; k++) {
      let s = ''; const n = Math.floor(rnd() * 40);
      for (let i = 0; i < n; i++) s += alfabeto[Math.floor(rnd() * alfabeto.length)];
      assert.equal(G.canonico(lex(s)), G.canonico(M.lex(s)), JSON.stringify(s));
    }
  });
  prueba('compile() con el léxico generado da los mismos diagnósticos', () => {
    for (const k of ['errores', 'literal']) {
      const a = M.compile(E[k]), b = M.compile(E[k], { lex });
      assert.deepEqual(b.diags.map((d) => d.code + d.line + ':' + d.col), a.diags.map((d) => d.code + d.line + ':' + d.col));
    }
  });
};
