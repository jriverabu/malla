const M = require('./malla.js'), E = require('./ejemplos.js');
for (const k of Object.keys(E)) {
  const r = M.compile(E[k]), s = r.sem;
  console.log(`\n== ${k}: ${s.sym.size} declaradas, ${s.ids.length} en el plan, ok=${r.ok}, errores=${r.errores}, suma=${s.totalDeclarado}`);
  for (const d of r.diags) console.log(`  ${d.sev} ${d.code} L${d.line}:${d.col} ${d.msg} | ${d.hint}`);
  for (const p of r.planes) console.log(`  plan "${p.nombre}": ${p.semestres.length} sem, válido=${p.valido}, créditos=${p.creditos}, cargas=${p.semestres.map((x) => x.reduce((a, id) => a + M.info(s, p, id).creditos, 0))}`);
  if (r.ok) {
    console.log('  crítica', s.metrics.rutaCritica.join('>'), 'L', s.metrics.largoCritico, 'total', s.metrics.totalCreditos);
    for (const t of [10, 12, 14, 15, 16, 17, 18, 19, 20, 21, 22, 24]) {
      const a = M.plan(s, t, 'ingenuo'), b = M.plan(s, t, 'optimizado');
      console.log(`  tope ${t}: ingenuo ${a && a.length} optimizado ${b && b.length} cota ${M.lowerBound(s, t)}`);
    }
  }
}
const r = M.compile(E.unal), v = { semestres: M.plan(r.sem, 18, 'optimizado'), graph: r.sem.graph, pseudo: r.sem.pseudo };
console.log('\n' + M.toText(r.sem, v));
