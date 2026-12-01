'use strict';
require('dotenv').config();
const path = require('path');
const fs = require('fs');
const express = require('express');
const mysql = require('mysql2/promise');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const cookieParser = require('cookie-parser');
const helmet = require('helmet');
const compression = require('compression');
const rateLimit = require('express-rate-limit');
const multer = require('multer');
const PDFDocument = require('pdfkit');

const PORT = process.env.PORT || 3000;
const JWT_SECRET = process.env.JWT_SECRET || 'dev-secret-change-me';
if (!process.env.JWT_SECRET && process.env.NODE_ENV === 'production') {
  console.warn('WARN: JWT_SECRET not set in production.');
}

/* ---------- DB CONFIG ---------- */
function parseDbConfig() {
  let host = process.env.DB_HOST || '127.0.0.1';
  let port = parseInt(process.env.DB_PORT || '3306', 10);
  let user = process.env.DB_USER || 'root';
  let password = process.env.DB_PASSWORD || '';
  let database = process.env.DB_NAME || 'freelanceflow';
  let sslOn = String(process.env.DB_SSL || '').toLowerCase() === 'true';
  if (process.env.DATABASE_URL) {
    const u = new URL(process.env.DATABASE_URL);
    host = u.hostname;
    port = parseInt(u.port || '3306', 10);
    user = decodeURIComponent(u.username);
    password = decodeURIComponent(u.password);
    database = u.pathname.replace(/^\//, '') || 'defaultdb';
    const sslParam = u.searchParams.get('ssl-mode') || u.searchParams.get('ssl');
    if (sslParam && /required|true/i.test(sslParam)) sslOn = true;
  }
  return { host, port, user, password, database, sslOn };
}
const dbCfg = parseDbConfig();

function sslOption() {
  if (!dbCfg.sslOn) return undefined;
  if (process.env.DB_SSL_CA) {
    const ca = process.env.DB_SSL_CA.replace(/\\n/g, '\n');
    return { ca };
  }
  return { rejectUnauthorized: false };
}

let pool = null;
async function initDb() {
  if (!dbCfg.sslOn && (dbCfg.host === '127.0.0.1' || dbCfg.host === 'localhost')) {
    try {
      const boot = await mysql.createConnection({
        host: dbCfg.host, port: dbCfg.port, user: dbCfg.user, password: dbCfg.password
      });
      await boot.query(`CREATE DATABASE IF NOT EXISTS \`${dbCfg.database}\` CHARACTER SET utf8mb4`);
      await boot.end();
    } catch (e) { console.warn('DB boot skipped:', e.message); }
  }
  const cfg = {
    host: dbCfg.host, port: dbCfg.port, user: dbCfg.user, password: dbCfg.password,
    database: dbCfg.database, connectionLimit: 5, connectTimeout: 10000, charset: 'utf8mb4',
    waitForConnections: true
  };
  if (dbCfg.sslOn) cfg.ssl = sslOption();
  pool = mysql.createPool(cfg);
  const schema = fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8');
  const stmts = schema.split(/;\s*\n/).map(s => s.trim()).filter(Boolean);
  const conn = await pool.getConnection();
  try {
    for (const s of stmts) { try { await conn.query(s); } catch (e) { if (!/already exists/i.test(e.message)) console.error('SCHEMA:', e.message); } }
  } finally { conn.release(); }
  await seedIfEmpty();
}

async function seedIfEmpty() {
  const [r] = await pool.query('SELECT COUNT(*) AS c FROM users');
  if (r[0].c > 0) return;
  console.log('Seeding demo data...');
  const pwHash = await bcrypt.hash('Demo1234!', 11);

  const clients = [
    ['priya@demo.flow', 'Priya Sharma'],
    ['michael@demo.flow', 'Michael Chen'],
    ['rohan@demo.flow', 'Rohan Mehta']
  ];
  const freelancers = [
    ['shuvam@demo.flow', 'Shuvam Chatterjee'],
    ['soumyadeep@demo.flow', 'Soumyadeep Das'],
    ['aisha@demo.flow', 'Aisha Khan'],
    ['diego@demo.flow', 'Diego Alvarez'],
    ['nina@demo.flow', 'Nina Patel']
  ];
  const cIds = {}, fIds = {};
  for (const [email, name] of clients) {
    const [ins] = await pool.query('INSERT INTO users (email,password_hash,name,role) VALUES (?,?,?,?)', [email, pwHash, name, 'client']);
    cIds[name] = ins.insertId;
    await pool.query('INSERT INTO profiles (user_id) VALUES (?)', [ins.insertId]);
  }
  for (const [email, name] of freelancers) {
    const [ins] = await pool.query('INSERT INTO users (email,password_hash,name,role) VALUES (?,?,?,?)', [email, pwHash, name, 'freelancer']);
    fIds[name] = ins.insertId;
    const headline = name === 'Shuvam Chatterjee' ? 'Full-stack engineer · React & Node'
      : name === 'Soumyadeep Das' ? 'Product designer · UI/UX & branding'
      : 'Freelance specialist';
    const skills = name === 'Shuvam Chatterjee' ? 'React, Node.js, Express, MySQL, TypeScript'
      : name === 'Soumyadeep Das' ? 'Figma, Branding, UI/UX, Prototyping'
      : 'Writing, Research, Design';
    const rate = name === 'Shuvam Chatterjee' ? 65 : name === 'Soumyadeep Das' ? 55 : 40;
    await pool.query('INSERT INTO profiles (user_id,headline,skills,hourly_rate,bio) VALUES (?,?,?,?,?)',
      [ins.insertId, headline, skills, rate, `${name.split(' ')[0]} is an experienced freelancer with a strong portfolio across ${skills.split(',')[0]}.`]);
  }

  // Sample resume PDFs for the two featured freelancers
  for (const name of ['Shuvam Chatterjee', 'Soumyadeep Das']) {
    const pdf = await new Promise((resolve) => {
      const doc = new PDFDocument({ margin: 50 });
      const chunks = [];
      doc.on('data', c => chunks.push(c));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.fontSize(22).text(name);
      doc.moveDown();
      doc.fontSize(12).text(`Headline: ${name === 'Shuvam Chatterjee' ? 'Full-stack engineer' : 'Product designer'}`);
      doc.text('Experience: 5+ years of freelance work');
      doc.text('This is a sample resume generated for the FreelanceFlow demo.');
      doc.end();
    });
    const [ins] = await pool.query(
      'INSERT INTO files (owner_id,purpose,mime,size,data) VALUES (?,?,?,?,?)',
      [fIds[name], 'resume', 'application/pdf', pdf.length, pdf]
    );
    await pool.query('UPDATE profiles SET resume_file_id=? WHERE user_id=?', [ins.insertId, fIds[name]]);
  }

  const demoClient = cIds['Priya Sharma'];
  const demoFree = fIds['Shuvam Chatterjee'];
  const soumya = fIds['Soumyadeep Das'];
  const projects = [
    { t:'E-commerce Website Redesign', c:cIds['Priya Sharma'], d:'Redesign a 40-page storefront.', cat:'Web Development', b:3500, d2:'2025-11-20', st:'Open' },
    { t:'Mobile Banking App UI', c:cIds['Michael Chen'], d:'Design 12 screens for an iOS banking app.', cat:'Mobile App', b:2800, d2:'2025-12-10', st:'Open' },
    { t:'SEO Content Strategy', c:cIds['Rohan Mehta'], d:'Build a 6-month content roadmap.', cat:'Digital Marketing', b:1200, d2:'2025-11-30', st:'Open' },
    { t:'Brand Identity Package', c:cIds['Priya Sharma'], d:'Logo, palette, and brand guide.', cat:'UI/UX Design', b:2400, d2:'2025-12-01', st:'In Progress', f:demoFree },
    { t:'SaaS Landing Page Copy', c:cIds['Michael Chen'], d:'Write 800 words of hero + feature copy.', cat:'Content Writing', b:600, d2:'2025-11-15', st:'Open' },
    { t:'Data Migration Script', c:cIds['Rohan Mehta'], d:'Migrate legacy CSV data to new schema.', cat:'Data Entry', b:400, d2:'2025-11-25', st:'Open' },
    { t:'Marketing Analytics Dashboard', c:cIds['Michael Chen'], d:'Internal dashboard for campaigns.', cat:'Web Development', b:3200, d2:'2025-12-20', st:'In Progress', f:soumya },
    { t:'Logo Animation Set', c:cIds['Rohan Mehta'], d:'5 animated logo variants for launch.', cat:'UI/UX Design', b:900, d2:'2025-10-01', st:'Completed', f:demoFree },
    { t:'React Native Fitness App', c:cIds['Priya Sharma'], d:'MVVM app with workout tracking.', cat:'Mobile App', b:4200, d2:'2026-01-15', st:'In Progress', f:demoFree },
    { t:'LinkedIn Content Calendar', c:cIds['Rohan Mehta'], d:'30 days of post drafts.', cat:'Digital Marketing', b:500, d2:'2025-11-28', st:'Open' }
  ];
  const pIds = [];
  for (const p of projects) {
    const [ins] = await pool.query(
      'INSERT INTO projects (client_id,title,description,category,budget,deadline,status,assigned_freelancer_id) VALUES (?,?,?,?,?,?,?,?)',
      [p.c, p.t, p.d, p.cat, p.b, p.d2, p.st, p.f || null]
    );
    pIds.push(ins.insertId);
  }

  // Proposals for open projects
  const props = [
    [pIds[0], demoFree, 'I can redesign this storefront with React and modern UX.', 3400, 21, 'Pending'],
    [pIds[0], soumya, 'Full design system + build.', 3600, 28, 'Pending'],
    [pIds[1], soumya, 'I have shipped 6 fintech UIs.', 2600, 18, 'Pending'],
    [pIds[2], fIds['Aisha Khan'], 'Content roadmap + SEO audit included.', 1100, 14, 'Pending'],
    [pIds[3], demoFree, 'Ready to start Monday.', 2350, 20, 'Accepted'],
    [pIds[3], fIds['Diego Alvarez'], 'I can deliver fast.', 2450, 18, 'Rejected'],
    [pIds[6], soumya, 'I built 3 similar dashboards.', 3100, 25, 'Accepted'],
    [pIds[8], demoFree, 'React Native + Expo full stack.', 4000, 40, 'Accepted'],
    [pIds[8], fIds['Nina Patel'], 'Figma specs ready.', 4300, 35, 'Rejected']
  ];
  for (const [pid, fid, cl, price, days, st] of props) {
    await pool.query(
      'INSERT INTO proposals (project_id,freelancer_id,cover_letter,price,days,status) VALUES (?,?,?,?,?,?)',
      [pid, fid, cl, price, days, st]
    );
  }

  // Fully-signed contract for Brand Identity (pIds[3])
  const [contractIns] = await pool.query(
    'INSERT INTO contracts (project_id,client_signed_at,freelancer_signed_at,client_signature,freelancer_signature) VALUES (?,NOW(),NOW(),?,?)',
    [pIds[3], 'Priya Sharma', 'Shuvam Chatterjee']
  );
  const brandMs = [
    { p:1, t:'Discovery & Moodboard', a:600, d:'2025-11-10', st:'Approved' },
    { p:2, t:'Logo Concepts', a:1000, d:'2025-11-20', st:'Submitted' },
    { p:3, t:'Full Brand Guide', a:800, d:'2025-12-01', st:'Pending' }
  ];
  for (const m of brandMs) {
    const [ins] = await pool.query(
      'INSERT INTO milestones (project_id,position,title,description,amount,deadline,status,reviewed_at) VALUES (?,?,?,?,?,?,?,?)',
      [pIds[3], m.p, m.t, `Milestone ${m.p} for Brand Identity`, m.a, m.d, m.st,
        m.st === 'Approved' ? new Date() : null]
    );
    await pool.query('INSERT INTO payments (milestone_id,amount,status,released_at) VALUES (?,?,?,?)',
      [ins.insertId, m.a, m.st === 'Approved' ? 'Released' : 'Unpaid', m.st === 'Approved' ? new Date() : null]);
    if (m.st === 'Submitted') {
      const fid = await storeDemoPdf(demoFree, m.t + ' - deliverable', ['Uploaded by Shuvam Chatterjee', 'Project: Brand Identity Package', 'Three initial logo directions (sample file).']);
      await pool.query(
        'INSERT INTO deliverables (milestone_id,submitted_by,file_id,link,notes) VALUES (?,?,?,?,?)',
        [ins.insertId, demoFree, fid, 'https://example.com/logo-drafts', 'Three initial logo directions attached (PDF + link).']
      );
    }
  }

  // Fully-signed contract for React Native Fitness (pIds[8])
  await pool.query(
    'INSERT INTO contracts (project_id,client_signed_at,freelancer_signed_at,client_signature,freelancer_signature) VALUES (?,NOW(),NOW(),?,?)',
    [pIds[8], 'Priya Sharma', 'Shuvam Chatterjee']
  );
  const fitnessMs = [
    { p:1, t:'Auth & onboarding', a:1200, d:'2025-12-01', st:'Approved' },
    { p:2, t:'Workout tracking core', a:1500, d:'2025-12-20', st:'Submitted' },
    { p:3, t:'Progress charts & polish', a:1500, d:'2026-01-15', st:'Pending' }
  ];
  for (const m of fitnessMs) {
    const [ins] = await pool.query(
      'INSERT INTO milestones (project_id,position,title,description,amount,deadline,status,reviewed_at) VALUES (?,?,?,?,?,?,?,?)',
      [pIds[8], m.p, m.t, `Milestone ${m.p} for Fitness App`, m.a, m.d, m.st,
        m.st === 'Approved' ? new Date() : null]
    );
    await pool.query('INSERT INTO payments (milestone_id,amount,status,released_at) VALUES (?,?,?,?)',
      [ins.insertId, m.a, m.st === 'Approved' ? 'Released' : 'Unpaid', m.st === 'Approved' ? new Date() : null]);
    if (m.st === 'Submitted') {
      const fid = await storeDemoPdf(demoFree, m.t + ' - deliverable', ['Uploaded by Shuvam Chatterjee', 'Project: React Native Fitness App', 'Workout tracking core (sample file).']);
      await pool.query('INSERT INTO deliverables (milestone_id,submitted_by,file_id,notes) VALUES (?,?,?,?)',
        [ins.insertId, demoFree, fid, 'Workout tracking module ready for review.']);
    }
  }

  // Completed project: Logo Animation Set (pIds[7])
  await pool.query('UPDATE projects SET completed_at=NOW() WHERE id=?', [pIds[7]]);
  await pool.query(
    'INSERT INTO contracts (project_id,client_signed_at,freelancer_signed_at,client_signature,freelancer_signature) VALUES (?,NOW(),NOW(),?,?)',
    [pIds[7], 'Rohan Mehta', 'Shuvam Chatterjee']
  );
  const animMs = [
    { p:1, t:'Static storyboards', a:200, d:'2025-09-20', st:'Approved' },
    { p:2, t:'5 animated variants', a:500, d:'2025-09-30', st:'Approved' },
    { p:3, t:'Final delivery + docs', a:200, d:'2025-10-01', st:'Approved' }
  ];
  for (const m of animMs) {
    const [ins] = await pool.query(
      'INSERT INTO milestones (project_id,position,title,description,amount,deadline,status,reviewed_at) VALUES (?,?,?,?,?,?,?,NOW())',
      [pIds[7], m.p, m.t, `Milestone ${m.p} for Logo Animation`, m.a, m.d, m.st]
    );
    await pool.query('INSERT INTO payments (milestone_id,amount,status,released_at) VALUES (?,?,?,NOW())',
      [ins.insertId, m.a, 'Released']);
  }

  // Notifications
  const notifs = [
    [demoClient, 'deliverable_submitted', 'Shuvam Chatterjee submitted Logo Concepts for review.', '#/project/' + pIds[3]],
    [demoClient, 'deliverable_submitted', 'Shuvam Chatterjee submitted Workout tracking core for review.', '#/project/' + pIds[8]],
    [demoFree, 'milestone_approved', 'Discovery & Moodboard was approved. Simulated payment released.', '#/project/' + pIds[3]],
    [demoFree, 'contract_signed', 'Priya Sharma and you fully signed the Fitness App contract.', '#/project/' + pIds[8]]
  ];
  for (const [uid, t, msg, link] of notifs) {
    await pool.query('INSERT INTO notifications (user_id,type,message,link) VALUES (?,?,?,?)', [uid, t, msg, link]);
  }

  console.log('Seed complete. Demo logins: priya@demo.flow (client) / shuvam@demo.flow (freelancer), password Demo1234!');
}

/* ---------- DEMO PDF HELPERS ---------- */
function makePdf(title, lines) {
  return new Promise((resolve) => {
    const doc = new PDFDocument({ margin: 50 });
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.fontSize(20).text(title);
    doc.moveDown();
    doc.fontSize(12);
    lines.forEach((l) => doc.text(l));
    doc.end();
  });
}
async function storeDemoPdf(ownerId, title, lines) {
  const buf = await makePdf(title, lines);
  const [ins] = await pool.query('INSERT INTO files (owner_id,purpose,mime,size,data) VALUES (?,?,?,?,?)',
    [ownerId, 'deliverable', 'application/pdf', buf.length, buf]);
  return ins.insertId;
}

/* ---------- HELPERS ---------- */
function jsonError(res, status, message) {
  return res.status(status).json({ error: message });
}
function verifyOrigin(req, res, next) {
  const origin = req.headers.origin;
  const host = req.headers['x-forwarded-host'] || req.headers.host;
  if (!origin) {
    const sfs = req.headers['sec-fetch-site'];
    if (sfs === 'same-origin' || sfs === 'none' || !sfs) return next();
    return jsonError(res, 403, 'Origin required');
  }
  try {
    const u = new URL(origin);
    if (u.host === host) return next();
  } catch (e) { /* fall through */ }
  return jsonError(res, 403, 'Origin mismatch');
}
function requireJson(req, res, next) {
  if (['GET', 'HEAD', 'OPTIONS', 'DELETE'].includes(req.method)) return next();
  if (req.is('multipart/form-data')) return next();
  const hasBody = parseInt(req.headers['content-length'] || '0', 10) > 0 || !!req.headers['transfer-encoding'];
  if (!hasBody) return next(); // bodyless POSTs (logout, accept, reject, read-all)
  if (!req.is('application/json')) return jsonError(res, 415, 'application/json required');
  next();
}
const authLimiter = rateLimit({ windowMs: 60_000, max: 20, standardHeaders: true });
const apiLimiter = rateLimit({ windowMs: 60_000, max: 240, standardHeaders: true });

function authOptional(req, res, next) {
  const token = req.cookies.ff_token;
  if (!token) { req.user = null; return next(); }
  jwt.verify(token, JWT_SECRET, (err, payload) => {
    if (err) { req.user = null; return next(); }
    req.user = payload;
    next();
  });
}
function authRequired(req, res, next) {
  authOptional(req, res, () => {
    if (!req.user) return jsonError(res, 401, 'Authentication required');
    next();
  });
}
async function currentUser(req) {
  if (!req.user) return null;
  const [rows] = await pool.query('SELECT id,email,name,role,token_version FROM users WHERE id=? LIMIT 1', [req.user.uid]);
  if (!rows.length) return null;
  if (rows[0].token_version !== req.user.tv) return null;
  return rows[0];
}

function detectMagic(buf) {
  if (buf.length < 12) return null;
  if (buf[0] === 0xFF && buf[1] === 0xD8 && buf[2] === 0xFF) return 'image/jpeg';
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4E && buf[3] === 0x47) return 'image/png';
  if (buf[0] === 0x52 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x46 && buf[8] === 0x57 && buf[9] === 0x45 && buf[10] === 0x42 && buf[11] === 0x50) return 'image/webp';
  if (buf.slice(0, 5).toString('latin1') === '%PDF-') return 'application/pdf';
  if (buf[0] === 0x50 && buf[1] === 0x4B && buf[2] === 0x03 && buf[3] === 0x04) return 'application/zip';
  return null;
}
function purposeAllows(purpose, mime) {
  if (purpose === 'avatar') return mime.startsWith('image/');
  if (purpose === 'resume') return mime === 'application/pdf';
  if (purpose === 'deliverable') return mime.startsWith('image/') || mime === 'application/pdf' || mime === 'application/zip';
  if (purpose === 'contract') return mime === 'application/pdf';
  return false;
}

