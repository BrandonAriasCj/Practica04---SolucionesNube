require('dotenv').config()
const express = require('express')
const cors = require('cors')
const bcrypt = require('bcryptjs')
const jwt = require('jsonwebtoken')
const speakeasy = require('speakeasy')
const qrcode = require('qrcode')
const path = require('path')
const cookieParser = require('cookie-parser')
const { init, createUser, getUserByEmail, getUserById, updateTwofaSecret, getTwofaSecret, enableTwofa } = require('./db')

const app = express()
app.use(cors())
app.use(express.json())
app.use(express.urlencoded({ extended: true }))
app.use(cookieParser())
app.set('view engine', 'ejs')
app.set('views', path.join(__dirname, 'views'))
app.use(express.static(path.join(__dirname, 'public')))

const JWT_SECRET = process.env.JWT_SECRET || 'changeme'

function authMiddleware(req, res, next) {
  const auth = req.headers.authorization || ''
  const token = auth.startsWith('Bearer ') ? auth.slice(7) : null
  if (!token) return res.status(401).json({ error: 'unauthorized' })
  try {
    const payload = jwt.verify(token, JWT_SECRET)
    req.userId = payload.userId
    next()
  } catch (e) {
    return res.status(401).json({ error: 'unauthorized' })
  }
}

app.get('/', (req, res) => {
  res.json({ ok: true })
})

app.get('/login', (req, res) => {
  res.render('login', { error: null })
})

app.get('/register', (req, res) => {
  res.render('register', { error: null })
})

function getAuthCookieUser(req) {
  try {
    const token = req.cookies && req.cookies.auth
    if (!token) return null
    const payload = jwt.verify(token, JWT_SECRET)
    return payload.userId
  } catch (e) {
    return null
  }
}

app.get('/dashboard', async (req, res) => {
  const uid = getAuthCookieUser(req)
  if (!uid) return res.redirect('/login')
  const u = await getUserById(uid)
  res.render('dashboard', { user: u })
})

app.post('/register', async (req, res) => {
  const { email, password } = req.body
  if (!email || !password) return res.status(400).json({ error: 'invalid_input' })
  const hash = await bcrypt.hash(password, 10)
  try {
    const r = await createUser(email, hash)
    res.json({ id: r.id })
  } catch (e) {
    res.status(400).json({ error: 'email_exists' })
  }
})

app.post('/web/register', async (req, res) => {
  const { email, password } = req.body
  if (!email || !password) return res.render('register', { error: 'Datos inválidos' })
  const hash = await bcrypt.hash(password, 10)
  try {
    await createUser(email, hash)
    return res.redirect('/login')
  } catch (e) {
    return res.render('register', { error: 'Email ya registrado' })
  }
})

app.post('/login', async (req, res) => {
  const { email, password } = req.body
  if (!email || !password) return res.status(400).json({ error: 'invalid_input' })
  const u = await getUserByEmail(email)
  if (!u) return res.status(401).json({ error: 'invalid_credentials' })
  const ok = await bcrypt.compare(password, u.password_hash)
  if (!ok) return res.status(401).json({ error: 'invalid_credentials' })
  if (u.twofa_enabled) {
    const temp = jwt.sign({ userId: u.id, step: '2fa' }, JWT_SECRET, { expiresIn: '5m' })
    return res.json({ requires2fa: true, temp_token: temp })
  }
  const token = jwt.sign({ userId: u.id }, JWT_SECRET, { expiresIn: '1h' })
  res.json({ token })
})

app.post('/web/login', async (req, res) => {
  const { email, password } = req.body
  if (!email || !password) return res.render('login', { error: 'Datos inválidos' })
  const u = await getUserByEmail(email)
  if (!u) return res.render('login', { error: 'Credenciales inválidas' })
  const ok = await bcrypt.compare(password, u.password_hash)
  if (!ok) return res.render('login', { error: 'Credenciales inválidas' })
  if (u.twofa_enabled) {
    const temp = jwt.sign({ userId: u.id, step: '2fa' }, JWT_SECRET, { expiresIn: '5m' })
    return res.render('verify2fa', { tempToken: temp, error: null })
  }
  const token = jwt.sign({ userId: u.id }, JWT_SECRET, { expiresIn: '1h' })
  res.cookie('auth', token, { httpOnly: true })
  return res.redirect('/dashboard')
})

