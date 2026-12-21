require('dotenv').config();
const firebaseAuth = require('./firebase-auth');

const express = require('express');
const cors = require('cors');
const path = require('path');
const Anthropic = require('@anthropic-ai/sdk');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const basicAuth = require('express-basic-auth');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const db = require('./db');

const app = express();

// API responses may contain user-provided data; prevent HTTP cache retention.
app.use('/api', (_req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');
  next();
});

const PORT = process.env.PORT || 3000;
const JWT_SECRET = process.env.JWT_SECRET;
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD;

// Wrap async route handlers: Express 4 does not catch rejected promises.
const aw = (fn) => (req, res, next) => {
  Promise.resolve(fn(req, res, next)).catch((err) => {
    console.error('[Server] Route error:', err.message);
    if (!res.headersSent) res.status(500).json({ error: 'Internal server error' });
    else next(err);
  });
};

// SECURITY: refuse to boot with weak/insecure default secrets.
if (!firebaseAuth.enabled && (!JWT_SECRET || !ADMIN_PASSWORD)) {
  console.error('[Security] FATAL: JWT_SECRET and ADMIN_PASSWORD environment variables must be set. Refusing to start.');
  process.exit(1);
}

app.use(express.json());
app.use('/auth/', rateLimit({windowMs:900000,max:100}));

app.use((req,res,next)=>{let p;try{p=decodeURIComponent(req.path);}catch{return res.sendStatus(400);}return /(^|\/)(firebase-auth|firebase-token)\.js$|account-schema\.sql$/i.test(p)?res.sendStatus(404):next();});
firebaseAuth.install(app,{requireAccount:req=>!['/health','/api/health','/styles.css','/app.js','/logo.svg','/logo.jpg','/logo.png','/favicon.ico'].includes(req.path),storageReady:require('./supabase').storageReady});
app.use('/auth',(_req,res)=>res.sendStatus(404));
app.use('/api/auth',(req,res,next)=>firebaseAuth.enabled&&req.method==='POST'?res.status(410).json({error:'Use Google sign-in instead.'}):next());

// Serve Static Assets from public/
app.use(express.static(path.join(__dirname, 'public')));

app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

app.get('/styles.css', (req, res) => {
  res.setHeader('Content-Type', 'text/css');
  res.sendFile(path.join(__dirname, 'public', 'styles.css'));
});

app.get('/app.js', (req, res) => {
  res.setHeader('Content-Type', 'application/javascript');
  res.sendFile(path.join(__dirname, 'public', 'app.js'));
});

app.get('/logo.jpg', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'logo.jpg'));
});

// Health + active store indicator (supabase | sqlite)
app.get('/health', (req, res) => {
  res.json({ ok: true, store: db.storeMode() });
});

// Safe Async DB Middleware for Serverless
app.use(async (req, res, next) => {
  try {
    await db.initDb();
  } catch (err) {
    console.error('[Server] DB init warning:', err.message);
  }
  next();
});

// Security: Helmet adds secure HTTP headers
app.use(helmet({
  contentSecurityPolicy: false,
}));

// Security: Rate Limiting
const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 100,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many requests, please try again later.' }
});

const chatLimiter = rateLimit({
  windowMs: 1 * 60 * 1000,
  max: 20,
  message: { error: 'Chat rate limit exceeded.' }
});

const anthropic = new Anthropic({
  apiKey: process.env.ANTHROPIC_API_KEY,
  baseURL: process.env.ANTHROPIC_BASE_URL || undefined,
});

if (!process.env.ANTHROPIC_API_KEY) {
  console.warn('[Security] WARNING: ANTHROPIC_API_KEY is not set. /api/chat will return 503 until it is configured.');
}

app.use(cors({ origin: (process.env.CORS_ORIGINS || 'http://localhost:3005').split(',') }));
app.use(express.json());

// Degraded-mode visibility: every response names the storage tier that served
// it (X-Storage-Tier: supabase | sqlite-wasm | unavailable), so "sometimes the
// data disappears" is debuggable in production without guessing.
app.use((req, res, next) => {
  res.setHeader('X-Storage-Tier', db.storageTier());
  next();
});

