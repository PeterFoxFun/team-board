// Single entry point for `npm test` (works on Windows without glob expansion).
// dbSetup must come first: it points db.ts to a temporary database before anything imports it.
// Never import middleware/auth.ts in tests (it exits without JWT_SECRET).
import './dbSetup'
import './ids.test'
import './html.test'
import './templates.test'
import './meeting.test'
import './duty.test'
import './crypto.test'
import './settings.test'
import './sdpNormalize.test'
import './mockAdapter.test'
import './rules.test'
import './playbooks.test'
import './prefill.test'
import './sync.test'