app.post('/2fa/enable', authMiddleware, async (req, res) => {
  const u = await getUserById(req.userId)
  if (!u) return res.status(404).json({ error: 'not_found' })
  const email = u.email
  const secret = speakeasy.generateSecret({ name: `App2FA (${email})` })
  await updateTwofaSecret(req.userId, secret.base32)
  const otpUrl = secret.otpauth_url
  const qr = await qrcode.toDataURL(otpUrl)
  res.json({ otpAuthUrl: otpUrl, qr })
})

app.post('/web/2fa/enable', async (req, res) => {
  const uid = getAuthCookieUser(req)
  if (!uid) return res.redirect('/login')
  const u = await getUserById(uid)
  if (!u) return res.redirect('/login')
  const secret = speakeasy.generateSecret({ name: `App2FA (${u.email})` })
  await updateTwofaSecret(uid, secret.base32)
  const otpUrl = secret.otpauth_url
  const qr = await qrcode.toDataURL(otpUrl)
  return res.render('enable2fa', { qr, otpAuthUrl: otpUrl, error: null })
})

app.post('/2fa/verify', async (req, res) => {
  const { code, temp_token } = req.body
  if (!code) return res.status(400).json({ error: 'invalid_input' })
  let userId = null
  let enableMode = false
  if (temp_token) {
    try {
      const payload = jwt.verify(temp_token, JWT_SECRET)
      if (payload.step !== '2fa') return res.status(401).json({ error: 'unauthorized' })
      userId = payload.userId
    } catch (e) {
      return res.status(401).json({ error: 'unauthorized' })
    }
  } else {
    const auth = req.headers.authorization || ''
    const token = auth.startsWith('Bearer ') ? auth.slice(7) : null
    if (!token) return res.status(401).json({ error: 'unauthorized' })
    try {
      const payload = jwt.verify(token, JWT_SECRET)
      userId = payload.userId
      enableMode = true
    } catch (e) {
      return res.status(401).json({ error: 'unauthorized' })
    }
  }
  const secret = await getTwofaSecret(userId)
  const user = await getUserById(userId)
  if (!user) return res.status(404).json({ error: 'not_found' })
  if (!secret) return res.status(400).json({ error: 'not_ready' })
  const ok = speakeasy.totp.verify({ secret, encoding: 'base32', token: code, window: 1 })
  if (!ok) return res.status(401).json({ error: 'invalid_code' })
  if (enableMode) {
    await enableTwofa(userId)
    return res.json({ enabled: true })
  }
  const token = jwt.sign({ userId }, JWT_SECRET, { expiresIn: '1h' })
  res.json({ token })
})

app.post('/web/2fa/verify', async (req, res) => {
  const { code, temp_token } = req.body
  if (!code) return res.render('verify2fa', { tempToken: temp_token || '', error: 'Código inválido' })
  let userId = null
  let enableMode = false
  if (temp_token) {
    try {
      const payload = jwt.verify(temp_token, JWT_SECRET)
      if (payload.step !== '2fa') return res.render('verify2fa', { tempToken: temp_token, error: 'No autorizado' })
      userId = payload.userId
    } catch (e) {
      return res.render('verify2fa', { tempToken: temp_token, error: 'Token inválido' })
    }
  } else {
    const uid = getAuthCookieUser(req)
    if (!uid) return res.redirect('/login')
    userId = uid
    enableMode = true
  }
  const secret = await getTwofaSecret(userId)
  const user = await getUserById(userId)
  if (!user || !secret) return res.redirect('/dashboard')
  const ok = speakeasy.totp.verify({ secret, encoding: 'base32', token: code, window: 1 })
  if (!ok) return res.render('verify2fa', { tempToken: temp_token || '', error: 'Código inválido' })
  if (enableMode) {
    await enableTwofa(userId)
    return res.redirect('/dashboard')
  }
  const token = jwt.sign({ userId }, JWT_SECRET, { expiresIn: '1h' })
  res.cookie('auth', token, { httpOnly: true })
  return res.redirect('/dashboard')
})

app.get('/me', authMiddleware, async (req, res) => {
  const u = await getUserById(req.userId)
  if (!u) return res.status(404).json({ error: 'not_found' })
  res.json({ id: u.id, email: u.email, twofa_enabled: u.twofa_enabled })
})

const port = parseInt(process.env.PORT || '3000', 10)

init().finally(() => {
  app.listen(port, () => {})
})
