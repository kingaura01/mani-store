const express = require("express");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const app = express();
const PORT = process.env.PORT || 3000;
const DEVELOPER = "Mani Mode";
const SERVICE = "mani-store";

app.use(express.json({ limit: "256kb" }));
app.use(express.urlencoded({ extended: false, limit: "256kb" }));

function esc(s) {
  return String(s == null ? "" : s)
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}
function uid(prefix) {
  return prefix + "-" + crypto.randomBytes(4).toString("hex").toUpperCase();
}

/* ------------------------------- Storage ---------------------------------
   One JSON document for the whole store.
   - Vercel Blob when BLOB_READ_WRITE_TOKEN is set (survives serverless).
   - Local data/db.json otherwise (local dev / Railway).
   ------------------------------------------------------------------------- */
const USE_BLOB = Boolean(process.env.BLOB_READ_WRITE_TOKEN);
let blob = null;
if (USE_BLOB) blob = require("@vercel/blob");
const DATA_DIR = path.join(__dirname, "data");
const DB_FILE = path.join(DATA_DIR, "db.json");
const BLOB_PATH = "mani-store/db.json";
if (!USE_BLOB) fs.mkdirSync(DATA_DIR, { recursive: true });

function defaultDb() {
  return {
    settings: {
      storeName: "MANI STORE",
      easypaisaNumber: "03440217404",
      easypaisaTitle: "Suleman",
      supportWhatsApp: "",
      adminSalt: null,
      adminHash: null,
    },
    products: [],
    stock: {}, // productId -> [{ line, used, orderId }]
    orders: [],
    tickets: [], // [{ id, name, phone, orderId, status, messages:[{from,text,ts}], createdAt, updatedAt }]
    sessions: {}, // token -> expiresAt (ms)
    activity: [], // [{ ts, ip, action, detail }] — admin activity log
    /* ---- Wallet / customer accounts (schema v2, purane data ke sath compatible) ---- */
    users: [], // [{ id, name, phone, salt, passwordHash, balance, status, createdAt }]
    userSessions: {}, // token -> { userId, expiresAt }
    walletRequests: [], // [{ id, userId, name, phone, amount, tid, status, createdAt, decidedAt }]
    walletTransactions: [], // append-only ledger: [{ id, userId, type, amount, balanceAfter, description, orderId?, requestId?, createdAt }]
  };
}

function seed(db) {
  if (db.products.length) return db;
  const autoId = uid("PROD");
  const manId = uid("PROD");
  db.products.push(
    { id: autoId, name: "DEMO — Auto Delivery Product (delete me)", category: "Demo", price: 100, type: "auto", description: "Sample auto-delivery product. Admin: add your own stock lines, or delete this from the panel.", createdAt: Date.now() },
    { id: manId, name: "DEMO — Manual Service (delete me)", category: "Demo", price: 500, type: "manual", description: "Sample manual service. After payment approval the buyer is told the order is confirmed and you fulfil it by hand.", createdAt: Date.now() }
  );
  db.stock[autoId] = ["DEMO-CODE-001", "DEMO-CODE-002", "DEMO-CODE-003"].map((line) => ({ line, used: false, orderId: null }));
  db.stock[manId] = [];
  return db;
}

let dbCache = null;
let writeChain = Promise.resolve();

async function loadDb() {
  if (dbCache) return dbCache;
  let db = null;
  try {
    if (USE_BLOB) {
      const { blobs } = await blob.list({ prefix: BLOB_PATH, limit: 1 });
      if (blobs.length) {
        const res = await fetch(blobs[0].url);
        if (res.ok) db = await res.json();
      }
    } else if (fs.existsSync(DB_FILE)) {
      db = JSON.parse(fs.readFileSync(DB_FILE, "utf8"));
    }
  } catch (e) { /* fall through to fresh db */ }
  if (!db || typeof db !== "object" || !db.settings) db = defaultDb();
  if (!Array.isArray(db.activity)) db.activity = [];
  if (!Array.isArray(db.tickets)) db.tickets = [];
  if (!db.sessions || typeof db.sessions !== "object") db.sessions = {};
  /* Wallet schema backfill — purani live db.json in keys ke baghair aati hai,
     defaults lag jate hain; mojooda settings/products/orders/tickets mehfooz. */
  if (!Array.isArray(db.users)) db.users = [];
  if (!db.userSessions || typeof db.userSessions !== "object") db.userSessions = {};
  if (!Array.isArray(db.walletRequests)) db.walletRequests = [];
  if (!Array.isArray(db.walletTransactions)) db.walletTransactions = [];
  db = seed(db);
  dbCache = db;
  return dbCache;
}

function saveDb() {
  writeChain = writeChain.then(async () => {
    const snapshot = JSON.stringify(dbCache, null, 2);
    if (USE_BLOB) {
      await blob.put(BLOB_PATH, snapshot, { access: "public", addRandomSuffix: false, allowOverwrite: true, contentType: "application/json" });
    } else {
      fs.writeFileSync(DB_FILE, snapshot);
    }
  }).catch((e) => console.error("saveDb failed:", e.message));
  return writeChain;
}

/* --------------------------------- Auth ---------------------------------- */
function hashPassword(password, salt) {
  return crypto.scryptSync(String(password), salt, 64).toString("hex");
}
function parseCookies(req) {
  const out = {};
  String(req.headers.cookie || "").split(";").forEach((part) => {
    const i = part.indexOf("=");
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  });
  return out;
}
function clientIp(req) {
  return String(req.headers["x-forwarded-for"] || req.socket.remoteAddress || "unknown").split(",")[0].trim();
}
function cookieFlags(req, maxAgeSecs) {
  const https = req.headers["x-forwarded-proto"] === "https" || (req.socket && req.socket.encrypted);
  return `HttpOnly; Path=/; Max-Age=${maxAgeSecs}; SameSite=Lax${https ? "; Secure" : ""}`;
}
/* Activity log — har admin action record hota hai taake owner ko pata chal
   sakay ke panel mein kab, kahan se, kya hua. */
function logActivity(db, req, action, detail) {
  db.activity.unshift({ ts: Date.now(), ip: req ? clientIp(req) : "-", action, detail: String(detail || "") });
  if (db.activity.length > 500) db.activity.length = 500;
}
/* Login rate limiting — 5 ghalat koshishon par 15 minute ka lockout (per IP).
   Error message hamesha generic rehta hai: ghalat password aur lockout mein
   koi farq nazar nahi aata. */
const LOGIN_MAX_FAILS = 5;
const LOGIN_LOCK_MS = 15 * 60 * 1000;
const loginFails = new Map(); // ip -> { count, lockedUntil }
const GENERIC_LOGIN_ERROR = "Login nahi ho saka — password check karke dobara koshish karein.";
function loginLocked(ip) {
  const rec = loginFails.get(ip);
  return Boolean(rec && rec.lockedUntil && rec.lockedUntil > Date.now());
}
function noteLoginFail(ip) {
  const rec = loginFails.get(ip) || { count: 0, lockedUntil: 0 };
  rec.count += 1;
  if (rec.count >= LOGIN_MAX_FAILS) rec.lockedUntil = Date.now() + LOGIN_LOCK_MS;
  loginFails.set(ip, rec);
}
function noteLoginSuccess(ip) {
  loginFails.delete(ip);
}
function newSession(db) {
  const token = crypto.randomBytes(32).toString("hex");
  db.sessions[token] = Date.now() + 7 * 24 * 3600 * 1000;
  return token;
}
async function isAdmin(req) {
  const db = await loadDb();
  const token = parseCookies(req).ms_admin;
  if (!token) return false;
  const exp = db.sessions[token];
  if (!exp || exp < Date.now()) return false;
  return true;
}
function requireAdmin(req, res, next) {
  isAdmin(req).then((ok) => {
    if (!ok) return res.status(401).json({ error: "Admin login required." });
    next();
  });
}

/* ------------------------- Customer accounts ------------------------------
   Phone number hi account ki pehchan hai. Password scrypt hash mein rehta
   hai; sessions server-side revocable hain (block par foran khatam).
   Customer login ka lockout admin wale se ALAG hai (5 fail -> 15 min),
   aur error hamesha generic — ghalat password, block aur lockout mein
   koi farq nazar nahi aata. */
const custLoginFails = new Map(); // ip -> { count, lockedUntil }
const CUST_GENERIC_LOGIN_ERROR = "Login nahi ho saka — phone number ya password check karke dobara koshish karein.";
function custLoginLocked(ip) {
  const rec = custLoginFails.get(ip);
  return Boolean(rec && rec.lockedUntil && rec.lockedUntil > Date.now());
}
function noteCustLoginFail(ip) {
  const rec = custLoginFails.get(ip) || { count: 0, lockedUntil: 0 };
  rec.count += 1;
  if (rec.count >= LOGIN_MAX_FAILS) rec.lockedUntil = Date.now() + LOGIN_LOCK_MS;
  custLoginFails.set(ip, rec);
}
function noteCustLoginSuccess(ip) {
  custLoginFails.delete(ip);
}
/* Auth rate limits — register: har koshish gin kar 10/hour per IP.
   Login: sirf FAILED koshishein 10/hour per IP (lockout is se pehle bhi
   kaam karta hai; ye dosri deewaar hai). */
const registerHits = new Map(); // ip -> [timestamps]
const loginRateHits = new Map(); // ip -> [timestamps] (sirf failed attempts)

function newUserSession(db, userId) {
  const token = crypto.randomBytes(32).toString("hex");
  db.userSessions[token] = { userId, expiresAt: Date.now() + 7 * 24 * 3600 * 1000 };
  return token;
}
async function currentUser(req) {
  const db = await loadDb();
  const token = parseCookies(req).ms_user;
  const rec = token && db.userSessions[token];
  if (!rec || rec.expiresAt < Date.now()) return null;
  const user = db.users.find((u) => u.id === rec.userId) || null;
  if (!user || user.status === "blocked") return null;
  return user;
}
function requireUser(req, res, next) {
  currentUser(req).then((user) => {
    if (!user) return res.status(401).json({ error: "Pehle login karein." });
    req.user = user;
    next();
  }).catch(() => res.status(500).json({ error: "Authentication error." }));
}
function safeUser(u) {
  return { id: u.id, name: u.name, phone: u.phone, balance: Number(u.balance || 0), status: u.status || "active", createdAt: u.createdAt };
}
function normalizePhone(s) {
  return String(s == null ? "" : s).replace(/[\s-]/g, "").trim();
}

/* ------------------------------ Wallet ledger -----------------------------
   Wallet ki HAR tabdeeli sirf is ek function se hoti hai: balance update
   aur ledger entry hamesha sath bante hain. Ledger append-only hai — koi
   route kisi entry ko edit/delete nahi karta. Amounts integer PKR hain;
   debit par balance kabhi negative nahi jata. */
function ledgerApply(db, user, type, amount, description, extra) {
  const amt = Math.round(Number(amount));
  if (!Number.isFinite(amt) || amt <= 0) return null;
  if (type === "credit") {
    user.balance = Number(user.balance || 0) + amt;
  } else if (type === "debit") {
    if (Number(user.balance || 0) < amt) return null;
    user.balance = Number(user.balance || 0) - amt;
  } else return null;
  const entry = Object.assign(
    { id: uid("TXN"), userId: user.id, type, amount: amt, balanceAfter: user.balance, description: String(description || ""), createdAt: Date.now() },
    extra || {}
  );
  db.walletTransactions.unshift(entry);
  return entry;
}
/* Wallet-paid order ka refund — reject/cancel par ek hi jagah se. */
function refundWalletOrder(db, order) {
  if (!order || !order.userId || order.refunded) return false;
  const buyer = db.users.find((u) => u.id === order.userId);
  if (!buyer) return false;
  const entry = ledgerApply(db, buyer, "credit", order.price, "Refund: " + order.productName, { orderId: order.id });
  if (!entry) return false;
  order.refunded = true;
  return true;
}

function stockLeft(db, productId) {
  return (db.stock[productId] || []).filter((s) => !s.used).length;
}
function publicProduct(db, p) {
  return { id: p.id, name: p.name, category: p.category, price: p.price, type: p.type, description: p.description, stock: p.type === "auto" ? stockLeft(db, p.id) : null };
}

/* ------------------------- Support rate limiting -------------------------
   Public support form par spam rokne ke liye per-IP limit: 1 ghante mein
   zyada se zyada 5 naye tickets, aur buyer replies ke liye 30. */
const SUPPORT_MSG_MAX = 1000;
const supportCreateHits = new Map(); // ip -> [timestamps]
const supportReplyHits = new Map(); // ip -> [timestamps]
function hitsLimited(map, ip, max, windowMs) {
  const now = Date.now();
  const arr = (map.get(ip) || []).filter((t) => now - t < windowMs);
  map.set(ip, arr);
  return arr.length >= max;
}
function hitsNote(map, ip) {
  const arr = map.get(ip) || [];
  arr.push(Date.now());
  map.set(ip, arr);
}
function publicTicket(t) {
  return {
    id: t.id, orderId: t.orderId || null, status: t.status,
    createdAt: t.createdAt, updatedAt: t.updatedAt,
    messages: (t.messages || []).map((m) => ({ from: m.from, text: m.text, ts: m.ts })),
  };
}
/* Ticket sirf usi buyer ko nazar aata hai jis ka phone match kare — aur agar
   ticket kisi order se juda hai to wo order bhi usi buyer ka hona chahiye. */
function buyerCanSeeTicket(t, phone, orderId) {
  if (!t || t.phone !== phone) return false;
  if (t.orderId && t.orderId !== orderId) return false;
  return true;
}

/* ------------------------- History rate limiting -------------------------
   History lookup / reveal par per-IP limit (20/hour) taake koi numberon ki
   list ghuma ghuma kar doosron ke orders na dhoond sakay. */
const HISTORY_MAX = 20;
const historyHits = new Map(); // ip -> [timestamps]

/* ------------------------------ Public API ------------------------------- */
app.get("/health", (req, res) => res.json({ ok: true, service: SERVICE, developer: DEVELOPER }));

app.get("/robots.txt", (req, res) => {
  res.type("text/plain").send(
    "User-agent: *\n" +
    "Allow: /\n" +
    "Disallow: /admin\n" +
    "Disallow: /account\n" +
    "Disallow: /api/\n" +
    "\n" +
    "Sitemap: " + SITE_URL + "/sitemap.xml\n"
  );
});

app.get("/sitemap.xml", (req, res) => {
  const paths = ["/", "/track", "/history", "/support", "/login", "/register"];
  const urls = paths.map((p) => "  <url><loc>" + SITE_URL + p + "</loc></url>").join("\n");
  res.type("application/xml").send(
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
    urls + "\n</urlset>\n"
  );
});

app.get("/api/products", async (req, res) => {
  const db = await loadDb();
  res.json({ store: db.settings.storeName, products: db.products.map((p) => publicProduct(db, p)) });
});

