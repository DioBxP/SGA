'use strict';

const { readFileSync } = require('node:fs');
const bcrypt = require('bcryptjs');
const { DATABASES, pool } = require('..');

const roles = ['academic_admin', 'welfare_staff', 'infra_admin'];

async function main() {
  const [rawUsername, role, fullName] = process.argv.slice(2);
  const username = rawUsername?.toLowerCase();
  if (!username || !/^[a-z0-9][a-z0-9._@+-]{2,59}$/.test(username)
      || !roles.includes(role) || !fullName?.trim() || fullName.length > 120) {
    throw new Error('Uso: create-staff.js usuario academic_admin|welfare_staff|infra_admin "Nombre completo"');
  }
  if (process.stdin.isTTY) throw new Error('Envíe la contraseña por stdin desde un gestor de secretos.');
  const password = readFileSync(0, 'utf8').replace(/\r?\n$/, '');
  if (password !== password.trim() || password.length < 16 || Buffer.byteLength(password) > 72) {
    throw new Error('La contraseña debe tener al menos 16 caracteres, hasta 72 bytes, sin espacios en los extremos.');
  }
  const gateway = pool(DATABASES.gateway, 1);
  try {
    const route = await gateway.query("SELECT target FROM routes WHERE domain = 'auth'");
    if (route.rows[0]?.target !== 'new') throw new Error('El servicio de autenticación debe ser el dueño de las cuentas.');
  } finally {
    await gateway.end();
  }

  const auth = pool(DATABASES.auth, 1);
  try {
    const hash = await bcrypt.hash(password, 12);
    const created = await auth.query(
      "INSERT INTO users (username, password_hash, full_name, role, must_change_password) VALUES ($1, $2, $3, $4, true) ON CONFLICT (username) DO NOTHING",
      [username, hash, fullName.trim(), role],
    );
    if (!created.rowCount) throw new Error('Ese nombre de usuario ya existe.');
    console.log('Cuenta de personal creada.');
  } finally {
    await auth.end();
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
