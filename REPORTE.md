# Malla: un compilador de pénsum

**Reporte técnico · Proyecto final de Compiladores 2026-2 · Universidad Nacional de Colombia, Sede Bogotá**

**Integrantes:** Santiago Bejarano Ariza y Juan David Rivera
**Repositorio:** https://github.com/jriverabu/malla

---

## Resumen

Malla es un lenguaje para describir planes de estudio (pénsums) y un compilador que los analiza. Cada fase clásica de un compilador tiene una tarea concreta:
- **Léxico y sintaxis:** leen el pénsum.
- **Semántica:** verifica que el pénsum sea coherente. Detecta créditos que no cuadran, requisitos inexistentes y ciclos.
- **Optimización:** planifica la carrera, semestre a semestre, en el menor número de semestres posible.
- **Generación de código:** emite el plan en Mermaid, JSON y texto.

El compilador se probó con el pénsum real de Ingeniería de Sistemas y Computación de la Sede Bogotá. La transcripción literal del Acuerdo 11 de 2023 produce 4 errores semánticos: dos materias declaradas dos veces y dos requisitos que no existen.

Sobre la versión base se agregaron:
- Un léxico generado a partir de expresiones regulares, pasando por AFN, AFD y AFD mínimo.
- La demostración de que la gramática es LL(1), con un segundo parser dirigido por tabla.
- Correquisitos, oferta por semestre y selección optimizada de optativas.
- Un planificador exacto por ramificación y poda.
- Historias académicas con equivalencias entre planes.
- 138 pruebas automáticas, entre ellas comparaciones contra fuerza bruta y pruebas de mutación. Esas pruebas encontraron cuatro errores, uno de ellos en el código original.

---

## 1. Problema y aplicación de compiladores

Un pénsum es un lenguaje con reglas precisas: créditos por componente, prerrequisitos, grupos de optativas, requisitos por créditos acumulados y tope de créditos por semestre. En la práctica esas reglas viven en acuerdos en PDF y en mallas gráficas. Nadie las verifica de forma automática, y cuando un estudiante planea su carrera lo hace a mano.

Malla trata el pénsum como código fuente:

| Fase del compilador | Qué hace en Malla |
| --- | --- |
| Análisis léxico | Corta el texto en tokens: palabras reservadas, códigos de materia, cadenas, números y signos. |
| Análisis sintáctico | Construye el árbol sintáctico abstracto (AST) y se recupera de errores para reportar varios en una pasada. |
| Análisis semántico | Arma la tabla de símbolos, resuelve referencias, verifica que los créditos sumen y detecta ciclos y requisitos imposibles. |
| Optimización | Asigna materias a semestres minimizando el número de semestres, con cota inferior y planificador exacto. |
| Generación de código | Emite el plan en Mermaid (se dibuja en GitHub), JSON y texto. |

La planificación también es un tema de compiladores. El algoritmo base es *list scheduling* con prioridad por ruta crítica, el mismo que usan los back-ends para ordenar instrucciones respetando dependencias y recursos (Cooper y Torczon, cap. 12). Aquí las instrucciones son materias, las dependencias son prerrequisitos y el recurso limitado es el tope de créditos.

---

## 2. El lenguaje

```
carrera "Ingeniería de Sistemas"
tope 16 creditos

area "Computación" {
  materia PROG "Programación de Computadores" 3 creditos
  materia POO  "Programación Orientada a Objetos" 3 creditos requiere PROG
  materia TDG  "Trabajo de Grado" 6 creditos requiere ARQS, 6 creditos de "Electivas"
}
materia LABF "Laboratorio de Física" 1 creditos correquisito FIS1
materia IA   "Inteligencia Artificial" 3 creditos requiere ALG, PROB oferta par

area "Electivas" {
  elige 6 creditos "Electivas de profundización" {
    materia SEG "Seguridad Informática" 3 creditos requiere REDES oferta impar
    materia WEB "Desarrollo Web" 3 creditos requiere POO
  }
}

equivale PROG1, PROG2 a PROG, POO      # plan anterior → plan actual

historia "Ana Gómez" {
  semestres 3
  aprobada PROG1 4.5                   # código del plan anterior: se homologa
  aprobada CALC1 3.6
}
```