// Public routes (Lead capture and chat widget)
app.use(express.static(path.join(__dirname, 'public')));
app.use('/api/', apiLimiter);

// --- JWT Auth Middleware ---
function requireAuth(req, res, next) {
  if(firebaseAuth.enabled)return req.user?next():res.sendStatus(401);
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1];

  if (token) {
    jwt.verify(token, JWT_SECRET, (err, user) => {
      if (!err) {
        req.user = user;
        return next();
      }
      return res.status(403).json({ error: 'Invalid or expired JWT token' });
    });
  } else {
    // Basic Auth fallback for legacy admin compatibility
    const basic = basicAuth({
      users: { [process.env.ADMIN_USERNAME || 'admin']: ADMIN_PASSWORD },
      challenge: false,
      unauthorizedResponse: 'Unauthorized: Admin Credentials Required'
    });
    return basic(req, res, next);
  }
}

// --- Auth Endpoints ---
app.post('/api/auth/register', async (req, res) => {
  try {
    const { name, email, password } = req.body;
    if (!name || !email || !password) {
      return res.status(400).json({ error: 'Name, email, and password are required' });
    }

    const existing = await db.findUserByEmail(email);
    if (existing) {
      return res.status(400).json({ error: 'User with this email already exists' });
    }

    const salt = await bcrypt.genSalt(10);
    const passwordHash = await bcrypt.hash(password, salt);
    const user = await db.createUser(name, email, passwordHash);

    const token = jwt.sign({ id: user.id, email: user.email, name: user.name }, JWT_SECRET, { expiresIn: '7d' });
    res.json({ token, user });
  } catch (err) {
    console.error('Registration error:', err);
    res.status(500).json({ error: 'Registration failed' });
  }
});

app.post('/api/auth/login', async (req, res) => {
  try {
    const { email, password } = req.body;
    if (!email || !password) {
      return res.status(400).json({ error: 'Email and password are required' });
    }

    const user = await db.findUserByEmail(email);
    if (!user) {
      return res.status(400).json({ error: 'Invalid email or password' });
    }

    const isMatch = await bcrypt.compare(password, user.password_hash);
    if (!isMatch) {
      return res.status(400).json({ error: 'Invalid email or password' });
    }

    const token = jwt.sign({ id: user.id, email: user.email, name: user.name }, JWT_SECRET, { expiresIn: '7d' });
    res.json({ token, user: { id: user.id, name: user.name, email: user.email } });
  } catch (err) {
    console.error('Login error:', err);
    res.status(500).json({ error: 'Login failed' });
  }
});

app.get('/api/auth/me', requireAuth, aw(async (req, res) => {
  if (req.user) {
    const user = firebaseAuth.enabled ? req.user : await db.findUserById(req.user.id);
    return res.json({ user });
  }
  res.json({ user: { id: 'admin', name: await db.getConfig('admin_name') || 'Admin', email: await db.getConfig('admin_email') || '' } });
}));

