"""
SGA 2.0 - Experimento de concurrencia en matrícula (PostgreSQL real, sin retrasos artificiales).

Compara dos implementaciones del mismo caso de uso "matricular estudiante en paralelo":
  - LEGACY: patrón típico de monolito -> SELECT para validar, luego INSERT (sin restricciones en BD).
  - NUEVA : unicidad + idempotencia en BD, decremento atómico de cupo, todo en una transacción.

Escenarios: A (5 dispositivos), B (último cupo), C (doble clic), D (fallo a mitad), E (500/1000 concurrentes).
"""
import asyncio, asyncpg, json, random, statistics, time, uuid, sys

DSN = "postgresql://postgres@localhost:5432/sga"
PERIODO = "2027-1"

SCHEMA = """
DROP TABLE IF EXISTS enrollments, sections, legacy_enrollments, legacy_sections CASCADE;
-- Esquema NUEVO (servicio de Matrículas, dueño exclusivo de sus datos)
CREATE TABLE sections(
  id int PRIMARY KEY, subject_code text NOT NULL,
  capacity int NOT NULL, taken int NOT NULL DEFAULT 0,
  CHECK (taken >= 0 AND taken <= capacity));
CREATE TABLE enrollments(
  id bigserial PRIMARY KEY, student_id int NOT NULL, period text NOT NULL,
  subject_code text NOT NULL, section_id int NOT NULL REFERENCES sections(id),
  idempotency_key uuid NOT NULL UNIQUE, created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (student_id, period, subject_code));
-- Esquema LEGACY (monolito: validación sólo en código)
CREATE TABLE legacy_sections(id int PRIMARY KEY, subject_code text, capacity int);
CREATE TABLE legacy_enrollments(id bigserial PRIMARY KEY, student_id int, period text,
  subject_code text, section_id int, created_at timestamptz DEFAULT now());
"""


async def reset(pool, sections):
    async with pool.acquire() as c:
        await c.execute("TRUNCATE enrollments, sections, legacy_enrollments, legacy_sections RESTART IDENTITY CASCADE")
        await c.executemany("INSERT INTO sections(id,subject_code,capacity) VALUES($1,$2,$3)", sections)
        await c.executemany("INSERT INTO legacy_sections(id,subject_code,capacity) VALUES($1,$2,$3)", sections)


# ---------------- Implementación LEGACY ----------------
async def enroll_legacy(pool, student, section, subject):
    async with pool.acquire() as c:
        async with c.transaction():  # READ COMMITTED, como la mayoría de monolitos
            cap = await c.fetchval("SELECT capacity FROM legacy_sections WHERE id=$1", section)
            used = await c.fetchval("SELECT count(*) FROM legacy_enrollments WHERE section_id=$1 AND period=$2", section, PERIODO)
            if used >= cap:
                return "SIN_CUPO"
            dup = await c.fetchval("SELECT 1 FROM legacy_enrollments WHERE student_id=$1 AND period=$2 AND subject_code=$3",
                                   student, PERIODO, subject)
            if dup:
                return "DUPLICADA"
            await c.execute("INSERT INTO legacy_enrollments(student_id,period,subject_code,section_id) VALUES($1,$2,$3,$4)",
                            student, PERIODO, subject, section)
            return "OK"


# ---------------- Implementación NUEVA ----------------
async def enroll_new(pool, student, section, subject, key=None, crash_after_seat=False):
    key = key or uuid.uuid4()
    async with pool.acquire() as c:
        async with c.transaction():
            # 1) Unicidad e idempotencia garantizadas por índices UNIQUE (no por la sesión ni por Redis)
            new_id = await c.fetchval(
                """INSERT INTO enrollments(student_id,period,subject_code,section_id,idempotency_key)
                   VALUES($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING RETURNING id""",
                student, PERIODO, subject, section, key)
            if new_id is None:
                prev = await c.fetchval("SELECT student_id FROM enrollments WHERE idempotency_key=$1", key)
                return "REPETICION_IDEMPOTENTE" if prev is not None else "DUPLICADA"
            # 2) Reserva atómica del cupo: la condición y la escritura son UNA sola sentencia
            taken = await c.fetchval(
                "UPDATE sections SET taken = taken + 1 WHERE id=$1 AND taken < capacity RETURNING taken", section)
            if taken is None:
                raise _NoSeat()
            if crash_after_seat:
                # Simula caída del proceso a mitad de la transacción
                await c.execute("SELECT pg_terminate_backend(pg_backend_pid())")
            return "OK"


class _NoSeat(Exception):
    pass