| Construcción | Significado |
| --- | --- |
| `carrera`, `tope`, `minimo`, `exige` | Datos generales: nombre, máximo y mínimo de créditos por semestre y total exigido. |
| `componente`, `agrupacion` / `area` | Ámbitos que agrupan materias y pueden exigir un total de créditos. |
| `materia ID "nombre" N creditos` | Declaración de una materia, con `codigo` opcional. |
| `requiere A, B o C, 40 creditos de "X"` | Requisitos. La coma o `y` separan cláusulas, `o` separa alternativas, y se pueden pedir créditos aprobados de un ámbito. |
| `correquisito A` | A se cursa antes o en el mismo semestre. |
| `oferta par` / `oferta impar` | La materia solo se dicta en semestres pares o impares. |
| `elige N creditos { ... }` | Grupo de optativas. `incluye` reutiliza una materia ya declarada. |
| `libre N creditos` | Créditos de libre elección. |
| `externa ID "nombre"` | Requisito que se cumple fuera del plan, como la nivelación. |
| `plan "nombre" { semestre A, B ... }` | Plan escrito a mano para verificarlo. |
| `equivale A, B a C` | Las materias del plan anterior, aprobadas todas, cuentan como las del plan actual. |
| `historia "nombre" { ... }` | Historia académica: `semestres N`, `aprobada ID nota` y `libre N creditos`. |

La gramática completa está en `malla.js` (constante `GRAMATICA`). Tiene 24 reglas EBNF, que el propio compilador convierte en 95 producciones BNF (sección 4.1).

---

## 3. Arquitectura

```mermaid
flowchart LR
  F["Texto .malla"] --> L1["Léxico escrito a mano"]
  F --> L2["Léxico generado<br/>regex → AFN → AFD mínimo"]
  L1 --> T["Tokens"]
  L2 --> T
  T --> P1["Parser de descenso recursivo"]
  T --> P2["Parser LL(1) por tabla"]
  P1 --> AST["AST"]
  P2 --> AST
  AST --> S["Semántica<br/>tabla de símbolos, grafo, ciclos"]
  S --> PL["Planificación<br/>heurística, exacta, optativas"]
  S --> V["Verificador de planes"]
  S --> H["Historia académica"]
  H --> PL
  PL --> G["Generación<br/>Mermaid, JSON, texto"]
```

| Archivo | Responsabilidad |
| --- | --- |
| `malla.js` | Léxico, parser de descenso recursivo, análisis semántico, planificador heurístico, optativas, verificador, historia académica y generadores de código. |
| `gramatica.js` | Lectura de la gramática EBNF, paso a BNF, FIRST, FOLLOW, tabla LL(1), parser dirigido por tabla y conversión del árbol concreto al AST. |
| `automatas.js` | Expresiones regulares, clases de caracteres, Thompson, subconjuntos, minimización y escáner generado. |
| `exacto.js` | Planificador exacto por ramificación y poda. |
| `ui.js`, `index.html` | Interfaz: editor con resaltado y una pestaña por fase. |
| `test*.js` | 138 pruebas automáticas. |
| `ejemplos/*.malla` | Pénsum real, transcripción literal, ejemplo ficticio, ejemplo mínimo y catálogo de errores. |

### Decisiones de diseño