// --- Chat Endpoint (Authenticated in Firebase mode, public for legacy visitors) ---
app.post('/api/chat', (req, res, next) => {
  if (firebaseAuth.enabled && !req.user) return res.status(401).json({ error: 'Sign in with Google to continue.' });
  next();
}, chatLimiter, aw(async (req, res) => {
  const { message, leadId } = req.body;

  if (!message || !leadId) {
    return res.status(400).json({ error: 'message and leadId are required' });
  }

  if (typeof message !== 'string' || message.length > 8000) {
    return res.status(400).json({ error: 'message must be a string of at most 8000 characters' });
  }

  if (!process.env.ANTHROPIC_API_KEY) {
    return res.status(503).json({ error: 'AI service is not configured. Set ANTHROPIC_API_KEY.' });
  }

  const ownerId = firebaseAuth.enabled ? req.user.id : null;
  const lead = await db.getLead(leadId, ownerId);
  if (!lead) {
    return res.status(404).json({ error: 'Lead not found' });
  }

  await db.addChatMessage(leadId, 'user', message, ownerId);

  const history = await db.getChatHistory(leadId, ownerId);
  const systemPrompt = await db.getConfig('system_prompt', ownerId);
  const calendarLink = await db.getConfig('calendar_link', ownerId);
  const companyName = await db.getConfig('company_name', ownerId);

  const fullSystemPrompt = `${systemPrompt}\n\nCalendar booking link: ${calendarLink}\nCompany: ${companyName}\n\nCurrent lead status: ${lead.status}`;

  const messages = history.map(msg => ({
    role: msg.sender === 'user' ? 'user' : 'assistant',
    content: msg.message,
  }));

  try {
    const response = await anthropic.messages.create({
      model: process.env.CLAUDE_MODEL || 'claude-sonnet-4-20250514',
      max_tokens: 300,
      system: fullSystemPrompt,
      messages,
    });

    const textBlock = response.content.find(block => block.type === 'text');
    const reply = textBlock ? textBlock.text : '';

    await db.addChatMessage(leadId, 'assistant', reply, ownerId);

    let action = null;
    if (calendarLink && reply.includes('[ACTION_BOOK_MEETING]')) {
      await db.updateLeadStatus(leadId, 'booked', ownerId);
      action = 'booked';
    } else if (lead.status === 'unqualified') {
      const qualifySignals = ['schedule', 'book', 'call', 'meeting', 'interested', 'yes'];
      if (qualifySignals.some(s => message.toLowerCase().includes(s))) {
        await db.updateLeadStatus(leadId, 'qualified', ownerId);
        action = 'qualified';
      }
    }

    const stats = ownerId ? await db.getStats(ownerId) : null;

    const cleanReply = reply.replace('[ACTION_BOOK_MEETING]', '').trim();
    const body = { reply: cleanReply, action };
    if (ownerId) body.stats = stats;
    res.json(body);
  } catch (err) {
    console.error('Claude API error:', err.message);
    res.status(500).json({ error: 'Failed to get AI response. Check your API key.' });
  }
}));

// --- Lead Management (Public creation for widget) ---
app.post('/api/leads', aw(async (req, res) => {
  const { name, email } = req.body;
  if (!name || !email) {
    return res.status(400).json({ error: 'name and email are required' });
  }
  if (typeof name !== 'string' || typeof email !== 'string' || name.length > 500 || email.length > 500) {
    return res.status(400).json({ error: 'name and email must be strings of at most 500 characters' });
  }
  const ownerId = firebaseAuth.enabled ? req.user.id : null;
  const leadId = await db.createLead(name, email, ownerId);
  res.json({ leadId });
}));

// --- Protected Admin & Management Routes ---

app.get('/api/leads', requireAuth, aw(async (req, res) => {
  const { status } = req.query;
  const ownerId = firebaseAuth.enabled ? req.user.id : null;
  if (status) {
    res.json(await db.getLeadsByStatus(status, ownerId));
  } else {
    res.json(await db.getAllLeads(ownerId));
  }
}));

app.get('/api/appointments/history', requireAuth, aw(async (req, res) => {
  const ownerId = firebaseAuth.enabled ? req.user.id : null;
  const leads = await db.getAllLeads(ownerId);
  const history = leads.filter(l => l.status === 'booked' || l.status === 'missed');
  res.json(history);
}));

app.get('/api/appointments/export', requireAuth, aw(async (req, res) => {
  const ownerId = firebaseAuth.enabled ? req.user.id : null;
  const leads = await db.getAllLeads(ownerId);
  const bookedLeads = leads.filter(l => l.status === 'booked' || l.status === 'qualified');

  let csvStr = "ID,Name,Email,Status,Created At,Last Updated\n";
  bookedLeads.forEach(lead => {
    const safeName = (lead.name || '').replace(/,/g, '');
    const safeEmail = (lead.email || '').replace(/,/g, '');
    csvStr += `${lead.id},${safeName},${safeEmail},${lead.status},${lead.created_at},${lead.updated_at}\n`;
  });

  res.setHeader('Content-Type', 'text/csv');
  res.setHeader('Content-Disposition', 'attachment; filename=appointment_records.csv');
  res.status(200).send(csvStr);
}));