async def call_new(*a, **k):
    try:
        return await enroll_new(*a, **k)
    except _NoSeat:
        return "SIN_CUPO"           # rechazo de negocio (el ROLLBACK devuelve la fila insertada)
    except (asyncpg.exceptions.ConnectionDoesNotExistError, asyncpg.exceptions.AdminShutdownError,
            asyncpg.exceptions.InterfaceError, ConnectionError) as e:
        return "FALLO_TECNICO"
    except asyncpg.exceptions.UniqueViolationError:
        return "DUPLICADA"


async def call_legacy(*a):
    try:
        return await enroll_legacy(*a)
    except Exception:
        return "FALLO_TECNICO"


def tally(results):
    out = {}
    for r in results:
        out[r] = out.get(r, 0) + 1
    return out


async def counts(pool):
    async with pool.acquire() as c:
        return dict(
            new_enrollments=await c.fetchval("SELECT count(*) FROM enrollments"),
            new_taken=await c.fetchval("SELECT coalesce(sum(taken),0) FROM sections"),
            new_overbooked_sections=await c.fetchval("SELECT count(*) FROM sections WHERE taken > capacity"),
            new_dup_students=await c.fetchval(
                "SELECT count(*) FROM (SELECT 1 FROM enrollments GROUP BY student_id,period,subject_code HAVING count(*)>1) x"),
            legacy_enrollments=await c.fetchval("SELECT count(*) FROM legacy_enrollments"),
            legacy_overbooked_sections=await c.fetchval(
                """SELECT count(*) FROM (SELECT s.id FROM legacy_sections s JOIN legacy_enrollments e ON e.section_id=s.id
                   GROUP BY s.id, s.capacity HAVING count(*) > s.capacity) x"""),
            legacy_overbook_seats=await c.fetchval(
                """SELECT coalesce(sum(n - capacity),0) FROM (SELECT s.capacity, count(*) n FROM legacy_sections s
                   JOIN legacy_enrollments e ON e.section_id=s.id GROUP BY s.id, s.capacity HAVING count(*) > s.capacity) x"""),
            legacy_dup_students=await c.fetchval(
                "SELECT count(*) FROM (SELECT 1 FROM legacy_enrollments GROUP BY student_id,period,subject_code HAVING count(*)>1) x"),
        )


async def scenario_A(pool, trials=100):
    """Un estudiante, 5 dispositivos, misma materia, al mismo tiempo."""
    agg_new, agg_leg = [], []
    for t in range(trials):
        await reset(pool, [(1, "MAT101", 40)])
        agg_new += await asyncio.gather(*[call_new(pool, 7, 1, "MAT101") for _ in range(5)])
        c1 = await counts(pool)
        agg_leg += await asyncio.gather(*[call_legacy(pool, 7, 1, "MAT101") for _ in range(5)])
        c2 = await counts(pool)
        if t == 0:
            pass
        assert c1["new_enrollments"] == 1 and c1["new_taken"] == 1, c1
    # Para legacy contamos en cuántos intentos quedó >1 matrícula
    return {"nueva": tally(agg_new), "legacy": tally(agg_leg)}


async def scenario_A_legacy_trials(pool, trials=100):
    bad = 0
    for _ in range(trials):
        await reset(pool, [(1, "MAT101", 40)])
        await asyncio.gather(*[call_legacy(pool, 7, 1, "MAT101") for _ in range(5)])
        async with pool.acquire() as c:
            if await c.fetchval("SELECT count(*) FROM legacy_enrollments") > 1:
                bad += 1
    return bad


async def scenario_B(pool, trials=100):
    """5 estudiantes distintos compiten por el último cupo (capacidad 1)."""
    new_bad = leg_bad = 0
    new_ok = leg_ok = []
    for _ in range(trials):
        await reset(pool, [(1, "FIS201", 1)])
        r = await asyncio.gather(*[call_new(pool, s, 1, "FIS201") for s in range(1, 6)])
        r2 = await asyncio.gather(*[call_legacy(pool, s, 1, "FIS201") for s in range(1, 6)])
        c = await counts(pool)
        if c["new_enrollments"] != 1: new_bad += 1
        if c["legacy_enrollments"] > 1: leg_bad += 1
    return {"intentos": trials, "nueva_intentos_con_sobrecupo": new_bad, "legacy_intentos_con_sobrecupo": leg_bad}


async def scenario_C(pool):
    """Doble clic: la misma solicitud (misma clave de idempotencia) llega 10 veces."""
    await reset(pool, [(1, "PRG101", 40)])
    key = uuid.uuid4()
    r = await asyncio.gather(*[call_new(pool, 99, 1, "PRG101", key) for _ in range(10)])
    c = await counts(pool)
    return {"respuestas": tally(r), "matriculas_en_bd": c["new_enrollments"], "cupos_ocupados": c["new_taken"]}