- **Todo escrito a mano, sin generadores ni dependencias.** El léxico, los dos parsers y los autómatas se implementaron desde cero en JavaScript. Así el mismo código corre en el navegador y en Node, y cada fase se puede mostrar en la interfaz.
- **Dos implementaciones por fase, comparadas entre sí.** Hay un léxico escrito a mano y otro generado por autómatas, y un parser de descenso recursivo y otro LL(1) por tabla. La implementación de referencia es la escrita a mano, porque da mejores mensajes de error. La generada se deriva de la teoría y sirve para verificar a la primera: las pruebas exigen que ambas den exactamente la misma salida.
- **Recuperación de errores en todas las fases.** El parser usa modo pánico y, cuando falta la palabra `creditos`, la inserta. La semántica sigue después de un error. Así un archivo con errores muestra todos sus diagnósticos en una pasada.
- **Catálogo de diagnósticos con código.** Los prefijos son L (léxico), S (sintaxis), E y W (semántica), P (verificador) y H (historia). Cada diagnóstico trae posición y una sugerencia. Los códigos inexistentes se corrigen con distancia de Damerau-Levenshtein ("¿quisiste decir PROG?").
- **Las reservadas van en minúscula y los códigos en mayúscula.** Así `Materia` es un código y `materia` una palabra reservada. También se aceptan tildes (`créditos` equivale a `creditos`).
- **Los créditos son enteros y las notas decimales**, con dos tokens distintos (NUMERO y DECIMAL). La regla queda en la gramática y no en una verificación aparte (sección 5.3).
- **Grafo con aristas fuertes y débiles.** Un requisito obliga a cursar en un semestre posterior; un correquisito, antes o en el mismo semestre. La libre elección se modela como bloques de 3 créditos sin requisitos.
- **Las alternativas `A o B` se resuelven tarde.** El grafo dibuja una de ellas, pero la ruta crítica, la cota y el planificador exacto consideran todas.

---

## 4. Extensiones

La versión base, escrita por Juan David Rivera (commits `ec988c2` y `5e74103`), ya tenía:
- El léxico escrito a mano y el parser de descenso recursivo.
- La semántica, con los códigos E001 a E010 y W001 a W003.
- El planificador heurístico con cota inferior y el verificador de planes.
- Los tres generadores de código y la interfaz.

Las extensiones siguientes son de Santiago Bejarano Ariza.

### 4.1 Demostración de que la gramática es LL(1) y parser dirigido por tabla (`gramatica.js`)

El compilador lee su propia gramática EBNF y la analiza como se hace en clase:

1. **EBNF → BNF.** Cada operador crea un no terminal auxiliar con su producción vacía: `X*` crea `N → X N | ε`, `X?` crea `N → X | ε`, y un grupo `(A | B)` crea `N → A | B`.
2. **Anulables, FIRST y FOLLOW** por punto fijo.
3. **Tabla LL(1).** La celda M[A, a] recibe A → α si a ∈ FIRST(α), o si α es anulable y a ∈ FOLLOW(A). Los conflictos se clasifican en FIRST/FIRST o FIRST/FOLLOW. También se detecta recursión por la izquierda y no terminales inalcanzables o sin regla.

**Resultado:** 24 reglas EBNF generan 95 producciones y **ninguna celda tiene dos producciones**. La gramática es LL(1), lo que demuestra que el descenso recursivo siempre decide con un token y nunca retrocede.

El segundo parser es genérico: una pila y la tabla, sin código por regla. Guarda una traza paso a paso (pila, entrada, acción) y se recupera de errores en modo pánico con FOLLOW (Aho et al., §4.4.5). Su árbol concreto se aplana, quitando los auxiliares, y se convierte al mismo AST del descenso recursivo. En la interfaz la gramática es editable, con dos ejemplos de conflicto:
- Recursión por la izquierda, que produce un conflicto FIRST/FIRST. Es justo lo que un parser LALR como Bison sí maneja.
- Coma final opcional, que produce un conflicto FIRST/FOLLOW.

### 4.2 Léxico generado por autómatas (`automatas.js`)

Las reglas del léxico se escriben como 11 expresiones regulares en orden de prioridad, como en Flex. Las palabras reservadas no tienen expresión propia: se reconoce una PALABRA y luego se busca en la tabla de reservadas.

1. **Clases de caracteres.** Dos caracteres son equivalentes si pertenecen a los mismos conjuntos de todas las expresiones. Así el alfabeto pasa de miles de caracteres a 11 clases: letra, dígito, `,` `.` `"` `{` `}` `#`, salto de línea, espacio y "otro".
2. **Construcción de Thompson:** un AFN por regla, unidos por un estado inicial con transiciones ε. Resultado: **53 estados**.
3. **Construcción de subconjuntos**, con cerradura-ε y mover: **16 estados** del AFD.
4. **Minimización por refinamiento de particiones (Moore).** La partición inicial agrupa los estados por el token que aceptan (12 grupos). Una ronda de refinamiento separa el estado inicial del que queda después de leer `12.`: ninguno acepta, pero no son equivalentes. Resultado: **13 estados**.
5. **Escáner** de máximo bocado sobre el AFD mínimo, con prioridad por orden de reglas.

