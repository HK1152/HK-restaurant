const { Pool } = require('pg');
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
    const usersRes = await client.query("SELECT id, name, email, role, created_at FROM users WHERE role = 'vendor' ORDER BY created_at DESC LIMIT 10");
    console.log("--- VENDOR USERS ---");
    console.log(usersRes.rows);

    const workshopsRes = await client.query("SELECT id, owner_id, name, city, approval_status, created_at FROM workshops ORDER BY created_at DESC LIMIT 10");
    console.log("--- WORKSHOPS ---");
    console.log(workshopsRes.rows);
  } catch (err) {
    console.error("Query failed:", err);
  } finally {
    client.release();
    await pool.end();
  }
}

main();