async def scenario_D(pool, trials=50):
    """Fallo a mitad: el proceso muere después de reservar cupo y antes del COMMIT."""
    await reset(pool, [(1, "BD301", 30)])
    res = []
    for s in range(trials):
        res.append(await call_new(pool, 1000 + s, 1, "BD301", crash_after_seat=True))
    c = await counts(pool)
    return {"intentos_interrumpidos": trials, "respuestas": tally(res),
            "matriculas_huerfanas": c["new_enrollments"], "cupos_perdidos": c["new_taken"]}


def pct(xs, p):
    xs = sorted(xs)
    k = max(0, min(len(xs) - 1, int(round(p / 100 * len(xs) + 0.5)) - 1))
    return xs[k]


async def scenario_E(n_users, impl, pool_size, sections=20, cap=40):
    """n_users estudiantes se matriculan a la vez, eligiendo una de `sections` secciones al azar."""
    random.seed(42)
    admin = await asyncpg.create_pool(DSN, min_size=1, max_size=2)
    await reset(admin, [(i, "SUBJ", cap) for i in range(1, sections + 1)])
    plan = [(s, random.randint(1, sections)) for s in range(1, n_users + 1)]
    lat, results = [], []

    if pool_size is None:
        # Sin pool: cada usuario abre su propia conexión (lo que hace un monolito mal configurado)
        async def one(st, sec):
            t0 = time.perf_counter()
            try:
                p = await asyncpg.create_pool(DSN, min_size=1, max_size=1)
            except Exception as e:
                lat.append(time.perf_counter() - t0); return "FALLO_TECNICO"
            try:
                r = await (call_new(p, st, sec, f"SUBJ{sec}") if impl == "nueva" else call_legacy(p, st, sec, f"SUBJ{sec}"))
            finally:
                await p.close()
            lat.append(time.perf_counter() - t0); return r
    else:
        pool = await asyncpg.create_pool(DSN, min_size=pool_size, max_size=pool_size)

        async def one(st, sec):
            t0 = time.perf_counter()
            r = await (call_new(pool, st, sec, f"SUBJ{sec}") if impl == "nueva" else call_legacy(pool, st, sec, f"SUBJ{sec}"))
            lat.append(time.perf_counter() - t0); return r

    t0 = time.perf_counter()
    results = await asyncio.gather(*[one(s, sec) for s, sec in plan])
    wall = time.perf_counter() - t0
    c = await counts(admin)
    await admin.close()
    if pool_size is not None:
        await pool.close()
    ms = [x * 1000 for x in lat]
    return {
        "usuarios": n_users, "implementacion": impl, "pool": pool_size or "sin pool (1 conexión por usuario)",
        "cupos_totales": sections * cap, "respuestas": tally(results),
        "tiempo_total_s": round(wall, 2), "solicitudes_por_s": round(n_users / wall, 1),
        "lat_media_ms": round(statistics.mean(ms), 1), "p50_ms": round(pct(ms, 50), 1),
        "p95_ms": round(pct(ms, 95), 1), "p99_ms": round(pct(ms, 99), 1),
        "secciones_con_sobrecupo": c["new_overbooked_sections"] if impl == "nueva" else c["legacy_overbooked_sections"],
        "asientos_vendidos_de_mas": 0 if impl == "nueva" else c["legacy_overbook_seats"],
    }


async def main():
    sys_conn = await asyncpg.connect("postgresql://postgres@localhost:5432/postgres")
    if not await sys_conn.fetchval("SELECT 1 FROM pg_database WHERE datname='sga'"):
        await sys_conn.execute("CREATE DATABASE sga")
    await sys_conn.close()
    c = await asyncpg.connect(DSN); await c.execute(SCHEMA); await c.close()

    pool = await asyncpg.create_pool(DSN, min_size=10, max_size=10)
    out = {}
    out["A_cinco_dispositivos"] = await scenario_A(pool)
    out["A_legacy_intentos_con_matricula_duplicada"] = await scenario_A_legacy_trials(pool)
    out["B_ultimo_cupo"] = await scenario_B(pool)
    out["C_doble_clic"] = await scenario_C(pool)
    out["D_fallo_a_mitad"] = await scenario_D(pool)
    await pool.close()

    E = []
    for n in (500, 1000):
        E.append(await scenario_E(n, "legacy", 20))
        E.append(await scenario_E(n, "nueva", 20))
        E.append(await scenario_E(n, "nueva", None))
    out["E_saturacion"] = E
    print(json.dumps(out, indent=2, ensure_ascii=False, default=int))
    with open("/home/claude/exp/resultados.json", "w") as f:
        json.dump(out, f, indent=2, ensure_ascii=False, default=int)


asyncio.run(main())
