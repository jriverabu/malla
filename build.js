// Genera ejemplos.js a partir de ejemplos/*.malla
const fs = require('fs'), rd = (f) => fs.readFileSync(__dirname + '/ejemplos/' + f, 'utf8');
const unal = rd('isc_unal.malla');
// Transcripción literal del acuerdo: sin declarar los requisitos externos y con las materias repetidas tal como aparecen.
const rep = (s, a, b) => { if (!s.includes(a)) throw new Error('no encontrado: ' + a); return s.replace(a, b); };
let literal = unal;
literal = rep(literal, 'externa ELECANA "Electrónica Análoga I (otro programa)"\n', '');
literal = rep(literal, 'externa LINANT  "Líneas y Antenas (otro programa)"\n', '');
literal = rep(literal, '      incluye MATML\n', '      materia MATML   "Matemáticas del Aprendizaje de Máquinas" 4 creditos codigo "2028837" requiere ALGOR\n');
literal = rep(literal, '      incluye TEOCOD\n', '      materia TEOCOD  "Teoría de Codificación" 4 creditos codigo "2027313" requiere ALGOR\n');
literal = rep(literal, '# En cada grupo "elige" va primero la opción que usa la malla estándar.', '# TRANSCRIPCIÓN LITERAL: tal como está escrito el Acuerdo 11 de 2023, sin correcciones.');
const E = { unal, literal, errores: rd('errores.malla'), mini: rd('mini.malla'), ficticio: rd('sistemas_ficticio.malla') };
fs.writeFileSync(__dirname + '/ejemplos.js', `(function (root) {\n  const api = ${JSON.stringify(E, null, 1)};\n  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Ejemplos = api;\n})(typeof window !== 'undefined' ? window : globalThis);\n`);