app.post("/api/order", async (req, res) => {
  const db = await loadDb();
  const { productId, buyerName, buyerPhone, tid } = req.body || {};
  const product = db.products.find((p) => p.id === productId);
  if (!product) return res.status(404).json({ error: "Product not found." });
  if (!buyerName || !String(buyerName).trim()) return res.status(400).json({ error: "Apna naam likhein." });
  if (!buyerPhone || !String(buyerPhone).trim()) return res.status(400).json({ error: "Apna phone / WhatsApp number likhein." });
  if (!tid || !String(tid).trim()) return res.status(400).json({ error: "Easypaisa TID lazmi hai — payment ke baad mili hui TID likhein." });
  if (product.type === "auto" && stockLeft(db, product.id) <= 0) {
    return res.status(409).json({ error: "Ye product abhi out of stock hai." });
  }
  const order = {
    id: uid("MS"),
    productId: product.id, productName: product.name, price: product.price, type: product.type,
    buyerName: String(buyerName).trim(), buyerPhone: String(buyerPhone).trim(), tid: String(tid).trim(),
    status: "pending", deliveredItem: null, note: "",
    createdAt: Date.now(), decidedAt: null,
  };
  db.orders.unshift(order);
  await saveDb();
  res.json({ ok: true, orderId: order.id });
});

app.post("/api/track", async (req, res) => {
  const db = await loadDb();
  const { orderId, phone } = req.body || {};
  const order = db.orders.find((o) => o.id === String(orderId || "").trim().toUpperCase());
  if (!order || order.buyerPhone !== String(phone || "").trim()) {
    return res.status(404).json({ error: "Order nahi mila — Order ID aur wahi phone number likhein jo order karte waqt diya tha." });
  }
  const tickets = db.tickets.filter((t) => buyerCanSeeTicket(t, order.buyerPhone, order.id)).map(publicTicket);
  res.json({
    id: order.id, productName: order.productName, price: order.price, type: order.type,
    status: order.status, note: order.note || "",
    deliveredItem: order.status === "approved" && order.type === "auto" ? order.deliveredItem : null,
    createdAt: order.createdAt,
    tickets,
  });
});

/* --------------------------- Customer history ----------------------------
   Buyer apne phone number se apne tamam orders dekh sakta hai, aur agar
   delivery wali screen network ki wajah se kho gayi ho to approved order
   ka item Order ID dobara likh kar yahan se wapas le (copy kar) sakta hai.
   List mein delivered item KABHI nahi bheja jata — wo sirf reveal par
   milta hai, aur reveal ke liye phone + order ID dono ka match lazmi hai
   (bilkul Track Order wala saboot). */
app.post("/api/history", async (req, res) => {
  const db = await loadDb();
  const phone = String((req.body || {}).phone || "").trim();
  if (!phone) return res.status(400).json({ error: "Apna phone / WhatsApp number likhein jo order karte waqt diya tha." });
  const ip = clientIp(req);
  if (hitsLimited(historyHits, ip, HISTORY_MAX, 60 * 60 * 1000)) {
    return res.status(429).json({ error: "Bohat zyada koshishein ho gayi hain — kuch dair baad dobara try karein." });
  }
  hitsNote(historyHits, ip);
  const orders = db.orders
    .filter((o) => o.buyerPhone === phone)
    .map((o) => ({ id: o.id, productName: o.productName, price: o.price, type: o.type, status: o.status, createdAt: o.createdAt }));
  res.json({ ok: true, orders });
});

app.post("/api/history/reveal", async (req, res) => {
  const db = await loadDb();
  const { phone, orderId } = req.body || {};
  const ph = String(phone || "").trim();
  const ip = clientIp(req);
  if (hitsLimited(historyHits, ip, HISTORY_MAX, 60 * 60 * 1000)) {
    return res.status(429).json({ error: "Bohat zyada koshishein ho gayi hain — kuch dair baad dobara try karein." });
  }
  hitsNote(historyHits, ip);
  const order = db.orders.find((o) => o.id === String(orderId || "").trim().toUpperCase());
  if (!order || order.buyerPhone !== ph) {
    return res.status(404).json({ error: "Order nahi mila — Order ID aur wahi phone number likhein jo order karte waqt diya tha." });
  }
  if (order.status !== "approved") {
    return res.status(400).json({ error: "Ye order abhi approved nahi hai — delivery sirf approved order ki nazar aati hai." });
  }
  if (order.type !== "auto") {
    return res.json({ ok: true, deliveredItem: null, message: "Ye ek MANUAL service order hai jo confirm ho chuka hai — is ki delivery admin khud karega, yahan copy karne ke liye koi item nahi hai." });
  }
  res.json({ ok: true, deliveredItem: order.deliveredItem });
});

/* --------------------- Customer accounts + wallet -------------------------
   Guest TID checkout apni jagah barqarar hai — ye us ke UPAR ek izafi
   system hai: account banao, Easypaisa se wallet mein fund add karo
   (admin approve karta hai), phir balance se foran khareedo. */
app.get("/api/auth/me", async (req, res) => {
  const user = await currentUser(req);
  if (!user) return res.json({ loggedIn: false });
  res.json({ loggedIn: true, user: safeUser(user) });
});

app.post("/api/auth/register", async (req, res) => {
  const db = await loadDb();
  const ip = clientIp(req);
  if (hitsLimited(registerHits, ip, 10, 60 * 60 * 1000)) {
    return res.status(429).json({ error: "Bohat zyada koshishein ho gayi hain — kuch dair baad dobara try karein." });
  }
  hitsNote(registerHits, ip);
  const name = String((req.body || {}).name || "").trim();
  const phone = normalizePhone((req.body || {}).phone);
  const password = String((req.body || {}).password || "");
  if (name.length < 2 || name.length > 80) return res.status(400).json({ error: "Apna naam sahi likhein (2–80 characters)." });
  if (!/^\+?\d{10,15}$/.test(phone)) return res.status(400).json({ error: "Sahi phone / WhatsApp number likhein." });
  if (password.length < 6 || password.length > 128) return res.status(400).json({ error: "Password kam az kam 6 characters ka rakhein." });
  if (db.users.some((u) => u.phone === phone)) return res.status(409).json({ error: "Is number par pehle se account hai — login karein." });
  const salt = crypto.randomBytes(16).toString("hex");
  const user = { id: uid("USR"), name, phone, salt, passwordHash: hashPassword(password, salt), balance: 0, status: "active", createdAt: Date.now() };
  db.users.push(user);
  const token = newUserSession(db, user.id);
  logActivity(db, req, "user.register", user.phone);
  await saveDb();
  res.setHeader("Set-Cookie", `ms_user=${token}; ${cookieFlags(req, 7 * 24 * 3600)}`);
  res.json({ ok: true, user: safeUser(user) });
});

app.post("/api/auth/login", async (req, res) => {
  const db = await loadDb();
  const phone = normalizePhone((req.body || {}).phone);
  const password = String((req.body || {}).password || "");
  const ip = clientIp(req);
  if (hitsLimited(loginRateHits, ip, 10, 60 * 60 * 1000)) {
    return res.status(429).json({ error: "Bohat zyada login koshishein ho gayi hain — kuch dair baad dobara try karein." });
  }
  if (custLoginLocked(ip)) return res.status(401).json({ error: CUST_GENERIC_LOGIN_ERROR });
  const user = db.users.find((u) => u.phone === phone);
  // Timing barabar rakhne ke liye user na mile to bhi ek hash banta hai.
  const candidate = hashPassword(password, user ? user.salt : "00000000000000000000000000000000");
  const ok = Boolean(user && user.status !== "blocked" && crypto.timingSafeEqual(Buffer.from(candidate, "hex"), Buffer.from(user.passwordHash, "hex")));
  if (!ok) {
    noteCustLoginFail(ip);
    hitsNote(loginRateHits, ip);
    return res.status(401).json({ error: CUST_GENERIC_LOGIN_ERROR });
  }
  noteCustLoginSuccess(ip);
  const token = newUserSession(db, user.id);
  logActivity(db, req, "user.login", user.phone);
  await saveDb();
  res.setHeader("Set-Cookie", `ms_user=${token}; ${cookieFlags(req, 7 * 24 * 3600)}`);
  res.json({ ok: true, user: safeUser(user) });
});

app.post("/api/auth/logout", requireUser, async (req, res) => {
  const db = await loadDb();
  const token = parseCookies(req).ms_user;
  if (token) delete db.userSessions[token];
  await saveDb();
  res.setHeader("Set-Cookie", `ms_user=; ${cookieFlags(req, 0)}`);
  res.json({ ok: true });
});

app.get("/api/user/overview", requireUser, async (req, res) => {
  const db = await loadDb();
  const myOrders = db.orders
    .filter((o) => o.userId === req.user.id)
    .slice(0, 100)
    .map((o) => ({
      id: o.id, productId: o.productId, productName: o.productName, price: o.price, type: o.type,
      status: o.status, createdAt: o.createdAt, refunded: Boolean(o.refunded),
      deliveredItem: o.status === "approved" && o.type === "auto" ? o.deliveredItem : null,
    }));
  res.json({
    user: safeUser(req.user),
    orders: myOrders,
    transactions: db.walletTransactions.filter((t) => t.userId === req.user.id).slice(0, 100),
    walletRequests: db.walletRequests.filter((w) => w.userId === req.user.id).slice(0, 50)
      .map((w) => ({ id: w.id, amount: w.amount, tid: w.tid, status: w.status, createdAt: w.createdAt })),
    settings: { easypaisaNumber: db.settings.easypaisaNumber, easypaisaTitle: db.settings.easypaisaTitle },
  });
});

/* Account order ka item dobara dekhna/copy karna — bilkul History wale
   claim ki tarah, magar yahan saboot login session hai aur order sirf
   apna hi khulta hai. */
app.post("/api/user/reveal", requireUser, async (req, res) => {
  const db = await loadDb();
  const order = db.orders.find((o) => o.id === String((req.body || {}).orderId || "").trim().toUpperCase());
  if (!order || order.userId !== req.user.id) {
    return res.status(404).json({ error: "Order nahi mila." });
  }
  if (order.status !== "approved") {
    return res.status(400).json({ error: "Ye order abhi approved nahi hai — delivery sirf approved order ki nazar aati hai." });
  }
  if (order.type !== "auto") {
    return res.json({ ok: true, deliveredItem: null, message: "Ye ek MANUAL service order hai jo confirm ho chuka hai — is ki delivery admin khud karega, yahan copy karne ke liye koi item nahi hai." });
  }
  res.json({ ok: true, deliveredItem: order.deliveredItem });
});

/* Add Fund — user amount + Easypaisa TID bhejta hai, request PENDING rehti
   hai; paisa wallet mein sirf admin ke approve karne par aata hai. */
app.post("/api/wallet/request", requireUser, async (req, res) => {
  const db = await loadDb();
  const amount = Number((req.body || {}).amount);
  const tid = String((req.body || {}).tid || "").trim();
  if (!Number.isInteger(amount) || amount < 1 || amount > 1000000) {
    return res.status(400).json({ error: "Sahi amount likhein (poora number, Rs. 1 se Rs. 1,000,000 tak)." });
  }
  if (tid.length < 5 || tid.length > 80) return res.status(400).json({ error: "Payment ke baad mili hui TID lazmi likhein." });
  if (db.walletRequests.some((w) => w.tid.toLowerCase() === tid.toLowerCase())) {
    return res.status(409).json({ error: "Ye TID pehle se submit ho chuki hai." });
  }
  const request = { id: uid("WAL"), userId: req.user.id, name: req.user.name, phone: req.user.phone, amount, tid, status: "pending", createdAt: Date.now(), decidedAt: null };
  db.walletRequests.unshift(request);
  logActivity(db, req, "wallet.request", request.id + " · " + req.user.phone + " · Rs. " + amount);
  await saveDb();
  res.json({ ok: true, requestId: request.id, status: request.status });
});

/* Wallet se khareed — balance, stock aur order ek hi loadDb/saveDb cycle
   mein check-and-set hote hain: pehle balance aur stock ki tasdeeq, phir
   ledger se debit, stock line used, aur order — sab ek sath. */
app.post("/api/purchase", requireUser, async (req, res) => {
  const db = await loadDb();
  const product = db.products.find((p) => p.id === String((req.body || {}).productId || ""));
  if (!product) return res.status(404).json({ error: "Product nahi mila." });
  const price = Math.round(Number(product.price));
  if (Number(req.user.balance || 0) < price) {
    return res.status(402).json({ error: "Wallet balance kam hai — pehle Add Fund karke balance barhayein." });
  }
  let item = null;
  if (product.type === "auto") {
    item = (db.stock[product.id] || []).find((s) => !s.used) || null;
    if (!item) return res.status(409).json({ error: "Ye product abhi out of stock hai." });
  }
  const debit = ledgerApply(db, req.user, "debit", price, "Purchase: " + product.name, {});
  if (!debit) return res.status(402).json({ error: "Wallet balance kam hai — pehle Add Fund karke balance barhayein." });
  const order = {
    id: uid("MS"),
    userId: req.user.id,
    productId: product.id, productName: product.name, price: product.price, type: product.type,
    buyerName: req.user.name, buyerPhone: req.user.phone, tid: "WALLET", paymentMethod: "wallet",
    status: "approved", deliveredItem: null, note: product.type === "auto" ? "Wallet purchase — automatic delivery" : "Wallet purchase — payment confirmed, admin service deliver karega",
    refunded: false,
    createdAt: Date.now(), decidedAt: Date.now(),
  };
  if (item) { item.used = true; item.orderId = order.id; order.deliveredItem = item.line; }
  debit.orderId = order.id;
  db.orders.unshift(order);
  logActivity(db, req, "purchase.complete", order.id + " · " + req.user.phone + " · Rs. " + price);
  await saveDb();
  res.json({ ok: true, order: { id: order.id, productName: order.productName, price: order.price, type: order.type, status: order.status, deliveredItem: order.deliveredItem }, balance: req.user.balance });
});

/* ------------------------------ Support API ------------------------------ */
app.post("/api/support", async (req, res) => {
  const db = await loadDb();
  const { name, phone, orderId, message } = req.body || {};
  const nm = String(name || "").trim();
  const ph = String(phone || "").trim();
  const msg = String(message || "").trim();
  const oid = String(orderId || "").trim().toUpperCase();
  if (!nm) return res.status(400).json({ error: "Apna naam likhein." });
  if (!ph) return res.status(400).json({ error: "Apna phone / WhatsApp number likhein." });
  if (!msg) return res.status(400).json({ error: "Apna message likhein." });
  if (msg.length > SUPPORT_MSG_MAX) return res.status(400).json({ error: "Message zyada lamba hai — " + SUPPORT_MSG_MAX + " characters ke andar likhein." });
  if (oid) {
    const ord = db.orders.find((o) => o.id === oid);
    if (!ord || ord.buyerPhone !== ph) {
      return res.status(400).json({ error: "Order ID aur phone number match nahi ho raha — Order ID check karein, ya Order ID khali chhor dein." });
    }
  }
  const ip = clientIp(req);
  if (hitsLimited(supportCreateHits, ip, 5, 60 * 60 * 1000)) {
    return res.status(429).json({ error: "Aap is ghante mein bohat zyada messages bhej chuke hain — kuch dair baad dobara koshish karein." });
  }
  hitsNote(supportCreateHits, ip);
  const ticket = {
    id: uid("SUP"), name: nm, phone: ph, orderId: oid || null,
    status: "open", createdAt: Date.now(), updatedAt: Date.now(),
    messages: [{ from: "buyer", text: msg, ts: Date.now() }],
  };
  db.tickets.unshift(ticket);
  await saveDb();
  res.json({ ok: true, ticketId: ticket.id });
});

