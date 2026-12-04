// Pruebas de las equivalencias y de la historia académica. Las ejecuta test.js.
module.exports = function ({ fase, prueba, assert, M, E, X }) {
  const PENSUM = `tope 9 creditos
materia A "A" 3 creditos
materia B "B" 3 creditos requiere A
materia C "C" 3 creditos requiere B
materia D "D" 3 creditos oferta par
elige 3 creditos "Opt" { materia X "X" 3 creditos
  materia Y "Y" 3 creditos }
libre 3 creditos
equivale VA a A
equivale VB1, VB2 a B
`;
  const H = (cuerpo) => { const r = M.compile(PENSUM + 'historia "H" {\n' + cuerpo + '\n}'); return { r, h: r.historias[0], codes: r.historias[0] ? r.historias[0].diags.map((d) => d.code) : [] }; };
  // el plan restante respeta tope, oferta y requisitos a partir de lo aprobado
  function restanteCorrecto(h, semestres, tope) {
    const done = new Set(h.estado.done), cred = new Map(h.estado.cred);
    semestres.forEach((s, j) => {
      const k = h.estado.semestre + j, inf = (id) => M.info(h.vista, null, id);
      assert.ok(s.reduce((a, id) => a + inf(id).creditos, 0) <= tope, `semestre ${k} supera el tope`);
      for (const id of s) { assert.ok(M.ofertaOk(inf(id), k), `${id} en el semestre ${k} contra su oferta`); assert.equal(M.pendiente(h.vista, inf(id), done, cred), null, `${id} sin requisitos en el semestre ${k}`); }
      for (const id of s) M.aprobar(inf(id), done, cred);
    });
    assert.deepEqual([...h.vista.orden].filter((id) => !done.has(id)), [], 'el plan restante no completa la carrera');
  }

  fase('Historia académica');
  prueba('Equivalencias: E014 (otorga una materia inexistente), W005 y W006', () => {
    const r = M.compile('materia A "A" 3 creditos\nequivale V a ZZ\nequivale A a A\nequivale V2 a A\nequivale V2 a A');
    const c = r.diags.map((d) => d.code);
    assert.ok(c.includes('E014') && c.includes('W005') && c.includes('W006'));
  });
  prueba('Los créditos deben ser enteros (DECIMAL es otro token); las notas pueden ser decimales', () => {
    const d = M.compile('materia A "A" 3.5 creditos').diags.find((x) => x.code === 'S001');
    assert.ok(d); assert.match(d.hint, /enteros/);
    assert.equal(H('aprobada A 4.25').h.aprobadas.get('A').nota, 4.25);
  });
  prueba('Homologación de una y de varias materias del plan anterior, con el promedio de las notas', () => {
    const { h } = H('aprobada VA 4.0\naprobada VB1 3.0\naprobada VB2 4.0');
    assert.deepEqual(h.aprobadas.get('A'), { nota: 4, via: ['VA'], node: h.aprobadas.get('A').node });
    assert.equal(h.aprobadas.get('B').nota, 3.5);
    assert.equal(h.homologaciones.length, 2);
  });
  prueba('H007: homologación incompleta (falta una materia del plan anterior)', () => {
    const { h, codes } = H('aprobada VB1 4.0'); assert.ok(codes.includes('H007')); assert.ok(!h.aprobadas.has('B'));
  });
  prueba('H008: materia aprobada y además homologada cuenta una vez', () => { assert.ok(H('aprobada A 4\naprobada VA 4').codes.includes('H008')); });
  prueba('H001 con sugerencia, H003 repetida', () => {
    const { h, codes } = H('aprobada AA 4\naprobada A 4\naprobada A 4');
    assert.ok(codes.includes('H001') && codes.includes('H003'));
    assert.match(h.diags.find((d) => d.code === 'H001').hint, /A/);
  });
  prueba('H004 nota fuera de escala y H005 nota reprobatoria (no cuenta como aprobada)', () => {
    const { h, codes } = H('aprobada A 6\naprobada B 2.9');
    assert.ok(codes.includes('H004') && codes.includes('H005')); assert.equal(h.aprobadas.size, 0);
  });
  prueba('H002: materia aprobada sin su requisito', () => { assert.ok(H('aprobada C 4').codes.includes('H002')); });
  prueba('Optativas: se respeta la aprobada (Y en vez de X) y la que sobra cuenta como libre (H009)', () => {
    const a = H('aprobada Y 4'); assert.ok(a.h.vista.ids.includes('Y') && !a.h.vista.ids.includes('X'));
    const b = H('aprobada X 4\naprobada Y 4'); assert.ok(b.codes.includes('H009')); assert.equal(b.h.libre, 3);
  });
  prueba('H010: más créditos de libre elección de los que exige el pénsum', () => { assert.ok(H('libre 9 creditos').codes.includes('H010')); });
  prueba('P.A.P.A. ponderado por créditos y avance', () => {
    const r = M.compile('tope 9 creditos\nmateria A "A" 2 creditos\nmateria B "B" 4 creditos\nhistoria "H" { aprobada A 3.0\naprobada B 4.5 }');
    const h = r.historias[0]; assert.equal(h.papa, 4); assert.equal(h.aprobadosTotal, 6); assert.equal(h.creditosFaltan, 0); assert.deepEqual(h.restante, []);
  });
  prueba('Próximo semestre: semestres 1 → el siguiente es par y D (oferta par) se puede inscribir', () => {
    const { h } = H('semestres 1\naprobada A 4');
    assert.equal(h.estado.semestre, 2);
    assert.ok(h.inscribibles.includes('B') && h.inscribibles.includes('D') && !h.inscribibles.includes('C'));
    restanteCorrecto(h, h.restante, 9);
  });
  prueba('Los errores de una historia no bloquean el pénsum', () => { const { r } = H('aprobada ZZ 4'); assert.ok(r.ok); assert.equal(r.errores, 0); });
  prueba('Ana Gómez (ejemplo ficticio): 5 homologaciones, 35 créditos y P.A.P.A. 4.05', () => {
    const r = M.compile(E.ficticio), h = r.historias[0];
    assert.equal(h.diags.length, 0, h.diags.map((d) => d.msg).join(' | '));
    assert.equal(h.homologaciones.length, 5); assert.equal(h.aprobadosTotal, 35); assert.equal(h.papa, 4.05);
    assert.equal(h.aprobadas.get('PROG').nota, 4.3);
    assert.equal(h.estado.semestre, 4);
    assert.ok(h.inscribibles.includes('BD') && !h.inscribibles.includes('IS1'));
    restanteCorrecto(h, h.restante, 16);
  });
  prueba('Ana Gómez: el planificador exacto desde su historia demuestra el óptimo', () => {
    const r = M.compile(E.ficticio), h = r.historias[0], o = X.planOptimo(M, h.vista, 16, { estado: h.estado });
    assert.equal(o.estado, 'optimo'); assert.equal(o.semestres.length, 6); assert.equal(o.cota, 6);
    restanteCorrecto(h, o.semestres, 16);
  });
  prueba('Exacto desde una historia: con tope justo demuestra que la cota no se alcanza', () => {
    const r = M.compile('tope 6 creditos\nmateria A "A" 3 creditos\nmateria B "B" 3 creditos requiere A\nmateria C "C" 3 creditos requiere A\nmateria D "D" 3 creditos oferta impar\nhistoria "H" { semestres 1\naprobada A }');
    const h = r.historias[0], o = X.planOptimo(M, h.vista, 6, { estado: h.estado });
    assert.equal(o.cota, 2); assert.equal(o.estado, 'optimo'); assert.equal(o.semestres.length, 2);
    restanteCorrecto(h, o.semestres, 6);
  });
};
