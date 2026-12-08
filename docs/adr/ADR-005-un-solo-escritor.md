# ADR-005 · Un solo escritor por dominio durante la transición

- **Estado:** aceptada
- **Contexto:** si monolito y servicio nuevo escriben el mismo dominio a la vez, los datos divergen.
- **Decisión:** al migrar, el monolito pasa el dominio a solo lectura, espera 3 s de drenaje (sus indicadores se refrescan cada 2 s) y recién entonces se copian los datos. Los consumidores de eventos de los servicios nuevos solo escriben cuando son dueños (`service_state.owner = 'new'`).
- **Hallazgo que motivó el drenaje:** sin él, una escritura llegó al monolito 1 s después de iniciar la migración y no se copió.
- **Consecuencias:** cada migración tiene unos segundos de escrituras rechazadas (503) para ese dominio; las lecturas siguen.