async function pushNotification(userId, type, message, link) {
  try { await pool.query('INSERT INTO notifications (user_id,type,message,link) VALUES (?,?,?,?)', [userId, type, message, link || null]); }
  catch (e) { console.warn('notif failed', e.message); }
}

/* ---------- EXPRESS APP ---------- */
const app = express();
// Express 4 does not catch rejected promises from async handlers: forward them to the error middleware.
['get', 'post', 'put', 'patch', 'delete'].forEach((m) => {
  const orig = app[m].bind(app);
  app[m] = (...args) => {
    if (m === 'get' && args.length === 1) return orig(...args); // app.get('setting')
    return orig(...args.map((a) => (typeof a === 'function' && a.length < 4)
      ? (req, res, next) => {
          try { const r = a(req, res, next); if (r && typeof r.catch === 'function') r.catch(next); }
          catch (e) { next(e); }
        }
      : a));
  };
});
app.set('trust proxy', 1);
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'"],
      styleSrc: ["'self'", "fonts.googleapis.com", "'unsafe-inline'"],
      fontSrc: ["'self'", "fonts.gstatic.com"],
      imgSrc: ["'self'", "data:", "blob:"],
      connectSrc: ["'self'"],
      objectSrc: ["'none'"]
    }
  }
}));
app.use(compression());
app.use(express.json({ limit: '1mb' }));
app.use(cookieParser());
app.use(apiLimiter);
app.use(requireJson);
app.use('/api', verifyOrigin);
app.use(express.static(path.join(__dirname, 'public'), {
  etag: true, maxAge: '7d',
  setHeaders: (res, p) => { if (p.endsWith('.html')) res.setHeader('Cache-Control', 'no-cache'); }
}));

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 3 * 1024 * 1024 } });

