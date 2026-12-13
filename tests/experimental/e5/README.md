# Ensayos E5 del SGA 2.0

Revisión de referencia del ZIP: d4472d8ad54116d9f031d659c059ce4dd6c0e71b.

## Evidencia ya obtenida

**[resultados_E5_componentes.json](../../../docs/evidencia/experimentos-e5/resultados_E5_componentes.json)** tiene 18 corridas con datos sintéticos, con tres repeticiones por variante de Matrículas, Citas y Becas. Incluye las respuestas de cada invocación interna, el p95 de componente y las verificaciones persistidas. En el ámbito de estas pruebas, el transporte de Calificaciones fue un adaptador en memoria y PostgreSQL embebido serializó las transacciones por base. El ensayo empleó el código de negocio original. Las latencias registradas no se usan como latencias de HTTP, gateway o producción.

**pruebas-e5-componentes.mjs** es el código ejecutado para generar el JSON. Para reproducirlo, usar Node.js 24, PGlite 0.3.14 y TypeScript 5.9.3. Expandir cada tarball con su directorio interno package, respectivamente bajo <dependencias>/pglite y <dependencias>/ts.

    node tests/experimental/e5/pruebas-e5-componentes.mjs "<ruta al SGA-main extraído>" "<dependencias>" resultados_E5_componentes.json

## PoC de patrones por HTTP local

Desde la raíz del repositorio, con Node.js 22 o posterior y las dependencias de desarrollo instaladas:

    node tests/experimental/e5/patrones-poc.mjs . resultados_E5_patrones_poc.json

El arnés abre puertos temporales en 127.0.0.1, genera 13 olas y ejecuta tres pares por patrón. El [JSON publicado](../../../docs/evidencia/experimentos-e5/resultados_E5_patrones_poc.json) conserva cada observación, los resultados agregados y el veredicto del criterio, incluida una variante con costo excesivo en Citas. Para repartir el laboratorio, `SGA_E5_POC_PATTERN` acepta `E5-P01`, `E5-P02`, `E5-P03` o `E5-P04`. Ejecutar cada patrón por separado y nombrar sus archivos de forma distinta. Usar los mismos recursos y perfiles en base y variante. Los tiempos de esta PoC corresponden al arnés local. Para las latencias del sistema completo, ejecutar la siguiente sección.

## Corridas por el gateway

Desde la raíz del repositorio, con PowerShell 7 y el motor de Docker Desktop activo:

    ./tests/experimental/e5/Ejecutar_E5.ps1 -SgaRoot .

El ejecutor solicita en privado la contraseña de la semilla de datos sintéticos. Para ejecución sin interacción, proporcionar ese valor mediante la variable de entorno de proceso `SGA_E5_SEED_PASSWORD`.

El ejecutor genera un proyecto de Docker Compose con nombre y volumen independientes, sin puertos publicados. Construye las imágenes del código extraído y levanta su semilla de datos ficticios. La ejecución registra un JSON por corrida y detiene sus contenedores al terminar. Los cortes usan un volumen independiente con una semilla sin escrituras de las pruebas de carga. En Becas, la preparación de rutas ocurre antes de detener Calificaciones. El ejecutor registra la medición y vuelve a iniciar Calificaciones antes de restaurar las rutas.

| Escenario | Diseño y verificación |
| --- | --- |
| Matrículas | 500 y 1.000 usuarios, monolito y microservicios, 15 s de rampa y 45 s sostenidos. El Stress Lab exporta p95, errores, códigos e integridad. |
| Citas médicas | 20 turnos de capacidad uno por corrida. Cada turno recibe cinco solicitudes. La carga sube con grupos espaciados, alcanza un pico de cinco grupos simultáneos y continúa con grupos espaciados. Se comprueba una cita persistida por turno, los rechazos y el destino de cada solicitud. |
| Degradación del legado | Mismas consultas a Matrículas y Bienestar, ambos en rutas nuevas. Compara el monolito disponible con el contenedor legado detenido. Registra estado de control, ruta, p95 y respuestas válidas. |
| Becas | 50 estudiantes con dos envíos cada uno. El plan distribuye los envíos en rampa, pico y tramo sostenido. Se comparan Calificaciones disponible y el contenedor Calificaciones detenido en el proyecto aislado. Se comprueba estado persistido, unicidad y destino. |
| Corte y reversión | En Gimnasio y Bienestar, crea un turno sintético, comprueba el contrato en el legado, migra y verifica huellas. Confirma una reserva en la ruta nueva, revierte y comprueba que sigue visible desde el legado. |

El ejecutor alterna el orden y programa tres repeticiones por variante, 30 corridas integrales de carga y seis cortes de migración. Becas cubre postulaciones de texto y reenvíos. Matrículas, citas y degradación del legado son los tres escenarios institucionales elegidos para la defensa. La preparación de sesiones queda fuera de la carga medida.

Para dividir el trabajo entre equipos de laboratorio, usar `-Escenario Matricula`, `Citas`, `Degradacion`, `Becas` o `Migracion`. `-SoloPreparar` verifica la configuración de Compose sin arrancar servicios; en esta modalidad no se necesita la contraseña de la semilla.

Se completaron 30 corridas de carga y seis cortes con reversión en Docker Desktop local. Consultar los [resultados en Docker](../../../docs/evidencia/experimentos-e5/RESULTADOS_DOCKER.md) y el [registro por corrida](../../../docs/evidencia/experimentos-e5/resultados_E5_docker.json).
