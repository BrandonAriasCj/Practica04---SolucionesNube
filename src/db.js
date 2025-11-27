const { Pool } = require('pg')

let pool
let useMemory = false
const mem = new Map()
let idCounter = 1

try {
  pool = new Pool({
    host: process.env.DB_HOST || 'localhost',
    user: process.env.DB_USER || 'postgres',
    password: process.env.DB_PASSWORD || 'postgres',
    database: process.env.DB_NAME || 'appdb',
    port: parseInt(process.env.DB_PORT || '5432', 10)
  })
} catch (e) {
  useMemory = true
}

async function init() {
  if (useMemory) return
  try {
    await pool.query(
      `CREATE TABLE IF NOT EXISTS users (
        id SERIAL PRIMARY KEY,
        email TEXT UNIQUE NOT NULL,
        password_hash TEXT NOT NULL,
        twofa_enabled BOOLEAN NOT NULL DEFAULT false,
        twofa_secret TEXT
      )`
    )
  } catch (e) {
    useMemory = true
  }
}

async function createUser(email, password_hash) {
  if (useMemory) {
    for (const u of mem.values()) {
      if (u.email === email) throw new Error('email_exists')
    }
    const id = idCounter++
    mem.set(id, { id, email, password_hash, twofa_enabled: false, twofa_secret: null })
    return { id }
  }
  const r = await pool.query('INSERT INTO users(email, password_hash) VALUES($1, $2) RETURNING id', [email, password_hash])
  return r.rows[0]
}

async function getUserByEmail(email) {
  if (useMemory) {
    for (const u of mem.values()) {
      if (u.email === email) return u
    }
    return null
  }
  const r = await pool.query('SELECT id, email, password_hash, twofa_enabled, twofa_secret FROM users WHERE email=$1', [email])
  return r.rowCount ? r.rows[0] : null
}

async function getUserById(id) {
  if (useMemory) {
    return mem.get(id) || null
  }
  const r = await pool.query('SELECT id, email, password_hash, twofa_enabled, twofa_secret FROM users WHERE id=$1', [id])
  return r.rowCount ? r.rows[0] : null
}

async function updateTwofaSecret(id, secret) {
  if (useMemory) {
    const u = mem.get(id)
    if (!u) return
    u.twofa_secret = secret
    mem.set(id, u)
    return
  }
  await pool.query('UPDATE users SET twofa_secret=$1 WHERE id=$2', [secret, id])
}

async function getTwofaSecret(id) {
  if (useMemory) {
    const u = mem.get(id)
    return u ? u.twofa_secret : null
  }
  const r = await pool.query('SELECT twofa_secret FROM users WHERE id=$1', [id])
  return r.rowCount ? r.rows[0].twofa_secret : null
}

async function enableTwofa(id) {
  if (useMemory) {
    const u = mem.get(id)
    if (!u) return
    u.twofa_enabled = true
    mem.set(id, u)
    return
  }
  await pool.query('UPDATE users SET twofa_enabled=true WHERE id=$1', [id])
}

module.exports = { pool, init, createUser, getUserByEmail, getUserById, updateTwofaSecret, getTwofaSecret, enableTwofa }
