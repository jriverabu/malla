# Malla: compilador de pénsum

Proyecto final de Compiladores 2026-2, Universidad Nacional de Colombia.

**Integrantes:** Santiago Bejarano Ariza y Juan David Rivera

**Reporte técnico:** [REPORTE.md](REPORTE.md)

Malla es un lenguaje de dominio específico para describir un plan de estudios (materias, créditos, agrupaciones, optativas y prerrequisitos) y un compilador que lo analiza, lo verifica y lo convierte en un plan de semestres.

El ejemplo principal es el pénsum real de Ingeniería de Sistemas y Computación de la Sede Bogotá, transcrito desde el Acuerdo 11 de 2023 del Consejo de Facultad de Ingeniería.

## Cómo ejecutarlo

No tiene dependencias ni paso de compilación.

**Interfaz web.** Abra `index.html` en un navegador. Si el navegador bloquea los archivos locales, sirva la carpeta:

```bash
python3 -m http.server 8000
# y abra http://localhost:8000
```

**Pruebas por consola.** Requiere Node.js 18 o superior.

```bash
node test.js
```

Corre 138 pruebas con aserciones, agrupadas por fase (léxico, sintaxis, semántica, verificador, planificación, optativas, pénsum real, generación, gramática LL(1), parser LL(1) y autómatas, planificador exacto e historia académica), e imprime el resumen. Sale con código 1 si alguna falla. Con `node test.js --planes` imprime además la comparación entre el planificador ingenuo, el optimizado y la cota inferior para varios topes.

**Regenerar los ejemplos.** Los programas de ejemplo viven en `ejemplos/*.malla`. Después de editarlos:

```bash
node build.js   # reescribe ejemplos.js
```

## El lenguaje

```
carrera "Técnico en Desarrollo Web"
tope 9 creditos

materia HTML "HTML y CSS" 3 creditos
materia JS   "JavaScript" 4 creditos requiere HTML
materia BD   "Bases de Datos" 3 creditos
materia BACK "Backend" 4 creditos requiere JS, BD
```

Para un pénsum real hay más construcciones:

| Construcción | Significado |
| --- | --- |
| `componente "..." exige N creditos { }` | Componente del plan. El compilador verifica que su contenido sume N. |
| `agrupacion "..." exige N creditos { }` | Agrupación dentro de un componente. |
| `elige N creditos "..." { }` | Grupo de optativas del que hay que aprobar N créditos. |
| `incluye X` | Dentro de un `elige`: la materia X, declarada en otro grupo, también cuenta aquí. |
| `requiere A o B, C` | La coma es "y"; `o` separa alternativas. |
| `requiere 40 creditos de "..."` | Requisito por créditos aprobados de un componente o agrupación. |
| `correquisito A, B` | A y B se cursan antes o en el mismo semestre. |
| `oferta par` / `oferta impar` | La materia solo se dicta en semestres pares o impares. |
| `equivale CAL1, CAL2 a CALDIF` | Materias del plan anterior que, aprobadas todas, cuentan como las del plan actual. |
| `historia "Ana" { ... }` | Historia académica: `semestres 3`, `aprobada PROG 4.5` (nota opcional, decimal) y `libre 6 creditos`. |
| `libre N creditos` | Créditos de libre elección. |
| `externa X "..."` | Requisito que se cumple fuera del plan (nivelación u otro programa). |
| `minimo N creditos` | Mínimo de créditos por semestre. |
| `plan "..." { semestre A, B, libre 3 }` | Plan escrito a mano, que el compilador verifica. |

La gramática completa está en `malla.js` (constante `GRAMATICA`) y se muestra en la pestaña Sintaxis de la interfaz.

## Arquitectura

Todo el compilador está en `malla.js`, sin dependencias, y corre igual en el navegador y en Node.

| Fase | Función | Qué hace |
| --- | --- | --- |
| Léxico | `lex` | Corta el texto en tokens con su posición. Reporta cadenas sin cerrar y caracteres inválidos. |
| Sintaxis | `parse` | Descenso recursivo. Recuperación en modo pánico (salta a la siguiente declaración) y por inserción (si falta `creditos`). |
| Semántica | `analyze` | Tabla de símbolos, contabilidad de créditos, resolución de nombres con sugerencias, selección de optativas, ciclos, prerrequisitos redundantes y métricas del grafo. |
| Planificación | `plan` | Asigna materias a semestres respetando el tope, la oferta y los correquisitos. |
| Optativas | `optimizarOptativas` | Busca la selección de optativas que minimiza semestres y créditos. |
| Plan exacto | `exacto.js` | Ramificación y poda: encuentra el plan óptimo o demuestra que la cota no se alcanza. |
| Historia | `analizarHistoria` | Aplica equivalencias, valida la historia, calcula avance y P.A.P.A. y planifica lo que falta. |
| Verificación | `verifyPlan` | Comprueba un plan escrito a mano contra todas las reglas. |
| Generación | `toMermaid`, `toJSON`, `toText` | Emite el plan en tres formatos. |