/* ---------- HEALTH ---------- */
app.get('/api/health', async (req, res) => {
  try {
    await pool.query('SELECT 1 AS ok');
    const [rows] = await pool.query("SELECT COUNT(*) AS c FROM information_schema.tables WHERE table_schema=? AND table_name='users'", [dbCfg.database]);
    res.json({ status: 'ok', db: 'up', tables: rows[0].c > 0, ts: Date.now() });
  } catch (e) {
    res.status(503).json({ status: 'down', db: 'error', message: 'Database unavailable' });
  }
});

/* ---------- BOOTSTRAP ---------- */
app.get('/api/bootstrap', authOptional, async (req, res) => {
  const u = await currentUser(req);
  if (!u) return res.json({ user: null });
  const [unread] = await pool.query('SELECT COUNT(*) AS c FROM notifications WHERE user_id=? AND read_at IS NULL', [u.id]);
  let data = {};
  if (u.role === 'client') {
    const [active] = await pool.query("SELECT COUNT(*) AS c FROM projects WHERE client_id=? AND status='In Progress'", [u.id]);
    const [awaiting] = await pool.query(
      "SELECT COUNT(*) AS c FROM milestones m JOIN projects p ON p.id=m.project_id WHERE p.client_id=? AND m.status='Submitted'", [u.id]);
    const [spent] = await pool.query(
      "SELECT COALESCE(SUM(pay.amount),0) AS s FROM payments pay JOIN milestones m ON m.id=pay.milestone_id JOIN projects p ON p.id=m.project_id WHERE p.client_id=? AND pay.status='Released'", [u.id]);
    data = { activeProjects: active[0].c, awaiting: awaiting[0].c, spent: Number(spent[0].s) };
  } else {
    const [active] = await pool.query("SELECT COUNT(*) AS c FROM projects WHERE assigned_freelancer_id=? AND status='In Progress'", [u.id]);
    const [proposals] = await pool.query('SELECT COUNT(*) AS c FROM proposals WHERE freelancer_id=?', [u.id]);
    const [earned] = await pool.query(
      "SELECT COALESCE(SUM(pay.amount),0) AS s FROM payments pay JOIN milestones m ON m.id=pay.milestone_id JOIN projects p ON p.id=m.project_id WHERE p.assigned_freelancer_id=? AND pay.status='Released'", [u.id]);
    data = { activeProjects: active[0].c, proposals: proposals[0].c, earned: Number(earned[0].s) };
  }
  res.json({ user: { id: u.id, name: u.name, email: u.email, role: u.role }, unread: unread[0].c, data });
});

/* ---------- AUTH ---------- */
function validatePasswordServer(pw, email, name) {
  if (!pw || pw.length < 10) return 'Password must be at least 10 characters';
  if (!/[A-Z]/.test(pw)) return 'Password needs an uppercase letter';
  if (!/[a-z]/.test(pw)) return 'Password needs a lowercase letter';
  if (!/[0-9]/.test(pw)) return 'Password needs a number';
  if (!/[^A-Za-z0-9]/.test(pw)) return 'Password needs a special character';
  if (email && pw.toLowerCase().includes(email.toLowerCase())) return 'Password must not contain email';
  if (name && pw.toLowerCase().includes(name.toLowerCase().split(' ')[0])) return 'Password must not contain name';
  if (['password123', '12345678', 'qwerty123', 'letmein123'].includes(pw.toLowerCase())) return 'Password is too common';
  if (Buffer.byteLength(pw, 'utf8') > 72) return 'Password must be 72 bytes or fewer';
  return null;
}

app.post('/api/auth/register', authLimiter, async (req, res) => {
  const { name, email, password, role } = req.body || {};
  if (!name || !email || !password || !role) return jsonError(res, 400, 'Missing fields');
  if (!['client', 'freelancer'].includes(role)) return jsonError(res, 400, 'Invalid role');
  const em = String(email).trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(em)) return jsonError(res, 400, 'Invalid email');
  const pwErr = validatePasswordServer(password, em, name);
  if (pwErr) return jsonError(res, 400, pwErr);
  try {
    const hash = await bcrypt.hash(password, 11);
    const [ins] = await pool.query('INSERT INTO users (email,password_hash,name,role) VALUES (?,?,?,?)', [em, hash, String(name).trim().slice(0, 120), role]);
    await pool.query('INSERT INTO profiles (user_id) VALUES (?)', [ins.insertId]);
    const token = jwt.sign({ uid: ins.insertId, tv: 0 }, JWT_SECRET, { expiresIn: '7d' });
    res.cookie('ff_token', token, { httpOnly: true, sameSite: 'lax', secure: req.secure, maxAge: 7 * 24 * 3600 * 1000 });
    res.json({ ok: true, user: { id: ins.insertId, name, role } });
  } catch (e) {
    if (e.code === 'ER_DUP_ENTRY') return jsonError(res, 409, 'Email already registered');
    throw e;
  }
});

