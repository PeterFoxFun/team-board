// Points db.ts to a throw-away database BEFORE anything imports it (imported first by all.test.ts).
// db.ts opens DB_PATH on import; without this the tests would use (and back up) the real database.
import fs from 'fs'
import os from 'os'
import path from 'path'
import crypto from 'crypto'

const file = path.join(os.tmpdir(), `team-board-support-test-${process.pid}-${crypto.randomUUID().slice(0, 8)}.db`)
process.env.DB_PATH = file
process.env.SUPPORT_SYNC_ENABLED = 'false'
// Mails go to nodemailer's jsonTransport (no SMTP_HOST); keep the console quiet
process.env.SUPPORT_MAIL_LOG = 'false'
delete process.env.SMTP_HOST
// A random key only for this test process (secret storage tests)
process.env.SUPPORT_SECRET_KEY = crypto.randomBytes(32).toString('base64')

process.on('exit', () => {
  for (const f of [file, `${file}.lock`]) {
    try { fs.rmSync(f, { recursive: true, force: true }) } catch { /* best effort */ }
  }
})
