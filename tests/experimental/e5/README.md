# Ensayos E5 del SGA 2.0

Revisión de referencia del ZIP: d4472d8ad54116d9f031d659c059ce4dd6c0e71b.

## Evidencia ya obtenida

**[resultados_E5_componentes.json](../../../docs/evidencia/experimentos-e5/resultados_E5_componentes.json)** tiene 18 corridas con datos sintéticos, con tres repeticiones por variante de Matrículas, Citas y Becas. Incluye las respuestas de cada invocación interna, el p95 de componente y las verificaciones persistidas. En el ámbito de estas pruebas, el transporte de Calificaciones fue un adaptador en memoria y PostgreSQL embebido serializó las transacciones por base. El ensayo empleó el código de negocio original. Las latencias registradas no se usan como latencias de HTTP, gateway o producción.

**pruebas-e5-componentes.mjs** es el código ejecutado para generar el JSON. Para reproducirlo, usar Node.js 24, PGlite 0.3.14 y TypeScript 5.9.3. Expandir cada tarball con su directorio interno package, respectivamente bajo <dependencias>/pglite y <dependencias>/ts.

    node tests/experimental/e5/pruebas-e5-componentes.mjs "<ruta al SGA-main extraído>" "<dependencias>" resultados_E5_componentes.json

## Corridas por el gateway

Desde la raíz del repositorio, con PowerShell 7 y el motor de Docker Desktop activo:

    ./tests/experimental/e5/Ejecutar_E5.ps1 -SgaRoot .

El ejecutor solicita en privado la contraseña de la semilla de datos sintéticos. Para ejecución sin interacción, proporcionar ese valor mediante la variable de entorno de proceso `SGA_E5_SEED_PASSWORD`.

El ejecutor genera un proyecto de Docker Compose con nombre y volumen independientes, sin puertos publicados. Construye las imágenes del código extraído y levanta su semilla de datos ficticios. La ejecución registra un JSON por corrida y detiene sus contenedores al terminar.

| Escenario | Diseño y verificación |
| --- | --- |
| Matrículas | 500 y 1.000 usuarios, monolito y microservicios, 15 s de rampa y 45 s sostenidos. El Stress Lab exporta p95, errores, códigos e integridad. |
| Citas médicas | 20 turnos de capacidad uno por corrida. Cada turno recibe cinco solicitudes. La carga sube con grupos espaciados, alcanza un pico de cinco grupos simultáneos y continúa con grupos espaciados. Se comprueba una cita persistida por turno, los rechazos y el destino de cada solicitud. |
| Becas | 50 estudiantes con dos envíos cada uno. El plan distribuye los envíos en rampa, pico y tramo sostenido. Se comparan Calificaciones disponible y el contenedor Calificaciones detenido en el proyecto aislado. Se comprueba estado persistido, unicidad y destino. |

El ejecutor alterna el orden de cada comparación y programa tres repeticiones de cada variante, 24 corridas en total. El escenario de Becas cubre la postulación con texto sintético y un reenvío. No incluye carga de documentos. La fase de preparación de sesiones se excluye de la carga medida.

Estado del ejecutor HTTP al 11 de diciembre de 2026: sintaxis y configuración de Compose validadas. El motor de Docker Desktop no inició en la sesión de trabajo y las corridas HTTP nuevas siguen pendientes.