app.post("/api/support/reply", async (req, res) => {
  const db = await loadDb();
  const { ticketId, phone, orderId, message } = req.body || {};
  const ph = String(phone || "").trim();
  const msg = String(message || "").trim();
  const oid = String(orderId || "").trim().toUpperCase() || null;
  if (!msg) return res.status(400).json({ error: "Apna jawab likhein." });
  if (msg.length > SUPPORT_MSG_MAX) return res.status(400).json({ error: "Message zyada lamba hai — " + SUPPORT_MSG_MAX + " characters ke andar likhein." });
  const ticket = db.tickets.find((t) => t.id === String(ticketId || "").trim().toUpperCase());
  if (!ticket || !buyerCanSeeTicket(ticket, ph, oid)) {
    return res.status(404).json({ error: "Ticket nahi mila — wahi phone number likhein jo message bhejte waqt diya tha." });
  }
  const ip = clientIp(req);
  if (hitsLimited(supportReplyHits, ip, 30, 60 * 60 * 1000)) {
    return res.status(429).json({ error: "Bohat zyada replies bhej diye hain — kuch dair baad dobara koshish karein." });
  }
  hitsNote(supportReplyHits, ip);
  ticket.messages.push({ from: "buyer", text: msg, ts: Date.now() });
  ticket.updatedAt = Date.now();
  if (ticket.status === "resolved") ticket.status = "open"; // buyer ki nayi baat par ticket dobara open
  await saveDb();
  res.json({ ok: true });
});

/* ------------------------------ Admin API -------------------------------- */
app.get("/api/admin/status", async (req, res) => {
  const db = await loadDb();
  res.json({ setupNeeded: !db.settings.adminHash, loggedIn: await isAdmin(req) });
});

app.post("/api/admin/setup", async (req, res) => {
  const db = await loadDb();
  if (db.settings.adminHash) return res.status(409).json({ error: "Admin password pehle se set hai — login karein." });
  const { password } = req.body || {};
  if (!password || String(password).length < 6) return res.status(400).json({ error: "Password kam az kam 6 characters ka rakhein." });
  db.settings.adminSalt = crypto.randomBytes(16).toString("hex");
  db.settings.adminHash = hashPassword(password, db.settings.adminSalt);
  logActivity(db, req, "admin.setup", "Admin password pehli dafa set hua");
  await saveDb();
  res.json({ ok: true });
});

app.post("/api/admin/login", async (req, res) => {
  const db = await loadDb();
  const { password } = req.body || {};
  if (!db.settings.adminHash) return res.status(409).json({ error: "Pehle admin password set karein." });
  const ip = clientIp(req);
  if (loginLocked(ip)) {
    logActivity(db, req, "login.failed", "Lockout ke doran login koshish");
    await saveDb();
    return res.status(401).json({ error: GENERIC_LOGIN_ERROR });
  }
  const attempt = hashPassword(password || "", db.settings.adminSalt);
  const ok = crypto.timingSafeEqual(Buffer.from(attempt, "hex"), Buffer.from(db.settings.adminHash, "hex"));
  if (!ok) {
    noteLoginFail(ip);
    logActivity(db, req, "login.failed", "Ghalat password se login koshish");
    await saveDb();
    return res.status(401).json({ error: GENERIC_LOGIN_ERROR });
  }
  noteLoginSuccess(ip);
  const token = newSession(db);
  logActivity(db, req, "login.success", "Admin login");
  await saveDb();
  res.setHeader("Set-Cookie", `ms_admin=${token}; ${cookieFlags(req, 7 * 24 * 3600)}`);
  res.json({ ok: true });
});

app.post("/api/admin/logout", requireAdmin, async (req, res) => {
  const db = await loadDb();
  const token = parseCookies(req).ms_admin;
  if (token) delete db.sessions[token];
  await saveDb();
  res.setHeader("Set-Cookie", `ms_admin=; ${cookieFlags(req, 0)}`);
  res.json({ ok: true });
});

app.post("/api/admin/change-password", requireAdmin, async (req, res) => {
  const db = await loadDb();
  const { currentPassword, newPassword } = req.body || {};
  if (!newPassword || String(newPassword).length < 6) return res.status(400).json({ error: "Naya password kam az kam 6 characters ka rakhein." });
  const attempt = hashPassword(currentPassword || "", db.settings.adminSalt);
  const ok = crypto.timingSafeEqual(Buffer.from(attempt, "hex"), Buffer.from(db.settings.adminHash, "hex"));
  if (!ok) return res.status(401).json({ error: "Mojooda password ghalat hai." });
  db.settings.adminSalt = crypto.randomBytes(16).toString("hex");
  db.settings.adminHash = hashPassword(newPassword, db.settings.adminSalt);
  logActivity(db, req, "password.changed", "Admin password change hua");
  await saveDb();
  res.json({ ok: true });
});

/* Saari sessions khatam — sirf is browser ko ek fresh session milta hai.
   Shak ho ke koi aur panel chala raha hai to yehi recovery lever hai. */
app.post("/api/admin/logout-all", requireAdmin, async (req, res) => {
  const db = await loadDb();
  const revoked = Object.keys(db.sessions).length;
  db.sessions = {};
  const token = newSession(db);
  logActivity(db, req, "sessions.revoked", revoked + " session(s) khatam, fresh login jari");
  await saveDb();
  res.setHeader("Set-Cookie", `ms_admin=${token}; ${cookieFlags(req, 7 * 24 * 3600)}`);
  res.json({ ok: true, revoked });
});

app.get("/api/admin/overview", requireAdmin, async (req, res) => {
  const db = await loadDb();
  res.json({
    settings: { storeName: db.settings.storeName, easypaisaNumber: db.settings.easypaisaNumber, easypaisaTitle: db.settings.easypaisaTitle, supportWhatsApp: db.settings.supportWhatsApp },
    products: db.products.map((p) => ({ ...p, stockLeft: p.type === "auto" ? stockLeft(db, p.id) : null, stockTotal: (db.stock[p.id] || []).length })),
    orders: db.orders.slice(0, 200),
    activity: db.activity.slice(0, 100),
    users: db.users.map((u) => ({ ...safeUser(u), orderCount: db.orders.filter((o) => o.userId === u.id).length })),
    walletRequests: db.walletRequests.slice(0, 200),
    stats: {
      users: db.users.length,
      pendingWalletRequests: db.walletRequests.filter((w) => w.status === "pending").length,
      walletRevenue: db.walletTransactions.filter((t) => t.type === "debit").reduce((n, t) => n + Number(t.amount || 0), 0),
      pendingOrders: db.orders.filter((o) => o.status === "pending").length,
    },
  });
});

/* --------------------------- Admin: Wallet ------------------------------- */
app.post("/api/admin/wallet/decide", requireAdmin, async (req, res) => {
  const db = await loadDb();
  const { requestId, action } = req.body || {};
  const w = db.walletRequests.find((x) => x.id === requestId);
  if (!w) return res.status(404).json({ error: "Wallet request nahi mili." });
  if (w.status !== "pending") return res.status(409).json({ error: "Is request ka faisla pehle ho chuka hai." });
  const user = db.users.find((u) => u.id === w.userId);
  if (!user) return res.status(404).json({ error: "Customer account nahi mila." });
  if (action === "approve") {
    ledgerApply(db, user, "credit", w.amount, "Wallet top-up approved", { requestId: w.id });
    w.status = "approved";
  } else if (action === "reject") {
    w.status = "rejected";
  } else {
    return res.status(400).json({ error: "Unknown action." });
  }
  w.decidedAt = Date.now();
  logActivity(db, req, "wallet." + w.status, w.id + " · " + user.phone + " · Rs. " + w.amount);
  await saveDb();
  res.json({ ok: true, status: w.status, balance: user.balance });
});

app.post("/api/admin/user/status", requireAdmin, async (req, res) => {
  const db = await loadDb();
  const { userId, status } = req.body || {};
  if (status !== "active" && status !== "blocked") return res.status(400).json({ error: "Status sirf 'active' ya 'blocked' ho sakta hai." });
  const user = db.users.find((u) => u.id === userId);
  if (!user) return res.status(404).json({ error: "User nahi mila." });
  user.status = status;
  if (status === "blocked") {
    // Block par us ki tamam sessions foran khatam — panel band.
    Object.keys(db.userSessions).forEach((k) => { if (db.userSessions[k].userId === user.id) delete db.userSessions[k]; });
  }
  logActivity(db, req, status === "blocked" ? "user.blocked" : "user.unblocked", user.name + " · " + user.phone);
  await saveDb();
  res.json({ ok: true, status: user.status });
});

app.post("/api/admin/product", requireAdmin, async (req, res) => {
  const db = await loadDb();
  const { id, name, category, price, description, type } = req.body || {};
  if (!name || !String(name).trim()) return res.status(400).json({ error: "Product ka naam lazmi hai." });
  const priceNum = Number(price);
  if (!Number.isFinite(priceNum) || priceNum < 0) return res.status(400).json({ error: "Sahi price likhein (sirf number)." });
  const ptype = type === "manual" ? "manual" : "auto";
  if (id) {
    const p = db.products.find((x) => x.id === id);
    if (!p) return res.status(404).json({ error: "Product nahi mila." });
    p.name = String(name).trim(); p.category = String(category || "General").trim() || "General";
    p.price = priceNum; p.description = String(description || ""); p.type = ptype;
    logActivity(db, req, "product.edit", p.name + " (Rs. " + p.price + ")");
  } else {
    const p = { id: uid("PROD"), name: String(name).trim(), category: String(category || "General").trim() || "General", price: priceNum, description: String(description || ""), type: ptype, createdAt: Date.now() };
    db.products.push(p);
    if (!db.stock[p.id]) db.stock[p.id] = [];
    logActivity(db, req, "product.create", p.name + " (Rs. " + p.price + ", " + p.type + ")");
  }
  await saveDb();
  res.json({ ok: true });
});

app.post("/api/admin/product/delete", requireAdmin, async (req, res) => {
  const db = await loadDb();
  const { id } = req.body || {};
  const victim = db.products.find((p) => p.id === id);
  db.products = db.products.filter((p) => p.id !== id);
  delete db.stock[id];
  logActivity(db, req, "product.delete", victim ? victim.name : id);
  await saveDb();
  res.json({ ok: true });
});

app.post("/api/admin/stock", requireAdmin, async (req, res) => {
  const db = await loadDb();
  const { productId, lines } = req.body || {};
  const product = db.products.find((p) => p.id === productId);
  if (!product) return res.status(404).json({ error: "Product nahi mila." });
  const newLines = String(lines || "").split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
  if (!newLines.length) return res.status(400).json({ error: "Kam az kam ek stock line likhein." });
  if (!db.stock[productId]) db.stock[productId] = [];
  newLines.forEach((line) => db.stock[productId].push({ line, used: false, orderId: null }));
  logActivity(db, req, "stock.add", product.name + " mein " + newLines.length + " lines add huin");
  await saveDb();
  res.json({ ok: true, added: newLines.length, stockLeft: stockLeft(db, productId) });
});

app.get("/api/admin/stock/:productId", requireAdmin, async (req, res) => {
  const db = await loadDb();
  const items = db.stock[req.params.productId] || [];
  res.json({ total: items.length, left: items.filter((s) => !s.used).length, items: items.map((s) => ({ line: s.line, used: s.used, orderId: s.orderId })) });
});

app.post("/api/admin/order/decide", requireAdmin, async (req, res) => {
  const db = await loadDb();
  const { orderId, action, note } = req.body || {};
  const order = db.orders.find((o) => o.id === orderId);
  if (!order) return res.status(404).json({ error: "Order nahi mila." });
  /* Wallet-paid APPROVED order ko bhi cancel kiya ja sakta hai — paisa
     buyer ke wallet mein auto-refund ho jata hai. (Delivered stock line
     wapas nahi aati: buyer usay dekh chuka hota hai.) */
  if (order.status === "approved" && action === "cancel" && order.userId && !order.refunded) {
    order.status = "cancelled";
    refundWalletOrder(db, order);
    if (note) order.note = String(note);
    order.decidedAt = Date.now();
    logActivity(db, req, "order.cancelled", order.id + " · " + order.productName + " · wallet refund Rs. " + order.price);
    await saveDb();
    return res.json({ ok: true, status: order.status, deliveredItem: order.deliveredItem, refunded: true });
  }
  if (order.status !== "pending") return res.status(409).json({ error: "Is order ka faisla pehle ho chuka hai." });
  if (action === "approve") {
    if (order.type === "auto") {
      const item = (db.stock[order.productId] || []).find((s) => !s.used);
      if (!item) return res.status(409).json({ error: "Stock khatam ho gaya hai — pehle stock add karein, ya order cancel karein." });
      item.used = true; item.orderId = order.id;
      order.deliveredItem = item.line;
    }
    order.status = "approved";
  } else if (action === "reject") {
    order.status = "rejected";
    refundWalletOrder(db, order); // wallet-paid tha to paisa wapas
  } else if (action === "cancel") {
    order.status = "cancelled";
    refundWalletOrder(db, order); // wallet-paid tha to paisa wapas
  } else {
    return res.status(400).json({ error: "Unknown action." });
  }
  if (note) order.note = String(note);
  order.decidedAt = Date.now();
  logActivity(db, req, "order." + order.status, order.id + " · " + order.productName + " · " + order.buyerPhone);
  await saveDb();
  res.json({ ok: true, status: order.status, deliveredItem: order.deliveredItem });
});

app.post("/api/admin/settings", requireAdmin, async (req, res) => {
  const db = await loadDb();
  const { storeName, easypaisaNumber, easypaisaTitle, supportWhatsApp } = req.body || {};
  if (storeName) db.settings.storeName = String(storeName).trim();
  if (easypaisaNumber) db.settings.easypaisaNumber = String(easypaisaNumber).trim();
  if (easypaisaTitle !== undefined) db.settings.easypaisaTitle = String(easypaisaTitle).trim();
  if (supportWhatsApp !== undefined) db.settings.supportWhatsApp = String(supportWhatsApp).trim();
  logActivity(db, req, "settings.changed", "Store settings update huin");
  await saveDb();
  res.json({ ok: true });
});

/* --------------------------- Admin: Support ------------------------------ */
app.get("/api/admin/support", requireAdmin, async (req, res) => {
  const db = await loadDb();
  res.json({ tickets: db.tickets });
});

app.post("/api/admin/support/reply", requireAdmin, async (req, res) => {
  const db = await loadDb();
  const { ticketId, message } = req.body || {};
  const msg = String(message || "").trim();
  if (!msg) return res.status(400).json({ error: "Reply likhein." });
  if (msg.length > SUPPORT_MSG_MAX) return res.status(400).json({ error: "Reply zyada lamba hai — " + SUPPORT_MSG_MAX + " characters ke andar likhein." });
  const ticket = db.tickets.find((t) => t.id === String(ticketId || "").trim().toUpperCase());
  if (!ticket) return res.status(404).json({ error: "Ticket nahi mila." });
  ticket.messages.push({ from: "admin", text: msg, ts: Date.now() });
  ticket.updatedAt = Date.now();
  logActivity(db, req, "support.reply", ticket.id + " · " + ticket.name + " · " + ticket.phone);
  await saveDb();
  res.json({ ok: true });
});