app.post('/api/auth/login', authLimiter, async (req, res) => {
  const { email, password, keep } = req.body || {};
  const em = String(email || '').trim().toLowerCase();
  const ip = (req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
  if (!em || !password) return jsonError(res, 400, 'Missing email or password');
  try {
    const [att] = await pool.query('SELECT * FROM login_attempts WHERE email=? AND ip=?', [em, ip]);
    if (att.length && att[0].locked_until && new Date(att[0].locked_until) > new Date()) {
      const mins = Math.ceil((new Date(att[0].locked_until) - Date.now()) / 60000);
      return res.status(429).json({ error: `Too many attempts. Try again in ${mins} min.` });
    }
    const [rows] = await pool.query('SELECT id,email,name,password_hash,role,token_version FROM users WHERE email=? LIMIT 1', [em]);
    const user = rows[0];
    const ok = user ? await bcrypt.compare(password, user.password_hash) : await bcrypt.compare(password, '$2a$11$abcdefghijklmnopqrstuv');
    if (!user || !ok) {
      if (att.length) {
        const next = att[0].count + 1;
        const locked = next >= 5 ? new Date(Date.now() + 10 * 60 * 1000) : null;
        await pool.query('UPDATE login_attempts SET count=?, locked_until=? WHERE id=?', [next, locked, att[0].id]);
      } else {
        await pool.query('INSERT INTO login_attempts (email,ip,count) VALUES (?,?,1)', [em, ip]);
      }
      return jsonError(res, 401, 'Invalid email or password');
    }
    await pool.query('DELETE FROM login_attempts WHERE email=? AND ip=?', [em, ip]);
    const token = jwt.sign({ uid: user.id, tv: user.token_version }, JWT_SECRET, { expiresIn: '7d' });
    const opts = { httpOnly: true, sameSite: 'lax', secure: req.secure };
    if (keep) opts.maxAge = 7 * 24 * 3600 * 1000;
    res.cookie('ff_token', token, opts);
    res.json({ ok: true, user: { id: user.id, name: user.name, role: user.role } });
  } catch (e) { throw e; }
});

app.post('/api/auth/logout', (req, res) => {
  res.clearCookie('ff_token', { httpOnly: true, sameSite: 'lax', secure: req.secure });
  res.json({ ok: true });
});

app.post('/api/auth/change-password', authRequired, async (req, res) => {
  const u = await currentUser(req);
  if (!u) return jsonError(res, 401, 'Authentication required');
  const { current, next } = req.body || {};
  if (!current || !next) return jsonError(res, 400, 'Missing fields');
  const [rows] = await pool.query('SELECT password_hash FROM users WHERE id=?', [u.id]);
  const ok = await bcrypt.compare(current, rows[0].password_hash);
  if (!ok) return jsonError(res, 400, 'Current password is incorrect');
  const err = validatePasswordServer(next, u.email, u.name);
  if (err) return jsonError(res, 400, err);
  const hash = await bcrypt.hash(next, 11);
  await pool.query('UPDATE users SET password_hash=?, token_version=token_version+1 WHERE id=?', [hash, u.id]);
  res.clearCookie('ff_token');
  res.json({ ok: true });
});

/* ---------- PROJECTS ---------- */
app.get('/api/projects', async (req, res) => {
  const { q, category, minBudget, maxBudget, sort, page } = req.query;
  const params = [];
  let where = "WHERE p.status='Open'";
  if (q) { where += ' AND (p.title LIKE ? OR p.description LIKE ?)'; params.push(`%${q}%`, `%${q}%`); }
  if (category) { where += ' AND p.category=?'; params.push(category); }
  if (minBudget) { where += ' AND p.budget >= ?'; params.push(Number(minBudget)); }
  if (maxBudget) { where += ' AND p.budget <= ?'; params.push(Number(maxBudget)); }
  const order = sort === 'budget-desc' ? 'p.budget DESC' : sort === 'budget-asc' ? 'p.budget ASC'
    : sort === 'deadline' ? 'p.deadline ASC' : 'p.created_at DESC';
  const pg = Math.max(1, parseInt(page || '1', 10));
  const offset = (pg - 1) * 12;
  const [rows] = await pool.query(
    `SELECT p.id,p.title,p.category,p.budget,p.deadline,p.created_at,p.description,
            u.name AS client_name,
            (SELECT COUNT(*) FROM proposals WHERE project_id=p.id) AS proposal_count
       FROM projects p JOIN users u ON u.id=p.client_id
       ${where} ORDER BY ${order} LIMIT 12 OFFSET ?`, [...params, offset]);
  res.set('Cache-Control', 'private, max-age=15');
  res.json({ projects: rows, page: pg });
});

app.get('/api/projects/:id', authOptional, async (req, res) => {
  const id = parseInt(req.params.id, 10);
  const [rows] = await pool.query(
    `SELECT p.*, c.name AS client_name, f.name AS freelancer_name
       FROM projects p JOIN users c ON c.id=p.client_id LEFT JOIN users f ON f.id=p.assigned_freelancer_id
       WHERE p.id=?`, [id]);
  if (!rows.length) return jsonError(res, 404, 'Project not found');
  const project = rows[0];
  const u = await currentUser(req);
  const payload = { project };
  if (u && u.id === project.client_id) {
    const [props] = await pool.query(
      `SELECT pr.*, u.name AS freelancer_name, prf.headline, prf.skills, prf.resume_file_id
         FROM proposals pr JOIN users u ON u.id=pr.freelancer_id
         LEFT JOIN profiles prf ON prf.user_id=pr.freelancer_id
         WHERE pr.project_id=? ORDER BY pr.created_at DESC`, [id]);
    payload.proposals = props;
    payload.myRole = 'client';
  } else if (u && u.role === 'freelancer') {
    const [mine] = await pool.query('SELECT * FROM proposals WHERE project_id=? AND freelancer_id=?', [id, u.id]);
    payload.myProposal = mine[0] || null;
    payload.myRole = 'freelancer';
  }
  const [ms] = await pool.query('SELECT * FROM milestones WHERE project_id=? ORDER BY position', [id]);
  payload.milestones = ms;
  if (u && (u.id === project.client_id || u.id === project.assigned_freelancer_id)) {
    const [dl] = await pool.query(
      `SELECT d.id,d.milestone_id,d.file_id,d.link,d.notes,d.created_at,f.mime,f.size,us.name AS by_name
         FROM deliverables d JOIN milestones m ON m.id=d.milestone_id JOIN users us ON us.id=d.submitted_by
         LEFT JOIN files f ON f.id=d.file_id WHERE m.project_id=? ORDER BY d.created_at DESC`, [id]);
    payload.deliverables = dl;
  }
  const [contract] = await pool.query('SELECT * FROM contracts WHERE project_id=?', [id]);
  payload.contract = contract[0] || null;
  res.json(payload);
});

app.post('/api/projects', authRequired, async (req, res) => {
  const u = await currentUser(req);
  if (!u || u.role !== 'client') return jsonError(res, 403, 'Clients only');
  const { title, description, category, skills, budget, deadline } = req.body || {};
  if (!title || !description || !category || !budget || !deadline) return jsonError(res, 400, 'Missing fields');
  if (Number(budget) <= 0) return jsonError(res, 400, 'Budget must be positive');
  if (new Date(deadline) < new Date()) return jsonError(res, 400, 'Deadline must be in the future');
  const [ins] = await pool.query(
    'INSERT INTO projects (client_id,title,description,category,skills,budget,deadline) VALUES (?,?,?,?,?,?,?)',
    [u.id, String(title).slice(0,200), String(description), String(category), String(skills||''), Number(budget), deadline]);
  res.json({ ok: true, id: ins.insertId });
});

app.get('/api/projects/:id/proposals', authRequired, async (req, res) => {
  const u = await currentUser(req);
  const id = parseInt(req.params.id, 10);
  const [own] = await pool.query('SELECT client_id FROM projects WHERE id=?', [id]);
  if (!own.length) return jsonError(res, 404, 'Not found');
  if (own[0].client_id !== u.id) return jsonError(res, 403, 'Forbidden');
  const [props] = await pool.query(
    `SELECT pr.*, u.name AS freelancer_name, prf.headline, prf.skills
       FROM proposals pr JOIN users u ON u.id=pr.freelancer_id
       LEFT JOIN profiles prf ON prf.user_id=pr.freelancer_id
       WHERE pr.project_id=? ORDER BY pr.created_at DESC`, [id]);
  res.json({ proposals: props });
});

app.post('/api/projects/:id/proposals', authRequired, async (req, res) => {
  const u = await currentUser(req);
  if (u.role !== 'freelancer') return jsonError(res, 403, 'Freelancers only');
  const id = parseInt(req.params.id, 10);
  const [proj] = await pool.query('SELECT status FROM projects WHERE id=?', [id]);
  if (!proj.length) return jsonError(res, 404, 'Not found');
  if (proj[0].status !== 'Open') return jsonError(res, 400, 'Project is not open');
  const { cover_letter, price, days, attach_resume } = req.body || {};
  if (!cover_letter || !price || !days) return jsonError(res, 400, 'Missing fields');
  try {
    let resumeFileId = null;
    if (attach_resume) {
      const [prf] = await pool.query('SELECT resume_file_id FROM profiles WHERE user_id=?', [u.id]);
      resumeFileId = prf[0] ? prf[0].resume_file_id : null;
    }
    const [ins] = await pool.query(
      'INSERT INTO proposals (project_id,freelancer_id,cover_letter,price,days,attach_resume_file_id) VALUES (?,?,?,?,?,?)',
      [id, u.id, String(cover_letter), Number(price), Number(days), resumeFileId]);
    const [owner] = await pool.query('SELECT client_id,title FROM projects WHERE id=?', [id]);
    await pushNotification(owner[0].client_id, 'proposal_received', `${u.name} submitted a proposal for "${owner[0].title}".`, '#/project/' + id);
    res.json({ ok: true, id: ins.insertId });
  } catch (e) {
    if (e.code === 'ER_DUP_ENTRY') return jsonError(res, 409, 'You already submitted a proposal');
    throw e;
  }
});

app.post('/api/proposals/:id/accept', authRequired, async (req, res) => {
  const u = await currentUser(req);
  if (u.role !== 'client') return jsonError(res, 403, 'Clients only');
  const pid = parseInt(req.params.id, 10);
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [pr] = await conn.query(
      'SELECT pr.*, p.client_id, p.title FROM proposals pr JOIN projects p ON p.id=pr.project_id WHERE pr.id=? FOR UPDATE', [pid]);
    if (!pr.length) { await conn.rollback(); return jsonError(res, 404, 'Not found'); }
    if (pr[0].client_id !== u.id) { await conn.rollback(); return jsonError(res, 403, 'Forbidden'); }
    if (pr[0].status !== 'Pending') { await conn.rollback(); return jsonError(res, 400, 'Proposal no longer pending'); }
    await conn.query("UPDATE proposals SET status='Accepted' WHERE id=?", [pid]);
    await conn.query("UPDATE proposals SET status='Rejected' WHERE project_id=? AND id<>?", [pr[0].project_id, pid]);
    await conn.query("UPDATE projects SET status='In Progress', assigned_freelancer_id=? WHERE id=?", [pr[0].freelancer_id, pr[0].project_id]);
    await conn.query('INSERT INTO contracts (project_id) VALUES (?)', [pr[0].project_id]);
    await conn.commit();
    await pushNotification(pr[0].freelancer_id, 'proposal_accepted', `Your proposal for "${pr[0].title}" was accepted.`, '#/project/' + pr[0].project_id);
    res.json({ ok: true });
  } catch (e) {
    await conn.rollback();
    throw e;
  } finally { conn.release(); }
});