`gramatica.js` analiza la propia gramática del lenguaje y contiene un segundo parser:

| Función | Qué hace |
| --- | --- |
| `analizar` | Lee la gramática EBNF (`GRAMATICA`), la pasa a BNF, calcula anulables, FIRST y FOLLOW por punto fijo, construye la tabla LL(1) y reporta conflictos (FIRST/FIRST o FIRST/FOLLOW), recursión por la izquierda y no terminales inalcanzables o sin regla. |
| `parseLL1` | Parser genérico dirigido por tabla: una pila y la tabla, sin código por regla. Guarda la traza paso a paso y se recupera de errores en modo pánico con FOLLOW. |
| `construirAST` | Convierte el árbol concreto en el mismo árbol abstracto que produce `parse`. |
| `compararParsers` | Analiza un programa con los dos parsers y compara los árboles. |

`automatas.js` genera un segundo analizador léxico a partir de expresiones regulares, como Flex:

| Función | Qué hace |
| --- | --- |
| `leerRegex` | Lee expresiones con concatenación, `|`, `*`, `+`, `?`, paréntesis, conjuntos `[a-z]`, negación `[^…]` y escapes. |
| `clasesDe` | Agrupa los caracteres en clases equivalentes (los que pertenecen a los mismos conjuntos), así el alfabeto pasa a 11 símbolos. |
| `thompson` | Construcción de Thompson: un AFN por regla, unidos por un estado inicial con transiciones ε. |
| `subconjuntos` | Construcción de subconjuntos con cerradura-ε y mover: AFN → AFD. |
| `minimizar` | Minimización por refinamiento de particiones (Moore), con partición inicial por token aceptado. |
| `crearEscaner` | Escáner de máximo bocado sobre el AFD mínimo, con prioridad por orden de reglas. Produce los mismos tokens y errores que `lex`. |

`ui.js` es solo la interfaz: editor con resaltado, una pestaña por fase y el tablero interactivo. La pestaña Léxico permite elegir entre el escáner escrito a mano y el generado, y muestra las expresiones regulares, el dibujo del AFN, el AFD y el AFD mínimo (del léxico completo o de cada regla), su tabla de transiciones, las clases de caracteres y un simulador de palabras. La pestaña Sintaxis tiene tres vistas: el árbol, la gramática con su tabla LL(1) (editable, con ejemplos de conflicto) y la traza del parser LL(1).

## Extensiones (aporte propio)

**1. Planificador con cota inferior.** Planificación por lista: en cada semestre toma las materias disponibles en orden de prioridad (altura en el grafo, es decir, cuánto falta hasta el final de la cadena más larga), con reinicios aleatorios. Se compara contra un plan ingenuo (orden de declaración) y contra una cota inferior: el mayor entre la ruta crítica y los créditos totales divididos por el tope. Cuando el plan alcanza la cota, queda demostrado que es óptimo.

**2. Verificador de planes.** Un bloque `plan` se comprueba contra el pénsum: prerrequisitos, requisitos por créditos, tope y mínimo por semestre, obligatorias faltantes, grupos de optativas incompletos y créditos de libre elección.

**3. Demostración de que la gramática es LL(1) y parser dirigido por tabla.** El compilador calcula FIRST, FOLLOW y la tabla LL(1) de su propia gramática. La gramática de Malla queda en 95 producciones BNF sin ningún conflicto, lo que demuestra que el descenso recursivo decide siempre con un token y nunca retrocede. Un segundo parser, genérico, usa solo la pila y la tabla, y produce exactamente el mismo árbol que el descenso recursivo (posiciones incluidas) en todos los ejemplos. Una prueba de mutaciones altera 600 programas al azar y verifica que los dos parsers aceptan y rechazan exactamente los mismos.

## Resultados con el pénsum real