app.post("/api/admin/support/status", requireAdmin, async (req, res) => {
  const db = await loadDb();
  const { ticketId, status } = req.body || {};
  if (status !== "resolved" && status !== "open") return res.status(400).json({ error: "Status sirf 'resolved' ya 'open' ho sakta hai." });
  const ticket = db.tickets.find((t) => t.id === String(ticketId || "").trim().toUpperCase());
  if (!ticket) return res.status(404).json({ error: "Ticket nahi mila." });
  ticket.status = status;
  ticket.updatedAt = Date.now();
  logActivity(db, req, status === "resolved" ? "support.resolved" : "support.reopened", ticket.id + " · " + ticket.name + " · " + ticket.phone);
  await saveDb();
  res.json({ ok: true, status: ticket.status });
});

/* --------------------------------- Pages --------------------------------- */
const CSS = `
*{box-sizing:border-box}
::selection{background:rgba(168,85,247,.45);color:#fff}
html{scroll-behavior:smooth}
body{margin:0;font-family:'Manrope',system-ui,-apple-system,'Segoe UI',Roboto,sans-serif;background-color:#07060f;background-image:radial-gradient(900px 520px at 88% -10%,rgba(124,58,237,.30),rgba(124,58,237,0) 60%),radial-gradient(760px 480px at -12% 18%,rgba(168,85,247,.16),rgba(168,85,247,0) 60%),radial-gradient(820px 620px at 50% 118%,rgba(76,29,149,.22),rgba(76,29,149,0) 62%);background-attachment:fixed;color:#eceaf6;min-height:100vh}
a{color:#b79cff;text-decoration:none}
a:hover{text-decoration:underline}
header{position:sticky;top:0;z-index:40;background:rgba(9,7,18,.78);backdrop-filter:blur(14px);-webkit-backdrop-filter:blur(14px);border-bottom:1px solid rgba(167,139,250,.18);padding:14px 20px;display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px}
.logo{font-size:23px;font-weight:800;letter-spacing:.6px;color:#fff}
.logo span{background:linear-gradient(135deg,#a855f7,#e879f9);-webkit-background-clip:text;background-clip:text;color:transparent}
nav{display:flex;flex-wrap:wrap;align-items:center;justify-content:flex-end;row-gap:4px}
nav a{margin-left:8px;text-decoration:none;font-weight:700;font-size:14.5px;color:#cfc9ee;padding:7px 13px;border-radius:999px;transition:background .2s,color .2s;white-space:nowrap}
nav a:hover{background:rgba(139,92,246,.16);color:#fff;text-decoration:none}
.wrap{max-width:1080px;margin:0 auto;padding:26px 16px 64px}
.hero{position:relative;overflow:hidden;border-radius:22px;padding:36px 32px;margin:6px 0 4px;background:linear-gradient(135deg,rgba(124,58,237,.26),rgba(217,70,239,.09) 55%,rgba(255,255,255,.03));border:1px solid rgba(167,139,250,.28);box-shadow:0 18px 44px rgba(2,0,12,.45)}
.hero::after{content:"";position:absolute;width:340px;height:340px;right:-110px;top:-130px;border-radius:50%;background:radial-gradient(circle,rgba(217,70,239,.35),rgba(217,70,239,0) 65%);pointer-events:none}
.hero h1,.hero h2{position:relative;z-index:1;margin:0 0 10px;font-size:clamp(24px,4.6vw,37px);font-weight:800;line-height:1.16;letter-spacing:-.01em;max-width:640px}
.hero p{position:relative;z-index:1;margin:0;color:#c9c0ef;font-size:16px;line-height:1.6;max-width:620px}
.cats{display:flex;gap:8px;flex-wrap:wrap;margin:20px 0 16px}
.chip{border:1px solid rgba(167,139,250,.28);background:rgba(255,255,255,.04);color:#d9d3f5;padding:7px 15px;border-radius:999px;cursor:pointer;font-size:14px;font-weight:600;font-family:inherit;transition:all .2s}
.chip:hover{border-color:rgba(167,139,250,.55);background:rgba(139,92,246,.14)}
.chip.on{background:linear-gradient(135deg,#7c3aed,#a855f7);color:#fff;border-color:transparent;font-weight:800;box-shadow:0 6px 18px rgba(139,92,246,.35)}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(250px,100%),1fr));gap:18px}
.card{position:relative;overflow:hidden;background:linear-gradient(180deg,rgba(255,255,255,.055),rgba(255,255,255,.02));border:1px solid rgba(167,139,250,.18);border-radius:18px;padding:20px;display:flex;flex-direction:column;gap:10px;box-shadow:0 12px 30px rgba(2,0,12,.35);backdrop-filter:blur(10px);-webkit-backdrop-filter:blur(10px);transition:transform .22s,border-color .22s,box-shadow .22s;animation:rise .45s ease both}
.card::before{content:"";position:absolute;top:0;left:0;right:0;height:3px;background:linear-gradient(90deg,#7c3aed,#d946ef);opacity:.75}
.card:hover{transform:translateY(-4px);border-color:rgba(167,139,250,.5);box-shadow:0 20px 42px rgba(76,29,149,.35)}
.card h3{margin:0;font-size:17.5px;font-weight:800;line-height:1.3}
.cat{align-self:flex-start;font-size:11px;font-weight:700;color:#c4b5fd;text-transform:uppercase;letter-spacing:1.1px;background:rgba(139,92,246,.14);border:1px solid rgba(167,139,250,.28);padding:4px 10px;border-radius:999px}
.price{font-size:23px;font-weight:800;letter-spacing:-.01em;background:linear-gradient(90deg,#c4b5fd,#e879f9);-webkit-background-clip:text;background-clip:text;color:transparent}
.stock{display:inline-flex;align-items:center;gap:7px;align-self:flex-start;font-size:12.5px;font-weight:700;color:#4ade80;background:rgba(34,197,94,.10);border:1px solid rgba(74,222,128,.32);padding:4px 11px;border-radius:999px}
.stock::before{content:"";width:7px;height:7px;border-radius:50%;background:#4ade80;box-shadow:0 0 9px #4ade80;flex:none}
.stock.out{color:#fca5a5;background:rgba(239,68,68,.10);border-color:rgba(248,113,113,.35)}
.stock.out::before{background:#f87171;box-shadow:0 0 9px #f87171}
.desc{font-size:14px;color:#b3abdb;line-height:1.55;white-space:pre-wrap;flex:1}
.btn{background:linear-gradient(135deg,#7c3aed,#a855f7);color:#fff;border:0;border-radius:12px;padding:12px 20px;font-weight:800;cursor:pointer;font-size:15px;font-family:inherit;box-shadow:0 8px 22px rgba(139,92,246,.32);transition:transform .18s,box-shadow .18s,filter .18s}
.btn:hover:not(:disabled){transform:translateY(-1px);filter:brightness(1.08);box-shadow:0 12px 28px rgba(139,92,246,.42)}
.btn:active:not(:disabled){transform:translateY(0)}
.btn:disabled{background:rgba(255,255,255,.07);color:#8f88ad;cursor:not-allowed;box-shadow:none;border:1px solid rgba(255,255,255,.08)}
.btn.ghost{background:rgba(255,255,255,.03);color:#e9e5ff;border:1px solid rgba(167,139,250,.35);box-shadow:none}
.btn.ghost:hover:not(:disabled){background:rgba(139,92,246,.15);filter:none}
.btn.danger{background:linear-gradient(135deg,#b91c1c,#dc2626);color:#fff;box-shadow:0 8px 22px rgba(220,38,38,.28)}
.btn.small{padding:7px 13px;font-size:13px;border-radius:9px}
input,textarea,select{width:100%;background:rgba(255,255,255,.04);border:1px solid rgba(167,139,250,.24);color:#f2f0ff;border-radius:12px;padding:11px 13px;font-size:15px;margin:6px 0 12px;font-family:inherit;transition:border-color .18s,box-shadow .18s}
input::placeholder,textarea::placeholder{color:#7d76a3}
input:focus,textarea:focus,select:focus{outline:none;border-color:#a855f7;box-shadow:0 0 0 3px rgba(168,85,247,.22)}
select option{background:#17122b;color:#f2f0ff}
label{font-size:13px;color:#a79fd0;font-weight:700;letter-spacing:.02em}
.panel{background:linear-gradient(180deg,rgba(255,255,255,.05),rgba(255,255,255,.02));border:1px solid rgba(167,139,250,.18);border-radius:18px;padding:22px;margin:18px 0;box-shadow:0 14px 34px rgba(2,0,12,.35);backdrop-filter:blur(10px);-webkit-backdrop-filter:blur(10px)}
.panel h3{font-size:19px;font-weight:800}
.modal{position:fixed;inset:0;background:rgba(4,2,10,.72);backdrop-filter:blur(6px);-webkit-backdrop-filter:blur(6px);display:none;align-items:center;justify-content:center;padding:16px;z-index:60}
.modal.open{display:flex}
.modal .box{background:linear-gradient(180deg,#1b1533,#120d24);border:1px solid rgba(167,139,250,.35);border-radius:20px;max-width:480px;width:100%;padding:24px;max-height:92vh;overflow:auto;box-shadow:0 30px 70px rgba(0,0,0,.55);animation:rise .3s ease both}
.paybox{background:rgba(34,197,94,.07);border:1px solid rgba(74,222,128,.35);border-radius:14px;padding:15px;margin:10px 0;font-size:15px;line-height:1.55}
.paybox b{color:#4ade80}
.status{font-weight:800;padding:4px 11px;border-radius:999px;font-size:11.5px;letter-spacing:.04em;border:1px solid transparent}
.st-pending{background:rgba(245,158,11,.13);color:#fcd34d;border-color:rgba(252,211,77,.35)}
.st-approved{background:rgba(34,197,94,.12);color:#4ade80;border-color:rgba(74,222,128,.35)}
.st-rejected,.st-cancelled{background:rgba(239,68,68,.12);color:#fca5a5;border-color:rgba(248,113,113,.35)}
table{width:100%;border-collapse:collapse;font-size:14px}
th{color:#a79fd0;text-transform:uppercase;font-size:11.5px;letter-spacing:.08em;border-bottom:1px solid rgba(167,139,250,.28);padding:9px 8px;text-align:left;vertical-align:top}
td{border-bottom:1px solid rgba(255,255,255,.06);padding:9px 8px;text-align:left;vertical-align:top}
table tr:hover td{background:rgba(139,92,246,.05)}
.delivered{background:rgba(34,197,94,.07);border:1px dashed rgba(74,222,128,.5);border-radius:12px;padding:13px;word-break:break-all;font-size:16px}
.msg{padding:11px 15px;border-radius:12px;margin:10px 0;font-size:14px;border:1px solid transparent}
.msg.err{background:rgba(239,68,68,.12);color:#fecaca;border-color:rgba(248,113,113,.35)}
.msg.ok{background:rgba(34,197,94,.12);color:#bbf7d0;border-color:rgba(74,222,128,.35)}
footer{text-align:center;color:#8d85ad;padding:30px 20px 34px;font-size:13px;border-top:1px solid rgba(167,139,250,.16);margin-top:20px;background:linear-gradient(180deg,rgba(30,22,55,.18),rgba(12,8,27,.65))}
.footer-title{font-weight:800;color:#e9e3ff;font-size:15px;margin-bottom:7px}.footer-sub{color:#a79fc7;margin-bottom:16px}.footer-links{display:flex;justify-content:center;gap:10px;flex-wrap:wrap}.footer-link{display:inline-flex;align-items:center;gap:8px;padding:10px 15px;border-radius:12px;text-decoration:none!important;font-weight:800;border:1px solid rgba(167,139,250,.28);background:rgba(139,92,246,.10);color:#e9ddff!important;transition:transform .18s,border-color .18s,background .18s}.footer-link:hover{transform:translateY(-2px);border-color:rgba(196,181,253,.65);background:rgba(139,92,246,.2)}.footer-link.wa{border-color:rgba(74,222,128,.3);background:rgba(34,197,94,.09);color:#bbf7d0!important}.footer-link.channel{border-color:rgba(96,165,250,.3);background:rgba(59,130,246,.09);color:#bfdbfe!important}.footer-meta{margin-top:16px;color:#71698e;font-size:12px}
.guide{line-height:1.75;font-size:15px;color:#d5cff2}.guide b{color:#c4b5fd}
.hidden{display:none}
.txn{display:flex;justify-content:space-between;gap:10px;padding:9px 2px;border-bottom:1px solid rgba(255,255,255,.06);font-size:14px}
.txn .plus{color:#4ade80;font-weight:800;white-space:nowrap}.txn .minus{color:#fca5a5;font-weight:800;white-space:nowrap}
.balcard{display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap}
.thread{background:rgba(255,255,255,.03);border:1px solid rgba(167,139,250,.18);border-radius:14px;padding:15px;margin:12px 0}
.tmsg{border-radius:12px;padding:10px 13px;margin:8px 0;font-size:14px;white-space:pre-wrap;word-break:break-word;line-height:1.5}
.tmsg small{opacity:.75}
.tmsg.buyer{background:rgba(255,255,255,.05);border:1px solid rgba(255,255,255,.10)}
.tmsg.admin{background:rgba(139,92,246,.14);border:1px solid rgba(167,139,250,.38)}
tr.trow-open td{background:rgba(168,85,247,.10)}
@keyframes rise{from{opacity:0;transform:translateY(10px)}to{opacity:1;transform:translateY(0)}}
@media (max-width:640px){
header{padding:12px 14px}.logo{font-size:20px}nav a{margin-left:2px;padding:6px 9px;font-size:13.5px}
.wrap{padding:18px 12px 52px}.hero{padding:26px 20px;border-radius:18px}
.panel{padding:17px;border-radius:16px}
table{font-size:13px}td,th{padding:7px 6px}
table{display:block;overflow-x:auto;-webkit-overflow-scrolling:touch}
.btn{padding:12px 16px}
}
@media (prefers-reduced-motion:reduce){*{animation:none!important;transition:none!important}}
`;

const SITE_URL = "https://store.manimode.site";
const META_KEYWORDS = "MANI STORE, Mani Mode, digital store Pakistan, Easypaisa digital products, buy digital products online Pakistan, auto delivery store";
const DEFAULT_META_DESC = "MANI STORE by Mani Mode — buy digital products in Pakistan with Easypaisa. Auto delivery on-screen after payment confirmation, wallet top-ups, order tracking, purchase history and support.";