app.get('/api/leads/:id', requireAuth, aw(async (req, res) => {
  const ownerId = firebaseAuth.enabled ? req.user.id : null;
  const lead = await db.getLead(req.params.id, ownerId);
  if (!lead) return res.status(404).json({ error: 'Lead not found' });
  res.json(lead);
}));

app.get('/api/leads/:id/history', requireAuth, aw(async (req, res) => {
  const ownerId = firebaseAuth.enabled ? req.user.id : null;
  const lead = await db.getLead(req.params.id, ownerId);
  if (!lead) return res.status(404).json({ error: 'Lead not found' });
  res.json(await db.getChatHistory(req.params.id, ownerId));
}));

app.put('/api/leads/:id/status', requireAuth, aw(async (req, res) => {
  const ownerId = firebaseAuth.enabled ? req.user.id : null;
  const { id } = req.params;
  const { status } = req.body;
  const lead = await db.getLead(id, ownerId);

  if (!lead) return res.status(404).json({ error: 'Lead not found' });
  if (!['unqualified', 'qualified', 'booked', 'missed'].includes(status)) {
    return res.status(400).json({ error: 'Invalid status' });
  }

  await db.updateLeadStatus(id, status, ownerId);
  res.json({ success: true, lead: await db.getLead(id, ownerId) });
}));

app.delete('/api/leads/:id', requireAuth, aw(async (req, res) => {
  const ownerId = firebaseAuth.enabled ? req.user.id : null;
  const lead = await db.getLead(req.params.id, ownerId);
  if (!lead) return res.status(404).json({ error: 'Lead not found' });
  await db.deleteLead(req.params.id, ownerId);
  res.json({ success: true, message: 'Lead deleted successfully' });
}));

app.get('/api/stats', requireAuth, aw(async (req, res) => {
  const ownerId = firebaseAuth.enabled ? req.user.id : null;
  res.json(await db.getStats(ownerId));
}));

app.get('/api/bookings', requireAuth, aw(async (req, res) => {
  const ownerId = firebaseAuth.enabled ? req.user.id : null;
  res.json(await db.getRecentBookings(10, ownerId));
}));

app.get('/api/webhooks/events', requireAuth, aw(async (req, res) => {
  const ownerId = firebaseAuth.enabled ? req.user.id : null;
  const [events, lastReceived] = await Promise.all([
    db.getRecentWebhookEvents(20, ownerId),
    db.getLastWebhookTimestamp(ownerId)
  ]);
  res.json({ events, lastReceived });
}));

app.get('/api/config', requireAuth, aw(async (req, res) => {
  const ownerId = firebaseAuth.enabled ? req.user.id : null;
  res.json(await db.getAllConfig(ownerId));
}));

app.put('/api/config', requireAuth, aw(async (req, res) => {
  const { key, value } = req.body;
  if (!key || value === undefined) {
    return res.status(400).json({ error: 'key and value are required' });
  }
  if (typeof key !== 'string' || key.length > 256) {
    return res.status(400).json({ error: 'key must be a string of at most 256 characters' });
  }
  if (typeof value === 'string' && value.length > 8000) {
    return res.status(400).json({ error: 'value must be at most 8000 characters' });
  }
  const ownerId = firebaseAuth.enabled ? req.user.id : null;
  await db.setConfig(key, value, ownerId);
  res.json({ success: true, key, value });
}));

if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`🚀 SetFlow AI Server running on port ${PORT}`);
    console.log(`🛡️ JWT Auth Active | 💾 Store: ${db.storeMode() === 'supabase' ? 'Supabase PostgREST' : 'local SQLite (dev)'}`);
  });
}

module.exports = app;
