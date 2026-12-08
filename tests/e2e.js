// End-to-end test for MANI STORE (local storage backend).
const fs = require("fs");
const path = require("path");

const BASE = "http://127.0.0.1:3210";
let cookie = "";
let failures = 0;
function check(name, cond, extra) {
  console.log((cond ? "PASS" : "FAIL") + " | " + name + (extra ? " | " + extra : ""));
  if (!cond) failures++;
}
async function call(method, url, body, useCookie) {
  const headers = { "Content-Type": "application/json" };
  if (useCookie !== false && cookie) headers.Cookie = cookie;
  const r = await fetch(BASE + url, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const setCookie = r.headers.get("set-cookie");
  if (setCookie && useCookie !== false) cookie = setCookie.split(";")[0];
  let j = null;
  try { j = await r.json(); } catch (e) {}
  return { status: r.status, j };
}
// Raw call with an explicit cookie (for multi-session tests); returns {status, j, setCookie}
async function rawCall(method, url, body, cookieVal) {
  const headers = { "Content-Type": "application/json" };
  if (cookieVal) headers.Cookie = cookieVal;
  const r = await fetch(BASE + url, { method, headers, body: body ? JSON.stringify(body) : undefined });
  let j = null;
  try { j = await r.json(); } catch (e) {}
  const sc = r.headers.get("set-cookie");
  return { status: r.status, j, setCookie: sc ? sc.split(";")[0] : null };
}

(async () => {
  // clean db
  const dbFile = path.join(__dirname, "..", "data", "db.json");
  if (fs.existsSync(dbFile)) fs.unlinkSync(dbFile);

  // 1. admin status -> setup needed
  let r = await call("GET", "/api/admin/status");
  check("admin setup needed on first run", r.j.setupNeeded === true);

  // 2. buyer cannot reach admin APIs before login
  r = await call("GET", "/api/admin/overview", null, false);
  check("admin overview blocked without login (401)", r.status === 401);

  // 3. setup admin password
  r = await call("POST", "/api/admin/setup", { password: "testpass123" });
  check("admin password setup", r.j.ok === true);

  // 4. wrong password rejected
  cookie = "";
  r = await call("POST", "/api/admin/login", { password: "wrongpass" });
  check("wrong admin password rejected (401)", r.status === 401);

  // 5. correct login
  r = await call("POST", "/api/admin/login", { password: "testpass123" });
  check("admin login works", r.j.ok === true && cookie.includes("ms_admin"));

  // 6. seeded demo products visible publicly
  r = await call("GET", "/api/products", null, false);
  const demoAuto = r.j.products.find((p) => p.type === "auto");
  const demoManual = r.j.products.find((p) => p.type === "manual");
  check("seeded AUTO demo product with 3 stock", !!demoAuto && demoAuto.stock === 3, demoAuto && demoAuto.name);
  check("seeded MANUAL demo product", !!demoManual);

  // 7. create a fresh AUTO product via admin
  r = await call("POST", "/api/admin/product", { name: "Test Auto Item", category: "Testing", price: 250, type: "auto", description: "e2e" });
  check("admin creates AUTO product", r.j.ok === true);
  r = await call("GET", "/api/admin/overview");
  const prod = r.j.products.find((p) => p.name === "Test Auto Item");
  check("product listed in admin overview", !!prod);

  // 8. bulk add 3 stock lines
  r = await call("POST", "/api/admin/stock", { productId: prod.id, lines: "LINE-A\nLINE-B\nLINE-C" });
  check("bulk stock add = 3, left = 3", r.j.added === 3 && r.j.stockLeft === 3);

  // 9. TID-less order rejected
  r = await call("POST", "/api/order", { productId: prod.id, buyerName: "Buyer One", buyerPhone: "03001112223", tid: "" }, false);
  check("order without TID rejected (400)", r.status === 400);

  // 10. buyer order #1
  r = await call("POST", "/api/order", { productId: prod.id, buyerName: "Buyer One", buyerPhone: "03001112223", tid: "TID-111" }, false);
  const order1 = r.j.orderId;
  check("buyer order #1 created pending", !!order1);

  // 11. buyer cannot see delivery before approval; wrong phone cannot track
  r = await call("POST", "/api/track", { orderId: order1, phone: "03001112223" }, false);
  check("order #1 pending, no delivery yet", r.j.status === "pending" && !r.j.deliveredItem);
  r = await call("POST", "/api/track", { orderId: order1, phone: "03999999999" }, false);
  check("track with wrong phone rejected (404)", r.status === 404);

  // 12. buyer cannot see stock list (admin-only)
  r = await call("GET", "/api/admin/stock/" + prod.id, null, false);
  check("stock list blocked for buyer (401)", r.status === 401);

  // 13. approve order #1 -> exactly one line delivered, stock 3 -> 2
  r = await call("POST", "/api/admin/order/decide", { orderId: order1, action: "approve" });
  check("approve order #1 delivers exactly one line", r.j.status === "approved" && r.j.deliveredItem === "LINE-A", r.j.deliveredItem);
  r = await call("POST", "/api/track", { orderId: order1, phone: "03001112223" }, false);
  check("buyer sees delivered line on track page", r.j.deliveredItem === "LINE-A");
  r = await call("GET", "/api/products", null, false);
  const afterFirst = r.j.products.find((p) => p.id === prod.id);
  check("public stock dropped 3 -> 2", afterFirst.stock === 2);

  // 14. second order cycle works, delivers next line
  r = await call("POST", "/api/order", { productId: prod.id, buyerName: "Buyer Two", buyerPhone: "03004445556", tid: "TID-222" }, false);
  const order2 = r.j.orderId;
  r = await call("POST", "/api/admin/order/decide", { orderId: order2, action: "approve" });
  check("order #2 delivers next line (LINE-B)", r.j.deliveredItem === "LINE-B");
  r = await call("GET", "/api/admin/stock/" + prod.id);
  check("stock view: total 3, left 1", r.j.total === 3 && r.j.left === 1);

  // 15. MANUAL product order -> approve -> confirmed, no delivered item
  r = await call("POST", "/api/order", { productId: demoManual.id, buyerName: "Buyer Three", buyerPhone: "03007778889", tid: "TID-333" }, false);
  const order3 = r.j.orderId;
  r = await call("POST", "/api/admin/order/decide", { orderId: order3, action: "approve" });
  check("manual order approved", r.j.status === "approved");
  r = await call("POST", "/api/track", { orderId: order3, phone: "03007778889" }, false);
  check("manual order shows confirmed, no stock line", r.j.status === "approved" && r.j.deliveredItem === null && r.j.type === "manual");

  // 16. reject flow
  r = await call("POST", "/api/order", { productId: prod.id, buyerName: "Buyer Four", buyerPhone: "03000000000", tid: "TID-FAKE" }, false);
  const order4 = r.j.orderId;
  r = await call("POST", "/api/admin/order/decide", { orderId: order4, action: "reject", note: "Payment nahi mili" });
  check("reject works with note", r.j.status === "rejected");
  r = await call("POST", "/api/track", { orderId: order4, phone: "03000000000" }, false);
  check("rejected order tracked with note", r.j.status === "rejected" && r.j.note === "Payment nahi mili");

  // 16s. SUPPORT — buyer ticket -> admin reply -> buyer sees thread on track page
  let ticketsMade = 0;
  r = await call("POST", "/api/support", { name: "Buyer One", phone: "03001112223", orderId: order1, message: "Assalamualaikum, delivery wala code kaam nahi kar raha." }, false);
  check("buyer creates support ticket", r.j.ok === true && !!r.j.ticketId, r.j.ticketId);
  if (r.j.ok) ticketsMade++;
  const ticket1 = r.j.ticketId;

  // ticket cannot be attached to someone else's order
  r = await call("POST", "/api/support", { name: "Buyer One", phone: "03001112223", orderId: order2, message: "galat order id" }, false);
  check("ticket with another buyer's order id rejected (400)", r.status === 400);

  // message length cap
  r = await call("POST", "/api/support", { name: "Buyer One", phone: "03001112223", orderId: "", message: "x".repeat(1001) }, false);
  check("support message over 1000 chars rejected (400)", r.status === 400);

  // admin sees the open ticket
  r = await call("GET", "/api/admin/support");
  const t1 = (r.j.tickets || []).find((t) => t.id === ticket1);
  check("admin sees the open ticket with buyer message", !!t1 && t1.status === "open" && t1.messages.length === 1 && t1.messages[0].from === "buyer");

  // buyer tracking order1 sees own thread (no admin reply yet)
  r = await call("POST", "/api/track", { orderId: order1, phone: "03001112223" }, false);
  const tkBefore = (r.j.tickets || []).find((t) => t.id === ticket1);
  check("buyer sees own ticket thread on track page", !!tkBefore && tkBefore.messages.length === 1);

  // another buyer tracking their own order does NOT see ticket1
  r = await call("POST", "/api/track", { orderId: order2, phone: "03004445556" }, false);
  check("other buyer cannot see the ticket thread", !(r.j.tickets || []).some((t) => t.id === ticket1));

  // wrong phone cannot reply to the ticket
  r = await call("POST", "/api/support/reply", { ticketId: ticket1, phone: "03999999999", orderId: order1, message: "main koi aur hun" }, false);
  check("support reply with wrong phone rejected (404)", r.status === 404);

  // admin replies
  r = await call("POST", "/api/admin/support/reply", { ticketId: ticket1, message: "Walaikum assalam! Naya code bhej diya hai, check karein." });
  check("admin replies to ticket", r.j.ok === true);

  // buyer sees the admin reply via track lookup
  r = await call("POST", "/api/track", { orderId: order1, phone: "03001112223" }, false);
  const tkAfter = (r.j.tickets || []).find((t) => t.id === ticket1);
  check("buyer sees admin reply on track page", !!tkAfter && tkAfter.messages.length === 2 && tkAfter.messages[1].from === "admin" && tkAfter.messages[1].text.includes("Naya code"));

  // buyer follow-up reply works
  r = await call("POST", "/api/support/reply", { ticketId: ticket1, phone: "03001112223", orderId: order1, message: "Shukriya, masla hal ho gaya." }, false);
  check("buyer follow-up reply works", r.j.ok === true);

  // admin marks resolved -> buyer sees resolved + full thread
  r = await call("POST", "/api/admin/support/status", { ticketId: ticket1, status: "resolved" });
  check("admin marks ticket resolved", r.j.ok === true && r.j.status === "resolved");
  r = await call("POST", "/api/track", { orderId: order1, phone: "03001112223" }, false);
  const tkRes = (r.j.tickets || []).find((t) => t.id === ticket1);
  check("buyer sees resolved ticket with full thread", !!tkRes && tkRes.status === "resolved" && tkRes.messages.length === 3);

  // admin can reopen
  r = await call("POST", "/api/admin/support/status", { ticketId: ticket1, status: "open" });
  check("admin can reopen ticket", r.j.ok === true && r.j.status === "open");

  // activity log recorded the support reply
  r = await call("GET", "/api/admin/overview");
  check("activity log has support.reply", (r.j.activity || []).map((a) => a.action).includes("support.reply"));

  // support page loads and is linked from the storefront
  const supResp = await fetch(BASE + "/support");
  const supHtml = await supResp.text();
  check("support page loads", supResp.status === 200 && supHtml.includes("Support"));
  const homeSup = await (await fetch(BASE + "/")).text();
  check("storefront links to /support", homeSup.includes('href="/support"'));

  // rate limit: max 5 ticket creations per hour per IP (ticket1 already used 1)
  for (let i = 0; i < 10 && ticketsMade < 5; i++) {
    const rr = await call("POST", "/api/support", { name: "RL Tester", phone: "03009998887", orderId: "", message: "rate limit test " + i }, false);
    if (rr.j && rr.j.ok) ticketsMade++;
  }
  check("ticket creations capped at 5 per hour", ticketsMade === 5, "made=" + ticketsMade);
  r = await call("POST", "/api/support", { name: "RL Tester", phone: "03009998887", orderId: "", message: "one too many" }, false);
  check("6th ticket within the hour rejected (429)", r.status === 429);

  // 16h. HISTORY — buyer apne phone se purane orders dekhta hai aur approved
  // order ka item Order ID dobara likh kar wapas copy karta hai (claim).
  const PHONE_A = "03001112223", PHONE_B = "03004445556";

  // empty phone rejected (validation happens before the rate-limit bucket)
  r = await call("POST", "/api/history", { phone: "  " }, false);
  check("history without phone rejected (400)", r.status === 400);

  // buyer A history lists order1 — and the list payload carries NO delivered content
  r = await call("POST", "/api/history", { phone: PHONE_A }, false);
  const histA = (r.j && r.j.orders) || [];
  const hEntry1 = histA.find((o) => o.id === order1);
  check("history lists buyer A's approved order with full ID + fields", !!hEntry1 && hEntry1.status === "approved" && hEntry1.productName === "Test Auto Item" && hEntry1.price === 250);
  check("history list payload has NO delivered item", !JSON.stringify(r.j).includes("LINE-A") && !(hEntry1 && "deliveredItem" in hEntry1));

  // reveal with the correct order ID returns the item
  r = await call("POST", "/api/history/reveal", { phone: PHONE_A, orderId: order1 }, false);
  check("reveal with correct order ID returns the delivered item", r.status === 200 && r.j.deliveredItem === "LINE-A", r.j && r.j.deliveredItem);

  // reveal with a wrong order ID fails
  r = await call("POST", "/api/history/reveal", { phone: PHONE_A, orderId: "MS-00000000" }, false);
  check("reveal with wrong order ID rejected (404)", r.status === 404 && !(r.j && r.j.deliveredItem));

  // reveal with someone else's phone fails even with the right order ID
  r = await call("POST", "/api/history/reveal", { phone: PHONE_B, orderId: order1 }, false);
  check("reveal with wrong phone rejected (404)", r.status === 404 && !(r.j && r.j.deliveredItem));

  // buyer B history lists B's order only — never A's
  r = await call("POST", "/api/history", { phone: PHONE_B }, false);
  const histB = (r.j && r.j.orders) || [];
  check("buyer B history has own order, NOT buyer A's", histB.some((o) => o.id === order2) && !histB.some((o) => o.id === order1));

  // unknown phone -> empty history, no error
  r = await call("POST", "/api/history", { phone: "03001234567" }, false);
  check("history for unknown phone is an empty list", r.status === 200 && Array.isArray(r.j.orders) && r.j.orders.length === 0);

  // pending order cannot be revealed
  r = await call("POST", "/api/order", { productId: demoAuto.id, buyerName: "Buyer One", buyerPhone: PHONE_A, tid: "TID-555" }, false);
  const order5 = r.j.orderId;
  check("pending order #5 created for reveal test", !!order5);
  r = await call("POST", "/api/history/reveal", { phone: PHONE_A, orderId: order5 }, false);
  check("reveal of a PENDING order refused, no item leaked", r.status === 400 && !(r.j && r.j.deliveredItem));

  // history page + links + copy-button markup
  const histResp = await fetch(BASE + "/history");
  const histHtml = await histResp.text();
  check("history page loads with lookup form", histResp.status === 200 && histHtml.includes("Meri History Dekhein"));
  check("history page has reveal + copy code", histHtml.includes("/api/history/reveal") && histHtml.includes("copyEl"));
  const homeHist = await (await fetch(BASE + "/")).text();
  check("storefront links to /history", homeHist.includes('href="/history"'));
  check("checkout paybox has Easypaisa copy button", homeHist.includes('id="payNum"') && homeHist.includes("copyEl('payNum'"));
  const trackHtml = await (await fetch(BASE + "/track")).text();
  check("track page links to /history and has delivery copy button", trackHtml.includes('href="/history"') && trackHtml.includes("copyEl(\\'trackItem\\'"));

  // rate limit: 20 history-bucket hits per hour per IP. This section already
  // used 7 (history A, reveal ok, reveal wrong-ID, reveal wrong-phone,
  // history B, history unknown, reveal pending) — so exactly 13 more succeed.
  let loopOk = 0, got429 = false;
  for (let i = 0; i < 30; i++) {
    const rr = await call("POST", "/api/history", { phone: "03005550001" }, false);
    if (rr.status === 429) { got429 = true; break; }
    if (rr.status === 200) loopOk++;
  }
  check("history lookups capped at 20/hour per IP (429 after limit)", got429 && loopOk === 13, "loopOk=" + loopOk);

  // 16w. WALLET + CUSTOMER ACCOUNTS — account banao, fund add karo (admin
  // approve), balance se khareedo, refund, block, lockout, rate limits.
  // Aur Mani ki hidayat: public site par Admin ka koi link nahi.
  const PA = "03011110001", PB = "03022220002", PC = "03033330003";

  // --- public pages par Admin link nahi; /admin route zinda hai ---
  for (const p of ["/", "/track", "/history", "/support", "/login", "/account"]) {
    const h = await (await fetch(BASE + p)).text();
    check("public page has NO admin link: " + p, !h.includes('href="/admin"'));
  }
  const adminPageResp = await fetch(BASE + "/admin");
  const adminPageHtml = await adminPageResp.text();
  check("GET /admin still serves the login/setup page", adminPageResp.status === 200 && adminPageHtml.includes("Admin"));
  const homeW = await (await fetch(BASE + "/")).text();
  check("storefront header has auth nav (balance chip script)", homeW.includes("authNav") && homeW.includes("/api/auth/me"));
  const loginHtml = await (await fetch(BASE + "/login")).text();
  check("login page has login + register forms", loginHtml.includes("/api/auth/login") && loginHtml.includes("/api/auth/register"));
  const acctHtml = await (await fetch(BASE + "/account")).text();
  check("account page wired to user overview + wallet request", acctHtml.includes("/api/user/overview") && acctHtml.includes("/api/wallet/request"));

  // --- register / duplicate / validation ---
  let ru = await rawCall("POST", "/api/auth/register", { name: "Wallet User A", phone: PA, password: "userpassA1" }, null);
  const cookieA = ru.setCookie;
  check("customer A registers + session cookie set", ru.status === 200 && !!cookieA && cookieA.includes("ms_user"), ru.status);
  check("A starts with balance 0", ru.j.user && ru.j.user.balance === 0 && ru.j.user.phone === PA);
  ru = await rawCall("POST", "/api/auth/register", { name: "Copy Cat", phone: PA, password: "userpassX1" }, null);
  check("duplicate phone register rejected (409)", ru.status === 409);
  ru = await rawCall("POST", "/api/auth/register", { name: "Short Pass", phone: "03044440004", password: "123" }, null);
  check("short password register rejected (400)", ru.status === 400);

  // --- login: wrong then correct; me/overview ---
  ru = await rawCall("POST", "/api/auth/login", { phone: PA, password: "wrongpass" }, null);
  check("customer wrong password rejected (401)", ru.status === 401);
  const custWrongMsg = ru.j && ru.j.error;
  ru = await rawCall("POST", "/api/auth/login", { phone: PA, password: "userpassA1" }, null);
  const cookieA2 = ru.setCookie || cookieA;
  check("customer A login works", ru.status === 200 && !!ru.setCookie);
  ru = await rawCall("GET", "/api/auth/me", null, cookieA2);
  check("/api/auth/me shows A logged in", ru.j.loggedIn === true && ru.j.user.phone === PA && ru.j.user.balance === 0);

  // --- user endpoints require login ---
  let probe2 = await rawCall("GET", "/api/user/overview", null, null);
  check("user overview blocked without login (401)", probe2.status === 401);
  probe2 = await rawCall("POST", "/api/wallet/request", { amount: 100, tid: "TID-XXXX1" }, null);
  check("wallet request blocked without login (401)", probe2.status === 401);
  probe2 = await rawCall("POST", "/api/purchase", { productId: prod.id }, null);
  check("wallet purchase blocked without login (401)", probe2.status === 401);

  // --- add fund: validation, duplicate TID, pending requests ---
  ru = await rawCall("POST", "/api/wallet/request", { amount: -5, tid: "WAL-TID-001" }, cookieA2);
  check("negative top-up amount rejected (400)", ru.status === 400);
  ru = await rawCall("POST", "/api/wallet/request", { amount: 10.5, tid: "WAL-TID-001" }, cookieA2);
  check("decimal top-up amount rejected (400)", ru.status === 400);
  ru = await rawCall("POST", "/api/wallet/request", { amount: 500, tid: "ab" }, cookieA2);
  check("too-short TID rejected (400)", ru.status === 400);
  ru = await rawCall("POST", "/api/wallet/request", { amount: 500, tid: "WAL-TID-001" }, cookieA2);
  const wreq1 = ru.j && ru.j.requestId;
  check("A top-up request #1 created pending", ru.status === 200 && !!wreq1 && ru.j.status === "pending");
  ru = await rawCall("POST", "/api/wallet/request", { amount: 300, tid: "WAL-TID-001" }, cookieA2);
  check("duplicate top-up TID rejected (409)", ru.status === 409);
  ru = await rawCall("POST", "/api/wallet/request", { amount: 200, tid: "WAL-TID-002" }, cookieA2);
  const wreq2 = ru.j && ru.j.requestId;
  check("A top-up request #2 created", ru.status === 200 && !!wreq2);

  // --- admin sees requests + users; reject #2 (no credit), approve #1 (credit) ---
  r = await call("GET", "/api/admin/overview");
  const wr1 = (r.j.walletRequests || []).find((w) => w.id === wreq1);
  const usrA0 = (r.j.users || []).find((u) => u.phone === PA);
  check("admin overview lists wallet requests + user A (balance 0)", !!wr1 && wr1.status === "pending" && !!usrA0 && usrA0.balance === 0);
  check("admin stats present (users >= 1)", !!r.j.stats && r.j.stats.users >= 1 && r.j.stats.pendingWalletRequests >= 2);
  r = await call("POST", "/api/admin/wallet/decide", { requestId: wreq2, action: "reject" });
  check("admin rejects top-up #2", r.j.ok === true && r.j.status === "rejected" && r.j.balance === 0);
  ru = await rawCall("GET", "/api/user/overview", null, cookieA2);
  check("rejected top-up gives NO credit and NO ledger entry", ru.j.user.balance === 0 && (ru.j.transactions || []).length === 0);
  check("A sees request #2 rejected in dashboard", (ru.j.walletRequests || []).some((w) => w.id === wreq2 && w.status === "rejected"));
  r = await call("POST", "/api/admin/wallet/decide", { requestId: wreq1, action: "approve" });
  check("admin approves top-up #1 -> balance 500", r.j.ok === true && r.j.status === "approved" && r.j.balance === 500);
  ru = await rawCall("GET", "/api/user/overview", null, cookieA2);
  const txA = ru.j.transactions || [];
  check("A balance 500 with one credit ledger entry (+500, balanceAfter 500)", ru.j.user.balance === 500 && txA.length === 1 && txA[0].type === "credit" && txA[0].amount === 500 && txA[0].balanceAfter === 500);

  // --- wallet purchase AUTO: instant delivery + debit + stock decrement ---
  ru = await rawCall("POST", "/api/purchase", { productId: prod.id }, cookieA2);
  const wOrder1 = ru.j && ru.j.order && ru.j.order.id;
  check("wallet AUTO purchase: approved + LINE-C delivered + balance 250", ru.status === 200 && ru.j.order.status === "approved" && ru.j.order.deliveredItem === "LINE-C" && ru.j.balance === 250, JSON.stringify(ru.j).slice(0, 160));
  r = await call("GET", "/api/products", null, false);
  check("public stock of test product now 0", r.j.products.find((p) => p.id === prod.id).stock === 0);
  ru = await rawCall("GET", "/api/user/overview", null, cookieA2);
  const txA2 = ru.j.transactions || [];
  check("ledger has debit -250 with balanceAfter 250", txA2.length === 2 && txA2[0].type === "debit" && txA2[0].amount === 250 && txA2[0].balanceAfter === 250 && txA2[0].orderId === wOrder1);
  check("wallet order listed in A's dashboard orders", (ru.j.orders || []).some((o) => o.id === wOrder1 && o.status === "approved"));

  // --- claim/copy reveal for the account order ---
  ru = await rawCall("POST", "/api/user/reveal", { orderId: wOrder1 }, cookieA2);
  check("A reveals own wallet item (claim/copy)", ru.status === 200 && ru.j.deliveredItem === "LINE-C");
  ru = await rawCall("POST", "/api/user/reveal", { orderId: order2 }, cookieA2);
  check("A cannot reveal someone else's order (404)", ru.status === 404 && !(ru.j && ru.j.deliveredItem));
  r = await call("POST", "/api/track", { orderId: wOrder1, phone: PA }, false);
  check("wallet order also trackable by phone (buyerPhone = account phone)", r.status === 200 && r.j.deliveredItem === "LINE-C");

  // --- insufficient balance ---
  r = await call("POST", "/api/admin/product", { name: "Expensive Item", category: "Testing", price: 1000, type: "auto", description: "e2e" });
  check("admin creates expensive product", r.j.ok === true);
  r = await call("GET", "/api/admin/overview");
  const expProd = r.j.products.find((p) => p.name === "Expensive Item");
  r = await call("POST", "/api/admin/stock", { productId: expProd.id, lines: "EXP-1" });
  check("expensive product stocked", r.j.stockLeft === 1);
  ru = await rawCall("POST", "/api/purchase", { productId: expProd.id }, cookieA2);
  check("insufficient balance purchase refused (402)", ru.status === 402);
  ru = await rawCall("GET", "/api/user/overview", null, cookieA2);
  check("balance untouched after refused purchase (250)", ru.j.user.balance === 250);

  // --- top-up round 2 + MANUAL wallet purchase (confirmed) ---
  ru = await rawCall("POST", "/api/wallet/request", { amount: 1000, tid: "WAL-TID-003" }, cookieA2);
  const wreq3 = ru.j && ru.j.requestId;
  r = await call("POST", "/api/admin/wallet/decide", { requestId: wreq3, action: "approve" });
  check("top-up #3 approved -> balance 1250", r.j.balance === 1250);
  ru = await rawCall("POST", "/api/purchase", { productId: demoManual.id }, cookieA2);
  const wOrder2 = ru.j && ru.j.order && ru.j.order.id;
  check("wallet MANUAL purchase: confirmed order, balance 750, no auto item", ru.status === 200 && ru.j.order.status === "approved" && !ru.j.order.deliveredItem && ru.j.balance === 750);

  // --- admin cancels the wallet order -> auto refund + ledger ---
  r = await call("POST", "/api/admin/order/decide", { orderId: wOrder2, action: "cancel" });
  check("admin cancels approved wallet order with refund flag", r.j.ok === true && r.j.status === "cancelled" && r.j.refunded === true);
  ru = await rawCall("GET", "/api/user/overview", null, cookieA2);
  const refundTx = (ru.j.transactions || []).find((t) => t.type === "credit" && t.orderId === wOrder2);
  const wOrder2Now = (ru.j.orders || []).find((o) => o.id === wOrder2);
  check("refund credited: balance back to 1250 with Refund ledger entry", ru.j.user.balance === 1250 && !!refundTx && refundTx.amount === 500 && refundTx.balanceAfter === 1250 && /Refund/.test(refundTx.description));
  check("cancelled wallet order marked refunded in A's orders", !!wOrder2Now && wOrder2Now.status === "cancelled" && wOrder2Now.refunded === true);
  ru = await rawCall("POST", "/api/purchase", { productId: demoManual.id }, cookieA2);
  check("A buys manual again after refund (balance 750)", ru.status === 200 && ru.j.balance === 750);

  // --- user B: isolation ---
  ru = await rawCall("POST", "/api/auth/register", { name: "Wallet User B", phone: PB, password: "userpassB1" }, null);
  const cookieB = ru.setCookie;
  check("customer B registers", ru.status === 200 && !!cookieB);
  ru = await rawCall("GET", "/api/user/overview", null, cookieB);
  check("B sees own empty wallet — none of A's data", ru.j.user.balance === 0 && (ru.j.orders || []).length === 0 && (ru.j.transactions || []).length === 0 && !JSON.stringify(ru.j).includes(wOrder1));
  ru = await rawCall("POST", "/api/user/reveal", { orderId: wOrder1 }, cookieB);
  check("B cannot reveal A's wallet item (404)", ru.status === 404 && !(ru.j && ru.j.deliveredItem));
  r = await call("GET", "/api/admin/overview");
  const usrA1 = (r.j.users || []).find((u) => u.phone === PA);
  const usrB = (r.j.users || []).find((u) => u.phone === PB);
  check("admin users list: A balance 750 / 3 orders, B present", !!usrA1 && usrA1.balance === 750 && usrA1.orderCount === 3 && !!usrB);

  // --- admin wallet endpoints reject unauthenticated callers ---
  probe2 = await rawCall("POST", "/api/admin/wallet/decide", { requestId: wreq1, action: "approve" }, null);
  check("wallet/decide blocked without admin login (401)", probe2.status === 401);
  probe2 = await rawCall("POST", "/api/admin/user/status", { userId: usrB.id, status: "blocked" }, null);
  check("user/status blocked without admin login (401)", probe2.status === 401);

  // --- block B: login dies + live session revoked; unblock restores ---
  r = await call("POST", "/api/admin/user/status", { userId: usrB.id, status: "blocked" });
  check("admin blocks B", r.j.ok === true && r.j.status === "blocked");
  ru = await rawCall("POST", "/api/auth/login", { phone: PB, password: "userpassB1" }, null);
  check("blocked B cannot login (401, generic)", ru.status === 401 && ru.j.error === custWrongMsg);
  ru = await rawCall("GET", "/api/user/overview", null, cookieB);
  check("blocked B's live session is revoked (401)", ru.status === 401);
  r = await call("POST", "/api/admin/user/status", { userId: usrB.id, status: "active" });
  check("admin unblocks B", r.j.ok === true);
  ru = await rawCall("POST", "/api/auth/login", { phone: PB, password: "userpassB1" }, null);
  check("unblocked B can login again", ru.status === 200);

  // --- customer login lockout: 5 fails -> correct password refused, same message ---
  ru = await rawCall("POST", "/api/auth/register", { name: "Wallet User C", phone: PC, password: "userpassC1" }, null);
  check("customer C registers", ru.status === 200);
  let cMsg = null;
  for (let i = 0; i < 5; i++) {
    const rr = await rawCall("POST", "/api/auth/login", { phone: PC, password: "bad-" + i }, null);
    if (i === 0) cMsg = rr.j && rr.j.error;
    if (rr.status !== 401) check("C failed attempt " + (i + 1) + " returns 401", false);
  }
  check("C's 5 failed logins all 401 generic", cMsg === custWrongMsg, cMsg);
  ru = await rawCall("POST", "/api/auth/login", { phone: PC, password: "userpassC1" }, null);
  check("correct password refused during customer lockout (401, same message)", ru.status === 401 && ru.j.error === custWrongMsg);

  // --- register rate limit: 10/hour per IP (5 hits already used above) ---
  let regOk = 0, reg429 = false;
  for (let i = 0; i < 15; i++) {
    const rr = await rawCall("POST", "/api/auth/register", { name: "RL User " + i, phone: "0305555" + String(1000 + i), password: "rlpass123" }, null);
    if (rr.status === 429) { reg429 = true; break; }
    if (rr.status === 200) regOk++;
  }
  check("register capped at 10/hour per IP (429 after limit)", reg429 && regOk <= 5, "loopOk=" + regOk);

  // --- guest TID checkout ab bhi zinda hai (wallet ke sath sath) ---
  r = await call("POST", "/api/order", { productId: demoAuto.id, buyerName: "Guest Buyer", buyerPhone: "03066667777", tid: "TID-GUEST-1" }, false);
  check("guest TID checkout still works after wallet build", r.status === 200 && !!r.j.orderId);

  // 16b. every admin endpoint rejects unauthenticated callers
  const adminEndpoints = [
    ["GET", "/api/admin/overview", null],
    ["POST", "/api/admin/product", { name: "x", price: 1 }],
    ["POST", "/api/admin/product/delete", { id: "x" }],
    ["POST", "/api/admin/stock", { productId: "x", lines: "y" }],
    ["GET", "/api/admin/stock/" + prod.id, null],
    ["POST", "/api/admin/order/decide", { orderId: "x", action: "approve" }],
    ["POST", "/api/admin/settings", { storeName: "Hacked Store" }],
    ["POST", "/api/admin/change-password", { currentPassword: "a", newPassword: "bbbbbb" }],
    ["POST", "/api/admin/logout-all", {}],
    ["POST", "/api/admin/logout", {}],
    ["GET", "/api/admin/support", null],
    ["POST", "/api/admin/support/reply", { ticketId: "x", message: "y" }],
    ["POST", "/api/admin/support/status", { ticketId: "x", status: "resolved" }],
  ];
  let allBlocked = true;
  for (const [m, u, b] of adminEndpoints) {
    const rr = await rawCall(m, u, b, null);
    if (rr.status !== 401) { allBlocked = false; console.log("   not blocked:", m, u, rr.status); }
  }
  check("ALL admin endpoints return 401 without login", allBlocked);
  // (store name integrity is verified via the authenticated overview in 16c below)

  // 16c. activity log recorded the key events (login, product, stock, approval)
  r = await call("GET", "/api/admin/overview");
  const acts = (r.j.activity || []).map((a) => a.action);
  check("activity log has login.success", acts.includes("login.success"));
  check("activity log has login.failed (the wrong-password try)", acts.includes("login.failed"));
  check("activity log has product.create", acts.includes("product.create"));
  check("activity log has stock.add", acts.includes("stock.add"));
  check("activity log has order.approved", acts.includes("order.approved"));
  check("settings unchanged by unauthenticated attempt", r.j.settings.storeName === "MANI STORE");

  // 16d. password stored hashed only — plaintext never touches disk
  const dbRaw = fs.readFileSync(dbFile, "utf8");
  check("db file contains NO plaintext admin password", !dbRaw.includes("testpass123"));
  check("db file contains a scrypt hash + salt", dbRaw.includes("adminHash") && dbRaw.includes("adminSalt"));

  // 16e. change password: wrong current rejected, correct works, old password dies
  r = await call("POST", "/api/admin/change-password", { currentPassword: "not-the-password", newPassword: "newpass456" });
  check("change password with wrong current rejected (401)", r.status === 401);
  r = await call("POST", "/api/admin/change-password", { currentPassword: "testpass123", newPassword: "newpass456" });
  check("change password works", r.j.ok === true);
  r = await call("POST", "/api/admin/logout", {});
  check("logout works", r.j.ok === true);
  cookie = "";
  r = await call("POST", "/api/admin/login", { password: "testpass123" });
  check("old password no longer works (401)", r.status === 401);
  r = await call("POST", "/api/admin/login", { password: "newpass456" });
  check("new password works", r.j.ok === true);

  // 16f. logout-all revokes other sessions but keeps the current one alive
  const second = await rawCall("POST", "/api/admin/login", { password: "newpass456" }, null);
  const secondCookie = second.setCookie;
  check("second session login works", second.status === 200 && !!secondCookie);
  let probe = await rawCall("GET", "/api/admin/overview", null, secondCookie);
  check("second session can access panel before revoke", probe.status === 200);
  r = await call("POST", "/api/admin/logout-all", {});
  check("logout-all works", r.j.ok === true && r.j.revoked >= 2, "revoked=" + (r.j && r.j.revoked));
  probe = await rawCall("GET", "/api/admin/overview", null, secondCookie);
  check("other session revoked after logout-all (401)", probe.status === 401);
  r = await call("GET", "/api/admin/overview");
  check("current session survives logout-all (fresh login)", r.status === 200);
  r = await call("POST", "/api/admin/logout", {});
  cookie = "";

  // 16g. login lockout: 5 failed attempts -> even the CORRECT password is refused, same generic message
  let wrongMsg = null;
  for (let i = 0; i < 5; i++) {
    const rr = await rawCall("POST", "/api/admin/login", { password: "bad-" + i }, null);
    if (i === 0) wrongMsg = rr.j && rr.j.error;
    if (rr.status !== 401) check("failed attempt " + (i + 1) + " returns 401", false);
  }
  check("5 failed login attempts all 401 with generic message", typeof wrongMsg === "string" && wrongMsg.length > 0, wrongMsg);
  const locked = await rawCall("POST", "/api/admin/login", { password: "newpass456" }, null);
  check("correct password refused during lockout (401)", locked.status === 401);
  check("lockout error identical to wrong-password error (no hint)", locked.j && locked.j.error === wrongMsg);

  // 17. storefront + track + admin pages load
  for (const p of ["/", "/track", "/admin", "/health"]) {
    const resp = await fetch(BASE + p);
    check("page loads: " + p, resp.status === 200);
  }
  const home = await (await fetch(BASE + "/")).text();
  check("storefront shows MANI STORE + Easypaisa number", home.includes("MANI STORE") && home.includes("03440217404"));
  check("storefront does NOT claim auto payment detection", !/auto.?detect|automatic verification/i.test(home.replace("koi auto-detection nahi hota", "")));

  // 18. SEO — head meta, OG/Twitter, canonical, JSON-LD, robots.txt, sitemap.xml, single h1, noindex pages
  check("homepage has meta description", home.includes('<meta name="description" content="MANI STORE by Mani Mode'));
  check("homepage has meta keywords", home.includes('<meta name="keywords" content="MANI STORE, Mani Mode'));
  check("homepage robots meta is index,follow", home.includes('<meta name="robots" content="index,follow">'));
  check("homepage title follows SEO pattern", home.includes("<title>MANI STORE — Digital Products, Delivered Automatically | By Mani Mode</title>"));
  check("homepage canonical points to store root", home.includes('<link rel="canonical" href="https://store.manimode.site/">'));
  check("homepage has Open Graph tags", home.includes('property="og:title"') && home.includes('property="og:description"') && home.includes('property="og:type" content="website"') && home.includes('property="og:url" content="https://store.manimode.site/"') && home.includes('property="og:site_name" content="MANI STORE"'));
  check("homepage has Twitter summary card", home.includes('<meta name="twitter:card" content="summary">'));
  const ldMatch = home.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/);
  let ldOk = false, ldNoPhone = false;
  if (ldMatch) {
    try {
      const ld = JSON.parse(ldMatch[1]);
      ldOk = ld["@type"] === "Store" && ld.name === "MANI STORE" && ld.url === "https://store.manimode.site/";
      ldNoPhone = !("telephone" in ld) && !/923317568033/.test(ldMatch[1]);
    } catch (e) {}
  }
  check("homepage JSON-LD parses as valid Store schema", ldOk);
  check("homepage JSON-LD contains NO phone number", ldNoPhone);
  check("homepage has exactly one <h1>", (home.match(/<h1[\s>]/g) || []).length === 1);
  check("homepage html lang=en", home.includes('<html lang="en">'));

  const robotsResp = await fetch(BASE + "/robots.txt");
  const robotsTxt = await robotsResp.text();
  check("/robots.txt returns 200", robotsResp.status === 200);
  check("robots.txt disallows /admin and /api/", robotsTxt.includes("Disallow: /admin") && robotsTxt.includes("Disallow: /api/"));
  check("robots.txt declares the sitemap", robotsTxt.includes("Sitemap: https://store.manimode.site/sitemap.xml"));

  const smResp = await fetch(BASE + "/sitemap.xml");
  const smTxt = await smResp.text();
  check("/sitemap.xml returns 200", smResp.status === 200);
  check("sitemap.xml is an XML urlset", smTxt.startsWith("<?xml") && smTxt.includes("<urlset"));
  check("sitemap lists all public paths", ["/", "/track", "/history", "/support", "/login", "/register"].every((p) => smTxt.includes("<loc>https://store.manimode.site" + p + "</loc>")));

  const adminHtml = await (await fetch(BASE + "/admin")).text();
  check("/admin page carries noindex,nofollow", adminHtml.includes('<meta name="robots" content="noindex,nofollow">'));
  const accountHtml = await (await fetch(BASE + "/account")).text();
  check("/account page carries noindex,nofollow", accountHtml.includes('<meta name="robots" content="noindex,nofollow">'));
  const seoTrackHtml = await (await fetch(BASE + "/track")).text();
  check("/track has its own title + canonical", seoTrackHtml.includes("<title>Track Your Order — MANI STORE") && seoTrackHtml.includes('<link rel="canonical" href="https://store.manimode.site/track">'));
  const regResp = await fetch(BASE + "/register");
  const regHtml = await regResp.text();
  check("/register page loads with its own title + canonical", regResp.status === 200 && regHtml.includes("<title>Create Account — MANI STORE") && regHtml.includes('<link rel="canonical" href="https://store.manimode.site/register">'));

  console.log(failures === 0 ? "\nALL TESTS PASSED" : "\n" + failures + " TEST(S) FAILED");
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error("TEST ERROR", e); process.exit(1); });
