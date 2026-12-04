// Pruebas del planificador exacto. Las ejecuta test.js.
module.exports = function ({ fase, prueba, assert, M, E, X, planCorrecto }) {
  fase('Planificador exacto');

  prueba('ficticio, tope 16: demuestra que 8 semestres es imposible, así que 9 es óptimo', () => {
    const r = M.compile(E.ficticio), o = X.planOptimo(M, r.sem, 16);
    assert.equal(o.estado, 'optimo'); assert.equal(o.semestres.length, 9); assert.equal(o.cotaDemostrada, 9);
    assert.deepEqual(o.pasos.map((p) => [p.K, p.estado]), [[8, 'no']]);
  });
  prueba('ISC UNAL, tope 12: encuentra un plan de 14 semestres donde la heurística da 15', () => {
    const r = M.compile(E.unal), o = X.planOptimo(M, r.sem, 12);
    assert.equal(o.heuristico, 15); assert.equal(o.estado, 'optimo'); assert.equal(o.semestres.length, 14);
    planCorrecto(r.sem, o.semestres, 12);
  });
  prueba('ISC UNAL, tope 15: demuestra que 11 es imposible y que el plan de 12 es óptimo', () => {
    const r = M.compile(E.unal), o = X.planOptimo(M, r.sem, 15);
    assert.equal(o.estado, 'optimo'); assert.equal(o.semestres.length, 12); assert.equal(o.cotaDemostrada, 12);
  });
  prueba('Si el presupuesto se agota, responde "desconocido" y conserva el plan heurístico', () => {
    const r = M.compile(E.unal), o = X.planOptimo(M, r.sem, 17, { presupuesto: 50 });
    assert.equal(o.estado, 'desconocido'); assert.equal(o.semestres.length, o.heuristico); assert.ok(o.cotaDemostrada >= o.cota);
  });

  // Fuerza bruta: BFS por semestres sobre los conjuntos de materias aprobadas, probando TODOS los subconjuntos.
  function bruta(sem, tope) {
    const ids = sem.orden, n = ids.length, inf = (id) => M.info(sem, null, id);
    const full = (1 << n) - 1;
    const credDe = (mask) => { const c = new Map(); ids.forEach((id, i) => { if (mask >> i & 1) M.aprobar(inf(id), new Set(), c); }); return c; };
    let capa = new Set([0]);
    for (let k = 1; k <= 2 * n + 2; k++) {
      const sig = new Set();
      for (const mask of capa) {
        const done = new Set(ids.filter((_, i) => mask >> i & 1)), cred = credDe(mask);
        const disp = []; ids.forEach((id, i) => { if (!(mask >> i & 1) && M.ofertaOk(inf(id), k) && !M.pendiente(sem, inf(id), done, cred)) disp.push(i); });
        for (let sub = 0; sub < 1 << disp.length; sub++) {
          let S = 0, load = 0;
          disp.forEach((i, j) => { if (sub >> j & 1) { S |= 1 << i; load += inf(ids[i]).creditos; } });
          if (load > tope) continue;
          const ok = disp.every((i, j) => !(sub >> j & 1) || ((sem.graph.get(ids[i]) || {}).co || []).every((c) => done.has(c) || (S >> ids.indexOf(c) & 1)));
          if (!ok) continue;
          if ((mask | S) === full) return k;
          sig.add(mask | S);
        }
      }
      capa = sig;
    }
    return null;
  }
  prueba('200 pénsums aleatorios: el óptimo del exacto coincide con la fuerza bruta', () => {
    let semilla = 2026;
    const rnd = () => { semilla = (semilla * 1103515245 + 12345) & 0x7fffffff; return semilla / 0x7fffffff; };
    const ent = (a, b) => a + Math.floor(rnd() * (b - a + 1));
    let distintos = 0;
    for (let caso = 0; caso < 200; caso++) {
      const n = ent(5, 10), tope = ent(5, 8), lineas = [`tope ${tope} creditos`];
      for (let i = 0; i < n; i++) {
        let l = `materia M${i} "M${i}" ${ent(1, Math.min(5, tope))} creditos`;
        const previas = [...Array(i).keys()].filter(() => rnd() < 0.25);
        if (previas.length) l += ' requiere ' + previas.map((p) => (rnd() < 0.2 && i > 1 ? `M${p} o M${(p + 1) % i}` : `M${p}`)).join(', ');
        else if (i > 2 && rnd() < 0.15) l += ` requiere ${ent(2, 6)} creditos`;
        if (i > 0 && rnd() < 0.15) l += ` correquisito M${ent(0, i - 1)}`;
        if (rnd() < 0.15) l += rnd() < 0.5 ? ' oferta par' : ' oferta impar';
        lineas.push(l);
      }
      const r = M.compile(lineas.join('\n'));
      if (!r.ok) continue;
      const b = bruta(r.sem, tope), o = X.planOptimo(M, r.sem, tope, { presupuesto: 1e6 });
      if (b === null) { assert.equal(o.semestres, null, lineas.join(' | ')); continue; }
      assert.equal(o.estado, 'optimo', lineas.join(' | '));
      assert.equal(o.semestres.length, b, `exacto ${o.semestres.length} y fuerza bruta ${b}: ${lineas.join(' | ')}`);
      planCorrecto(r.sem, o.semestres, tope);
      if (o.heuristico > b) distintos++;
    }
    assert.ok(distintos > 0, 'en algún caso la heurística debería quedar por encima del óptimo');
  });
};
