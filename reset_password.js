const { Pool } = require('pg');
const bcrypt = require('bcryptjs');
require('dotenv').config();

const pool = new Pool({
  host: process.env.DB_HOST,
  port: process.env.DB_PORT,
  database: process.env.DB_NAME,
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  ssl: process.env.DB_SSL === 'true' ? { rejectUnauthorized: false } : false,
});

async function main() {
  const client = await pool.connect();
  try {
    const hash = await bcrypt.hash('Password123', 12);
    const res = await client.query("UPDATE users SET password = $1 WHERE email = 'priyank@motnic.com'", [hash]);
    console.log("Updated rows count:", res.rowCount);
  } catch (err) {
    console.error("Update failed:", err);
  } finally {
    client.release();
    await pool.end();
  }
}

main();