- Los créditos de las 12 agrupaciones y los 3 componentes cuadran con los 165 exigidos.
- La malla estándar 2A74 cumple todas las reglas y usa 10 semestres, igual a la cota inferior con tope de 18 créditos.
- Con tope 19 el planificador llega a 9 semestres, con 21 a 8 y con 24 a 7, que es la ruta crítica.
- La transcripción literal del acuerdo (`literal` en la interfaz) produce 4 errores: dos prerrequisitos que no pertenecen al plan y dos asignaturas listadas en dos agrupaciones.

**4. Léxico generado por autómatas.** Las reglas del léxico se escriben como 11 expresiones regulares. El compilador las convierte en un AFN de 53 estados (Thompson), luego en un AFD de 16 (subconjuntos) y lo minimiza a 13 estados; la ronda de refinamiento separa el estado inicial del que queda después de leer `12.` (ninguno acepta, pero no son equivalentes). El escáner generado produce exactamente los mismos tokens, posiciones y errores que el escrito a mano en todos los ejemplos y en 2000 textos aleatorios. La minimización se valida con el ejemplo clásico `(a|b)*abb` del libro del dragón, que queda en 4 estados.

**5. Correquisitos, oferta por semestre y selección de optativas.** `correquisito` es una arista débil del grafo (antes o en el mismo semestre) y `oferta par|impar` restringe la paridad del semestre. La semántica detecta ciclos imposibles entre requisitos y correquisitos (E012) y correquisitos mutuos que no caben juntos (E013) con componentes fuertemente conexas (Tarjan). La ruta crítica y la cota se calculan con el método de la ruta crítica sobre el grafo condensado, incluyendo las esperas por la oferta. El planificador mete cada materia junto con sus correquisitos pendientes. La selección de optativas se hace por búsqueda local (cambiar o quitar una optativa) con poda por la cota inferior: en el ejemplo ficticio cambia PSA y ML por SEG y WEB y baja de 9 a 8 semestres, igual a la cota; en el pénsum real confirma que la selección de la malla estándar ya es la mejor.

**6. Planificador exacto por ramificación y poda (`exacto.js`).** Resuelve "¿se puede terminar en K semestres?" recorriendo, semestre por semestre, los conjuntos de materias inscribibles. Podas: fechas límite por la ruta crítica hacia atrás (las materias que vencen en el semestre actual son obligatorias), razonamiento energético por intervalos de semestres, semestre más temprano recalculado con lo aprobado (incluidos los requisitos por créditos de un área), carga mínima por semestre, dominancia (solo semestres maximales), memoria de estados fracasados y simetría de los bloques de libre elección. Prueba K desde la cota inferior hasta el plan heurístico: si encuentra un plan, es óptimo; si agota el árbol, K queda demostrado imposible. Con un presupuesto de nodos responde "desconocido" y da el intervalo donde está el óptimo.

Resultados con el pénsum real: con tope 12 encuentra un plan de 14 semestres (la heurística daba 15) en 14 nodos; con tope 15 demuestra que 11 semestres no alcanzan, así que el de 12 es óptimo. Con topes 10, 14 y 17 no termina en el presupuesto (el problema es NP-difícil y con tope 17 la holgura es de solo 5 créditos en toda la carrera). En el ejemplo ficticio demuestra en un nodo que 8 semestres no alcanzan con la selección por defecto.

Su corrección se comprueba contra una búsqueda por fuerza bruta en 200 pénsums aleatorios (con alternativas `o`, correquisitos, oferta y requisitos por créditos): coinciden en todos; en 2 la heurística quedaba por encima del óptimo y en 67 la cota simple no se alcanzaba. Esa prueba encontró un error en el código original: con requisitos alternativos (`A o B`) la ruta crítica tomaba siempre la primera alternativa, así que la cota inferior podía quedar por encima del óptimo. Ahora usa la alternativa que permite empezar antes.

**7. Historia académica y equivalencias.** Un bloque `historia` describe lo que un estudiante ya aprobó, con notas, y `equivale` traduce materias del plan anterior al actual (de una a una, de una a varias o de varias a varias; la nota homologada es el promedio). El compilador valida la historia (H001 código inexistente con sugerencia, H002 materia aprobada sin su requisito, H003 repetida, H004 nota fuera de escala, H005 nota reprobatoria, H007 homologación incompleta, H008 doble conteo, H009 optativa que sobra y pasa a libre elección, H010 exceso de libre elección), calcula el avance por componente y el P.A.P.A., elige las optativas según lo aprobado, lista lo que puede inscribir el próximo semestre (respetando la paridad de la oferta) y planifica lo que falta con la heurística y con el planificador exacto, que arrancan desde ese estado. En el ejemplo ficticio, Ana Gómez viene del plan anterior: se le aplican 5 homologaciones, tiene 35 de 107 créditos y P.A.P.A. 4.05, y el exacto demuestra que le faltan 6 semestres.

