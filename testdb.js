require('dotenv').config();
const mysql = require('mysql2/promise');
(async () => {
  try {
    const c = await mysql.createConnection({
      host: process.env.DB_HOST || '127.0.0.1',
      port: +(process.env.DB_PORT || 3306),
      user: process.env.DB_USER || 'root',
      password: process.env.DB_PASSWORD || ''
    });
    const [r] = await c.query('SELECT VERSION() AS v');
    console.log('Connected. MySQL', r[0].v);
    await c.end();
  } catch (e) { console.error('FAILED:', e.code, e.message); }
})();