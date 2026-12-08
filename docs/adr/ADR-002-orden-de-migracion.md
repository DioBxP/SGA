# ADR-002 · Orden por matriz ponderada: Gimnasio primero, Matrículas al final

- **Estado:** aceptada (provisional hasta validar con datos reales en la fase 0)
- **Contexto:** el docente pidió empezar por los servicios menos críticos y no por donde está la mayor carga.
- **Decisión:** se puntúa cada dominio de 1 a 5 en diez criterios ponderados (ver `docs/matriz-priorizacion.md`). Orden resultante: Gimnasio, Bienestar, Becas (fase 2); Notificaciones, Estudiantes, Académico (fase 3); Calificaciones, Promoción, Autenticación (fase 4); Matrículas (fase 5). Las dependencias se hacen cumplir en el gateway (`DEPENDENCIAS_PENDIENTES`).
- **Consecuencias:** las primeras entregas tienen bajo riesgo y construyen la infraestructura; la mejora en matrícula llega al final, cuando ya se probó con 500 y 1000 usuarios.
