// Malla: planificador exacto por ramificación y poda.
// Responde "¿se puede terminar en K semestres?" recorriendo, semestre por semestre, los conjuntos de materias
// que se pueden inscribir. Si encuentra un plan de K semestres y K-1 ya se demostró imposible (o K es la cota
// inferior), el plan es óptimo. Si recorre el árbol completo sin encontrarlo, K queda demostrado imposible.
//
// Podas (todas son seguras: nunca descartan un plan válido):
//  1. Fecha límite: semestre más tardío en que puede ir cada materia para terminar en K (ruta crítica hacia atrás).
//     Las materias cuya fecha límite es el semestre actual son obligatorias en él.
//  2. Razonamiento energético: para cada semestre j, los créditos de las materias que deben ir a más tardar en j
//     tienen que caber en los semestres que quedan hasta j.
//  3. Inicio dinámico: con lo ya aprobado se recalcula el semestre más temprano de cada materia pendiente;
//     si supera su fecha límite, la rama muere.
//  4. Dominancia: solo se prueban semestres maximales. Si una materia disponible cabe y no se inscribe, adelantarla
//     nunca empeora el plan, así que esos conjuntos sobran.
//  5. Memoria: un mismo conjunto de aprobadas en el mismo semestre que ya fracasó no se vuelve a explorar.
//  6. Simetría: los bloques de libre elección del mismo tamaño son intercambiables; se toman en orden.
// Referencias: Land y Doig (1960), ramificación y poda; Graham (1969), planificación por lista;
//   razonamiento energético como en la planificación con recursos acotados.
// Desarrollado con asistencia de Claude (Anthropic); ver REPORTE.md, sección 8.
(function (root) {
  'use strict';

  function preparar(Malla, sem, tope) {
    const ids = sem.orden, n = ids.length, pos = new Map(ids.map((id, i) => [id, i]));
    const info = (id) => Malla.info(sem, null, id);
    const cr = ids.map((id) => info(id).creditos);
    const oferta = ids.map((id) => { const s = info(id); return s.node && s.node.oferta ? (s.node.oferta.valor === 'par' ? 0 : 1) : null; });
    // requisitos por cláusula: alternativas dentro de la selección y requisitos por créditos
    const clausulas = ids.map((id) => {
      const s = info(id); if (!s.node) return [];
      return s.node.requiere
        .filter((c) => !c.alts.some((a) => a.type === 'Ref' && sem.externas.has(a.id)))
        .map((c) => ({
          refs: c.alts.filter((a) => a.type === 'Ref' && pos.has(a.id) && a.id !== id).map((a) => pos.get(a.id)),
          creditos: c.alts.filter((a) => a.type === 'Creditos').map((a) => ({ n: a.n, k: a.de ? Malla.clave(a.de) : '*' })),
        }));
    });
    const co = ids.map((id) => ((sem.graph.get(id) || {}).co || []).filter((x) => pos.has(x)).map((x) => pos.get(x)));
    // simetría de bloques de libre elección: cada uno exige al anterior del mismo tamaño (antes o a la vez)
    const libres = ids.map((id, i) => [id, i]).filter(([id]) => info(id).libre);
    for (let a = 0; a < libres.length; a++) for (let b = a - 1; b >= 0; b--) if (cr[libres[b][1]] === cr[libres[a][1]]) { co[libres[a][1]].push(libres[b][1]); break; }
    // ámbitos de cada materia, para los requisitos por créditos ("40 creditos de ...")
    const clave = (x) => Malla.clave(x);
    const ambitos = new Map();
    ids.forEach((id, i) => { const s = info(id); for (const k of ['*', s.componente && clave(s.componente), s.agrupacion && clave(s.agrupacion)]) if (k) { if (!ambitos.has(k)) ambitos.set(k, []); ambitos.get(k).push(i); } });
    return { ids, n, pos, info, cr, oferta, clausulas, co, tope, ambitos };
  }

  const ajusteArriba = (x, p) => (p === null || x % 2 === p ? x : x + 1);
  const ajusteAbajo = (x, p) => (p === null || x % 2 === p ? x : x - 1);

  // Fechas límite para terminar en K: relajación hacia atrás (punto fijo). Solo se propagan las cláusulas con una
  // única alternativa posible, para no descartar planes que usan otra alternativa.
  function fechasLimite(P, K) {
    const LS = P.oferta.map((p) => ajusteAbajo(K, p));
    for (let cambio = true; cambio;) {
      cambio = false;
      for (let c = 0; c < P.n; c++) {
        for (const cl of P.clausulas[c]) if (cl.refs.length === 1 && !cl.creditos.length) {
          const r = cl.refs[0], v = ajusteAbajo(Math.min(LS[r], LS[c] - 1), P.oferta[r]);
          if (v < LS[r]) { LS[r] = v; cambio = true; }
        }
        for (const r of P.co[c]) { const v = ajusteAbajo(Math.min(LS[r], LS[c]), P.oferta[r]); if (v < LS[r]) { LS[r] = v; cambio = true; } }
      }
    }
    return LS;
  }

  // Cálculos que dependen solo del problema: créditos por ámbito, cláusulas cumplidas e inicio más temprano.
  function herramientas(P) {
    const credDe = (cred, k) => cred.get(k) || 0;
    const sumar = (cred, i) => { const s = P.info(P.ids[i]); for (const k of ['*', s.componente && clave(s.componente), s.agrupacion && clave(s.agrupacion)]) if (k) cred.set(k, credDe(cred, k) + P.cr[i]); };
    const clave = (x) => x.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
    const cumple = (cl, done, cred) => cl.refs.some((r) => done[r]) || cl.creditos.some((x) => credDe(cred, x.k) >= x.n);

    // Primer semestre en que pueden estar aprobados q.n créditos del ámbito q.k: hay que juntar créditos de materias
    // pendientes de ese ámbito, cada una disponible desde su semestre más temprano, sin pasar el tope por semestre.
    function porCreditos(q, k, E, done, cred) {
      let falta = q.n - credDe(cred, q.k);
      if (falta <= 0) return k;
      const miembros = (P.ambitos.get(q.k) || []).filter((i) => !done[i]).sort((a, b) => E[a] - E[b]);
      let t = k, acc = 0, j = 0;
      while (j < miembros.length) {
        let cupo = P.tope; // créditos que caben en el semestre t
        while (j < miembros.length && E[miembros[j]] <= t && cupo > 0) { const c = Math.min(P.cr[miembros[j]], cupo); acc += P.cr[miembros[j]]; cupo -= c; j++; }
        t++;
        if (acc >= falta) return t;
        if (j < miembros.length && E[miembros[j]] > t) t = E[miembros[j]];
      }
      return Infinity;
    }
    // semestre más temprano de cada pendiente, dado lo aprobado (relajación hacia adelante)
    function tempranos(k, done, cred) {
      const E = P.oferta.map((p, i) => (done[i] ? 0 : ajusteArriba(k, p)));
      for (let cambio = true; cambio;) {
        cambio = false;
        for (let c = 0; c < P.n; c++) {
          if (done[c]) continue;
          let x = E[c];
          for (const cl of P.clausulas[c]) {
            if (cumple(cl, done, cred)) continue;
            let mejor = Infinity;
            for (const r of cl.refs) if (!done[r]) mejor = Math.min(mejor, E[r] + 1);
            for (const q of cl.creditos) mejor = Math.min(mejor, porCreditos(q, k, E, done, cred));
            x = Math.max(x, mejor);
          }
          for (const r of P.co[c]) if (!done[r]) x = Math.max(x, E[r]);
          x = ajusteArriba(x, P.oferta[c]);
          if (x !== E[c]) { E[c] = x; cambio = true; }
        }
      }
      return E;
    }

    return { credDe, sumar, cumple, porCreditos, tempranos };
  }

  // K es el número del último semestre permitido; la búsqueda empieza en estado.semestre (1 si no hay historia).
  function factible(P, K, presupuesto, inicio) {
    const LS = fechasLimite(P, K), memo = new Set();
    let nodos = 0, agotado = false, solucion = null;
    const { credDe, sumar, cumple, tempranos } = herramientas(P);

    function dfs(k, done, cred, plan, quedan, credQuedan) {
      if (!quedan) { solucion = plan.slice(); return true; }
      if (k > K) return false;
      if (++nodos > presupuesto) { agotado = true; return false; }
      const llave = k + ':' + done.join('');
      if (memo.has(llave)) return false;
      // podas 1-3
      const E = tempranos(k, done, cred);
      for (let i = 0; i < P.n; i++) if (!done[i]) {
        if (LS[i] < k || E[i] > LS[i]) { memo.add(llave); return false; }
      }
      // razonamiento energético por intervalos [a, b]: lo que debe empezar desde a y terminar a más tardar en b cabe ahí
      const pend = []; for (let i = 0; i < P.n; i++) if (!done[i]) pend.push(i);
      for (let a = k; a <= K; a++) for (let b = a; b <= K; b++) {
        let acc = 0;
        for (const i of pend) if (E[i] >= a && LS[i] <= b) acc += P.cr[i];
        if (acc > (b - a + 1) * P.tope) { memo.add(llave); return false; }
      }
      // disponibles este semestre y su cierre por correquisitos
      const disp = [];
      for (let i = 0; i < P.n; i++) if (!done[i] && E[i] === k && P.clausulas[i].every((cl) => cumple(cl, done, cred))) disp.push(i);
      const esDisp = new Set(disp), grupo = new Map();
      for (const i of disp) {
        const g = [i]; let ok = true;
        for (let t = 0; t < g.length && ok; t++) for (const r of P.co[g[t]]) { if (done[r] || g.includes(r)) continue; if (!esDisp.has(r)) { ok = false; break; } g.push(r); }
        if (ok) grupo.set(i, g);
      }
      const forzadas = disp.filter((i) => LS[i] === k);
      for (let i = 0; i < P.n; i++) if (!done[i] && LS[i] === k && !esDisp.has(i)) { memo.add(llave); return false; }
      // orden de exploración: primero las de fecha límite más cercana y más créditos
      const cand = [...grupo.keys()].sort((a, b) => LS[a] - LS[b] || P.cr[b] - P.cr[a] || a - b);
      const elegido = new Set(), excluido = new Set();
      let carga0 = 0;
      const tomar = (g) => { const nuevos = g.filter((x) => !elegido.has(x)); if (nuevos.some((x) => excluido.has(x))) return null; const c = nuevos.reduce((a, x) => a + P.cr[x], 0); return carga0 + c <= P.tope ? { nuevos, c } : null; };
      for (const f of forzadas) { const t = grupo.has(f) && tomar(grupo.get(f)); if (!t) { memo.add(llave); return false; } for (const x of t.nuevos) elegido.add(x); carga0 += t.c; }
      // carga mínima de este semestre: lo que no quepa en los semestres siguientes tiene que ir ahora
      const minCarga = credQuedan - (K - k) * P.tope;
      const suf = new Array(cand.length + 1).fill(0);
      for (let j = cand.length - 1; j >= 0; j--) suf[j] = suf[j + 1] + grupo.get(cand[j]).reduce((a, x) => a + P.cr[x], 0);
      const hijos = (idx) => {
        if (solucion) return true;
        if (agotado) return false;
        if (carga0 + suf[idx] < minCarga) return false; // ni tomando todo lo que queda se llega a la carga mínima
        if (idx === cand.length) {
          // dominancia: si todavía cabe algún grupo disponible, este conjunto no es maximal
          for (const i of cand) if (!elegido.has(i) && !excluido.has(i) && tomar(grupo.get(i))) return false;
          if (!elegido.size && cand.length) return false;
          const nd = done.slice(), nc = new Map(cred), sel = [...elegido];
          for (const x of sel) nd[x] = 1;
          for (const x of sel) sumar(nc, x);
          plan.push(sel.map((x) => P.ids[x]));
          const ok = dfs(k + 1, nd, nc, plan, quedan - sel.length, credQuedan - carga0);
          plan.pop();
          return ok;
        }
        const i = cand[idx];
        if (elegido.has(i)) return hijos(idx + 1);
        const t = !excluido.has(i) && tomar(grupo.get(i));
        if (t) { // incluirla
          for (const x of t.nuevos) elegido.add(x); carga0 += t.c;
          const ok = hijos(idx + 1);
          for (const x of t.nuevos) elegido.delete(x); carga0 -= t.c;
          if (ok) return true;
          if (agotado) return false;
        }
        excluido.add(i); // excluirla
        const ok = hijos(idx + 1);
        excluido.delete(i);
        return ok;
      };
      const ok = hijos(0);
      if (!ok && !agotado) memo.add(llave);
      return ok;
    }
    const ini = inicio || { done: new Array(P.n).fill(0), cred: new Map(), semestre: 1 };
    const pendientes = ini.done.reduce((a, d) => a + (d ? 0 : 1), 0), credPend = P.cr.reduce((a, c, i) => a + (ini.done[i] ? 0 : c), 0);
    const ok = dfs(ini.semestre, ini.done.slice(), new Map(ini.cred), [], pendientes, credPend);
    return { estado: ok ? 'si' : agotado ? 'desconocido' : 'no', plan: solucion, nodos: Math.min(nodos, presupuesto), estados: memo.size };
  }

  // Busca el plan óptimo entre la cota inferior y el plan heurístico. Con opciones.estado (historia académica)
  // planifica solo lo que falta, desde el semestre estado.semestre, y cuenta los semestres que faltan.
  function planOptimo(Malla, sem, tope, opciones = {}) {
    const t0 = Date.now(), presupuesto = opciones.presupuesto || 200000, est = opciones.estado;
    const heur = Malla.plan(sem, tope, 'optimizado', 400, est);
    const P = preparar(Malla, sem, tope);
    const inicio = { done: P.ids.map((id) => (est && est.done.has(id) ? 1 : 0)), cred: new Map(est ? est.cred : []), semestre: est ? est.semestre : 1 };
    let cota;
    if (!est) cota = Malla.lowerBound(sem, tope);
    else { // cota desde el estado: inicio más temprano de lo pendiente y créditos que faltan
      const E = herramientas(P).tempranos(inicio.semestre, inicio.done, inicio.cred);
      let ultimo = inicio.semestre - 1, cr = 0;
      for (let i = 0; i < P.n; i++) if (!inicio.done[i]) { ultimo = Math.max(ultimo, E[i]); cr += P.cr[i]; }
      cota = Math.max(ultimo - inicio.semestre + 1, Math.ceil(cr / tope), 0);
    }
    if (!heur) return { estado: 'imposible', semestres: null, cota, ms: Date.now() - t0 };
    if (heur.length === 0) return { estado: 'optimo', semestres: [], heuristico: 0, cota: 0, cotaDemostrada: 0, pasos: [], ms: Date.now() - t0 };
    const pasos = [], desde = inicio.semestre - 1;
    let cotaDemostrada = cota;
    for (let K = cota; K < heur.length; K++) {
      const r = factible(P, desde + K, presupuesto, inicio);
      pasos.push({ K, estado: r.estado, nodos: r.nodos });
      if (r.estado === 'si') return { estado: 'optimo', semestres: r.plan.map((s) => P.ids.filter((id) => s.includes(id))), heuristico: heur.length, cota, cotaDemostrada: K, pasos, ms: Date.now() - t0 };
      if (r.estado === 'desconocido') return { estado: 'desconocido', semestres: heur, heuristico: heur.length, cota, cotaDemostrada, pasos, ms: Date.now() - t0 };
      cotaDemostrada = K + 1; // K quedó demostrado imposible
    }
    return { estado: 'optimo', semestres: heur, heuristico: heur.length, cota, cotaDemostrada, pasos, ms: Date.now() - t0 };
  }

  const api = { planOptimo, factible, preparar, fechasLimite };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Exacto = api;
})(typeof window !== 'undefined' ? window : globalThis);