Las notas exigieron números decimales. Se agregó el token DECIMAL, distinto de NUMERO, para que la regla "los créditos son enteros" quede en la gramática: la prueba de mutaciones detectó que, con un solo token, el parser escrito a mano rechazaba `3.5 creditos` y el parser LL(1) lo aceptaba.

Al ampliar la gramática, el análisis LL(1) confirmó que seguía sin conflictos, y la comparación entre parsers detectó que el árbol del parser LL(1) aún no tenía los campos nuevos hasta que se actualizó.

## Pruebas

`node test.js` da 138/138. Las pruebas encontraron un error en la recuperación del parser: una construcción no permitida dentro de un bloque (por ejemplo `libre 3` dentro de `elige`) producía dos errores en cascada; ahora se salta la declaración completa y se reporta uno.

## Limitaciones

- El planificador heurístico a veces queda a un semestre del óptimo; el exacto lo resuelve en varios casos, pero en otros (pénsum real con topes 10, 14 y 17) no termina dentro del presupuesto de nodos.
- La selección de optativas es una búsqueda local: encuentra un óptimo local, no garantiza el global (solo cuando alcanza la cota).
- No se modelan la nivelación ni el cupo de créditos del artículo 11 del Estatuto Estudiantil. La oferta se modela solo por paridad del semestre y supone que el estudiante empieza en un semestre impar.
- El tope de 18 créditos sale del máximo de la malla estándar; el estatuto solo fija el mínimo de 10.
- Los identificadores cortos (`CALDIF`, `INGSOF1`) son propios; los códigos oficiales van en `codigo`.

## Estructura del repositorio

```
index.html     interfaz
ui.js          lógica de la interfaz
malla.js       compilador
gramatica.js   FIRST/FOLLOW, tabla LL(1) y parser dirigido por tabla
automatas.js   regex → AFN → AFD → AFD mínimo y escáner generado
exacto.js      planificador exacto por ramificación y poda
ejemplos/      programas de ejemplo (.malla)
ejemplos.js    los ejemplos empaquetados para el navegador (generado)
build.js       genera ejemplos.js
test.js        pruebas por consola
test_gramatica.js  pruebas de la gramática y del parser LL(1)
test_automatas.js  pruebas del léxico generado
test_exacto.js     pruebas del planificador exacto (incluye comparación con fuerza bruta)
test_historia.js   pruebas de la historia académica y las equivalencias
```

## Referencias

- Acuerdo 11 de 2023 del Consejo de Facultad de Ingeniería: https://legal.unal.edu.co/rlunal/home/doc.jsp?d_i=106142
- Acuerdo 003-A de 2022 del Consejo Académico: https://legal.unal.edu.co/rlunal/home/doc.jsp?d_i=103388
- Acuerdo 008 de 2008 del Consejo Superior Universitario (Estatuto Estudiantil): https://legal.unal.edu.co/rlunal/home/doc.jsp?d_i=34983
- Malla del plan de estudios estándar 2A74, Área Curricular de Ingeniería de Sistemas e Industrial.
- Robert Nystrom, _Crafting Interpreters_: https://craftinginterpreters.com
- A. V. Aho, M. S. Lam, R. Sethi y J. D. Ullman, _Compilers: Principles, Techniques, and Tools_, 2.ª ed., §4.4 (FIRST, FOLLOW, tablas LL(1) y recuperación en modo pánico) y §3.7 y §3.9 (construcción de Thompson, de subconjuntos y minimización de AFD).
- **Herramientas de IA:** el diseño del lenguaje, el código del compilador y de la interfaz, la transcripción del pénsum, las extensiones y el reporte se desarrollaron con asistencia de Claude (Anthropic). La sección 8 del [reporte técnico](REPORTE.md) detalla qué hizo la herramienta y qué hizo cada integrante.
- K. D. Cooper y L. Torczon, _Engineering a Compiler_, 2.ª ed., cap. 12 (planificación por lista); R. Tarjan (1972), componentes fuertemente conexas; K. Thompson (1968), de expresiones regulares a autómatas. Lista completa en el reporte.