app.post('/api/proposals/:id/reject', authRequired, async (req, res) => {
  const u = await currentUser(req);
  const pid = parseInt(req.params.id, 10);
  const [pr] = await pool.query(
    'SELECT pr.*, p.client_id, p.title FROM proposals pr JOIN projects p ON p.id=pr.project_id WHERE pr.id=?', [pid]);
  if (!pr.length) return jsonError(res, 404, 'Not found');
  if (pr[0].client_id !== u.id) return jsonError(res, 403, 'Forbidden');
  if (pr[0].status !== 'Pending') return jsonError(res, 400, 'Proposal not pending');
  await pool.query("UPDATE proposals SET status='Rejected' WHERE id=?", [pid]);
  await pushNotification(pr[0].freelancer_id, 'proposal_rejected', `Your proposal for "${pr[0].title}" was rejected.`, '#/project/' + pr[0].project_id);
  res.json({ ok: true });
});

app.post('/api/proposals/:id/withdraw', authRequired, async (req, res) => {
  const u = await currentUser(req);
  const pid = parseInt(req.params.id, 10);
  const [pr] = await pool.query('SELECT * FROM proposals WHERE id=?', [pid]);
  if (!pr.length) return jsonError(res, 404, 'Not found');
  if (pr[0].freelancer_id !== u.id) return jsonError(res, 403, 'Forbidden');
  if (pr[0].status !== 'Pending') return jsonError(res, 400, 'Only pending proposals can be withdrawn');
  await pool.query("UPDATE proposals SET status='Withdrawn' WHERE id=?", [pid]);
  res.json({ ok: true });
});

/* ---------- MILESTONES ---------- */
app.get('/api/projects/:id/milestones', authRequired, async (req, res) => {
  const u = await currentUser(req);
  const id = parseInt(req.params.id, 10);
  const [p] = await pool.query('SELECT client_id, assigned_freelancer_id FROM projects WHERE id=?', [id]);
  if (!p.length) return jsonError(res, 404, 'Not found');
  if (p[0].client_id !== u.id && p[0].assigned_freelancer_id !== u.id) return jsonError(res, 403, 'Forbidden');
  const [ms] = await pool.query(
    `SELECT m.*, pay.status AS pay_status, pay.released_at
       FROM milestones m LEFT JOIN payments pay ON pay.milestone_id=m.id
       WHERE m.project_id=? ORDER BY m.position`, [id]);
  res.json({ milestones: ms });
});

app.post('/api/projects/:id/milestones', authRequired, async (req, res) => {
  const u = await currentUser(req);
  const id = parseInt(req.params.id, 10);
  const [p] = await pool.query('SELECT client_id, budget FROM projects WHERE id=?', [id]);
  if (!p.length) return jsonError(res, 404, 'Not found');
  if (p[0].client_id !== u.id) return jsonError(res, 403, 'Forbidden');
  const [c] = await pool.query('SELECT client_signed_at, freelancer_signed_at FROM contracts WHERE project_id=?', [id]);
  if (c.length && c[0].freelancer_signed_at) return jsonError(res, 400, 'Contract signed — milestones locked');
  const { title, description, amount, deadline } = req.body || {};
  if (!title || !amount || !deadline) return jsonError(res, 400, 'Missing fields');
  const [sum] = await pool.query('SELECT COALESCE(SUM(amount),0) AS s, COUNT(*) AS c FROM milestones WHERE project_id=?', [id]);
  if (Number(sum[0].s) + Number(amount) > Number(p[0].budget)) return jsonError(res, 400, 'Total exceeds project budget');
  const [ins] = await pool.query(
    'INSERT INTO milestones (project_id,position,title,description,amount,deadline) VALUES (?,?,?,?,?,?)',
    [id, sum[0].c + 1, String(title), String(description || ''), Number(amount), deadline]);
  await pool.query('INSERT INTO payments (milestone_id,amount) VALUES (?,?)', [ins.insertId, Number(amount)]);
  res.json({ ok: true, id: ins.insertId });
});

app.patch('/api/milestones/:id', authRequired, async (req, res) => {
  const u = await currentUser(req);
  const id = parseInt(req.params.id, 10);
  const [m] = await pool.query(
    'SELECT m.*, p.client_id, p.budget FROM milestones m JOIN projects p ON p.id=m.project_id WHERE m.id=?', [id]);
  if (!m.length) return jsonError(res, 404, 'Not found');
  if (m[0].client_id !== u.id) return jsonError(res, 403, 'Forbidden');
  const [c] = await pool.query('SELECT freelancer_signed_at FROM contracts WHERE project_id=?', [m[0].project_id]);
  if (c.length && c[0].freelancer_signed_at) return jsonError(res, 400, 'Contract signed — locked');
  const { title, description, amount, deadline } = req.body || {};
  const newAmt = amount !== undefined ? Number(amount) : Number(m[0].amount);
  const [sum] = await pool.query('SELECT COALESCE(SUM(amount),0) AS s FROM milestones WHERE project_id=? AND id<>?', [m[0].project_id, id]);
  if (Number(sum[0].s) + newAmt > Number(m[0].budget)) return jsonError(res, 400, 'Total exceeds budget');
  await pool.query(
    'UPDATE milestones SET title=?,description=?,amount=?,deadline=? WHERE id=?',
    [title || m[0].title, description !== undefined ? description : m[0].description, newAmt, deadline || m[0].deadline, id]);
  await pool.query('UPDATE payments SET amount=? WHERE milestone_id=?', [newAmt, id]);
  res.json({ ok: true });
});

app.delete('/api/milestones/:id', authRequired, async (req, res) => {
  const u = await currentUser(req);
  const id = parseInt(req.params.id, 10);
  const [m] = await pool.query(
    'SELECT m.*, p.client_id FROM milestones m JOIN projects p ON p.id=m.project_id WHERE m.id=?', [id]);
  if (!m.length) return jsonError(res, 404, 'Not found');
  if (m[0].client_id !== u.id) return jsonError(res, 403, 'Forbidden');
  const [c] = await pool.query('SELECT freelancer_signed_at FROM contracts WHERE project_id=?', [m[0].project_id]);
  if (c.length && c[0].freelancer_signed_at) return jsonError(res, 400, 'Contract signed — locked');
  await pool.query('DELETE FROM milestones WHERE id=?', [id]);
  const [remain] = await pool.query('SELECT id FROM milestones WHERE project_id=? ORDER BY position', [m[0].project_id]);
  for (let i = 0; i < remain.length; i++) await pool.query('UPDATE milestones SET position=? WHERE id=?', [i + 1, remain[i].id]);
  res.json({ ok: true });
});

/* ---------- CONTRACT ---------- */
app.get('/api/projects/:id/contract', authRequired, async (req, res) => {
  const u = await currentUser(req);
  const id = parseInt(req.params.id, 10);
  const [p] = await pool.query('SELECT * FROM projects WHERE id=?', [id]);
  if (!p.length) return jsonError(res, 404, 'Not found');
  if (p[0].client_id !== u.id && p[0].assigned_freelancer_id !== u.id) return jsonError(res, 403, 'Forbidden');
  const [c] = await pool.query('SELECT * FROM contracts WHERE project_id=?', [id]);
  const [ms] = await pool.query('SELECT * FROM milestones WHERE project_id=? ORDER BY position', [id]);
  res.json({ contract: c[0] || null, milestones: ms, project: p[0] });
});

app.post('/api/projects/:id/contract/sign', authRequired, async (req, res) => {
  const u = await currentUser(req);
  const id = parseInt(req.params.id, 10);
  const [p] = await pool.query('SELECT * FROM projects WHERE id=?', [id]);
  if (!p.length) return jsonError(res, 404, 'Not found');
  if (p[0].client_id !== u.id && p[0].assigned_freelancer_id !== u.id) return jsonError(res, 403, 'Forbidden');
  const sig = String((req.body || {}).signature || '').trim();
  if (sig.toLowerCase() !== u.name.trim().toLowerCase()) return jsonError(res, 400, 'Signature must match your account name');
  const [ms] = await pool.query('SELECT COUNT(*) AS c FROM milestones WHERE project_id=?', [id]);
  if (ms[0].c === 0) return jsonError(res, 400, 'Add at least one milestone before signing');
  const [c] = await pool.query('SELECT * FROM contracts WHERE project_id=?', [id]);
  if (!c.length) return jsonError(res, 400, 'Contract not ready');
  const role = p[0].client_id === u.id ? 'client' : 'freelancer';
  const col = role === 'client' ? 'client_signed_at' : 'freelancer_signed_at';
  const colSig = role === 'client' ? 'client_signature' : 'freelancer_signature';
  await pool.query(`UPDATE contracts SET ${col}=NOW(), ${colSig}=? WHERE project_id=?`, [sig, id]);
  const [updated] = await pool.query('SELECT * FROM contracts WHERE project_id=?', [id]);
  const other = p[0].client_id === u.id ? p[0].assigned_freelancer_id : p[0].client_id;
  if (updated[0].client_signed_at && updated[0].freelancer_signed_at) {
    await pushNotification(other, 'contract_signed', `Contract for "${p[0].title}" fully signed.`, '#/project/' + id);
    await pushNotification(u.id, 'contract_signed', `Contract for "${p[0].title}" fully signed.`, '#/project/' + id);
  } else {
    await pushNotification(other, 'contract_ready', `Contract for "${p[0].title}" ready for your signature.`, '#/project/' + id);
  }
  res.json({ ok: true });
});