La interfaz permite cambiar entre el léxico escrito a mano y el generado. Dibuja el AFN, el AFD y el AFD mínimo, del léxico completo o de una regla, junto con la tabla de transiciones, y tiene un simulador de palabras que resalta el camino.

### 4.3 Correquisitos, oferta por semestre y optativas

- **`correquisito`** es una arista débil. La semántica detecta con componentes fuertemente conexas (Tarjan) dos casos:
  - Ciclos imposibles entre requisitos y correquisitos (E012).
  - Correquisitos mutuos que no caben juntos en el tope o tienen ofertas incompatibles (E013).
- **`oferta par|impar`** restringe la paridad del semestre.
- **Ruta crítica y cota inferior** se calculan con el método de la ruta crítica sobre el grafo condensado, con inicio más temprano y más tardío. Incluyen las esperas por la oferta, y se recalculan para cada tope, porque los requisitos por créditos dependen de él.
- **El planificador** mete cada materia junto con sus correquisitos pendientes, o no la mete.
- **Selección de optativas por búsqueda local:** prueba cambiar o quitar una optativa y acepta si mejora, en este orden: semestres, créditos y ruta crítica. Poda con la cota inferior las selecciones que no pueden ganar.

### 4.4 Planificador exacto por ramificación y poda (`exacto.js`)

Resuelve "¿se puede terminar en K semestres?" recorriendo, semestre a semestre, los conjuntos de materias inscribibles. Prueba K desde la cota inferior hasta el plan heurístico:
- Si encuentra un plan, ese plan es **óptimo**.
- Si agota el árbol, K queda **demostrado imposible**.

Todas las podas son seguras, es decir, nunca descartan un plan válido:

1. **Fecha límite** de cada materia, por ruta crítica hacia atrás. Las que vencen en el semestre actual son obligatorias en él.
2. **Razonamiento energético por intervalos:** los créditos que deben ir entre los semestres a y b caben en b − a + 1 semestres.
3. **Inicio más temprano recalculado** con lo aprobado. Incluye los requisitos por créditos de un ámbito: hay que juntar esos créditos con materias de ese ámbito.
4. **Carga mínima por semestre:** lo que no quepa en los semestres siguientes tiene que ir ahora.
5. **Dominancia:** solo se prueban semestres maximales, porque adelantar una materia que cabe nunca empeora el plan.
6. **Memoria** de estados fracasados.
7. **Simetría** de los bloques de libre elección.

Con un presupuesto de nodos responde "desconocido" y da el intervalo donde está el óptimo.

### 4.5 Historia académica y equivalencias

Un bloque `historia` describe lo que un estudiante ya aprobó, y `equivale` traduce materias del plan anterior al actual (de una a una, de una a varias o de varias a varias). El compilador:
- Valida la historia con los códigos H001 a H010: código inexistente, materia aprobada sin su requisito, repetida, nota fuera de escala o reprobatoria, homologación incompleta, doble conteo, optativa que sobra (pasa a libre elección) y exceso de libre elección.
- Calcula el avance por componente y el P.A.P.A.
- Elige las optativas según lo aprobado.
- Lista lo que se puede inscribir el próximo semestre.
- Planifica lo que falta con la heurística y con el planificador exacto, que arrancan desde ese estado.

### 4.6 Pruebas automáticas

El `test.js` original solo imprimía resultados. Ahora tiene 138 pruebas con aserciones (sección 5).

---

## 5. Pruebas y resultados

### 5.1 Pruebas automáticas

`node test.js` → **138/138**.