function pageShell(title, storeName, body, opts) {
  opts = opts || {};
  const pagePath = opts.path || "/";
  const canonical = SITE_URL + pagePath;
  const desc = opts.description || DEFAULT_META_DESC;
  const robots = opts.robots || "index,follow";
  const jsonLd = opts.jsonLd ? `<script type="application/ld+json">${JSON.stringify(opts.jsonLd).replace(/</g, "\\u003c")}</script>` : "";
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title><meta name="description" content="${esc(desc)}"><meta name="keywords" content="${META_KEYWORDS}"><meta name="robots" content="${robots}"><link rel="canonical" href="${canonical}"><meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(desc)}"><meta property="og:type" content="website"><meta property="og:url" content="${canonical}"><meta property="og:site_name" content="${esc(storeName)}"><meta name="twitter:card" content="summary"><meta name="twitter:title" content="${esc(title)}"><meta name="twitter:description" content="${esc(desc)}"><meta name="theme-color" content="#0a0618"><link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100'%3E%3Cdefs%3E%3ClinearGradient id='g' x1='0' y1='0' x2='1' y2='1'%3E%3Cstop offset='0' stop-color='%237c3aed'/%3E%3Cstop offset='1' stop-color='%23d946ef'/%3E%3C/linearGradient%3E%3C/defs%3E%3Crect width='100' height='100' rx='24' fill='url(%23g)'/%3E%3Ctext x='50' y='70' font-size='56' text-anchor='middle' fill='white' font-family='sans-serif' font-weight='bold'%3EM%3C/text%3E%3C/svg%3E"><link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin><link href="https://fonts.googleapis.com/css2?family=Manrope:wght@400;600;700;800&display=swap" rel="stylesheet"><style>${CSS}</style>${jsonLd}</head><body>
<header><div class="logo">${esc(storeName)} <span>✦</span></div><nav><a href="/">Store</a><a href="/track">Track Order</a><a href="/history">History</a><a href="/support">Support</a><span id="authNav"></span></nav></header>
<div class="wrap">${body}</div><footer><div class="footer-title">${esc(storeName)} — By ${DEVELOPER}</div><div class="footer-sub">Need help? Contact our support team or follow our official WhatsApp channel.</div><div class="footer-links"><a class="footer-link wa" href="https://wa.me/923317568033" target="_blank" rel="noopener noreferrer" aria-label="WhatsApp support +923317568033">✆ WhatsApp Support · +923317568033</a><a class="footer-link channel" href="https://whatsapp.com/channel/0029Vb60cZWI1rcauQ1lpn0Y" target="_blank" rel="noopener noreferrer" aria-label="Join ${esc(storeName)} WhatsApp channel">◉ Join WhatsApp Channel</a><a class="footer-link" href="/support">✉ Support Tickets</a><a class="footer-link" href="/history">📜 My History</a></div><div class="footer-meta">Payments via Easypaisa · TID verification by store admin · Official updates on WhatsApp</div></footer><script>
function copyDone(btn){if(!btn)return;var old=btn.textContent;btn.textContent='Copied ✓';btn.disabled=true;setTimeout(function(){btn.textContent=old;btn.disabled=false;},1600);}
function copyText(txt,btn){
  function fallback(){var ta=document.createElement('textarea');ta.value=txt;ta.style.position='fixed';ta.style.opacity='0';document.body.appendChild(ta);ta.focus();ta.select();try{document.execCommand('copy');}catch(e){}document.body.removeChild(ta);copyDone(btn);}
  if(navigator.clipboard&&window.isSecureContext){navigator.clipboard.writeText(txt).then(function(){copyDone(btn);},fallback);}else{fallback();}
}
function copyEl(id,btn){var el=document.getElementById(id);if(el)copyText(el.textContent.trim(),btn);}
(function(){
  var nav=document.getElementById('authNav');if(!nav)return;
  fetch('/api/auth/me').then(function(r){return r.json();}).then(function(j){
    if(j&&j.loggedIn&&j.user){
      nav.innerHTML='<a href="/account" style="background:rgba(34,197,94,.13);border:1px solid rgba(74,222,128,.4);color:#bbf7d0">💰 Rs. '+Number(j.user.balance||0)+'</a><a href="/account">My Account</a>';
    }else{
      nav.innerHTML='<a href="/login">Login</a><a href="/login#register">Register</a>';
    }
  }).catch(function(){});
})();
</script></body></html>`;
}

app.get("/", async (req, res) => {
  const db = await loadDb();
  const cats = [...new Set(db.products.map((p) => p.category))];
  const cards = db.products.map((p) => {
    const left = p.type === "auto" ? stockLeft(db, p.id) : null;
    const out = p.type === "auto" && left <= 0;
    return `<div class="card" data-cat="${esc(p.category)}">
      <div class="cat">${esc(p.category)} · ${p.type === "auto" ? "Auto Delivery" : "Manual Service"}</div>
      <h3>${esc(p.name)}</h3>
      <div class="desc">${esc(p.description || "")}</div>
      <div class="price">Rs. ${esc(p.price)}</div>
      ${p.type === "auto" ? `<div class="stock ${out ? "out" : ""}">${out ? "Out of stock" : left + " available"}</div>` : `<div class="stock">Service — delivered by admin</div>`}
      <button class="btn" ${out ? "disabled" : ""} onclick="openBuy('${p.id}','${esc(p.name).replace(/'/g, "\\'")}',${Number(p.price)})">${out ? "Out of Stock" : "Buy Now"}</button>
    </div>`;
  }).join("");
  const body = `
    <section class="hero"><h1>Digital products, delivered automatically after payment confirmation.</h1>
    <p>Pay with Easypaisa, submit your TID, and track your order here — auto products are delivered on-screen as soon as the admin confirms your payment.</p>
    <p style="margin-top:16px;position:relative;z-index:1"><a class="btn" href="/login" id="heroFundBtn" style="display:inline-block;text-decoration:none">＋ Add Fund</a> <a class="btn ghost" href="/login" id="heroAcctBtn" style="display:inline-block;text-decoration:none">Login / Sign Up</a></p></section>
    <div id="walletStrip"></div>
    <div class="cats"><button class="chip on" onclick="filterCat(this,'')">All</button>${cats.map((c) => `<button class="chip" onclick="filterCat(this,'${esc(c).replace(/'/g, "\\'")}')">${esc(c)}</button>`).join("")}</div>
    <div class="grid" id="grid">${cards || "<p>No products yet.</p>"}</div>
    <div class="modal" id="buyModal"><div class="box">
      <h3 id="buyTitle" style="margin-top:0"></h3>
      <div class="paybox">Easypaisa par payment bhejein:<br>Number: <b id="payNum">${esc(db.settings.easypaisaNumber)}</b> <button type="button" class="btn small" onclick="copyEl('payNum',this)">📋 Copy</button><br>Account Title: <b>${esc(db.settings.easypaisaTitle)}</b><br>Amount: <b id="buyAmount"></b><br><small>Payment ke baad mili hui <b>TID</b> neeche lazmi likhein. Admin TID verify karke order approve karega — koi auto-detection nahi hota, is liye TID sahi likhein.</small></div>
      <div id="buyMsg"></div>
      <label>Your name</label><input id="bName" autocomplete="name">
      <label>Your phone / WhatsApp</label><input id="bPhone" autocomplete="tel">
      <label>Easypaisa TID</label><input id="bTid" placeholder="e.g. 12345678901">
      <button class="btn" id="buySubmit">Submit Order</button>
      <button class="btn ghost" onclick="closeBuy()">Cancel</button>
      <div id="walletBox" style="margin-top:14px"></div>
    </div></div>
    <script>
      let buyId=null,buyPrice=0;
      function filterCat(el,cat){document.querySelectorAll('.chip').forEach(c=>c.classList.remove('on'));el.classList.add('on');document.querySelectorAll('#grid .card').forEach(card=>{card.style.display=(!cat||card.dataset.cat===cat)?'':'none';});}
      function openBuy(id,name,price){buyId=id;buyPrice=price;document.getElementById('buyTitle').textContent=name;document.getElementById('buyAmount').textContent='Rs. '+price;document.getElementById('buyMsg').innerHTML='';document.getElementById('buyModal').classList.add('open');loadWalletBox();}
      async function loadWalletBox(){
        const box=document.getElementById('walletBox');box.innerHTML='';
        try{
          const r=await fetch('/api/auth/me');const j=await r.json();
          if(j&&j.loggedIn){
            box.innerHTML='<div class="paybox" style="background:rgba(139,92,246,.08);border-color:rgba(167,139,250,.4)"><b style="color:#c4b5fd">💰 Wallet se khareedein</b><br>Aap ka balance: <b>Rs. '+Number(j.user.balance||0)+'</b><br><small>Balance se payment foran kat jayegi aur AUTO product usi waqt yahin deliver ho jayega — TID ki zaroorat nahi.</small><br><button type="button" class="btn" style="margin-top:8px" onclick="buyWithWallet()">Wallet Se Buy Karein</button> <span id="walletMsg"></span></div>';
          }else{
            box.innerHTML='<p style="color:#8fa1c7;font-size:14px">Account hai to <a href="/login">login</a> karke wallet balance se foran bhi khareed sakte hain — ya upar TID wala tareeqa use karein.</p>';
          }
        }catch(e){}
      }
      async function buyWithWallet(){
        const m=document.getElementById('walletMsg');
        const r=await fetch('/api/purchase',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({productId:buyId})});
        const j=await r.json();
        if(!r.ok){m.innerHTML='<span style="color:#fca5a5">'+j.error+(r.status===402?' <a href="/account">Add Fund karein →</a>':'')+'</span>';return;}
        const msg=document.getElementById('buyMsg');
        if(j.order.type==='auto'){msg.innerHTML='<div class="msg ok">Wallet se khareed ho gayi! Order ID: <b>'+j.order.id+'</b></div><p>Your delivery:</p><div class="delivered" id="walletItem"></div><button class="btn small" style="margin-top:8px" onclick="copyEl(\\'walletItem\\',this)">📋 Copy Item</button><p style="color:#8fa1c7;font-size:14px">Item baad mein bhi <a href="/account">My Account</a> aur <a href="/history">History</a> se copy kar sakte hain. Naya balance: <b>Rs. '+j.balance+'</b></p>';document.getElementById('walletItem').textContent=j.order.deliveredItem||'';}
        else{msg.innerHTML='<div class="msg ok">Wallet se order confirm ho gaya! Order ID: <b>'+j.order.id+'</b><br>Admin jald service deliver karega. Naya balance: <b>Rs. '+j.balance+'</b></div>';}
        document.getElementById('walletBox').innerHTML='';
      }
      function closeBuy(){document.getElementById('buyModal').classList.remove('open');}
      document.getElementById('buySubmit').onclick=async()=>{
        const body={productId:buyId,buyerName:document.getElementById('bName').value,buyerPhone:document.getElementById('bPhone').value,tid:document.getElementById('bTid').value};
        const r=await fetch('/api/order',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
        const j=await r.json();
        const msg=document.getElementById('buyMsg');
        if(!r.ok){msg.innerHTML='<div class="msg err">'+j.error+'</div>';return;}
        msg.innerHTML='<div class="msg ok">Order lag gaya! Aap ka Order ID: <b>'+j.orderId+'</b><br>Ye ID sambhal lein — <a href="/track">Track Order</a> page par ID aur apne phone number se delivery check karein. Admin ke approve karte hi auto product yahin nazar aayega.</div>';
        document.getElementById('buySubmit').disabled=true;
      };
      (async()=>{
        function escS(s){const d=document.createElement('div');d.textContent=s==null?'':s;return d.innerHTML;}
        try{
          const r=await fetch('/api/auth/me');const j=await r.json();
          const strip=document.getElementById('walletStrip');
          if(j&&j.loggedIn){
            document.getElementById('heroFundBtn').href='/account#funds';
            const hb=document.getElementById('heroAcctBtn');hb.href='/account';hb.textContent='My Account';
            strip.innerHTML='<div class="panel balcard" style="margin-top:16px"><div><small style="color:#a79fd0;font-weight:700;letter-spacing:.06em">💰 WALLET BALANCE</small><div class="price" style="font-size:30px">Rs. '+Number(j.user.balance||0)+'</div><div style="color:#8fa1c7;font-size:14px">'+escS(j.user.name)+' — wallet se kisi bhi product par Buy Now dabayein, paisa balance se kat jayega.</div></div><a class="btn" href="/account#funds" style="text-decoration:none">＋ Add Fund</a></div>';
          }else{
            strip.innerHTML='<div class="panel" style="margin-top:16px"><b>New here?</b> <span style="color:#c9c0ef">Free account banayein — wallet mein fund add karein aur balance se foran khareedein, baghair har dafa TID likhe.</span> <a href="/login#register">Create Account →</a></div>';
          }
        }catch(e){}
      })();
    </script>`;
  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "Store",
    name: db.settings.storeName,
    url: SITE_URL + "/",
    description: DEFAULT_META_DESC,
    brand: { "@type": "Brand", name: DEVELOPER },
    founder: { "@type": "Organization", name: DEVELOPER },
    currenciesAccepted: "PKR",
    paymentAccepted: "Easypaisa",
  };
  res.send(pageShell(db.settings.storeName + " — Digital Products, Delivered Automatically | By " + DEVELOPER, db.settings.storeName, body, { path: "/", jsonLd }));
});

app.get("/support", async (req, res) => {
  const db = await loadDb();
  const wa = db.settings.supportWhatsApp;
  const body = `
    <div class="panel"><h3 style="margin-top:0">🎧 Support — Message Bhejein</h3>
    <p style="color:#8fa1c7">Payment, delivery ya order ke baray mein koi bhi masla ho to yahan message bhejein. Admin ka jawab aap ko <a href="/track">Track Order</a> page par — apna Order ID aur phone number likhne par — isi conversation mein nazar aayega.</p>
    ${wa ? `<p style="color:#8fa1c7">Jaldi rabta chahiye to Support WhatsApp: <b>${esc(wa)}</b></p>` : ""}
    <div id="supMsg"></div>
    <label>Aap ka naam</label><input id="supName" autocomplete="name">
    <label>Phone / WhatsApp number (jo order karte waqt diya tha)</label><input id="supPhone" autocomplete="tel">
    <label>Order ID (agar hai to — na ho to khali chhor dein)</label><input id="supOrder" placeholder="MS-XXXXXXXX">
    <label>Message</label><textarea id="supText" rows="5" maxlength="1000" placeholder="Apna masla tafseel se likhein..."></textarea>
    <button class="btn" id="supSend">Send Message</button>
    </div>
    <script>
      document.getElementById('supSend').onclick=async()=>{
        const body={name:document.getElementById('supName').value,phone:document.getElementById('supPhone').value,orderId:document.getElementById('supOrder').value,message:document.getElementById('supText').value};
        const r=await fetch('/api/support',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
        const j=await r.json();const out=document.getElementById('supMsg');
        if(!r.ok){out.innerHTML='<div class="msg err">'+j.error+'</div>';return;}
        out.innerHTML='<div class="msg ok">Message bhej diya gaya! Aap ka Ticket: <b>'+j.ticketId+'</b><br>Ye number sambhal lein. Admin ka jawab dekhne ke liye <a href="/track">Track Order</a> page par apna Order ID aur phone number likhein — conversation wahan nazar aayegi.</div>';
        document.getElementById('supText').value='';
        document.getElementById('supSend').disabled=true;
      };
    </script>`;
  res.send(pageShell("Support — " + db.settings.storeName + " | By " + DEVELOPER, db.settings.storeName, body, { path: "/support", description: "MANI STORE support — send a message about your payment, delivery or order and get help from the store admin." }));
});

app.get("/track", async (req, res) => {
  const db = await loadDb();
  const wa = db.settings.supportWhatsApp;
  const body = `
    <div class="panel"><h3 style="margin-top:0">Track Your Order</h3>
    <label>Order ID</label><input id="tId" placeholder="MS-XXXXXXXX">
    <label>Phone number (jo order karte waqt diya tha)</label><input id="tPhone">
    <button class="btn" onclick="track()">Check Status</button>
    <div id="tOut"></div>
    <p style="color:#8fa1c7;font-size:14px">📜 Delivery wali screen kho gayi thi ya purana order chahiye? <a href="/history">History page</a> par sirf apna phone number likh kar apne tamam orders dekh sakte hain — approved order ka item wahan se dobara copy bhi ho jayega.</p>
    <p style="color:#8fa1c7;font-size:14px">Delivery ya payment ka koi masla ho to <a href="/support">Support ko naya message bhejein</a> — admin ka jawab isi page par, apne order ke neeche, conversation ki shakal mein nazar aayega.</p></div>
    <script>
      let lastOrder='',lastPhone='';
      async function track(){
        lastOrder=document.getElementById('tId').value;lastPhone=document.getElementById('tPhone').value;
        const r=await fetch('/api/track',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({orderId:lastOrder,phone:lastPhone})});
        const j=await r.json();const out=document.getElementById('tOut');
        if(!r.ok){out.innerHTML='<div class="msg err">'+j.error+'</div>';return;}
        let h='<p><b>'+j.productName+'</b> — Rs. '+j.price+'<br>Status: <span class="status st-'+j.status+'">'+j.status.toUpperCase()+'</span></p>';
        if(j.status==='pending')h+='<p style="color:#8fa1c7">Aap ki TID verify ho rahi hai. Admin ke approve karte hi delivery yahin nazar aayegi.</p>';
        if(j.status==='approved'&&j.type==='auto')h+='<p>Your delivery:</p><div class="delivered" id="trackItem">'+esc(j.deliveredItem||'')+'</div><button class="btn small" style="margin-top:8px" onclick="copyEl(\\'trackItem\\',this)">📋 Copy Item</button>';
        if(j.status==='approved'&&j.type==='manual')h+='<div class="msg ok">Order confirmed! Admin jald aap se rabta karke service deliver karega.${wa ? " Support WhatsApp: " + esc(wa) : ""}</div>';
        if(j.note)h+='<p>Note: '+j.note+'</p>';
        if(j.status==='rejected'||j.status==='cancelled')h+='<p style="color:#ff9a9a">Ye order '+j.status+' ho gaya hai. Masla ho to support se rabta karein.</p>';
        if(j.tickets&&j.tickets.length){
          h+='<h4 style="margin:20px 0 4px">💬 Support Conversation</h4>';
          j.tickets.forEach(function(t){
            h+='<div class="thread"><div><b>Ticket '+t.id+'</b>'+(t.orderId?' · Order '+t.orderId:'')+' · <span class="status '+(t.status==='open'?'st-pending':'st-approved')+'">'+t.status.toUpperCase()+'</span></div>';
            t.messages.forEach(function(m){h+='<div class="tmsg '+(m.from==='admin'?'admin':'buyer')+'"><small>'+(m.from==='admin'?'Support (Admin)':'Aap')+' · '+new Date(m.ts).toLocaleString()+'</small><br>'+esc(m.text)+'</div>';});
            h+='<textarea id="rep-'+t.id+'" rows="2" maxlength="1000" placeholder="Apna jawab likhein..."></textarea><button class="btn small" onclick="replyTicket(\\''+t.id+'\\',\\''+(t.orderId||'')+'\\')">Reply Bhejein</button></div>';
          });
        }
        out.innerHTML=h;
      }
      async function replyTicket(ticketId,orderId){
        const ta=document.getElementById('rep-'+ticketId);
        const r=await fetch('/api/support/reply',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({ticketId:ticketId,phone:lastPhone,orderId:orderId,message:ta.value})});
        const j=await r.json();
        if(!r.ok){alert(j.error||'Reply nahi bheja ja saka.');return;}
        track();
      }
      function esc(s){const d=document.createElement('div');d.textContent=s==null?'':s;return d.innerHTML;}
    </script>`;
  res.send(pageShell("Track Your Order — " + db.settings.storeName + " | By " + DEVELOPER, db.settings.storeName, body, { path: "/track", description: "Track your MANI STORE order — enter your Order ID and phone number to see your delivery status and delivered item." }));
});

app.get("/history", async (req, res) => {
  const db = await loadDb();
  const body = `
    <div class="panel"><h3 style="margin-top:0">📜 Meri History — Purane Orders</h3>
    <p style="color:#8fa1c7">Wahi phone / WhatsApp number likhein jo order karte waqt diya tha — aap ke tamam orders yahan nazar aa jayenge. Agar delivery wali screen network ki wajah se kho gayi thi, to approved order ka item yahan se dobara dekh aur <b>copy</b> kar sakte hain.</p>
    <label>Phone / WhatsApp number</label><input id="hPhone" autocomplete="tel">
    <button class="btn" onclick="loadHistory()">Meri History Dekhein</button>
    <div id="hOut" style="margin-top:14px"></div></div>
    <script>
      let hPhoneVal='';
      function statusLabel(o){
        if(o.status==='pending')return '<span class="status st-pending">PENDING</span>';
        if(o.status==='approved')return o.type==='auto'?'<span class="status st-approved">APPROVED — DELIVERED</span>':'<span class="status st-approved">CONFIRMED</span>';
        if(o.status==='rejected')return '<span class="status st-rejected">REJECTED</span>';
        if(o.status==='cancelled')return '<span class="status st-cancelled">CANCELLED</span>';
        return esc(o.status.toUpperCase());
      }
      async function loadHistory(){
        hPhoneVal=document.getElementById('hPhone').value;
        const r=await fetch('/api/history',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({phone:hPhoneVal})});
        const j=await r.json();const out=document.getElementById('hOut');
        if(!r.ok){out.innerHTML='<div class="msg err">'+j.error+'</div>';return;}
        if(!j.orders.length){out.innerHTML='<div class="msg err">Is number par koi order nahi mila — wahi number likhein jo order karte waqt diya tha.</div>';return;}
        let h='<table><tr><th>Order ID</th><th>Product</th><th>Date</th><th>Price</th><th>Status</th><th></th></tr>';
        j.orders.forEach(function(o){
          h+='<tr><td><b>'+o.id+'</b></td><td>'+esc(o.productName)+'</td><td><small>'+new Date(o.createdAt).toLocaleString()+'</small></td><td>Rs. '+o.price+'</td><td>'+statusLabel(o)+'</td><td>';
          if(o.status==='approved'&&o.type==='auto')h+='<button class="btn small" onclick="toggleReveal(\\''+o.id+'\\')">View / Copy</button>';
          else if(o.status==='approved')h+='<small>Service confirmed — admin rabta karega</small>';
          h+='</td></tr>';
          if(o.status==='approved'&&o.type==='auto'){
            h+='<tr id="rev-'+o.id+'" class="hidden"><td colspan="6"><label>Isi order ka Order ID dobara likhein (upar isi row mein diya gaya hai):</label><input id="revId-'+o.id+'" placeholder="MS-XXXXXXXX"><button class="btn small" onclick="revealItem(\\''+o.id+'\\')">Item Dikhaein</button><div id="revOut-'+o.id+'" style="margin-top:8px"></div></td></tr>';
          }
        });
        h+='</table>';
        out.innerHTML=h;
      }
      function toggleReveal(id){document.getElementById('rev-'+id).classList.toggle('hidden');}
      async function revealItem(id){
        const typed=document.getElementById('revId-'+id).value;
        const out=document.getElementById('revOut-'+id);
        const r=await fetch('/api/history/reveal',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({phone:hPhoneVal,orderId:typed})});
        const j=await r.json();
        if(!r.ok){out.innerHTML='<div class="msg err">'+j.error+'</div>';return;}
        if(j.deliveredItem){
          out.innerHTML='<div class="delivered" id="item-'+id+'"></div><button class="btn small" style="margin-top:8px" onclick="copyEl(\\'item-'+id+'\\',this)">📋 Copy Item</button>';
          document.getElementById('item-'+id).textContent=j.deliveredItem;
        }else{
          out.innerHTML='<div class="msg ok">'+esc(j.message||'')+'</div>';
        }
      }
      function esc(s){const d=document.createElement('div');d.textContent=s==null?'':s;return d.innerHTML;}
    </script>`;
  res.send(pageShell("My Purchase History — " + db.settings.storeName + " | By " + DEVELOPER, db.settings.storeName, body, { path: "/history", description: "Your MANI STORE purchase history — view your past orders and copy your delivered items anytime, even if you lost the delivery screen." }));
});

async function renderAuthPage(req, res, mode) {
  const db = await loadDb();
  const body = `
    <div class="panel" style="max-width:520px;margin:24px auto"><h2 style="margin-top:0">Welcome to ${esc(db.settings.storeName)}</h2><h3 style="margin-top:0;color:#c4b5fd">👤 Customer Account</h3>
    <p style="color:#8fa1c7">Account se aap wallet mein fund add karke balance se foran khareed sakte hain. Bina account ke bhi Easypaisa TID se order ho jata hai — account sirf wallet ke liye hai.</p>
    <div class="cats"><button class="chip on" id="loginTab" onclick="tab('login')">Login</button><button class="chip" id="regTab" onclick="tab('register')">Create Account</button></div>
    <div id="authMsg"></div>
    <div id="loginForm">
      <label>Phone / WhatsApp number</label><input id="lPhone" autocomplete="tel" placeholder="03XX-XXXXXXX">
      <label>Password</label><input id="lPass" type="password" autocomplete="current-password">
      <button class="btn" onclick="submitLogin()">Login</button>
    </div>
    <div id="regForm" class="hidden">
      <label>Aap ka naam</label><input id="rName" autocomplete="name">
      <label>Phone / WhatsApp number (yehi aap ki pehchan hai)</label><input id="rPhone" autocomplete="tel" placeholder="03XX-XXXXXXX">
      <label>Password (kam az kam 6 characters)</label><input id="rPass" type="password" autocomplete="new-password">
      <button class="btn" onclick="submitRegister()">Create Account</button>
    </div>
    <p style="margin-top:14px"><a href="/">← Store par wapas</a></p></div>
    <script>
      function tab(t){document.getElementById('loginForm').classList.toggle('hidden',t!=='login');document.getElementById('regForm').classList.toggle('hidden',t!=='register');document.getElementById('loginTab').classList.toggle('on',t==='login');document.getElementById('regTab').classList.toggle('on',t==='register');document.getElementById('authMsg').innerHTML='';}
      if(location.hash==='#register'||location.pathname==='/register')tab('register');
      async function send(url,body){const r=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});const j=await r.json().catch(()=>({}));if(!r.ok)throw new Error(j.error||'Error');return j;}
      async function submitLogin(){try{await send('/api/auth/login',{phone:document.getElementById('lPhone').value,password:document.getElementById('lPass').value});location.href='/account';}catch(e){document.getElementById('authMsg').innerHTML='<div class="msg err">'+e.message+'</div>';}}
      async function submitRegister(){try{await send('/api/auth/register',{name:document.getElementById('rName').value,phone:document.getElementById('rPhone').value,password:document.getElementById('rPass').value});location.href='/account';}catch(e){document.getElementById('authMsg').innerHTML='<div class="msg err">'+e.message+'</div>';}}
      fetch('/api/auth/me').then(r=>r.json()).then(j=>{if(j&&j.loggedIn)location.href='/account';}).catch(()=>{});
    </script>`;
  if (mode === "register") {
    res.send(pageShell("Create Account — " + db.settings.storeName + " | By " + DEVELOPER, db.settings.storeName, body, { path: "/register", description: "Create your free MANI STORE account — top up your wallet with Easypaisa and buy digital products with instant auto delivery after confirmation." }));
  } else {
    res.send(pageShell("Login — " + db.settings.storeName + " | By " + DEVELOPER, db.settings.storeName, body, { path: "/login", description: "Login to your MANI STORE account to top up your wallet, add funds and buy digital products with instant auto delivery." }));
  }
}

app.get("/login", (req, res) => renderAuthPage(req, res, "login"));
app.get("/register", (req, res) => renderAuthPage(req, res, "register"));

app.get("/account", async (req, res) => {
  const db = await loadDb();
  const body = `
    <div id="acctGate" class="panel hidden"><h3 style="margin-top:0">👤 Login Lazmi Hai</h3>
    <p style="color:#8fa1c7">Apna wallet aur orders dekhne ke liye pehle login karein.</p>
    <a class="btn" href="/login">Login / Register</a></div>
    <div id="acctBox" class="hidden">
      <section class="hero"><h2 id="accWelcome">Welcome</h2><p>Wallet recharge karein, phir kisi bhi service par Buy Now dabayein — amount automatically balance se deduct hoga aur AUTO delivery foran screen par mil jayegi.</p></section>
      <div class="panel balcard"><div><small style="color:#a79fd0;font-weight:700;letter-spacing:.06em">💰 WALLET BALANCE</small><div class="price" id="accBalance" style="font-size:32px">Rs. 0</div><div id="accWho" style="color:#8fa1c7;font-size:14px"></div></div>
      <div><a class="btn" href="#funds">＋ Add Fund</a> <button class="btn ghost" onclick="logoutUser()">Logout</button></div></div>
      <div class="panel" id="funds"><h3 style="margin-top:0">＋ Add Fund — Wallet Mein Paisa Dalein</h3>
        <div class="paybox">Pehle Easypaisa par payment bhejein:<br>Number: <b id="accPayNum">${esc(db.settings.easypaisaNumber)}</b> <button type="button" class="btn small" onclick="copyEl('accPayNum',this)">📋 Copy</button><br>Account Title: <b>${esc(db.settings.easypaisaTitle)}</b><br><small>Payment ke baad mili hui <b>TID</b> neeche amount ke sath submit karein. Admin TID verify karke approve karega to paisa aap ke wallet mein aa jayega — personal Easypaisa par auto-detection nahi hota.</small></div>
        <div id="fundMsg"></div>
        <label>Amount (Rs.)</label><input id="fundAmount" type="number" min="1" step="1" placeholder="e.g. 500">
        <label>Easypaisa TID</label><input id="fundTid" placeholder="Payment ke baad mili hui TID">
        <button class="btn" onclick="requestFunds()">Submit Request</button>
        <h4 style="margin:20px 0 6px">Meri Fund Requests</h4><div id="accRequests"></div>
      </div>
      <div class="panel"><h3 style="margin-top:0">🛒 Services — Wallet Se Khareedein</h3><div id="accBuyMsg"></div><div class="grid" id="accServices"></div></div>
      <div class="panel"><h3 style="margin-top:0">🧾 Mere Orders</h3><div id="accOrders"></div>
        <p style="color:#8fa1c7;font-size:14px">Bina account wale (guest TID) orders yahan nahi aate — wo <a href="/history">History page</a> par phone number se milte hain.</p></div>
      <div class="panel"><h3 style="margin-top:0">📒 Wallet Ledger</h3><div id="accLedger"></div></div>
    </div>
    <script>
      function esc(s){const d=document.createElement('div');d.textContent=s==null?'':s;return d.innerHTML;}
      async function api(url,body){const r=await fetch(url,{method:body?'POST':'GET',headers:{'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined});const j=await r.json().catch(()=>({}));if(!r.ok){const e=new Error(j.error||'Error');e.status=r.status;throw e;}return j;}
      function stBadge(st,type){
        if(st==='pending')return '<span class="status st-pending">PENDING</span>';
        if(st==='approved')return type==='auto'?'<span class="status st-approved">DELIVERED</span>':'<span class="status st-approved">CONFIRMED</span>';
        if(st==='rejected')return '<span class="status st-rejected">REJECTED</span>';
        if(st==='cancelled')return '<span class="status st-cancelled">CANCELLED</span>';
        return esc(String(st).toUpperCase());
      }
      async function refresh(){
        let d;
        try{d=await api('/api/user/overview');}
        catch(e){document.getElementById('acctGate').classList.remove('hidden');document.getElementById('acctBox').classList.add('hidden');return;}
        document.getElementById('acctGate').classList.add('hidden');
        document.getElementById('acctBox').classList.remove('hidden');
        document.getElementById('accBalance').textContent='Rs. '+Number(d.user.balance||0);
        document.getElementById('accWho').textContent=d.user.name+' · '+d.user.phone;
        document.getElementById('accWelcome').textContent='Welcome, '+d.user.name;
        loadServices();
        document.getElementById('accRequests').innerHTML=d.walletRequests.length?d.walletRequests.map(w=>'<div class="txn"><span>Rs. '+w.amount+' · TID '+esc(w.tid)+'<br><small>'+new Date(w.createdAt).toLocaleString()+'</small></span>'+stBadge(w.status)+'</div>').join(''):'<p style="color:#8fa1c7">Abhi koi fund request nahi.</p>';
        document.getElementById('accOrders').innerHTML=d.orders.length?'<table><tr><th>Order</th><th>Product</th><th>Price</th><th>Status</th><th></th></tr>'+d.orders.map(o=>'<tr><td>'+o.id+'<br><small>'+new Date(o.createdAt).toLocaleString()+'</small></td><td>'+esc(o.productName)+'</td><td>Rs. '+o.price+'</td><td>'+stBadge(o.status,o.type)+(o.refunded?'<br><small>Refunded to wallet</small>':'')+'</td><td>'+(o.status==='approved'&&o.type==='auto'?'<button class="btn small" onclick="revealOrder(\\''+o.id+'\\',this)">View / Copy</button><div id="acc-rev-'+o.id+'" style="margin-top:6px"></div>':'')+'</td></tr>').join('')+'</table>':'<p style="color:#8fa1c7">Abhi koi order nahi — store se wallet se khareedein, order yahan aa jayega.</p>';
        document.getElementById('accLedger').innerHTML=d.transactions.length?d.transactions.map(t=>'<div class="txn"><span>'+esc(t.description)+'<br><small>'+new Date(t.createdAt).toLocaleString()+' · Balance: Rs. '+t.balanceAfter+'</small></span><span class="'+(t.type==='credit'?'plus':'minus')+'">'+(t.type==='credit'?'+':'−')+' Rs. '+t.amount+'</span></div>').join(''):'<p style="color:#8fa1c7">Abhi wallet mein koi movement nahi.</p>';
      }
      async function revealOrder(id,btn){
        const out=document.getElementById('acc-rev-'+id);
        try{
          const j=await api('/api/user/reveal',{orderId:id});
          if(j.deliveredItem){out.innerHTML='<div class="delivered" id="acc-item-'+id+'"></div><button class="btn small" style="margin-top:6px" onclick="copyEl(\\'acc-item-'+id+'\\',this)">📋 Copy Item</button>';document.getElementById('acc-item-'+id).textContent=j.deliveredItem;}
          else{out.innerHTML='<div class="msg ok">'+esc(j.message||'')+'</div>';}
        }catch(e){out.innerHTML='<div class="msg err">'+esc(e.message)+'</div>';}
      }
      async function requestFunds(){
        const out=document.getElementById('fundMsg');
        try{
          const j=await api('/api/wallet/request',{amount:Number(document.getElementById('fundAmount').value),tid:document.getElementById('fundTid').value});
          out.innerHTML='<div class="msg ok">Request bhej di gayi ('+j.requestId+') — admin ke approve karte hi paisa wallet mein aa jayega.</div>';
          document.getElementById('fundAmount').value='';document.getElementById('fundTid').value='';
          await refresh();
        }catch(e){out.innerHTML='<div class="msg err">'+esc(e.message)+'</div>';}
      }
      async function loadServices(){
        try{
          const r=await fetch('/api/products');const j=await r.json();
          document.getElementById('accServices').innerHTML=(j.products||[]).map(function(p){
            const out=p.type==='auto'&&p.stock<=0;
            return '<div class="card"><div class="cat">'+esc(p.category)+' · '+(p.type==='auto'?'Auto Delivery':'Manual Service')+'</div><h3>'+esc(p.name)+'</h3><div class="desc">'+esc(p.description||'')+'</div><div class="price">Rs. '+p.price+'</div>'+(p.type==='auto'?'<div class="stock '+(out?'out':'')+'">'+(out?'Out of stock':p.stock+' available')+'</div>':'<div class="stock">Service — delivered by admin</div>')+'<button class="btn" '+(out?'disabled':'')+' onclick="buyService(\\''+p.id+'\\')">'+(out?'Out of Stock':'Buy with Wallet')+'</button></div>';
          }).join('')||'<p style="color:#8fa1c7">Abhi koi service nahi.</p>';
        }catch(e){}
      }
      async function buyService(id){
        const out=document.getElementById('accBuyMsg');
        try{
          const j=await api('/api/purchase',{productId:id});
          if(j.order.type==='auto'){out.innerHTML='<div class="msg ok">Khareed ho gayi! Order '+j.order.id+' — naya balance Rs. '+j.balance+'</div><p>Your delivery:</p><div class="delivered" id="accBuyItem"></div><button class="btn small" style="margin-top:8px" onclick="copyEl(\\'accBuyItem\\',this)">📋 Copy Item</button>';document.getElementById('accBuyItem').textContent=j.order.deliveredItem||'';}
          else{out.innerHTML='<div class="msg ok">Order confirm ho gaya! Order '+j.order.id+' — admin jald service deliver karega. Naya balance: Rs. '+j.balance+'</div>';}
          await refresh();
        }catch(e){out.innerHTML='<div class="msg err">'+esc(e.message)+(e.status===402?' <a href="#funds">Add Fund karein →</a>':'')+'</div>';}
      }
      async function logoutUser(){try{await api('/api/auth/logout',{});}catch(e){}location.href='/';}
      refresh();
    </script>`;
  res.send(pageShell("My Account — " + db.settings.storeName + " | By " + DEVELOPER, db.settings.storeName, body, { path: "/account", robots: "noindex,nofollow", description: "Your MANI STORE account — wallet balance, add funds, your orders and wallet ledger." }));
});

app.get("/admin", async (req, res) => {
  const db = await loadDb();
  const body = `
  <div id="authBox" class="panel hidden">
    <h3 id="authTitle" style="margin-top:0">Admin</h3>
    <div id="authMsg"></div>
    <label>Admin password</label><input type="password" id="aPass" autocomplete="current-password">
    <button class="btn" id="authBtn">Login</button>
  </div>
  <div id="panelBox" class="hidden">
    <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px">
      <h2 style="margin:6px 0">Admin Panel</h2><button class="btn ghost small" onclick="logout()">Logout</button>
    </div>
    <div id="pMsg"></div>
    <div class="panel" id="adminStats" style="display:flex;gap:30px;flex-wrap:wrap"></div>
    <div class="panel"><h3 style="margin-top:0">📦 Products</h3><div id="prodList"></div>
      <h4>Add / Edit Product</h4>
      <input type="hidden" id="pId">
      <label>Name</label><input id="pName">
      <label>Category</label><input id="pCat" placeholder="e.g. AI Tools">
      <label>Price (PKR)</label><input id="pPrice" type="number" min="0">
      <label>Type</label><select id="pType"><option value="auto">AUTO — stock se auto delivery</option><option value="manual">MANUAL — service, khud deliver karni hai</option></select>
      <label>Description</label><textarea id="pDesc" rows="3"></textarea>
      <button class="btn" onclick="saveProduct()">Save Product</button>
      <button class="btn ghost" onclick="clearForm()">Clear</button>
    </div>
    <div class="panel"><h3 style="margin-top:0">🗄️ Stock (sirf AUTO products ke liye)</h3>
      <label>Product</label><select id="sProduct"></select>
      <label>Stock lines — har line = ek buyer ki delivery. Ek sath bohat si lines paste kar dein:</label>
      <textarea id="sLines" rows="6" placeholder="CODE-001&#10;CODE-002&#10;CODE-003"></textarea>
      <button class="btn" onclick="addStock()">Add Stock</button>
      <button class="btn ghost" onclick="viewStock()">View Stock</button>
      <div id="stockOut" style="margin-top:10px"></div>
    </div>
    <div class="panel"><h3 style="margin-top:0">🧾 Orders</h3><div id="orderList"></div></div>
    <div class="panel"><h3 style="margin-top:0">💰 Wallet Requests (Add Fund)</h3>
      <p style="color:#8fa1c7;font-size:14px">Customers wallet mein paisa dalne ke liye Easypaisa TID bhejte hain. Pehle apni Easypaisa app mein TID check karein — payment asal mein ayi ho to <b>Approve</b> dabayein, paisa usi waqt customer ke wallet mein chala jayega. Na ayi ho to <b>Reject</b>.</p>
      <div id="walletReqList"></div>
    </div>
    <div class="panel"><h3 style="margin-top:0">👥 Customers (Accounts)</h3>
      <p style="color:#8fa1c7;font-size:14px">Registered customers ki list — balance aur orders ke sath. Koi customer ghalat harkat kare to <b>Block</b> kar dein: wo login nahi kar sakega aur us ki sessions foran band ho jayengi.</p>
      <div id="userList"></div>
    </div>
    <div class="panel"><h3 style="margin-top:0">🎧 Support Messages</h3>
      <p style="color:#8fa1c7;font-size:14px">Buyers ke support messages yahan aate hain — naye sab se upar, <b>OPEN</b> wale highlighted hain. Ticket khol kar reply karein: aap ka jawab buyer ko us ke <b>Track Order</b> page par usi conversation mein nazar aayega. Masla hal ho jaye to <b>Mark Resolved</b> kar dein.</p>
      <div id="ticketList"></div>
      <div id="ticketDetail"></div>
    </div>
    <div class="panel"><h3 style="margin-top:0">⚙️ Store Settings</h3>
      <label>Store name</label><input id="setName">
      <label>Easypaisa number</label><input id="setNum">
      <label>Easypaisa account title</label><input id="setTitle">
      <label>Support WhatsApp (optional)</label><input id="setWa">
      <button class="btn" onclick="saveSettings()">Save Settings</button>
    </div>
    <div class="panel"><h3 style="margin-top:0">🔐 Security</h3>
      <h4>Password Change Karein</h4>
      <label>Mojooda password</label><input type="password" id="cpCur" autocomplete="current-password">
      <label>Naya password (kam az kam 6 characters — lamba aur mushkil rakhein)</label><input type="password" id="cpNew" autocomplete="new-password">
      <button class="btn" onclick="changePassword()">Change Password</button>
      <h4 style="margin-top:18px">Tamam Sessions Khatam Karein</h4>
      <p style="color:#8fa1c7;font-size:14px">Agar shak ho ke koi aur aap ka panel chala raha hai, to ye button dabayein — baqi tamam devices/browsers se admin logout ho jayega, sirf ye wala chalta rahega.</p>
      <button class="btn danger" onclick="logoutAll()">Log Out All Sessions</button>
    </div>
    <div class="panel"><h3 style="margin-top:0">🕵️ Activity Log</h3>
      <p style="color:#8fa1c7;font-size:14px">Panel ki har harkat yahan record hoti hai — login, product, stock, order ke faislay, settings. Koi ajnabi harkat nazar aye to foran password change karke "Log Out All Sessions" dabayein.</p>
      <div id="activityList"></div>
    </div>
    <div class="panel guide"><h3 style="margin-top:0">📖 Guide — Service / Product kaisy add karein</h3>
      <p><b>Step 1 — Product banayein:</b> Upar Products wale hisse mein naam, category, price aur description likhein.</p>
      <p><b>Step 2 — Type chunein:</b> <b>AUTO</b> ka matlab hai ke buyer ko cheez foran screen par mil jayegi — is ke liye Step 3 mein stock lazmi add karna hai. <b>MANUAL</b> ka matlab hai service hai jo aap khud deliver karenge (buyer ko sirf "order confirmed" nazar aayega).</p>
      <p><b>Step 3 — Stock add karein (sirf AUTO):</b> Stock wale hisse mein product chunein, aur har line mein ek deliverable likh kar paste kar dein (code, key, ya detail). Ek line sirf ek buyer ko jati hai.</p>
      <p><b>Step 4 — Order approve karein:</b> Buyer Easypaisa par payment karke TID deta hai. Orders wale hisse mein us ki TID apni Easypaisa app mein check karein — payment mil jaye to <b>Approve</b> dabayein: AUTO product ki stock line usi waqt buyer ko us ke Track Order page par nazar aa jayegi. Payment na mili ho to <b>Reject</b> kar dein.</p>
      <p><b>Note:</b> Easypaisa personal account par payment ka koi auto-pata nahi chalta — TID verify karna admin ka kaam hai. Yahi is system ka imandari wala tareeqa hai.</p>
      <p><b>Support messages:</b> Buyer store ke <b>Support</b> page se message bhejta hai. Wo messages panel ke <b>Support Messages</b> hisse mein aate hain — ticket khol kar wahi se reply karein, buyer ko jawab us ke Track Order page par nazar aayega. Masla hal ho jaye to ticket <b>Resolved</b> kar dein; buyer dobara likhe to ticket khud open ho jata hai.</p>
      <p><b>💰 Wallet system:</b> Customer chahe to <b>account</b> bana sakta hai (naam + phone + password). Wo Easypaisa par payment karke <b>Add Fund</b> request bhejta hai — wo requests panel ke <b>Wallet Requests</b> hisse mein aati hain. Pehle apni Easypaisa app mein TID lazmi check karein: payment ayi ho to <b>Approve</b> — paisa usi waqt us ke wallet mein chala jayega; na ayi ho to <b>Reject</b>. Customer phir wallet balance se foran khareed sakta hai — AUTO product usi waqt deliver ho jata hai, TID ki zaroorat nahi parti.</p>
      <p><b>Refund:</b> Wallet se bane order ko <b>Cancel</b> karein to paisa khud-ba-khud customer ke wallet mein wapas chala jata hai (ledger mein "Refund" entry ban jati hai). Guest (TID wale) orders par refund is system se nahi hota — un ka paisa aap khud wapas bhejte hain.</p>
      <p><b>Customers:</b> <b>Customers</b> hisse mein har registered customer ka balance aur orders nazar aate hain. Ghalat harkat par <b>Block</b> kar dein — wo login nahi kar sakega.</p>
      <p><b>🔐 Security note:</b> Admin password lamba aur mushkil rakhein aur <b>kisi ko na dein</b> — na dost ko, na customer ko. Waqt par <b>Activity Log</b> dekhte rahein: wahan har login aur har action record hota hai, koi aur panel chalaye to foran nazar aa jayega. Zara sa bhi shak ho to pehle <b>Log Out All Sessions</b> dabayein, phir <b>password change</b> kar dein.</p>
    </div>
  </div>
  <script>
    const $=id=>document.getElementById(id);
    function esc(s){const d=document.createElement('div');d.textContent=s==null?'':s;return d.innerHTML;}
    async function api(url,body){const r=await fetch(url,{method:body?'POST':'GET',headers:{'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined});const j=await r.json().catch(()=>({}));if(!r.ok)throw new Error(j.error||'Error');return j;}
    let products=[];
    async function init(){
      const st=await api('/api/admin/status');
      if(st.loggedIn){showPanel();return;}
      $('authBox').classList.remove('hidden');
      if(st.setupNeeded){$('authTitle').textContent='Admin Password Set Karein (pehli dafa)';$('authBtn').textContent='Set Password & Login';}
      $('authBtn').onclick=async()=>{
        try{
          if(st.setupNeeded){await api('/api/admin/setup',{password:$('aPass').value});}
          await api('/api/admin/login',{password:$('aPass').value});
          showPanel();
        }catch(e){$('authMsg').innerHTML='<div class="msg err">'+esc(e.message)+'</div>';}
      };
    }
    async function showPanel(){$('authBox').classList.add('hidden');$('panelBox').classList.remove('hidden');await refresh();}
    async function logout(){await api('/api/admin/logout',{});location.reload();}
    async function refresh(){
      const o=await api('/api/admin/overview');products=o.products;
      loadTickets();
      $('setName').value=o.settings.storeName;$('setNum').value=o.settings.easypaisaNumber;$('setTitle').value=o.settings.easypaisaTitle;$('setWa').value=o.settings.supportWhatsApp||'';
      $('prodList').innerHTML=products.length?'<table><tr><th>Name</th><th>Cat</th><th>Price</th><th>Type</th><th>Stock</th><th></th></tr>'+products.map(p=>'<tr><td>'+esc(p.name)+'</td><td>'+esc(p.category)+'</td><td>Rs. '+p.price+'</td><td>'+p.type+'</td><td>'+(p.type==='auto'?p.stockLeft+' / '+p.stockTotal:'—')+'</td><td><button class="btn ghost small" onclick="editP(\\''+p.id+'\\')">Edit</button> <button class="btn danger small" onclick="delP(\\''+p.id+'\\')">Delete</button></td></tr>').join('')+'</table>':'<p>No products yet.</p>';
      $('sProduct').innerHTML=products.filter(p=>p.type==='auto').map(p=>'<option value="'+p.id+'">'+esc(p.name)+' (stock: '+p.stockLeft+')</option>').join('')||'<option value="">No AUTO products</option>';
      $('orderList').innerHTML=o.orders.length?'<table><tr><th>Order</th><th>Product</th><th>Buyer</th><th>TID</th><th>Status</th><th>Action</th></tr>'+o.orders.map(od=>'<tr><td>'+od.id+'<br><small>'+new Date(od.createdAt).toLocaleString()+'</small></td><td>'+esc(od.productName)+'<br>Rs. '+od.price+'</td><td>'+esc(od.buyerName)+'<br>'+esc(od.buyerPhone)+'</td><td>'+(od.userId?'💰 WALLET<br>':'')+esc(od.tid)+'</td><td><span class="status st-'+od.status+'">'+od.status.toUpperCase()+'</span>'+(od.deliveredItem?'<br><small>Delivered: '+esc(od.deliveredItem)+'</small>':'')+(od.refunded?'<br><small>Wallet refund ho gaya</small>':'')+'</td><td>'+(od.status==='pending'?'<button class="btn small" onclick="decide(\\''+od.id+'\\',\\'approve\\')">Approve</button> <button class="btn danger small" onclick="decide(\\''+od.id+'\\',\\'reject\\')">Reject</button> <button class="btn ghost small" onclick="decide(\\''+od.id+'\\',\\'cancel\\')">Cancel</button>':(od.userId&&od.status==='approved'&&!od.refunded?'<button class=\"btn danger small" onclick="decide(\\''+od.id+'\\',\\'cancel\\')">Cancel + Refund</button>':''))+'</td></tr>').join('')+'</table>':'<p>No orders yet.</p>';
      $('activityList').innerHTML=o.activity&&o.activity.length?'<table><tr><th>Time</th><th>Action</th><th>Detail</th><th>IP</th></tr>'+o.activity.map(a=>'<tr><td><small>'+new Date(a.ts).toLocaleString()+'</small></td><td>'+esc(a.action)+'</td><td>'+esc(a.detail)+'</td><td><small>'+esc(a.ip)+'</small></td></tr>').join('')+'</table>':'<p>Abhi koi activity nahi.</p>';
      if(o.stats){$('adminStats').innerHTML='<div><small style="color:#a79fd0;font-weight:700;letter-spacing:.06em">REGISTERED CUSTOMERS</small><div class="price" style="font-size:28px">'+o.stats.users+'</div></div><div><small style="color:#a79fd0;font-weight:700;letter-spacing:.06em">PENDING FUND REQUESTS</small><div class="price" style="font-size:28px">'+o.stats.pendingWalletRequests+'</div></div><div><small style="color:#a79fd0;font-weight:700;letter-spacing:.06em">PENDING ORDERS</small><div class="price" style="font-size:28px">'+o.stats.pendingOrders+'</div></div><div><small style="color:#a79fd0;font-weight:700;letter-spacing:.06em">WALLET SALES</small><div class="price" style="font-size:28px">Rs. '+o.stats.walletRevenue+'</div></div>';}
      $('walletReqList').innerHTML=(o.walletRequests||[]).length?'<table><tr><th>Request</th><th>Customer</th><th>Amount</th><th>TID</th><th>Status</th><th>Action</th></tr>'+o.walletRequests.map(w=>'<tr><td>'+w.id+'<br><small>'+new Date(w.createdAt).toLocaleString()+'</small></td><td>'+esc(w.name)+'<br><small>'+esc(w.phone)+'</small></td><td>Rs. '+w.amount+'</td><td>'+esc(w.tid)+'</td><td><span class="status st-'+w.status+'">'+w.status.toUpperCase()+'</span></td><td>'+(w.status==='pending'?'<button class="btn small" onclick="decideWallet(\\''+w.id+'\\',\\'approve\\')">Approve</button> <button class="btn danger small" onclick="decideWallet(\\''+w.id+'\\',\\'reject\\')">Reject</button>':'')+'</td></tr>').join('')+'</table>':'<p>Abhi koi wallet request nahi.</p>';
      $('userList').innerHTML=(o.users||[]).length?'<table><tr><th>Customer</th><th>Phone</th><th>Balance</th><th>Orders</th><th>Joined</th><th>Status</th><th></th></tr>'+o.users.map(u=>'<tr><td>'+esc(u.name)+'</td><td>'+esc(u.phone)+'</td><td>Rs. '+u.balance+'</td><td>'+u.orderCount+'</td><td><small>'+new Date(u.createdAt).toLocaleString()+'</small></td><td>'+(u.status==='blocked'?'<span class="status st-rejected">BLOCKED</span>':'<span class="status st-approved">ACTIVE</span>')+'</td><td><button class="btn ghost small" onclick="setUserStatus(\\''+u.id+'\\',\\''+(u.status==='blocked'?'active':'blocked')+'\\')">'+(u.status==='blocked'?'Unblock':'Block')+'</button></td></tr>').join('')+'</table>':'<p>Abhi koi registered customer nahi.</p>';
    }
    function editP(id){const p=products.find(x=>x.id===id);if(!p)return;$('pId').value=p.id;$('pName').value=p.name;$('pCat').value=p.category;$('pPrice').value=p.price;$('pType').value=p.type;$('pDesc').value=p.description||'';window.scrollTo({top:0,behavior:'smooth'});}
    function clearForm(){['pId','pName','pCat','pPrice','pDesc'].forEach(i=>$(i).value='');}
    async function delP(id){if(!confirm('Product delete kar dein? Is ka stock bhi delete ho jayega.'))return;await api('/api/admin/product/delete',{id});await refresh();}
    async function saveProduct(){try{await api('/api/admin/product',{id:$('pId').value||undefined,name:$('pName').value,category:$('pCat').value,price:$('pPrice').value,type:$('pType').value,description:$('pDesc').value});$('pMsg').innerHTML='<div class="msg ok">Product save ho gaya.</div>';clearForm();await refresh();}catch(e){$('pMsg').innerHTML='<div class="msg err">'+esc(e.message)+'</div>';}}
    async function addStock(){try{const j=await api('/api/admin/stock',{productId:$('sProduct').value,lines:$('sLines').value});$('stockOut').innerHTML='<div class="msg ok">'+j.added+' lines add ho gayi. Ab stock bacha: '+j.stockLeft+'</div>';$('sLines').value='';await refresh();}catch(e){$('stockOut').innerHTML='<div class="msg err">'+esc(e.message)+'</div>';}}
    async function viewStock(){try{const j=await api('/api/admin/stock/'+$('sProduct').value);$('stockOut').innerHTML='<p>Total: '+j.total+' · Bacha: '+j.left+'</p>'+j.items.map(s=>'<div>'+(s.used?'✅':'🟢')+' '+esc(s.line)+(s.used?' → '+s.orderId:'')+'</div>').join('');}catch(e){$('stockOut').innerHTML='<div class="msg err">'+esc(e.message)+'</div>';}}
    async function decide(id,action){try{await api('/api/admin/order/decide',{orderId:id,action});await refresh();}catch(e){$('pMsg').innerHTML='<div class="msg err">'+esc(e.message)+'</div>';}}
    async function decideWallet(id,action){try{const j=await api('/api/admin/wallet/decide',{requestId:id,action});$('pMsg').innerHTML='<div class="msg ok">Wallet request '+j.status+' — customer balance ab Rs. '+j.balance+'</div>';await refresh();}catch(e){$('pMsg').innerHTML='<div class="msg err">'+esc(e.message)+'</div>';}}
    async function setUserStatus(id,status){try{await api('/api/admin/user/status',{userId:id,status});$('pMsg').innerHTML='<div class="msg ok">Customer '+status+' kar diya gaya.</div>';await refresh();}catch(e){$('pMsg').innerHTML='<div class="msg err">'+esc(e.message)+'</div>';}}
    async function saveSettings(){try{await api('/api/admin/settings',{storeName:$('setName').value,easypaisaNumber:$('setNum').value,easypaisaTitle:$('setTitle').value,supportWhatsApp:$('setWa').value});$('pMsg').innerHTML='<div class="msg ok">Settings save ho gayi.</div>';}catch(e){$('pMsg').innerHTML='<div class="msg err">'+esc(e.message)+'</div>';}}
    async function changePassword(){try{await api('/api/admin/change-password',{currentPassword:$('cpCur').value,newPassword:$('cpNew').value});$('pMsg').innerHTML='<div class="msg ok">Password change ho gaya.</div>';$('cpCur').value='';$('cpNew').value='';await refresh();}catch(e){$('pMsg').innerHTML='<div class="msg err">'+esc(e.message)+'</div>';}}
    async function logoutAll(){if(!confirm('Baqi tamam sessions khatam kar dein? Sirf ye wala browser login rahega.'))return;try{const j=await api('/api/admin/logout-all',{});$('pMsg').innerHTML='<div class="msg ok">'+j.revoked+' session(s) khatam ho gaye.</div>';await refresh();}catch(e){$('pMsg').innerHTML='<div class="msg err">'+esc(e.message)+'</div>';}}
    let tickets=[];
    async function loadTickets(){
      try{
        const j=await api('/api/admin/support');tickets=j.tickets||[];
        $('ticketList').innerHTML=tickets.length?'<table><tr><th>Ticket</th><th>Buyer</th><th>Order</th><th>Status</th><th>Updated</th><th></th></tr>'+tickets.map(t=>'<tr class="'+(t.status==='open'?'trow-open':'')+'"><td>'+t.id+'</td><td>'+esc(t.name)+'<br><small>'+esc(t.phone)+'</small></td><td>'+(t.orderId||'—')+'</td><td><span class="status '+(t.status==='open'?'st-pending':'st-approved')+'">'+t.status.toUpperCase()+'</span></td><td><small>'+new Date(t.updatedAt).toLocaleString()+'</small></td><td><button class="btn ghost small" onclick="openTicket(\\''+t.id+'\\')">Open</button></td></tr>').join('')+'</table>':'<p>Abhi koi support message nahi.</p>';
      }catch(e){/* panel ke baqi hisse chalte rahein */}
    }
    function openTicket(id){
      const t=tickets.find(x=>x.id===id);if(!t)return;
      $('ticketDetail').innerHTML='<div class="thread"><h4 style="margin:4px 0">Ticket '+t.id+' — '+esc(t.name)+' ('+esc(t.phone)+')'+(t.orderId?' · Order '+t.orderId:'')+'</h4>'
        +t.messages.map(m=>'<div class="tmsg '+(m.from==='admin'?'admin':'buyer')+'"><small>'+(m.from==='admin'?'Aap (Admin)':'Buyer')+' · '+new Date(m.ts).toLocaleString()+'</small><br>'+esc(m.text)+'</div>').join('')
        +'<textarea id="supReply" rows="3" maxlength="1000" placeholder="Buyer ke liye jawab likhein..."></textarea>'
        +'<button class="btn small" onclick="replySupport(\\''+t.id+'\\')">Send Reply</button> '
        +(t.status==='open'
          ?'<button class="btn ghost small" onclick="ticketStatus(\\''+t.id+'\\',\\'resolved\\')">Mark Resolved</button>'
          :'<button class="btn ghost small" onclick="ticketStatus(\\''+t.id+'\\',\\'open\\')">Reopen</button>')
        +'</div>';
    }
    async function replySupport(id){try{await api('/api/admin/support/reply',{ticketId:id,message:$('supReply').value});await loadTickets();openTicket(id);}catch(e){$('pMsg').innerHTML='<div class="msg err">'+esc(e.message)+'</div>';}}
    async function ticketStatus(id,status){try{await api('/api/admin/support/status',{ticketId:id,status});await loadTickets();openTicket(id);}catch(e){$('pMsg').innerHTML='<div class="msg err">'+esc(e.message)+'</div>';}}
    init();
  </script>`;
  res.send(pageShell("Admin — " + db.settings.storeName + " | By " + DEVELOPER, db.settings.storeName, body, { path: "/admin", robots: "noindex,nofollow" }));
});

if (require.main === module) {
  app.listen(PORT, () => console.log(`${SERVICE} listening on ${PORT} (blob: ${USE_BLOB})`));
}
module.exports = app;