app.get('/api/projects/:id/contract/pdf', authRequired, async (req, res) => {
  const u = await currentUser(req);
  const id = parseInt(req.params.id, 10);
  const [p] = await pool.query(
    `SELECT p.*, c.name AS client_name, f.name AS freelancer_name
       FROM projects p JOIN users c ON c.id=p.client_id LEFT JOIN users f ON f.id=p.assigned_freelancer_id
       WHERE p.id=?`, [id]);
  if (!p.length) return jsonError(res, 404, 'Not found');
  if (p[0].client_id !== u.id && p[0].assigned_freelancer_id !== u.id) return jsonError(res, 403, 'Forbidden');
  const [c] = await pool.query('SELECT * FROM contracts WHERE project_id=?', [id]);
  if (!c.length || !c[0].client_signed_at || !c[0].freelancer_signed_at) return jsonError(res, 400, 'Contract not fully signed');
  const [ms] = await pool.query('SELECT * FROM milestones WHERE project_id=? ORDER BY position', [id]);
  const total = ms.reduce((s, m) => s + Number(m.amount), 0);
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="contract-${id}.pdf"`);
  const doc = new PDFDocument({ margin: 50 });
  doc.pipe(res);
  doc.fontSize(22).text('FreelanceFlow Contract', { align: 'center' });
  doc.moveDown();
  doc.fontSize(11).text(`Contract ID: FF-${id}`);
  doc.text(`Date: ${new Date().toISOString().slice(0, 10)}`);
  doc.text(`Client: ${p[0].client_name}`);
  doc.text(`Freelancer: ${p[0].freelancer_name}`);
  doc.moveDown();
  doc.fontSize(14).text('Project', { underline: true });
  doc.fontSize(11).text(p[0].title);
  doc.text(p[0].description);
  doc.text(`Total amount: $${total.toFixed(2)}`);
  doc.moveDown();
  doc.fontSize(14).text('Milestones', { underline: true });
  ms.forEach(m => {
    doc.fontSize(10).text(`#${m.position} ${m.title} — $${Number(m.amount).toFixed(2)} — Due ${new Date(m.deadline).toISOString().slice(0, 10)}`);
  });
  doc.moveDown();
  doc.fontSize(14).text('Signatures', { underline: true });
  doc.fontSize(11).text(`Client: ${c[0].client_signature} — signed ${c[0].client_signed_at}`);
  doc.text(`Freelancer: ${c[0].freelancer_signature} — signed ${c[0].freelancer_signed_at}`);
  doc.moveDown(2);
  doc.fontSize(9).fillColor('#888').text('Payments in FreelanceFlow are simulated. No real money is handled.', { align: 'center' });
  doc.end();
});

/* ---------- DELIVERABLES ---------- */
app.post('/api/milestones/:id/deliverables', authRequired, async (req, res) => {
  const u = await currentUser(req);
  if (u.role !== 'freelancer') return jsonError(res, 403, 'Freelancers only');
  const id = parseInt(req.params.id, 10);
  const [m] = await pool.query(
    `SELECT m.*, p.assigned_freelancer_id, p.client_id, p.title, p.id AS project_id,
            (SELECT COUNT(*) FROM contracts c WHERE c.project_id=p.id AND c.freelancer_signed_at IS NOT NULL AND c.client_signed_at IS NOT NULL) AS signed
       FROM milestones m JOIN projects p ON p.id=m.project_id WHERE m.id=?`, [id]);
  if (!m.length) return jsonError(res, 404, 'Not found');
  if (m[0].assigned_freelancer_id !== u.id) return jsonError(res, 403, 'Not assigned to you');
  if (!m[0].signed) return jsonError(res, 400, 'Contract must be fully signed');
  const [prevOpen] = await pool.query("SELECT COUNT(*) AS c FROM milestones WHERE project_id=? AND position<? AND status<>'Approved'", [m[0].project_id, m[0].position]);
  if (prevOpen[0].c > 0) return jsonError(res, 400, 'Locked: the previous milestone must be approved first');
  const { file_id, link, notes } = req.body || {};
  if (!file_id && !link) return jsonError(res, 400, 'Provide a file or a link');
  if (file_id) {
    const [f] = await pool.query('SELECT id,owner_id FROM files WHERE id=?', [file_id]);
    if (!f.length || f[0].owner_id !== u.id) return jsonError(res, 400, 'Invalid file');
  }
  await pool.query('INSERT INTO deliverables (milestone_id,submitted_by,file_id,link,notes) VALUES (?,?,?,?,?)',
    [id, u.id, file_id || null, link || null, notes || null]);
  await pool.query("UPDATE milestones SET status='Submitted', reviewed_at=NULL, reject_reason=NULL WHERE id=?", [id]);
  await pushNotification(m[0].client_id, 'deliverable_submitted', `${u.name} submitted "${m[0].title}" for review.`, '#/project/' + m[0].project_id);
  res.json({ ok: true });
});

app.get('/api/milestones/:id/deliverables', authRequired, async (req, res) => {
  const u = await currentUser(req);
  const id = parseInt(req.params.id, 10);
  const [m] = await pool.query(
    'SELECT m.*, p.client_id, p.assigned_freelancer_id FROM milestones m JOIN projects p ON p.id=m.project_id WHERE m.id=?', [id]);
  if (!m.length) return jsonError(res, 404, 'Not found');
  if (m[0].client_id !== u.id && m[0].assigned_freelancer_id !== u.id) return jsonError(res, 403, 'Forbidden');
  const [del] = await pool.query(
    'SELECT d.*, f.mime, f.size FROM deliverables d LEFT JOIN files f ON f.id=d.file_id WHERE d.milestone_id=? ORDER BY d.created_at DESC', [id]);
  res.json({ deliverables: del, milestone: m[0] });
});

app.post('/api/milestones/:id/review', authRequired, async (req, res) => {
  const u = await currentUser(req);
  if (u.role !== 'client') return jsonError(res, 403, 'Clients only');
  const id = parseInt(req.params.id, 10);
  const { action, reason } = req.body || {};
  if (!['approve', 'reject'].includes(action)) return jsonError(res, 400, 'Invalid action');
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [m] = await conn.query(
      'SELECT m.*, p.client_id, p.assigned_freelancer_id, p.id AS project_id, p.title FROM milestones m JOIN projects p ON p.id=m.project_id WHERE m.id=? FOR UPDATE', [id]);
    if (!m.length) { await conn.rollback(); return jsonError(res, 404, 'Not found'); }
    if (m[0].client_id !== u.id) { await conn.rollback(); return jsonError(res, 403, 'Forbidden'); }
    if (m[0].status !== 'Submitted') { await conn.rollback(); return jsonError(res, 400, 'Milestone not in Submitted state'); }
    if (action === 'approve') {
      await conn.query("UPDATE milestones SET status='Approved', reviewed_at=NOW(), reject_reason=NULL WHERE id=?", [id]);
      await conn.query("UPDATE payments SET status='Released', released_at=NOW() WHERE milestone_id=?", [id]);
      const [pend] = await conn.query("SELECT COUNT(*) AS c FROM milestones WHERE project_id=? AND status<>'Approved'", [m[0].project_id]);
      if (pend[0].c === 0) await conn.query("UPDATE projects SET status='Completed', completed_at=NOW() WHERE id=?", [m[0].project_id]);
      await conn.commit();
      await pushNotification(m[0].assigned_freelancer_id, 'milestone_approved', `Milestone "${m[0].title}" approved. Simulated payment released.`, '#/project/' + m[0].project_id);
    } else {
      if (!reason) { await conn.rollback(); return jsonError(res, 400, 'Rejection reason required'); }
      await conn.query("UPDATE milestones SET status='Rejected', reviewed_at=NOW(), reject_reason=? WHERE id=?", [reason, id]);
      await conn.commit();
      await pushNotification(m[0].assigned_freelancer_id, 'milestone_rejected', `Milestone "${m[0].title}" rejected: ${reason}`, '#/project/' + m[0].project_id);
    }
    res.json({ ok: true });
  } catch (e) { await conn.rollback(); throw e; } finally { conn.release(); }
});

/* ---------- HISTORY ---------- */
app.get('/api/history', authRequired, async (req, res) => {
  const u = await currentUser(req);
  const filter = req.query.project ? parseInt(req.query.project, 10) : null;
  let where;
  if (u.role === 'client') where = 'p.client_id=?'; else where = 'p.assigned_freelancer_id=?';
  if (filter) where += ' AND p.id=' + pool.escape(filter);
  const [rows] = await pool.query(
    `SELECT m.id,m.title,m.status,m.amount,m.reviewed_at,m.deadline,pay.status AS pay_status,pay.released_at,
            p.id AS project_id, p.title AS project_title
       FROM milestones m JOIN projects p ON p.id=m.project_id
       LEFT JOIN payments pay ON pay.milestone_id=m.id
       WHERE ${where} AND p.status='Completed' OR (${where} AND m.status='Approved')
       ORDER BY m.reviewed_at DESC LIMIT 100`, [u.id, u.id]);
  const [projects] = await pool.query(
    u.role === 'client'
      ? "SELECT id,title FROM projects WHERE client_id=? ORDER BY created_at DESC"
      : "SELECT id,title FROM projects WHERE assigned_freelancer_id=? ORDER BY created_at DESC", [u.id]);
  const total = rows.reduce((s, r) => s + (r.pay_status === 'Released' ? Number(r.amount) : 0), 0);
  res.json({ history: rows, projects, total });
});