| Fase | Pruebas | Qué cubren |
| --- | --: | --- |
| Léxico | 8 | Tokens, reservadas en minúscula, tildes, comentarios, posiciones, L001 y L002. |
| Sintaxis | 11 | AST, alternativas y cláusulas, bloques anidados, recuperación por inserción y modo pánico. |
| Semántica | 24 | Un caso por código E y W, más ruta crítica y selección por defecto. |
| Verificador | 12 | Códigos P001 a P010. |
| Planificación | 12 | Tope, requisitos, correquisitos y oferta en todos los planes generados (con un verificador independiente), y la cota recalculada por tope. |
| Optativas | 3 | Ahorro de un semestre en el ejemplo ficticio; validez de la selección; pénsum real sin cambios. |
| Pénsum real | 6 | 165 créditos, malla estándar 2A74 válida, transcripción literal con 4 errores. |
| Generación | 3 | JSON, Mermaid y texto. |
| Gramática LL(1) | 13 | FIRST, FOLLOW, tabla, detección de conflictos, gramática de expresiones de clase. |
| Parser LL(1) | 9 | Mismo AST que el descenso recursivo y prueba de mutaciones (600 programas alterados). |
| Autómatas | 16 | Thompson, clases, `(a|b)*abb` (4 estados, como en el libro del dragón), y 2000 textos aleatorios con salida idéntica en los dos léxicos. |
| Planificador exacto | 5 | Comparación con fuerza bruta en 200 pénsums aleatorios. |
| Historia académica | 16 | Un caso por código H, homologaciones, P.A.P.A., plan restante y exacto desde una historia. |

Cuatro tipos de prueba van más allá de los casos unitarios:
- **Implementaciones cruzadas:** los dos léxicos y los dos parsers deben dar exactamente la misma salida.
- **Mutación:** 600 programas válidos alterados al azar (borrar, duplicar o intercambiar tokens). Los dos parsers deben aceptar y rechazar exactamente los mismos.
- **Fuerza bruta:** 200 pénsums aleatorios, con alternativas `o`, correquisitos, oferta y requisitos por créditos. Una búsqueda en anchura sobre **todos** los subconjuntos, sin ninguna poda, debe dar el mismo óptimo que el planificador exacto. Coinciden en los 200. En 2 la heurística quedaba por encima del óptimo y en 67 la cota simple no se alcanzaba.
- **Verificador independiente:** cada plan generado se revisa con un código distinto al del planificador.

### 5.2 Planificación del pénsum real

ISC, Sede Bogotá: 40 materias seleccionadas y 165 créditos. La ruta crítica es CALDIF → ALGLIN → MD1 → MD2 → MODSIM → OPTIM → MODEST, con 7 semestres. El exacto usó un presupuesto de 100 000 nodos.

| Tope | Ingenuo | Heurístico | Cota inferior | Exacto | Nodos |
| --: | --: | --: | --: | --- | --: |
| 10 | 19 | 18 | 17 | entre 17 y 18 | 100 000 |
| 12 | 15 | 15 | 14 | **14** (óptimo) | 14 |
| 14 | 14 | 13 | 12 | entre 12 y 13 | 100 000 |
| 15 | 12 | 12 | 11 | **12** (11 es imposible) | 162 |
| 16 | 11 | 11 | 11 | 11 | 0 |
| 17 | 11 | 11 | 10 | entre 10 y 11 | 100 000 |
| 18 | 10 | 10 | 10 | 10 | 0 |
| 20 | 9 | 9 | 9 | 9 | 0 |
| 24 | 7 | 7 | 7 | 7 | 0 |

- **Tope 12:** el exacto encuentra un plan de 14 semestres donde la heurística daba 15.
- **Tope 15:** demuestra que 11 semestres no alcanzan.
- **Tope 18 (el máximo de la malla estándar, declarado en el pénsum):** la malla estándar 2A74 es válida y usa 10 semestres, igual a la cota, así que es óptima.
- **Selección de optativas:** la búsqueda local confirma que la de la malla estándar ya es la mejor; ningún cambio mejora con ninguno de los topes probados (10 a 24).

### 5.3 Ejemplo ficticio

