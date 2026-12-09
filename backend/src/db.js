const { Pool } = require('pg');
const { hashSync } = require('bcryptjs');

// Local dev (and Render) friendly: PGSSLMODE=disable allows non-SSL connections
// for local Postgres; production keeps SSL with the short-lived Neon cert.
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.PGSSLMODE === 'disable' ? false : { rejectUnauthorized: false },
  max: 10,
});

// YouJey schema: accounts, profile uploads, per-user settings and push tokens.
// There are no chat/message/presence tables — this is a video app.
const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id SERIAL PRIMARY KEY,
  username VARCHAR(100) UNIQUE NOT NULL,
  password_hash VARCHAR(255) NOT NULL,
  display_name VARCHAR(100) NOT NULL,
  bio TEXT DEFAULT '',
  profile_pic_url TEXT DEFAULT '',
  status VARCHAR(50) DEFAULT 'offline',
  last_seen TIMESTAMPTZ DEFAULT NOW(),
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS stored_media (
  id SERIAL PRIMARY KEY,
  filename TEXT UNIQUE NOT NULL,
  mimetype TEXT NOT NULL,
  size BIGINT NOT NULL,
  data BYTEA NOT NULL,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS settings (
  user_id INTEGER PRIMARY KEY REFERENCES users(id),
  theme VARCHAR(20) DEFAULT 'system',
  font_size INTEGER DEFAULT 16,
  notifications_enabled BOOLEAN DEFAULT TRUE,
  sound_enabled BOOLEAN DEFAULT TRUE,
  vibration_enabled BOOLEAN DEFAULT TRUE
);

CREATE TABLE IF NOT EXISTS device_tokens (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id),
  fcm_token TEXT UNIQUE,
  platform VARCHAR(20),
  device_id TEXT,
  is_active BOOLEAN DEFAULT TRUE,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

ALTER TABLE users ADD COLUMN IF NOT EXISTS bio TEXT DEFAULT '';
ALTER TABLE users ADD COLUMN IF NOT EXISTS profile_pic_url TEXT DEFAULT '';
ALTER TABLE device_tokens ADD COLUMN IF NOT EXISTS device_id TEXT;
ALTER TABLE device_tokens ADD COLUMN IF NOT EXISTS is_active BOOLEAN DEFAULT TRUE;
ALTER TABLE device_tokens ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT NOW();
CREATE INDEX IF NOT EXISTS idx_device_tokens_user ON device_tokens(user_id);
CREATE INDEX IF NOT EXISTS idx_device_tokens_user_active
  ON device_tokens(user_id, is_active) WHERE is_active = TRUE;
`;

async function seedUsers(client) {
  const users = [
    { username: 'tom', password: 'tom4', display_name: 'Tom' },
    { username: 'jerry', password: 'jerry22', display_name: 'Jerry' },
  ];

  for (const u of users) {
    const exists = await client.query('SELECT id FROM users WHERE username = $1', [u.username]);
    if (exists.rows.length === 0) {
      const passwordHash = hashSync(u.password, 10);
      await client.query(
        'INSERT INTO users (username, password_hash, display_name) VALUES ($1, $2, $3)',
        [u.username, passwordHash, u.display_name]
      );
      console.log(`✓ Account created: ${u.username}`);
    }
  }
}

async function initDB() {
  const client = await pool.connect();
  try {
    await client.query(SCHEMA);
    console.log('✓ Database initialized');
    await seedUsers(client);
  } finally {
    client.release();
  }
}

module.exports = { pool, initDB };