/* ---------- NOTIFICATIONS ---------- */
app.get('/api/notifications', authRequired, async (req, res) => {
  const u = await currentUser(req);
  const [rows] = await pool.query('SELECT * FROM notifications WHERE user_id=? ORDER BY created_at DESC LIMIT 50', [u.id]);
  const [unread] = await pool.query('SELECT COUNT(*) AS c FROM notifications WHERE user_id=? AND read_at IS NULL', [u.id]);
  res.json({ notifications: rows, unread: unread[0].c });
});
app.post('/api/notifications/:id/read', authRequired, async (req, res) => {
  const u = await currentUser(req);
  await pool.query('UPDATE notifications SET read_at=NOW() WHERE id=? AND user_id=?', [parseInt(req.params.id, 10), u.id]);
  res.json({ ok: true });
});
app.post('/api/notifications/read-all', authRequired, async (req, res) => {
  const u = await currentUser(req);
  await pool.query('UPDATE notifications SET read_at=NOW() WHERE user_id=? AND read_at IS NULL', [u.id]);
  res.json({ ok: true });
});

/* ---------- PROFILE ---------- */
app.get('/api/profile', authRequired, async (req, res) => {
  const u = await currentUser(req);
  const [rows] = await pool.query(
    'SELECT u.id,u.name,u.email,u.role,pr.* FROM users u LEFT JOIN profiles pr ON pr.user_id=u.id WHERE u.id=?', [u.id]);
  res.json({ profile: rows[0] });
});
app.patch('/api/profile', authRequired, async (req, res) => {
  const u = await currentUser(req);
  const { headline, bio, skills, hourly_rate, portfolio_links, avatar_file_id, resume_file_id } = req.body || {};
  await pool.query(
    'UPDATE profiles SET headline=?,bio=?,skills=?,hourly_rate=?,portfolio_links=?,avatar_file_id=?,resume_file_id=? WHERE user_id=?',
    [headline || null, bio || null, skills || null, hourly_rate || null, portfolio_links || null, avatar_file_id || null, resume_file_id || null, u.id]);
  res.json({ ok: true });
});

/* ---------- FILES ---------- */
app.post('/api/files', authRequired, upload.single('file'), async (req, res) => {
  const u = await currentUser(req);
  if (!req.file) return jsonError(res, 400, 'No file');
  const purpose = req.body.purpose;
  if (!['avatar', 'resume', 'deliverable'].includes(purpose)) return jsonError(res, 400, 'Invalid purpose');
  const buf = req.file.buffer;
  const mime = detectMagic(buf);
  if (!mime) return jsonError(res, 400, 'Unsupported file type');
  if (!purposeAllows(purpose, mime)) return jsonError(res, 400, 'File type not allowed for this purpose');
  const caps = { avatar: 1 * 1024 * 1024, resume: 2 * 1024 * 1024, deliverable: 3 * 1024 * 1024 };
  if (buf.length > caps[purpose]) return jsonError(res, 400, 'File too large');
  const [q] = await pool.query('SELECT COALESCE(SUM(size),0) AS s FROM files WHERE owner_id=?', [u.id]);
  if (Number(q[0].s) + buf.length > 15 * 1024 * 1024) return jsonError(res, 400, 'Storage quota exceeded');
  const [ins] = await pool.query('INSERT INTO files (owner_id,purpose,mime,size,data) VALUES (?,?,?,?,?)',
    [u.id, purpose, mime, buf.length, buf]);
  res.json({ ok: true, file: { id: ins.insertId, mime, size: buf.length } });
});

app.get('/api/files/:id', authOptional, async (req, res) => {
  const id = parseInt(req.params.id, 10);
  const [rows] = await pool.query('SELECT * FROM files WHERE id=?', [id]);
  if (!rows.length) return jsonError(res, 404, 'Not found');
  const f = rows[0];
  let allowed = false;
  if (f.purpose === 'avatar') allowed = true;
  else if (f.purpose === 'resume') {
    const u = await currentUser(req);
    if (u && u.id === f.owner_id) allowed = true;
    if (u && u.role === 'client') {
      const [chk] = await pool.query(
        'SELECT 1 FROM proposals pr JOIN projects p ON p.id=pr.project_id WHERE pr.freelancer_id=? AND p.client_id=? LIMIT 1',
        [f.owner_id, u.id]);
      if (chk.length) allowed = true;
    }
    if (!allowed) {
      const [prf] = await pool.query('SELECT user_id FROM profiles WHERE resume_file_id=?', [id]);
      if (prf.length) {
        // resume is public-facing reference for proposals; only grant if requested via proposal context
        // Strict: only owner + client-with-proposal — enforced above
      }
    }
  } else if (f.purpose === 'deliverable') {
    const u = await currentUser(req);
    if (u) {
      const [chk] = await pool.query(
        `SELECT 1 FROM deliverables d JOIN milestones m ON m.id=d.milestone_id JOIN projects p ON p.id=m.project_id
           WHERE d.file_id=? AND (p.client_id=? OR p.assigned_freelancer_id=?) LIMIT 1`, [id, u.id, u.id]);
      if (chk.length) allowed = true;
    }
  }
  if (!allowed) return jsonError(res, 403, 'Forbidden');
  const isImage = f.mime.startsWith('image/');
  res.setHeader('Content-Type', f.mime);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (f.purpose === 'avatar') res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
  else res.setHeader('Cache-Control', 'private, no-cache');
  if (!isImage) res.setHeader('Content-Disposition', `attachment; filename="${f.purpose}-${f.id}"`);
  res.send(f.data);
});

app.delete('/api/files/:id', authRequired, async (req, res) => {
  const u = await currentUser(req);
  const id = parseInt(req.params.id, 10);
  await pool.query('DELETE FROM files WHERE id=? AND owner_id=?', [id, u.id]);
  res.json({ ok: true });
});

/* ---------- PUBLIC STATS + TOP FREELANCERS ---------- */
app.get('/api/stats', async (req, res) => {
  const [p] = await pool.query('SELECT COUNT(*) AS c FROM projects');
  const [f] = await pool.query("SELECT COUNT(*) AS c FROM users WHERE role='freelancer'");
  const [a] = await pool.query("SELECT COUNT(*) AS c FROM milestones WHERE status='Approved'");
  res.set('Cache-Control', 'public, max-age=30');
  res.json({ projects: p[0].c, freelancers: f[0].c, approved: a[0].c });
});

app.get('/api/freelancers/top', async (req, res) => {
  const [rows] = await pool.query(
    `SELECT u.id, u.name, pr.headline, pr.skills, pr.hourly_rate, pr.avatar_file_id,
            (SELECT COUNT(*) FROM proposals WHERE freelancer_id=u.id AND status='Accepted') AS wins
       FROM users u LEFT JOIN profiles pr ON pr.user_id=u.id
       WHERE u.role='freelancer' AND u.name IN ('Shuvam Chatterjee','Soumyadeep Das')
       ORDER BY FIELD(u.name,'Shuvam Chatterjee','Soumyadeep Das')`);
  res.set('Cache-Control', 'public, max-age=30');
  res.json({ freelancers: rows });
});

/* ---------- MY PROJECTS (with milestone progress) ---------- */
app.get('/api/my/projects', authRequired, async (req, res) => {
  const u = await currentUser(req);
  if (!u) return jsonError(res, 401, 'Authentication required');
  const prog = `(SELECT COUNT(*) FROM milestones m WHERE m.project_id=p.id) AS ms_total,
    (SELECT COUNT(*) FROM milestones m WHERE m.project_id=p.id AND m.status='Approved') AS ms_done,
    (SELECT COUNT(*) FROM milestones m WHERE m.project_id=p.id AND m.status='Submitted') AS ms_review,
    (SELECT COALESCE(SUM(pay.amount),0) FROM payments pay JOIN milestones m ON m.id=pay.milestone_id
       WHERE m.project_id=p.id AND pay.status='Released') AS paid`;
  let rows;
  if (u.role === 'client') {
    [rows] = await pool.query(
      `SELECT p.id,p.title,p.category,p.budget,p.deadline,p.status, f.name AS freelancer_name,
              (SELECT COUNT(*) FROM proposals WHERE project_id=p.id) AS proposal_count, ${prog}
         FROM projects p LEFT JOIN users f ON f.id=p.assigned_freelancer_id
        WHERE p.client_id=? ORDER BY p.created_at DESC`, [u.id]);
  } else {
    [rows] = await pool.query(
      `SELECT p.id,p.title,p.category,p.budget,p.deadline,p.status, c.name AS client_name,
              pr.status AS proposal_status, pr.price AS proposal_price, ${prog}
         FROM proposals pr JOIN projects p ON p.id=pr.project_id JOIN users c ON c.id=p.client_id
        WHERE pr.freelancer_id=? ORDER BY pr.created_at DESC`, [u.id]);
  }
  res.json({ projects: rows });
});

/* ---------- DEMO SIMULATION (hackathon walkthrough) ---------- */
const DEMO_CLIENT_EMAIL = 'priya@demo.flow', DEMO_FREE_EMAIL = 'shuvam@demo.flow';
const DEMO_TITLE = 'Live Demo: Fintech Dashboard UI';
const DEMO_MS = [
  { t: 'Wireframes & user flows', a: 800 },
  { t: 'High-fidelity UI screens', a: 1200 },
  { t: 'Final handoff & assets', a: 1000 }
];
const DEMO_TOTAL_STEPS = 10;
const dayStr = (days) => new Date(Date.now() + days * 864e5).toISOString().slice(0, 10);