33 materias, 108 créditos y tope 16:
- **Optativas:** por defecto se toman PSA y ML, y PSA va al final de la cadena de requisitos. La búsqueda cambia PSA y ML por SEG y WEB y baja de **9 a 8 semestres**, igual a la cota (óptimo demostrado). También ahorra 1 crédito.
- **Planificador exacto:** con la selección por defecto demuestra en **un nodo** que 8 semestres no alcanzan. La poda que lo logra es la de requisitos por créditos de un ámbito: el trabajo de grado exige 6 créditos de electivas, y una de ellas no puede ir antes del semestre 8.
- **Historia académica:** Ana Gómez viene del plan anterior. Se le aplican 5 homologaciones, tiene 35 de 107 créditos y P.A.P.A. 4.05, y el exacto demuestra que le faltan 6 semestres.

### 5.4 Errores encontrados por las pruebas

| Error | Cómo se encontró | Corrección |
| --- | --- | --- |
| Una construcción no permitida dentro de un bloque producía dos errores en cascada. | Prueba unitaria del modo pánico. | Se salta la declaración completa. |
| **Código original:** con `requiere A o B`, la ruta crítica tomaba siempre la primera alternativa, así que la cota inferior podía quedar *por encima* del óptimo. | Comparación con fuerza bruta: el exacto decía 5 y la fuerza bruta 4. | La ruta crítica usa la alternativa que permite empezar antes. |
| Al agregar los correquisitos, el AST del parser LL(1) no tenía los campos nuevos. | Comparación entre parsers. | Se actualizó la conversión del árbol. |
| Con un solo token para números, el parser escrito a mano rechazaba `3.5 creditos` y el LL(1) lo aceptaba. | Prueba de mutaciones. | Token DECIMAL aparte, así la regla queda en la gramática. |

---

## 6. Limitaciones y trabajo futuro

- **El planificador exacto no termina en todos los casos.** El problema es NP-difícil (empaquetamiento con precedencias). En el pénsum real, con topes 10, 14 y 17, no termina dentro del presupuesto. Con tope 17 la holgura es de solo 5 créditos en toda la carrera, y demostrar la imposibilidad exige un árbol enorme. Trabajo futuro: cotas por programación lineal o un solucionador SAT.
- **La selección de optativas es una búsqueda local:** da un óptimo local. Solo se garantiza el global cuando alcanza la cota. Tampoco se combina todavía con el planificador exacto ni con la historia académica.
- **La oferta se modela solo por paridad** y supone que el estudiante empieza en un semestre impar. No se modelan cupos, horarios ni la nivelación, ni el cupo de créditos del artículo 11 del Estatuto Estudiantil. El tope de 18 créditos sale del máximo de la malla estándar; el estatuto solo fija el mínimo de 10.
- **No hay un parser LR.** El proyecto demuestra que la gramática es LL(1) pero no construye tablas SLR o LALR. Sería una extensión natural para comparar con el Laboratorio 2.
- **La semántica es de grafos, no de tipos:** no hay expresiones ni ámbitos anidados, a diferencia del analizador semántico de COOL.
- **No se compara automáticamente un pénsum con su versión anterior.** Las equivalencias se escriben a mano.

---

## 7. Contribución de cada integrante

El historial del repositorio lo registra así:

| Integrante | Commits | Contenido |
| --- | --- | --- |
| Juan David Rivera | `ec988c2` Malla: compilador de pénsum con planificador y verificador | Versión base: lenguaje, léxico y parser de descenso recursivo, semántica, planificador heurístico con cota, verificador, generadores, interfaz y transcripción del pénsum real. |
| | `5e74103` Agrega los programas de ejemplo (.malla) | Ejemplos. |
| Santiago Bejarano Ariza | `d21b891` Pruebas con aserciones por fase; corrige errores en cascada del parser | Pruebas automáticas y corrección del modo pánico. |
| | `74af61d` Análisis LL(1) de la gramática y parser dirigido por tabla | Extensión 4.1. |
| | `cf5b9dd` Léxico generado: regex a AFN (Thompson), AFD (subconjuntos) y AFD mínimo | Extensión 4.2. |
| | `dc43622` Correquisitos, oferta por semestre y selección optimizada de optativas | Extensión 4.3. |
| | `5a11ae9` Planificador exacto por ramificación y poda; corrige la cota con requisitos alternativos | Extensión 4.4 y corrección del error de la cota. |
| | `bbda5a3` Historia académica y equivalencias; token DECIMAL para las notas | Extensión 4.5. |
| | Reporte técnico | Este documento. |

