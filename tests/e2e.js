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
  check("track page links to /history and has delivery copy button", trackHtml.includes('href="/history"') && trackHtml.includes("copyEl('trackItem'"));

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

  console.log(failures === 0 ? "\nALL TESTS PASSED" : "\n" + failures + " TEST(S) FAILED");
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error("TEST ERROR", e); process.exit(1); });
