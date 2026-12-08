# Herramientas de la pizarra: Lovable y Taurus ("Torollo")

## Lovable (web)

El frontend (`frontend/`) usa la misma pila que genera Lovable: Vite, React, TypeScript, Tailwind CSS, alias `@/` hacia `src/`, `react-router-dom` y `lucide-react`. Para seguir diseñando las pantallas en Lovable:

1. Suba la carpeta `frontend/` a un repositorio de GitHub (puede ser la raíz de un repositorio propio).
2. En Lovable, cree un proyecto conectado a ese repositorio (sincronización con GitHub).
3. Pida cambios de interfaz; los cambios vuelven al repositorio y se compilan igual con `npm run build`.

Limitación: la vista previa de Lovable corre en la nube y no ve su `localhost`. Las pantallas se diseñan allí, pero los datos reales solo aparecen al ejecutar el frontend en local (`npm run dev`) o en Docker.

## Taurus (bzt)

En la pizarra aparece "Torollo" como herramienta de simulación de estrés. Interpretamos que se trata de **Taurus** (*tauro* = toro), herramienta libre de BlazeMeter que envuelve a k6, JMeter, Gatling y Locust. **Confirmar con el docente.**

Instalación y uso (con el sistema en marcha):

```bash
pip install bzt
bzt stress-lab/taurus/matricula-500.yml     # 500 estudiantes, 2 min, usando el mismo escenario k6
bzt stress-lab/taurus/matricula-1000.yml    # 1000 estudiantes
bzt stress-lab/taurus/consulta-jmeter.yml   # ejemplo con JMeter (Taurus lo descarga la primera vez)
```

Notas:

- Taurus necesita `k6` instalado para los dos primeros archivos.
- Taurus convierte `concurrency` y `hold-for` en `--vus` y `--duration` de k6, por lo que la carga es constante (sin las etapas de subida del Stress Lab).
- Exporte `LAB_BYPASS_KEY` con el mismo valor del `.env` para que NGINX no limite por IP a los usuarios simulados.
- El informe final de Taurus muestra percentiles y la tasa de fallos; los criterios `passfail` marcan la prueba como fallida si p95 > 2 s o fallos > 5 % durante 30 s.

## k6 directo

```bash
k6 run -e BASE_URL=http://localhost -e AUTH_URL=http://localhost -e VUS=500 -e PROFILE=load \
       -e OPERATION=enrollment -e LAB_BYPASS_KEY=... stress-lab/k6/sga.js
```