Las extensiones 4.1 a 4.3 llegaron al repositorio por el pull request #2, desde un fork de Santiago, antes de que tuviera permiso de escritura.

---

## 8. Uso de herramientas de IA

El proyecto se desarrolló con asistencia de **Claude (Anthropic)**.

- **Versión base:** según el README original, el diseño del lenguaje, el código del compilador y de la interfaz y la transcripción del pénsum se desarrollaron con asistencia de Claude. *[Juan David: describe aquí qué partes escribiste, revisaste o modificaste].*
- **Extensiones (secciones 4.1 a 4.6) y este reporte:** se desarrollaron en sesiones con Claude (modelo Claude Opus 5.5, en claude.ai). Claude:
  - Analizó el estado del proyecto frente al enunciado.
  - Propuso las extensiones.
  - Escribió el código y las pruebas.
  - Ejecutó las pruebas.
  - Redactó este reporte.

  Santiago Bejarano Ariza decidió el alcance y el orden de las extensiones, ejecutó las pruebas en su equipo, revisó los cambios y los integró al repositorio con commits propios. *[Santiago: agrega aquí qué revisaste, qué cambiaste a mano y qué decisiones tomaste tú].*

Todos los resultados numéricos de este reporte se pueden reproducir con `node test.js` y `node test.js --planes`.

---

## 9. Referencias

**Material del curso y libros**
- A. V. Aho, M. S. Lam, R. Sethi y J. D. Ullman. *Compilers: Principles, Techniques, and Tools*, 2.ª ed. Addison-Wesley, 2006. §3.7 (de expresiones regulares a autómatas: Thompson y subconjuntos), §3.9 (minimización de AFD), §4.4 (FIRST, FOLLOW, tablas LL(1) y recuperación en modo pánico).
- K. D. Cooper y L. Torczon. *Engineering a Compiler*, 2.ª ed. Morgan Kaufmann, 2011. Cap. 12 (planificación de instrucciones: *list scheduling* con prioridad por ruta crítica).
- R. Nystrom. *Crafting Interpreters*. https://craftinginterpreters.com (léxico y parser escritos a mano, recuperación de errores).
- Diapositivas y laboratorios del curso: análisis léxico (Lab 1, Flex), sintáctico (Lab 2, Bison) y semántico (Lab 3) del lenguaje COOL.

**Algoritmos**
- K. Thompson. "Regular expression search algorithm". *Communications of the ACM* 11(6), 1968.
- E. F. Moore. "Gedanken-experiments on sequential machines". *Automata Studies*, Princeton University Press, 1956 (minimización por particiones).
- R. Tarjan. "Depth-first search and linear graph algorithms". *SIAM Journal on Computing* 1(2), 1972 (componentes fuertemente conexas).
- R. L. Graham. "Bounds on multiprocessing timing anomalies". *SIAM Journal on Applied Mathematics* 17(2), 1969 (planificación por lista).
- A. H. Land y A. G. Doig. "An automatic method of solving discrete programming problems". *Econometrica* 28(3), 1960 (ramificación y poda).
- F. J. Damerau. "A technique for computer detection and correction of spelling errors". *Communications of the ACM* 7(3), 1964 (sugerencias de códigos).

**Fuentes del pénsum**
- Acuerdo 11 de 2023 del Consejo de Facultad de Ingeniería: https://legal.unal.edu.co/rlunal/home/doc.jsp?d_i=106142
- Acuerdo 003-A de 2022 del Consejo Académico: https://legal.unal.edu.co/rlunal/home/doc.jsp?d_i=103388
- Acuerdo 008 de 2008 del Consejo Superior Universitario (Estatuto Estudiantil): https://legal.unal.edu.co/rlunal/home/doc.jsp?d_i=34983
- Malla del plan de estudios estándar 2A74, Área Curricular de Ingeniería de Sistemas e Industrial.

**Herramientas**
- Claude (Anthropic), sección 8.
- Node.js para las pruebas. Mermaid para los diagramas generados.
