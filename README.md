# Malla: compilador de pénsum

Proyecto final de Compiladores 2026-2, Universidad Nacional de Colombia.

**Integrantes:** _nombre 1_, _nombre 2_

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

Corre 98 pruebas con aserciones, agrupadas por fase (léxico, sintaxis, semántica, verificador, planificación, pénsum real, generación, gramática LL(1), parser LL(1) y autómatas), e imprime el resumen. Sale con código 1 si alguna falla. Con `node test.js --planes` imprime además la comparación entre el planificador ingenuo, el optimizado y la cota inferior para varios topes.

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
| Planificación | `plan` | Asigna materias a semestres respetando el tope. |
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
| `clasesDe` | Agrupa los caracteres en clases equivalentes (los que pertenecen a los mismos conjuntos), así el alfabeto pasa a 10 símbolos. |
| `thompson` | Construcción de Thompson: un AFN por regla, unidos por un estado inicial con transiciones ε. |
| `subconjuntos` | Construcción de subconjuntos con cerradura-ε y mover: AFN → AFD. |
| `minimizar` | Minimización por refinamiento de particiones (Moore), con partición inicial por token aceptado. |
| `crearEscaner` | Escáner de máximo bocado sobre el AFD mínimo, con prioridad por orden de reglas. Produce los mismos tokens y errores que `lex`. |

`ui.js` es solo la interfaz: editor con resaltado, una pestaña por fase y el tablero interactivo. La pestaña Léxico permite elegir entre el escáner escrito a mano y el generado, y muestra las expresiones regulares, el dibujo del AFN, el AFD y el AFD mínimo (del léxico completo o de cada regla), su tabla de transiciones, las clases de caracteres y un simulador de palabras. La pestaña Sintaxis tiene tres vistas: el árbol, la gramática con su tabla LL(1) (editable, con ejemplos de conflicto) y la traza del parser LL(1).

## Extensiones (aporte propio)

**1. Planificador con cota inferior.** Planificación por lista: en cada semestre toma las materias disponibles en orden de prioridad (altura en el grafo, es decir, cuánto falta hasta el final de la cadena más larga), con reinicios aleatorios. Se compara contra un plan ingenuo (orden de declaración) y contra una cota inferior: el mayor entre la ruta crítica y los créditos totales divididos por el tope. Cuando el plan alcanza la cota, queda demostrado que es óptimo.

**2. Verificador de planes.** Un bloque `plan` se comprueba contra el pénsum: prerrequisitos, requisitos por créditos, tope y mínimo por semestre, obligatorias faltantes, grupos de optativas incompletos y créditos de libre elección.

**3. Demostración de que la gramática es LL(1) y parser dirigido por tabla.** El compilador calcula FIRST, FOLLOW y la tabla LL(1) de su propia gramática. La gramática de Malla queda en 70 producciones BNF sin ningún conflicto, lo que demuestra que el descenso recursivo decide siempre con un token y nunca retrocede. Un segundo parser, genérico, usa solo la pila y la tabla, y produce exactamente el mismo árbol que el descenso recursivo (posiciones incluidas) en todos los ejemplos. Una prueba de mutaciones altera 600 programas al azar y verifica que los dos parsers aceptan y rechazan exactamente los mismos.

## Resultados con el pénsum real

- Los créditos de las 12 agrupaciones y los 3 componentes cuadran con los 165 exigidos.
- La malla estándar 2A74 cumple todas las reglas y usa 10 semestres, igual a la cota inferior con tope de 18 créditos.
- Con tope 19 el planificador llega a 9 semestres, con 21 a 8 y con 24 a 7, que es la ruta crítica.
- La transcripción literal del acuerdo (`literal` en la interfaz) produce 4 errores: dos prerrequisitos que no pertenecen al plan y dos asignaturas listadas en dos agrupaciones.

**4. Léxico generado por autómatas.** Las reglas del léxico se escriben como 10 expresiones regulares. El compilador las convierte en un AFN de 43 estados (Thompson), luego en un AFD de 14 (subconjuntos) y lo minimiza a 11 estados. El escáner generado produce exactamente los mismos tokens, posiciones y errores que el escrito a mano en todos los ejemplos y en 2000 textos aleatorios. La minimización se valida con el ejemplo clásico `(a|b)*abb` del libro del dragón, que queda en 4 estados.

## Pruebas

`node test.js` da 98/98. Las pruebas encontraron un error en la recuperación del parser: una construcción no permitida dentro de un bloque (por ejemplo `libre 3` dentro de `elige`) producía dos errores en cascada; ahora se salta la declaración completa y se reporta uno.

## Limitaciones

- El planificador es una heurística; con algunos topes queda a un semestre de la cota inferior.
- La selección de optativas es la primera opción de cada grupo; no se optimiza.
- No se modelan la nivelación, el cupo de créditos del artículo 11 del Estatuto Estudiantil ni la oferta por semestre.
- El tope de 18 créditos sale del máximo de la malla estándar; el estatuto solo fija el mínimo de 10.
- Los identificadores cortos (`CALDIF`, `INGSOF1`) son propios; los códigos oficiales van en `codigo`.

## Estructura del repositorio

```
index.html     interfaz
ui.js          lógica de la interfaz
malla.js       compilador
gramatica.js   FIRST/FOLLOW, tabla LL(1) y parser dirigido por tabla
automatas.js   regex → AFN → AFD → AFD mínimo y escáner generado
ejemplos/      programas de ejemplo (.malla)
ejemplos.js    los ejemplos empaquetados para el navegador (generado)
build.js       genera ejemplos.js
test.js        pruebas por consola
test_gramatica.js  pruebas de la gramática y del parser LL(1)
test_automatas.js  pruebas del léxico generado
```

## Referencias

- Acuerdo 11 de 2023 del Consejo de Facultad de Ingeniería: https://legal.unal.edu.co/rlunal/home/doc.jsp?d_i=106142
- Acuerdo 003-A de 2022 del Consejo Académico: https://legal.unal.edu.co/rlunal/home/doc.jsp?d_i=103388
- Acuerdo 008 de 2008 del Consejo Superior Universitario (Estatuto Estudiantil): https://legal.unal.edu.co/rlunal/home/doc.jsp?d_i=34983
- Malla del plan de estudios estándar 2A74, Área Curricular de Ingeniería de Sistemas e Industrial.
- Robert Nystrom, _Crafting Interpreters_: https://craftinginterpreters.com
- A. V. Aho, M. S. Lam, R. Sethi y J. D. Ullman, _Compilers: Principles, Techniques, and Tools_, 2.ª ed., §4.4 (FIRST, FOLLOW, tablas LL(1) y recuperación en modo pánico) y §3.7 y §3.9 (construcción de Thompson, de subconjuntos y minimización de AFD).
- **Herramientas de IA:** el diseño del lenguaje, el código del compilador y de la interfaz, y la transcripción del pénsum se desarrollaron con asistencia de Claude (Anthropic). _Describan aquí qué partes revisaron, modificaron o reescribieron._