async function demoActors(req, res) {
  const u = await currentUser(req);
  if (!u) { jsonError(res, 401, 'Authentication required'); return null; }
  if (![DEMO_CLIENT_EMAIL, DEMO_FREE_EMAIL].includes(u.email)) {
    jsonError(res, 403, 'Log in with Demo Client or Demo Freelancer to run the simulation'); return null;
  }
  const [c] = await pool.query('SELECT id,name FROM users WHERE email=?', [DEMO_CLIENT_EMAIL]);
  const [f] = await pool.query('SELECT id,name FROM users WHERE email=?', [DEMO_FREE_EMAIL]);
  if (!c.length || !f.length) { jsonError(res, 500, 'Demo accounts missing'); return null; }
  return { cl: c[0], fr: f[0] };
}

app.post('/api/demo/advance', authRequired, async (req, res) => {
  const actors = await demoActors(req, res);
  if (!actors) return;
  const { cl, fr } = actors;
  const out = (o) => res.json(Object.assign({ total: DEMO_TOTAL_STEPS, client: cl.name, freelancer: fr.name }, o));
  let pid = parseInt(req.body && req.body.project_id, 10) || 0;

  // STEP 1: client publishes a project, freelancer sends a proposal
  if (!pid) {
    const [ins] = await pool.query(
      'INSERT INTO projects (client_id,title,description,category,skills,budget,deadline,status) VALUES (?,?,?,?,?,?,?,?)',
      [cl.id, DEMO_TITLE, 'Design a clean analytics dashboard for a fintech startup: wireframes, UI screens and a final handoff.',
        'UI/UX Design', 'Figma, UI/UX, Prototyping', 3000, dayStr(35), 'Open']);
    pid = ins.insertId;
    await pool.query('INSERT INTO proposals (project_id,freelancer_id,cover_letter,price,days,status) VALUES (?,?,?,?,?,?)',
      [pid, fr.id, 'I have shipped several fintech dashboards and can deliver in three clear milestones.', 3000, 21, 'Pending']);
    await pushNotification(cl.id, 'proposal_received', `${fr.name} sent a proposal for ${DEMO_TITLE}.`, '#/project/' + pid);
    return out({ project_id: pid, step: 1, kind: 'project_published', title: 'Project published',
      detail: `${cl.name} posted "${DEMO_TITLE}" ($3,000). ${fr.name} sent a proposal.` });
  }

  const [pr] = await pool.query('SELECT * FROM projects WHERE id=? AND client_id=? AND title=?', [pid, cl.id, DEMO_TITLE]);
  if (!pr.length) return jsonError(res, 404, 'Demo project not found. Clear demo runs and start again.');
  const [prop] = await pool.query('SELECT * FROM proposals WHERE project_id=? AND freelancer_id=?', [pid, fr.id]);

  // STEP 2: client accepts the proposal, milestones are created
  if (prop.length && prop[0].status === 'Pending') {
    await pool.query("UPDATE proposals SET status='Accepted' WHERE id=?", [prop[0].id]);
    await pool.query("UPDATE projects SET status='In Progress', assigned_freelancer_id=? WHERE id=?", [fr.id, pid]);
    await pool.query('INSERT IGNORE INTO contracts (project_id) VALUES (?)', [pid]);
    for (let i = 0; i < DEMO_MS.length; i++) {
      const [mi] = await pool.query(
        'INSERT INTO milestones (project_id,position,title,description,amount,deadline) VALUES (?,?,?,?,?,?)',
        [pid, i + 1, DEMO_MS[i].t, `Milestone ${i + 1} of the demo project`, DEMO_MS[i].a, dayStr((i + 1) * 10)]);
      await pool.query('INSERT INTO payments (milestone_id,amount) VALUES (?,?)', [mi.insertId, DEMO_MS[i].a]);
    }
    await pushNotification(fr.id, 'proposal_accepted', `${cl.name} accepted your proposal for ${DEMO_TITLE}.`, '#/project/' + pid);
    return out({ project_id: pid, step: 2, kind: 'proposal_accepted', title: 'Proposal accepted',
      detail: `${cl.name} accepted ${fr.name}'s proposal. 3 milestones created: $800 + $1,200 + $1,000.` });
  }

  // STEPS 3-4: both parties sign the contract
  const [ct] = await pool.query('SELECT * FROM contracts WHERE project_id=?', [pid]);
  if (!ct.length) return jsonError(res, 500, 'Contract missing');
  if (!ct[0].client_signed_at) {
    await pool.query('UPDATE contracts SET client_signature=?, client_signed_at=NOW() WHERE project_id=?', [cl.name, pid]);
    return out({ project_id: pid, step: 3, kind: 'client_signed', title: 'Client signed',
      detail: `${cl.name} signed the contract by typing their name.` });
  }
  if (!ct[0].freelancer_signed_at) {
    await pool.query('UPDATE contracts SET freelancer_signature=?, freelancer_signed_at=NOW() WHERE project_id=?', [fr.name, pid]);
    await pushNotification(cl.id, 'contract_signed', `${fr.name} signed the contract for ${DEMO_TITLE}.`, '#/project/' + pid);
    return out({ project_id: pid, step: 4, kind: 'contract_signed', pdf: true, title: 'Contract fully signed',
      detail: `${fr.name} signed too. The contract PDF is ready to download.` });
  }

  // STEPS 5-10: each milestone is submitted, then approved (simulated payment released)
  const [ms] = await pool.query('SELECT * FROM milestones WHERE project_id=? ORDER BY position', [pid]);
  const m = ms.find((x) => x.status !== 'Approved');
  if (!m) {
    return out({ project_id: pid, step: DEMO_TOTAL_STEPS, kind: 'complete', pdf: true, done: true, title: 'Project completed',
      detail: 'All milestones approved and paid (simulated).' });
  }
  if (m.status === 'Pending' || m.status === 'Rejected') {
    const fid = await storeDemoPdf(fr.id, `${m.title} - deliverable`, [`Project: ${DEMO_TITLE}`, `Milestone ${m.position}: ${m.title}`, `Uploaded by ${fr.name}`, `Date: ${new Date().toISOString().slice(0, 10)}`, 'Sample work file generated for the FreelanceFlow demo.']);
    await pool.query('INSERT INTO deliverables (milestone_id,submitted_by,file_id,link,notes) VALUES (?,?,?,?,?)',
      [m.id, fr.id, fid, `https://example.com/demo/deliverable-${m.position}`, `Deliverable for "${m.title}" is ready for review.`]);
    await pool.query("UPDATE milestones SET status='Submitted' WHERE id=?", [m.id]);
    await pushNotification(cl.id, 'deliverable_submitted', `${fr.name} submitted "${m.title}" for review.`, '#/project/' + pid);
    return out({ project_id: pid, step: 5 + 2 * (m.position - 1), kind: 'milestone_submitted', pdf: true, title: `Milestone ${m.position} submitted`,
      detail: `${fr.name} uploaded work for "${m.title}" (PDF + link). The client can download it from the project page.` });
  }
  // status === 'Submitted' -> approve and release simulated payment
  await pool.query("UPDATE milestones SET status='Approved', reviewed_at=NOW() WHERE id=?", [m.id]);
  await pool.query("UPDATE payments SET status='Released', released_at=NOW() WHERE milestone_id=?", [m.id]);
  const last = m.position === ms.length;
  if (last) await pool.query("UPDATE projects SET status='Completed', completed_at=NOW() WHERE id=?", [pid]);
  await pushNotification(fr.id, 'milestone_approved', `"${m.title}" was approved. Simulated payment of $${Number(m.amount)} released.`, '#/project/' + pid);
  return out({ project_id: pid, step: 6 + 2 * (m.position - 1), kind: 'payment_released', pdf: true, done: last,
    title: `Milestone ${m.position} approved`,
    detail: `${cl.name} approved "${m.title}". Simulated payment of $${Number(m.amount).toLocaleString()} released to ${fr.name}.`,
    payment: { amount: Number(m.amount), from: cl.name, to: fr.name } });
});

app.post('/api/demo/reset', authRequired, async (req, res) => {
  const actors = await demoActors(req, res);
  if (!actors) return;
  await pool.query('DELETE FROM projects WHERE client_id=? AND title=?', [actors.cl.id, DEMO_TITLE]);
  res.json({ ok: true });
});

/* ---------- SPA fallback ---------- */
app.get('*', (req, res, next) => {
  if (req.path.startsWith('/api/')) return next();
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

/* ---------- ERRORS ---------- */
app.use((err, req, res, next) => {
  console.error('ERR:', err.message);
  if (res.headersSent) return next(err);
  const dev = process.env.NODE_ENV !== 'production';
  res.status(err.status || 500).json({ error: dev ? err.message : 'Server error' });
});
process.on('uncaughtException', e => console.error('UNCAUGHT', e));
process.on('unhandledRejection', e => console.error('UNHANDLED', e));

/* ---------- START ---------- */
(async () => {
  try {
    await initDb();
    app.listen(PORT, '0.0.0.0', () => console.log(`FreelanceFlow listening on :${PORT}`));
  } catch (e) {
    console.error('FATAL startup:', e.code || '', e.message);
    if (e.code === 'ECONNREFUSED') console.error('-> MySQL is not running on ' + dbCfg.host + ':' + dbCfg.port);
    if (e.code === 'ER_ACCESS_DENIED_ERROR') console.error('-> Wrong DB_USER / DB_PASSWORD in .env');
    if (e.code === 'ER_BAD_DB_ERROR') console.error('-> Database "' + dbCfg.database + '" does not exist. Run: CREATE DATABASE ' + dbCfg.database + ';');
    process.exit(1);
  }
})();