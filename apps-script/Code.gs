/**
 * Magic Mirror Rental Services — booking back end
 * Bound to the "MMRS Bookings" Google Sheet (Extensions > Apps Script).
 * Deploy: Deploy > New deployment > Web app > Execute as: Me > Who has access: Anyone.
 *
 * Script properties (Project Settings > Script properties). None of these go in this file or on GitHub.
 *   PROXY_SECRET       a long random phrase, the same as BOOKING_PROXY_SECRET in Cloudflare Pages.
 *                      Once set, the back end only answers requests that came through the website.
 *   BASE_ADDRESS       where travel is measured from (e.g. your home or storage address). The travel fee uses
 *                      Google Maps round-trip driving miles from here to the venue address.
 *   STRIPE_SECRET_KEY  see "Stripe payments" below.
 */

const CONFIG = {
  OWNER_EMAIL: 'lanspowelljr@gmail.com',      // where new-booking alerts go
  NOTIFY: 'lanspowelljr@gmail.com, inquiries@magicmirrorrentalservices.com',
  ADMINS: ['lanspowelljr@gmail.com', 'inquiries@magicmirrorrentalservices.com', 'sabrinmohamednur@gmail.com'],  // who can open the owner dashboard
  FROM: 'inquiries@magicmirrorrentalservices.com',   // emails are sent from this address when the sending account can use it  // who gets owner alerts (bookings, contracts, payments, messages, heads-ups)
  BUSINESS: 'Magic Mirror Rental Services',
  BOOTH: 'Magic Mirror Booth',                 // the booth's name in contracts, invoices and the client portal
  REPLY_TO: 'inquiries@magicmirrorrentalservices.com',
  PHONE: '(617) 249-4010',                     // shown on invoices (the website itself stays email-only)
  PORTAL_URL: 'https://www.magicmirrorrentalservices.com/booking/',
  FIRST_ID: 150,                               // new IDs start after this (BoothBook used up to 150)
  DEPOSIT: 250,
  FREE_MILES: 20,
  PER_MILE: 0.85,
  TZ: 'America/New_York',
  // Where the "Leave a Google review" button goes. Paste your Google Business Profile's "Ask for reviews" link here.
  REVIEW_URL: 'https://g.page/r/CW5vh_8SiGY7EBM/review',
  PACKAGES: { bronze: ['Bronze Package', 650], silver: ['Silver Package', 850], gold: ['Gold Package', 1100] },
  PRINTS:   { tpl: ['Template Design Print-out', 0], cus: ['Custom Design Print-out', 75] },
  STAFF:    [{ name: 'Lans', email: 'lanspowelljr@gmail.com' }, { name: 'Jonah Simon', email: '' }],  // only copied to the new Team tab the first time; edit the team in the Dashboard
  TIMES:    { t30: ['Additional Time (30 minutes)', 75], t60: ['Additional Time (1 hour)', 100], t120: ['Additional Time (2 hour)', 150] }
};

const COL = { ID:1, CREATED:2, STATUS:3, DATE:4, TYPE:5, EVNAME:6, START:7, END:8, ARRIVE:9, DEPART:10,
  VNAME:11, VADDR:12, VZIP:13, MILES:14, FEE:15, FN:16, LN:17, EMAIL:18, PHONE:19, STREET:20, ZIP:21,
  PKG:22, PRINT:23, XTIME:24, COUPON:25, REF:26, PAYOPT:27, TOTAL:28, PAID:29, BALANCE:30, NOTES:31,
  SIGNED_AT:32, SIGNER:33, SIGN_IP:34, CONTRACT_PDF:35, MODEL_RELEASE:36,
  TEMPLATE:37, TEMPLATE_TEXT:38, ONSITE_NAME:39, ONSITE_PHONE:40, GUESTS:41, SETUP_NOTES:42, DETAILS_AT:43,
  STAFF:44, ADMIN_NOTES:45, TEAM_NOTES:46, KEY:47, TIP:48 };
const NCOL = 48;
// Optional tip for the attendants: kept in the Tip column and included in Total, so Paid and Balance work as before.
const TIP_MAX = 2000, TIP_LABEL = 'Tip for your attendants';

/* ---------------- HTTP ----------------
   Every request comes through the website's /api/booking (functions/api/booking.js), which checks
   Turnstile and adds the visitor's IP, browser and the shared PROXY_SECRET. */

const REQ = { ip: '', ua: '', verified: false };   // who is calling, filled in per request

function doGet(e) {
  const p = e.parameter || {};
  if (p.admin !== undefined) return adminPage_();
  try {
    if (p.action === 'dates') return json({ ok: true, taken: takenDates_() });
    return json({ ok: true, service: CONFIG.BUSINESS });
  } catch (err) { Logger.log(err); return json({ ok: false, error: 'Something went wrong' }); }
}

// Client-portal actions: each needs the booking ID plus its private key (from the email link or an emailed code).
const PORTAL_READS = {
  lookup: (b, f) => ({ ok: true, booking: bookingView_(f.r) }),
  contract: (b, f) => getContract_(f),
  messages: (b, f) => getMessages_(f),
  invoice: getInvoice_,
  file: getMessageFile_
};
const PORTAL_WRITES = {
  sign: signContract_, template: saveTemplate_, details: saveDetails_, message: addMessage_,
  pay: startPayment_, confirmPay: confirmPayment_, tip: startTip_
};

function doPost(e) {
  let b;
  try { b = JSON.parse(e.postData.contents); } catch (err) { return json({ ok: false, error: 'Bad request' }); }
  if (!b || typeof b !== 'object') return json({ ok: false, error: 'Bad request' });
  const secret = PropertiesService.getScriptProperties().getProperty('PROXY_SECRET');
  REQ.verified = !!secret && String(b.proxy || '') === secret;
  if (secret && !REQ.verified) return json({ ok: false, error: 'FORBIDDEN' });
  REQ.ip = clip_(b.ip, 64) || 'unknown'; REQ.ua = clip_(b.ua, 300);
  const action = String(b.action || '');

  // Owner dashboard on app.magicmirrorrentalservices.com (handles its own locking)
  if (action.indexOf('admin') === 0) {
    try { return json(adminApi_(b)); } catch (err) { return json({ ok: false, error: String(err.message || err) }); }
  }
  // Team portal on team.magicmirrorrentalservices.com (its own sign-in; see "Team portal" near the end)
  if (action.indexOf('team') === 0) {
    try { return json(teamApi_(b)); } catch (err) { Logger.log(err); return json({ ok: false, error: 'Something went wrong. Please try again.' }); }
  }
  try {
    if (action === 'dates') return json({ ok: true, taken: takenDates_() });
    if (action === 'portalCode') return json(portalCode_(b));
    if (action === 'checkPromo') return json(checkPromo_(b));
    if (action === 'travel') return json(travelQuote_(b));
    if (action === 'portalVerify') return json(portalVerify_(b));
    if (PORTAL_READS[action]) {
      const f = authRow_(b); if (!f) return json(authError_());
      return json(PORTAL_READS[action](b, f));
    }
    if (action === 'upload' || action === 'discard') {   // saving a file to Drive doesn't need the sheet lock
      const f = authRow_(b); if (!f) return json(authError_());
      return json(action === 'upload' ? clientUpload_(b, f) : clientDiscard_(b, f));
    }
    if (action !== 'book' && !PORTAL_WRITES[action]) return json({ ok: false, error: 'Unknown action' });
  } catch (err) { Logger.log(err); return json({ ok: false, error: 'Something went wrong. Please try again.' }); }

  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(15000);
    if (action === 'book') return json(createBooking_(b));
    const f = authRow_(b); if (!f) return json(authError_());
    return json(PORTAL_WRITES[action](b, f));
  } catch (err) {
    Logger.log(err);
    return json({ ok: false, error: 'Something went wrong. Please try again.' });
  } finally {
    lock.releaseLock();
  }
}

function json(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }

/* ---------------- Data helpers ---------------- */

function sheet_(name) { return SpreadsheetApp.getActive().getSheetByName(name); }
function fmtDate_(v) { return v instanceof Date ? Utilities.formatDate(v, CONFIG.TZ, 'MM/dd/yyyy') : String(v || '').trim(); }
function rows_() {
  ensureCols_();
  const sh = sheet_('Bookings'); const n = sh.getLastRow();
  return n < 2 ? [] : sh.getRange(2, 1, n - 1, NCOL).getValues();
}

// Adds the dashboard columns (Staff, Admin Notes, Team Notes, Portal Key) if the sheet doesn't have them yet.
let colsChecked_ = false;
function ensureCols_() {
  if (colsChecked_) return; colsChecked_ = true;
  const sh = sheet_('Bookings');
  if (sh.getMaxColumns() < NCOL) sh.insertColumnsAfter(sh.getMaxColumns(), NCOL - sh.getMaxColumns());
  const head = sh.getRange(1, COL.STAFF, 1, 4), h = head.getValues()[0];
  if (!h[0] || !h[3]) head.setValues([['Staff', 'Admin Notes', 'Team Notes', 'Portal Key']]).setFontWeight('bold');
  const tipHead = sh.getRange(1, COL.TIP);
  if (!tipHead.getValue()) tipHead.setValue('Tip').setFontWeight('bold');
}
// A tip amount from the browser or the Dashboard: dollars and cents between 0 and TIP_MAX.
function tipAmt_(v) { const n = Math.round(Number(String(v == null ? '' : v).replace(/[^\d.]/g, '')) * 100) / 100; return isFinite(n) && n > 0 ? Math.min(TIP_MAX, n) : 0; }

/* ---------------- Safety helpers ---------------- */

const has_ = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
// Text typed by a visitor, made safe to store: a leading = + - @ would make Sheets treat it as a formula.
const txt_ = v => { const t = String(v == null ? '' : v); return /^[=+\-@]/.test(t) ? "'" + t : t; };

// Counts requests in fixed time windows. Returns true (and counts nothing) once max is reached.
function limited_(key, max, secs) {
  const c = CacheService.getScriptCache(), k = 'rl:' + key + ':' + Math.floor(Date.now() / 1000 / secs);
  const n = Number(c.get(k) || 0);
  if (n >= max) return true;
  c.put(k, String(n + 1), Math.min(21600, secs + 60));
  return false;
}
function tooMany_() { return { ok: false, error: 'TOO_MANY' }; }

// A random value from Google's UUID generator (cryptographically random).
function newKey_() { return (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '').slice(0, 40); }
function code6_() { const h = Utilities.getUuid().replace(/-/g, ''); return String(100000 + parseInt(h.slice(0, 12), 16) % 900000); }

// The booking's private key, created the first time it is needed (older bookings don't have one yet).
function keyOf_(r) {
  if (r[COL.KEY - 1]) return String(r[COL.KEY - 1]);
  const k = newKey_();
  sheet_('Bookings').getRange(rowById_(r[0]), COL.KEY).setNumberFormat('@').setValue(k);
  r[COL.KEY - 1] = k;
  return k;
}

// Finds the booking for a portal request by ID + private key. Wrong keys are counted per visitor.
function authRow_(b) {
  if (limited_('badauth-check:' + REQ.ip, 300, 3600)) return null;
  if (Number(CacheService.getScriptCache().get('badauth:' + REQ.ip) || 0) >= 20) return null;
  const id = String(b.id || '').trim(), key = String(b.key || '').trim();
  if (/^\d{1,7}$/.test(id) && key.length >= 30) {
    const rows = rows_(), i = rows.findIndex(x => String(x[0]) === id);
    if (i !== -1 && rows[i][COL.KEY - 1] && String(rows[i][COL.KEY - 1]) === key) return { index: i + 2, r: rows[i] };
  }
  const c = CacheService.getScriptCache(), n = Number(c.get('badauth:' + REQ.ip) || 0);
  c.put('badauth:' + REQ.ip, String(n + 1), 3600);
  return null;
}
function authError_() {
  return Number(CacheService.getScriptCache().get('badauth:' + REQ.ip) || 0) >= 20 ? tooMany_() : { ok: false, error: 'NOT_FOUND' };
}

/* ---------------- Portal sign-in by emailed code ----------------
   For clients who look up their booking with Booking ID + last name instead of the email link. */

function portalCode_(b) {
  const done = { ok: true };   // same answer whether or not the booking exists
  if (limited_('pcode-ip:' + REQ.ip, 6, 3600)) return tooMany_();
  const f = findRow_(b.id, b.ln); if (!f) return done;
  const id = String(f.r[0]), cache = CacheService.getScriptCache();
  if (cache.get('pcodeSent:' + id) || limited_('pcode-id:' + id, 4, 3600)) return done;
  const code = code6_();
  cache.put('pcode:' + id, JSON.stringify({ h: sha_(code), tries: 0 }), 600);
  cache.put('pcodeSent:' + id, '1', 60);
  sendMail_({ to: f.r[COL.EMAIL - 1], replyTo: CONFIG.REPLY_TO, subject: `${code} is your Magic Mirror Booking code`, preheader: 'Enter this code on our website to open your booking. It expires in 10 minutes.',
    htmlBody: eHead_(`Booking #${esc_(id)}`, `Hi ${esc_(f.r[COL.FN - 1])}, here's your code.`, 'Enter it on our website to open your booking.') +
      eCode_(code) + eSmall_("It expires in 10 minutes. If you didn't ask for it, you can ignore this email.") +
      eSmall_('Or skip the code and use this button:') + portalLink_(f.r, 'Open your booking') });
  return done;
}

function portalVerify_(b) {
  const id = String(b.id || '').trim(), cache = CacheService.getScriptCache(), k = 'pcode:' + id;
  if (limited_('pverify-ip:' + REQ.ip, 30, 3600)) return tooMany_();
  const raw = /^\d{1,7}$/.test(id) && cache.get(k);
  if (!raw) return { ok: false, error: 'CODE_EXPIRED' };
  const c = JSON.parse(raw);
  if (c.tries >= 5) { cache.remove(k); return { ok: false, error: 'CODE_EXPIRED' }; }
  if (sha_(String(b.code || '').trim()) !== c.h) { c.tries++; cache.put(k, JSON.stringify(c), 600); return { ok: false, error: 'CODE_WRONG' }; }
  cache.remove(k);
  const r = sheet_('Bookings').getRange(rowById_(id), 1, 1, NCOL).getValues()[0];
  keyOf_(r);
  return { ok: true, booking: bookingView_(r) };
}

function takenDates_() {
  const set = {};
  rows_().forEach(r => { if (r[COL.STATUS - 1] !== 'Cancelled') set[fmtDate_(r[COL.DATE - 1])] = true; });
  const bl = sheet_('Blocked Dates'); const n = bl.getLastRow();
  if (n > 1) bl.getRange(2, 1, n - 1, 1).getValues().forEach(r => { if (r[0]) set[fmtDate_(r[0])] = true; });
  return Object.keys(set);
}

function price_(b, promo) {
  const items = [];
  if (has_(CONFIG.PRINTS, b.print)) items.push(CONFIG.PRINTS[b.print]);
  if (has_(CONFIG.PACKAGES, b.pkg)) items.push([CONFIG.BOOTH + ' - ' + CONFIG.PACKAGES[b.pkg][0], CONFIG.PACKAGES[b.pkg][1]]);
  (b.times || []).forEach(t => { if (has_(CONFIG.TIMES, t)) items.push(CONFIG.TIMES[t]); });
  const miles = Math.max(0, parseFloat(b.miles) || 0);
  const fee = Math.round(Math.max(0, miles - CONFIG.FREE_MILES) * CONFIG.PER_MILE * 100) / 100;
  const off = promoOff_(promo, items.reduce((s, i) => s + i[1], 0));
  if (off > 0) items.push([promoLabel_(promo), -off]);
  if (fee > 0) items.push(['Travel', fee]);
  const total = Math.round(items.reduce((s, i) => s + i[1], 0) * 100) / 100;
  return { items, total, fee, miles };
}

/* ---------------- Promo codes ----------------
   Made in the dashboard (Money tab) and kept on the "Promo Codes" tab of the sheet.
   A code takes a percent or a dollar amount off the package, prints and extra time. Travel is never discounted.
   A code is counted as used when a booking is made with it. */
const PROMO_HEAD = ['Code', 'Type', 'Amount', 'Expires', 'Max uses', 'Uses', 'Active', 'Note', 'Created'];
function promoSheet_() {
  const ss = SpreadsheetApp.getActive();
  let sh = ss.getSheetByName('Promo Codes');
  if (!sh) {
    sh = ss.insertSheet('Promo Codes'); sh.appendRow(PROMO_HEAD); sh.setFrozenRows(1);
    sh.getRange(1, 1, 1, PROMO_HEAD.length).setFontWeight('bold'); sh.getRange('A:A').setNumberFormat('@');
  }
  return sh;
}
function normCode_(v) { return String(v || '').trim().toUpperCase().replace(/\s+/g, '').slice(0, 30); }
function promos_() {
  const sh = promoSheet_(), n = sh.getLastRow();
  return n < 2 ? [] : sh.getRange(2, 1, n - 1, PROMO_HEAD.length).getValues().map((r, i) => ({
    row: i + 2, code: normCode_(r[0]), type: r[1] === 'amount' ? 'amount' : 'percent', amount: num_(r[2]),
    expires: fmtDate_(r[3]), maxUses: num_(r[4]), uses: num_(r[5]), active: r[6] === true || String(r[6]).toUpperCase() === 'TRUE',
    note: String(r[7] || ''), created: fmtDate_(r[8]) })).filter(p => p.code);
}
const findPromo_ = code => { code = normCode_(code); return code ? promos_().find(p => p.code === code) || null : null; };
// Why a code can't be used today, or '' when it can.
function promoProblem_(p) {
  if (!p) return "That promo code isn't valid.";
  if (!p.active) return 'That promo code is no longer active.';
  if (p.expires && dayNum_(p.expires) < dayNum_(new Date())) return 'That promo code has expired.';
  if (p.maxUses > 0 && p.uses >= p.maxUses) return 'That promo code has been fully used.';
  return '';
}
function promoLabel_(p) { return `Promo code ${p.code} (${p.type === 'percent' ? p.amount + '% off' : money_(p.amount) + ' off'})`; }
// Dollars off a subtotal (package, prints and extra time).
function promoOff_(p, sub) {
  if (!p || !(sub > 0)) return 0;
  const off = p.type === 'percent' ? sub * Math.min(100, p.amount) / 100 : p.amount;
  return Math.round(Math.min(sub, Math.max(0, off)) * 100) / 100;
}
// Public: the booking page's "Apply" button. Rate limited so codes can't be guessed.
function checkPromo_(b) {
  if (limited_('promo-ip:' + REQ.ip, 20, 3600)) return tooMany_();
  if (!normCode_(b.code)) return { ok: false, error: 'Enter a promo code.' };
  const p = findPromo_(b.code), why = promoProblem_(p);
  if (why) return { ok: false, error: why };
  return { ok: true, promo: { code: p.code, type: p.type, amount: p.amount, label: promoLabel_(p) } };
}

/* ---------------- Create booking ---------------- */

// A real MM/DD/YYYY date from today up to four years ahead, or ''.
function cleanDate_(v) {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(String(v || '').trim()); if (!m) return '';
  const d = new Date(+m[3], +m[1] - 1, +m[2]);
  if (d.getFullYear() !== +m[3] || d.getMonth() !== +m[1] - 1 || d.getDate() !== +m[2]) return '';
  const day = dayNum_(m[0]), today = dayNum_(new Date());
  return day >= today && day <= today + 4 * 366 ? m[0] : '';
}

// Round-trip driving miles from BASE_ADDRESS (Script properties) to the venue and back, or null if not set up
// or Google Maps can't find the address. The travel fee is charged on round-trip miles (see the pricing page).
// Answers are cached for 6 hours so the same address doesn't use up the daily Maps quota.
function routeMiles_(dest) {
  const base = PropertiesService.getScriptProperties().getProperty('BASE_ADDRESS');
  dest = String(dest || '').trim().replace(/\s+/g, ' ').slice(0, 330);
  if (!base || dest.replace(/[\s,]/g, '').length < 5) return null;
  const cache = CacheService.getScriptCache(), ck = 'miles:' + sha_(base + '|' + dest.toLowerCase());
  const hit = cache.get(ck); if (hit) return hit === 'x' ? null : Number(hit);
  let miles = null;
  try {
    const d = Maps.newDirectionFinder().setOrigin(base).setDestination(dest).setMode(Maps.DirectionFinder.Mode.DRIVING).getDirections();
    const leg = d && d.routes && d.routes[0] && d.routes[0].legs && d.routes[0].legs[0];
    miles = leg && leg.distance ? Math.round(leg.distance.value / 1609.344 * 2 * 10) / 10 : null;
  } catch (e) { Logger.log('Maps: ' + e); return null; }
  cache.put(ck, miles === null ? 'x' : String(miles), 6 * 3600);
  return miles;
}

// Public: the booking page asks for the travel fee once the venue address and ZIP are filled in.
function travelQuote_(b) {
  if (limited_('travel-ip:' + REQ.ip, 40, 3600)) return tooMany_();
  const miles = routeMiles_(clip_(b.vAddr, 300) + ', ' + clip_(b.vZip, 20));
  if (miles === null) return { ok: false, error: 'NOT_FOUND' };
  const p = price_({ miles }, null);
  return { ok: true, miles: p.miles, fee: p.fee };
}

// adm (Dashboard only): { status, notify, force, miles } — no rate limit or terms checkbox, past dates allowed,
// optional miles typed by the owner, and the client is emailed only when notify is set.
function createBooking_(b, adm) {
  const today = Utilities.formatDate(new Date(), CONFIG.TZ, 'yyyyMMdd');
  if (!adm && (limited_('book-ip:' + REQ.ip, 5, 3600) || limited_('book-day:' + today, 30, 86400))) return tooMany_();

  // Only known fields, trimmed and size-limited. Prices always come from CONFIG, never from the browser.
  const LEN = { eventType: 80, evName: 150, start: 20, end: 20, arrive: 20, depart: 20, vName: 150, vAddr: 300, vZip: 20,
    fn: 80, ln: 80, email: 200, phone: 40, street: 200, zip: 20, coupon: 60, ref: 150 };
  const c = {};
  Object.keys(LEN).forEach(k => c[k] = clip_(b[k], LEN[k]));
  c.pkg = String(b.pkg || ''); c.print = String(b.print || '');
  c.times = Array.isArray(b.times) ? b.times.map(String).filter((t, i, a) => has_(CONFIG.TIMES, t) && a.indexOf(t) === i) : [];
  c.payOpt = ['later', 'deposit', 'full'].indexOf(b.payOpt) !== -1 ? b.payOpt : 'later';
  c.date = adm ? realDate_(b.date) : cleanDate_(b.date);

  const need = ['pkg', 'print', 'email', 'phone', 'evName', 'start', 'vAddr', 'vZip', 'fn', 'ln'];
  const miss = need.filter(k => !c[k]);
  if (miss.length) return { ok: false, error: 'Missing: ' + miss.join(', ') };
  if (!c.date) return { ok: false, error: 'Please choose a valid event date.' };
  if (!has_(CONFIG.PACKAGES, c.pkg) || !has_(CONFIG.PRINTS, c.print)) return { ok: false, error: 'Please choose a package and a print option.' };
  if (!/^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/.test(c.email)) return { ok: false, error: 'Please enter a valid email address.' };
  if (!adm && !b.terms) return { ok: false, error: 'Terms not accepted' };
  if (!(adm && adm.force) && takenDates_().indexOf(c.date) !== -1) return { ok: false, error: 'DATE_TAKEN' };
  let promo = null;
  if (normCode_(c.coupon)) {
    promo = findPromo_(c.coupon); const why = adm ? (promo ? '' : "That promo code isn't valid.") : promoProblem_(promo);
    if (why) return { ok: false, error: 'PROMO', message: why };
    c.coupon = promo.code;
  }

  // Travel: round-trip driving miles from Google Maps. Clients don't type miles; if Maps can't find the venue,
  // there's no travel fee yet and the owner sets the miles in the Dashboard (Edit booking).
  const typed = adm && String(adm.miles == null ? '' : adm.miles).trim() !== '' ? Math.min(1000, Math.max(0, Number(adm.miles) || 0)) : null;
  const mapped = typed === null ? routeMiles_(c.vAddr + ', ' + c.vZip) : null;
  c.miles = typed !== null ? typed : mapped === null ? 0 : mapped;
  const milesNote = typed === null && mapped === null ? 'Google Maps could not find the venue address: set the miles in the Dashboard (Edit booking)' : '';

  const sh = sheet_('Bookings');
  const ids = rows_().map(r => Number(r[0]) || 0);
  const id = Math.max(CONFIG.FIRST_ID, Number(PropertiesService.getScriptProperties().getProperty('LAST_DELETED_ID') || 0), ...ids) + 1;   // a deleted booking's number is never reused
  const p = price_(c, promo);
  const tip = tipAmt_(b.tip);
  if (tip > 0) { p.items.push([TIP_LABEL, tip]); p.total = Math.round((p.total + tip) * 100) / 100; p.tip = tip; }
  const row = sh.getLastRow() + 1;
  const key = newKey_();

  const values = [
    id, new Date(), adm && adm.status === 'Confirmed' ? 'Confirmed' : 'Unconfirmed', c.date, txt_(c.eventType), txt_(c.evName), txt_(c.start), txt_(c.end), txt_(c.arrive), txt_(c.depart),
    txt_(c.vName), txt_(c.vAddr), txt_(c.vZip), p.miles || '', p.fee, txt_(c.fn), txt_(c.ln), txt_(c.email), txt_(c.phone), txt_(c.street), txt_(c.zip),
    CONFIG.PACKAGES[c.pkg][0], CONFIG.PRINTS[c.print][0],
    c.times.map(t => CONFIG.TIMES[t][0]).join(', '),
    txt_(c.coupon), txt_(c.ref), c.payOpt, p.total, 0, '=AB' + row + '-AC' + row, milesNote
  ];
  // Store as plain text so Sheets keeps "02201", "11/27/2026" and "7:00 pm" exactly as typed
  sh.getRange(row, 1, 1, 31).setNumberFormat('@');
  sh.getRange(row, COL.ID).setNumberFormat('0');
  sh.getRange(row, COL.CREATED).setNumberFormat('MM/dd/yyyy h:mm am/pm');
  sh.getRange(row, COL.MILES).setNumberFormat('0.0');
  [COL.FEE, COL.TOTAL, COL.PAID, COL.BALANCE].forEach(col => sh.getRange(row, col).setNumberFormat('$#,##0.00'));
  sh.getRange(row, 1, 1, values.length).setValues([values]);
  sh.getRange(row, COL.KEY).setNumberFormat('@').setValue(key);
  sh.getRange(row, COL.TIP).setNumberFormat('$#,##0.00').setValue(tip || '');
  if (promo) promoSheet_().getRange(promo.row, 6).setValue(promo.uses + 1);

  if (adm) sh.getRange(row, COL.ADMIN_NOTES).setNumberFormat('@').setValue('Added in the Dashboard ' + Utilities.formatDate(new Date(), CONFIG.TZ, 'MM/dd/yyyy h:mm a'));
  const r = sh.getRange(row, 1, 1, NCOL).getValues()[0];
  if (!adm) notifyOwner_(id, c, p, milesNote, mapped !== null);
  if (!adm || adm.notify) confirmClient_(id, c, p, r);
  return { ok: true, booking: bookingView_(r) };
}

/* ---------------- Branding (emails + contract PDF) ---------------- */

const BRAND = { gold: '#fba924', purple: '#6e266c', purpleDeep: '#4f1a4d', ink: '#17121b', muted: '#4a4150', paper: '#eeece9', black: '#000000',
  site: 'https://www.magicmirrorrentalservices.com/', instagram: 'https://www.instagram.com/magicmirrorrentalservices/',
  dashboard: 'https://www.magicmirrorrentalservices.com/app/' };
// Magic Mirror logo, 400×246 PNG, embedded so emails and PDFs never depend on a hosted image.
const LOGO_PNG_B64 = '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';
function logoBlob_() { return Utilities.newBlob(Utilities.base64Decode(LOGO_PNG_B64), 'image/png', 'magic-mirror-logo.png'); }

/* ---------------- Email design ----------------
   Every email is built from the small pieces below, so they all share one look:
   black letterhead with a gold rule, a white card, and a black footer with the tagline.
   Styles are inline because most mail apps (Gmail, Outlook) ignore <style> blocks. */
const EF = "font-family:Montserrat,'Helvetica Neue',Helvetica,Arial,sans-serif";
const EM = { ink: '#17121b', muted: '#5c5262', line: '#e7e1ea', tint: '#f8f5f9', night: '#0e0b11', lilac: '#c4bacb' };

// Wraps an email body in the letterhead. pre is the one-line preview inboxes show next to the subject.
// Fills the rest of the inbox preview after the preheader with characters that take no space, so Gmail doesn't
// pull in the logo's label or letterhead text, and iPhone notifications don't show a blank gap.
const PRE_PAD = '&#847;&zwnj;&#65279;'.repeat(110);
function emailHtml_(inner, pre) {
  const hidden = pre ? `<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;mso-hide:all">${esc_(pre)}${PRE_PAD}</div>` : '';
  return `${hidden}<div style="margin:0;padding:24px 6px;background:${BRAND.paper};${EF}">
  <table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="max-width:600px;margin:0 auto;border-collapse:collapse">
    <tr><td align="center" style="background:${EM.night};padding:26px 32px 22px;border-bottom:3px solid ${BRAND.gold}">
      <a href="${BRAND.site}"><img src="cid:mmrslogo" width="156" height="96" alt="Magic Mirror Rental Services" style="display:block;border:0;margin:0 auto"></a></td></tr>
    <tr><td style="background:#ffffff;padding:32px 28px 28px;color:${EM.ink};font-size:16px;line-height:1.6;${EF}">${inner}</td></tr>
    <tr><td align="center" style="background:${EM.night};padding:26px 32px;color:${EM.lilac};font-size:13px;line-height:1.7;${EF}">
      <div style="color:${BRAND.gold};font-weight:800;font-size:14px;margin-bottom:6px">Providing the magic for your next event</div>
      <a href="mailto:${CONFIG.REPLY_TO}" style="color:#ffffff;text-decoration:none">${CONFIG.REPLY_TO}</a><br>
      <a href="${BRAND.site}" style="color:${EM.lilac};text-decoration:underline">Website</a> &nbsp;·&nbsp;
      <a href="${BRAND.instagram}" style="color:${EM.lilac};text-decoration:underline">Instagram</a> &nbsp;·&nbsp;
      <span>Serving Greater Boston since 2019</span></td></tr>
  </table></div>`;
}

// Small purple label, big headline, and an optional lead paragraph.
function eHead_(label, title, lead) {
  return (label ? `<p style="margin:0 0 8px;font-size:13px;font-weight:700;letter-spacing:.04em;color:${BRAND.purple}">${label}</p>` : '') +
    `<h1 style="margin:0 0 14px;font-size:28px;line-height:1.2;font-weight:800;color:${EM.ink};${EF}">${title}</h1>` +
    (lead ? `<p style="margin:0 0 24px;color:${EM.muted}">${lead}</p>` : '');
}
const eP_ = html => `<p style="margin:0 0 16px">${html}</p>`;
const eSmall_ = html => `<p style="margin:0 0 12px;font-size:13px;line-height:1.6;color:${EM.muted}">${html}</p>`;
const eSub_ = t => `<p style="margin:28px 0 10px;font-size:13px;font-weight:700;letter-spacing:.04em;color:${BRAND.purple}">${t}</p>`;
const eSign_ = () => `<p style="margin:28px 0 0">See you soon,<br><b>The Magic Mirror team</b></p>`;

// A tinted panel of label/value rows. rows: [[label, valueHtml], ...]; empty values are skipped.
function eFacts_(rows) {
  const tr = rows.filter(x => x && x[1] !== '' && x[1] != null).map((x, i) =>
    `<tr><td valign="top" style="padding:${i ? '10px' : '0'} 16px 0 0;width:84px;font-size:13px;color:${EM.muted};white-space:nowrap">${x[0]}</td>` +
    `<td valign="top" style="padding:${i ? '10px' : '0'} 0 0;font-size:15px;font-weight:600;color:${EM.ink}">${x[1]}</td></tr>`).join('');
  return `<table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="border-collapse:collapse;margin:0 0 24px">
    <tr><td style="background:${EM.tint};border-left:4px solid ${BRAND.purple};padding:16px 18px">
    <table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="border-collapse:collapse;${EF}">${tr}</table></td></tr></table>`;
}

// The usual facts for a booking row.
function eEventFacts_(r, extra) {
  const t = [fmtTime_(r[COL.START - 1]), fmtTime_(r[COL.END - 1])].filter(String).join(' – ');
  return eFacts_([['Event', esc_(r[COL.EVNAME - 1])], ['Date', esc_(longDate_(r[COL.DATE - 1]))], ['Time', esc_(t)],
    ['Venue', esc_([r[COL.VNAME - 1], r[COL.VADDR - 1]].filter(String).join(', '))], ['Booking', '#' + esc_(r[0])]].concat(extra || []));
}

// A big amount on a black panel, e.g. a balance due.
function eAmount_(label, n, note) {
  return `<table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="border-collapse:collapse;margin:0 0 24px">
    <tr><td align="center" style="background:${EM.night};padding:24px 20px;${EF}">
      <div style="font-size:13px;font-weight:700;letter-spacing:.04em;color:${EM.lilac}">${label}</div>
      <div style="font-size:40px;line-height:1.15;font-weight:800;color:${BRAND.gold};margin:6px 0 2px">${money_(n)}</div>
      ${note ? `<div style="font-size:14px;color:#ffffff">${note}</div>` : ''}</td></tr></table>`;
}

// A one-time code, spaced out and easy to read. small: for longer codes such as promo codes.
function eCode_(code, small) {
  const size = small ? 'padding:12px 20px;font-size:24px;letter-spacing:3px' : 'padding:14px 26px;font-size:36px;letter-spacing:10px';
  return `<table role="presentation" cellpadding="0" cellspacing="0" style="border-collapse:collapse;margin:4px 0 24px">
    <tr><td style="border:2px solid ${BRAND.gold};background:#fffaf0;${size};font-weight:800;color:${EM.ink};${EF}">${esc_(code)}</td></tr></table>`;
}

// Short coloured tag, e.g. "Unconfirmed".
function eTag_(text, bad) {
  return `<span style="display:inline-block;padding:3px 10px;font-size:12px;font-weight:700;background:${bad ? '#fbe9e7' : '#e8f5ec'};color:${bad ? '#a1281b' : '#1d6b3a'}">${text}</span>`;
}

// Line items with a total.
function itemsTable_(p) {
  const td = 'padding:10px 0;border-bottom:1px solid ' + EM.line;
  return `<table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="border-collapse:collapse;margin:0 0 24px;font-size:15px;${EF}">` +
    p.items.map(i => `<tr><td style="${td}">${esc_(i[0])}</td><td align="right" style="${td};white-space:nowrap">${money_(i[1])}</td></tr>`).join('') +
    `<tr><td style="padding:12px 0 0;font-weight:800">Total</td><td align="right" style="padding:12px 0 0;font-weight:800;font-size:18px">${money_(p.total)}</td></tr></table>`;
}

// Where the client is in the booking process, as a checklist. Shows what is done and what comes next.
function eSteps_(r) {
  const paid = num_(r[COL.PAID - 1]), owed = num_(r[COL.TOTAL - 1]) - paid;
  // [done?, label when done, label while still to do]
  const steps = [[true, 'Booking request sent'], [paid >= CONFIG.DEPOSIT - 0.005 || owed <= 0.005, 'Reservation fee paid', 'Pay the reservation fee'],
    [!!r[COL.SIGNED_AT - 1], 'Contract signed', 'Sign your contract'], [!!r[COL.TEMPLATE - 1], 'Print design chosen', 'Choose your print design'],
    [!!r[COL.DETAILS_AT - 1], 'Event details confirmed', 'Confirm your event details'], [owed <= 0.005, 'Balance paid', 'Pay the balance (due 14 days before)']];
  let next = false;
  return `<table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="border-collapse:collapse;margin:0 0 8px;${EF}">` +
    steps.map((s, i) => {
      const isNext = !s[0] && !next; if (isNext) next = true;
      const dot = s[0] ? `<td width="24" height="24" align="center" style="background:${BRAND.gold};color:${EM.night};font-size:13px;font-weight:800;border-radius:12px">&#10003;</td>`
        : `<td width="20" height="20" align="center" style="border:2px solid ${isNext ? BRAND.purple : EM.line};color:${isNext ? BRAND.purple : '#a59cab'};font-size:12px;font-weight:700;border-radius:12px">${i + 1}</td>`;
      return `<tr><td width="36" style="padding:6px 0"><table role="presentation" cellpadding="0" cellspacing="0" style="border-collapse:separate"><tr>${dot}</tr></table></td>
        <td style="padding:6px 0;font-size:15px;color:${s[0] ? EM.muted : EM.ink};font-weight:${isNext ? 700 : 500}">${s[0] ? s[1] : s[2]}${isNext ? ` <span style="color:${BRAND.purple};font-size:13px">&nbsp;Next step</span>` : ''}</td></tr>`;
    }).join('') + '</table>';
}

// Formats a Date or an MM/dd/yyyy string; anything else comes back as it was.
function fmtDay_(v, fmt) {
  let d = v;
  if (!(v instanceof Date)) {
    const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(String(v || '').trim());
    if (!m) return String(v || '');
    d = new Date(Date.UTC(+m[3], +m[1] - 1, +m[2], 17));   // midday in Boston, so the day never shifts
  }
  return Utilities.formatDate(d, CONFIG.TZ, fmt);
}
// "Saturday, January 24, 2027"
function longDate_(v) { return fmtDay_(v, 'EEEE, MMMM d, yyyy'); }
// "January 24" (client email subjects)
function monthDay_(v) { return fmtDay_(v, 'MMMM d'); }
// "Sat Jan 24" (owner email subjects)
function shortDay_(v) { return fmtDay_(v, 'EEE MMM d'); }
// "$1,250" for whole amounts, "$1,250.50" otherwise (inbox preview lines)
function pmoney_(n) { return money_(n).replace(/\.00$/, ''); }
// "Sat, June 14" (inbox preview lines)
function preDay_(v) { return fmtDay_(v, 'EEE, MMMM d'); }
// "$1,250.00"
function money_(n) {
  const s = Math.abs(Number(n) || 0).toFixed(2).split('.');
  return (Number(n) < 0 ? '-$' : '$') + s[0].replace(/\B(?=(\d{3})+$)/g, ',') + '.' + s[1];
}

// A gold, square-cornered button, matching the site's buttons.
function emailButton_(url, label) {
  return `<table role="presentation" cellpadding="0" cellspacing="0" style="border-collapse:collapse;margin:8px 0 24px"><tr>
    <td style="background:${BRAND.gold}"><a href="${url}" style="display:inline-block;padding:15px 28px;color:${EM.night};font-weight:800;font-size:16px;text-decoration:none;${EF}">${label}</a></td></tr></table>`;
}

// Every email goes through here so they all carry the brand.
// Sends from CONFIG.FROM when the account running the script is that address or has it as a Gmail
// "Send mail as" alias; otherwise sends from the running account with replies going to CONFIG.FROM.
function sendMail_(o) {
  const html = emailHtml_(o.htmlBody || '', o.preheader), images = Object.assign({ mmrslogo: logoBlob_() }, o.inlineImages || {});
  const opts = { htmlBody: html, name: o.name || CONFIG.BUSINESS, replyTo: o.replyTo || CONFIG.FROM, inlineImages: images };
  if (o.attachments && o.attachments.length) opts.attachments = o.attachments; else delete o.attachments;
  try {
    if (canSendAs_()) opts.from = CONFIG.FROM;
    GmailApp.sendEmail(o.to, o.subject, 'Please view this email in an HTML-capable mail app.', opts);
  } catch (e) {
    Logger.log('GmailApp failed, using MailApp: ' + e);
    MailApp.sendEmail(Object.assign({}, o, { htmlBody: html, name: opts.name, replyTo: opts.replyTo, inlineImages: images }));
  }
}

let canSendAs__;
function canSendAs_() {
  if (canSendAs__ !== undefined) return canSendAs__;
  const cache = CacheService.getScriptCache(), hit = cache.get('canSendAs');
  if (hit) return (canSendAs__ = hit === '1');
  const me = String(Session.getEffectiveUser().getEmail() || '').toLowerCase(), from = CONFIG.FROM.toLowerCase();
  try { canSendAs__ = me === from || GmailApp.getAliases().some(a => a.toLowerCase() === from); }
  catch (e) { canSendAs__ = false; }
  cache.put('canSendAs', canSendAs__ ? '1' : '0', 6 * 3600);
  return canSendAs__;
}

/* ---------------- Lookup (client portal) ---------------- */

// What the client portal sees for one booking row (includes its private key).
function bookingView_(r) {
  const g = c => r[c - 1];
  const items = [];
  const byName = (tbl, name) => Object.keys(tbl).find(k => tbl[k][0] === name);
  const pk = byName(CONFIG.PACKAGES, g(COL.PKG)); if (pk) items.push([CONFIG.BOOTH + ' - ' + CONFIG.PACKAGES[pk][0], CONFIG.PACKAGES[pk][1]]);
  const pr = byName(CONFIG.PRINTS, g(COL.PRINT)); if (pr) items.push(CONFIG.PRINTS[pr]);
  String(g(COL.XTIME) || '').split(', ').filter(String).forEach(n => { const t = byName(CONFIG.TIMES, n); if (t) items.push(CONFIG.TIMES[t]); });
  if (Number(g(COL.FEE)) > 0) items.push(['Travel', Number(g(COL.FEE))]);
  // A promo discount is whatever the stored total (less any tip) is below the listed prices.
  const tip = num_(g(COL.TIP));
  const coupon = String(g(COL.COUPON) || ''), gap = Math.round((items.reduce((s, i) => s + i[1], 0) - ((Number(g(COL.TOTAL)) || 0) - tip)) * 100) / 100;
  if (coupon && gap > 0) items.splice(items.length - (Number(g(COL.FEE)) > 0 ? 1 : 0), 0, ['Promo code ' + coupon, -gap]);
  if (tip > 0) items.push([TIP_LABEL, tip]);
  return {
    id: g(COL.ID), key: keyOf_(r), date: fmtDate_(g(COL.DATE)), status: g(COL.STATUS), start: g(COL.START), end: g(COL.END),
    arrive: g(COL.ARRIVE), depart: g(COL.DEPART), evName: g(COL.EVNAME), vName: g(COL.VNAME), vAddr: g(COL.VADDR),
    vZip: g(COL.VZIP), fn: g(COL.FN), ln: g(COL.LN), email: g(COL.EMAIL), phone: g(COL.PHONE),
    items, total: Number(g(COL.TOTAL)) || 0, paid: Number(g(COL.PAID)) || 0, tip,
    signedAt: g(COL.SIGNED_AT) ? fmtStamp_(g(COL.SIGNED_AT)) : '',
    created: g(COL.CREATED) ? fmtStamp_(g(COL.CREATED)) : '', street: g(COL.STREET), zip: g(COL.ZIP),
    template: g(COL.TEMPLATE) || '', templateText: g(COL.TEMPLATE_TEXT) || '', customPrint: g(COL.PRINT) === CONFIG.PRINTS.cus[0],
    onsiteName: g(COL.ONSITE_NAME) || '', onsitePhone: g(COL.ONSITE_PHONE) || '', guests: g(COL.GUESTS) || '',
    setupNotes: g(COL.SETUP_NOTES) || '', detailsAt: g(COL.DETAILS_AT) ? fmtStamp_(g(COL.DETAILS_AT)) : '',
    payments: paymentsFor_(g(COL.ID))
  };
}

/* ---------------- Emails ---------------- */

function notifyOwner_(id, b, p, milesNote, milesChecked) {
  const ss = SpreadsheetApp.getActive(), e = esc_;
  sendMail_({
    to: CONFIG.NOTIFY,
    subject: `New Booking: ${b.evName}, ${shortDay_(b.date)}, ${money_(p.total)} (Booking #${id})`,
    preheader: `${b.fn} ${b.ln} booked ${b.evName} for ${preDay_(b.date)} (${pmoney_(p.total)}). It's unconfirmed until you review it.`,
    htmlBody: eHead_(`New booking #${id} &nbsp;${eTag_('Unconfirmed', true)}`, e(b.evName)) +
      eFacts_([['Date', e(longDate_(b.date))], ['Time', e(b.start) + (b.end ? ' – ' + e(b.end) : '')],
        ['Venue', e([b.vName, [b.vAddr, b.vZip].filter(String).join(' ')].filter(String).join(', '))], ['Type', e(b.eventType)],
        ['Client', `${e(b.fn)} ${e(b.ln)}<br><a href="mailto:${e(b.email)}" style="color:${BRAND.purple}">${e(b.email)}</a><br>${e(b.phone)}`],
        ['Referred by', b.ref ? `<b>${e(b.ref)}</b>` : '']]) +
      itemsTable_(p) +
      eSmall_(`Payment choice: ${e(b.payOpt)}<br>Travel: ${milesChecked ? p.miles + ' round-trip miles (Google Maps)' : 'not worked out yet'}${milesNote ? '<br>' + e(milesNote) : ''}`) +
      emailButton_(BRAND.dashboard, 'Open the dashboard') +
      eSmall_(`Or <a href="${ss.getUrl()}" style="color:${BRAND.purple}">open the MMRS Bookings sheet</a>.`)
  });
}

function confirmClient_(id, b, p, r) { sendMail_(welcomeMailFrom_(id, b, p, r)); }
// The "booking request received" email. b: the client's details, p: { items, total }.
function welcomeMailFrom_(id, b, p, r, noFiles) {
  return {
    to: b.email,
    replyTo: CONFIG.REPLY_TO,
    subject: `${b.fn}, we can't wait to be part of ${monthDay_(b.date)}! (Booking #${id})`,
    preheader: `We've received your request for ${monthDay_(b.date)}. Your invoice is attached and your next steps are inside.`,
    htmlBody: eHead_('Booking request received', `Thank you, ${esc_(b.fn)}.`,
        `We've received your request for <b style="color:${EM.ink}">${esc_(b.evName)}</b> and will confirm it shortly.`) +
      eEventFacts_(r) +
      itemsTable_(p) +
      eP_(`Your invoice <b>#${id}</b> is attached as a PDF. A non-refundable ${money_(CONFIG.DEPOSIT)} reservation fee secures your date. The remaining balance is due 14 days before your event.`) +
      portalLink_(r, 'View your booking') +
      eSub_('What happens next') + eSteps_(r) +
      eSmall_(`Keep this email: the button above opens your booking and invoice any time. You can also look it up on our website with booking ID <b>${id}</b> and your last name.`) +
      eSign_(),
    attachments: noFiles ? [] : invoiceAttach_(r, [])
  };
}
// The same email built from the booking row (Dashboard: New booking).
function welcomeMail_(r, noFiles) {
  const g = c => r[c - 1];
  return welcomeMailFrom_(r[0], { email: g(COL.EMAIL), fn: g(COL.FN), date: fmtDate_(g(COL.DATE)), evName: g(COL.EVNAME) }, bookingView_(r), r, noFiles);
}

function fmtStamp_(v) { return v instanceof Date ? Utilities.formatDate(v, CONFIG.TZ, 'MM/dd/yyyy h:mm a z') : String(v); }
function esc_(t) { return String(t == null ? '' : t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]); }

function findRow_(id, ln) {
  const rows = rows_();
  const i = rows.findIndex(x => String(x[0]) === String(id).trim() &&
                                String(x[COL.LN - 1]).toLowerCase() === String(ln || '').trim().toLowerCase());
  return i === -1 ? null : { index: i + 2, r: rows[i] };
}

// The contract wording is Magic Mirror Rental Services' existing BoothBook contract.
// Contracts signed before the Mirror Air switch named the old booth. Keep showing those exactly as they were signed.
const BOOTH_RENAMED = new Date('2026-12-23T08:30:00-05:00');
function boothName_(r) {
  const signed = r[COL.SIGNED_AT - 1];
  return signed && new Date(signed) < BOOTH_RENAMED ? 'Mirror Me Booth' : CONFIG.BOOTH;
}

// The space we ask for went from 12' x 12' to 8' x 8' with the Mirror Air. Earlier signed contracts keep the old wording.
const SPACE_CHANGED = new Date('2026-12-23T09:30:00-05:00');

function contractHtml_(r, signedOn) {
  const signed = r[COL.SIGNED_AT - 1], oldSpace = signed && new Date(signed) < SPACE_CHANGED;
  const g = c => esc_(r[c - 1]);
  const B = CONFIG.BUSINESS, client = g(COL.FN) + ' ' + g(COL.LN);
  const date = esc_(fmtDate_(r[COL.DATE - 1]));
  return `
<h1>${B} Contract</h1>
<p>The following Contract and its terms will set forth an agreement between <b><i>${B}</i></b> (Provider) and <b><i>${client}</i></b> (Client) on <b><i>${esc_(signedOn)}</i></b>, for photo booth services for <b><i>${g(COL.EVNAME)}</i></b> taking place at <b><i>${g(COL.VADDR)}</i></b>. This written Contract sets forth the full, written intention of both parties and supersedes all other written and/or oral agreements between the parties.</p>
<h2>1. Service Period</h2>
<p>The service period will be <b><i>from ${g(COL.START)} to ${g(COL.END) || 'the agreed end time'}</i></b> on <b><i>${date}</i></b>. Provider agrees to have <b><i>${boothName_(r)}</i></b> operational for a minimum of 80% during this period; occasionally, operations may need to be interrupted for maintenance of the Photo Booth. Provider will arrive at a minimum of 60 minutes before the event start time to setup and 30 minutes after the event end time to properly pack up.</p>
<p>Use of Service will commence at the agreed time and finish at the agreed time unless due to technical difficulties on our behalf during the service period. If your event simply starts late or runs late, our Term of Service will still be from the agreed times unless we agree to provide additional hours as per our additions.</p>
<h2>2. Payment</h2>
<p>A non-refundable reservation fee in the amount of <b>$${CONFIG.DEPOSIT}</b> is due upon signing of this Contract. The remaining amount is <b>due 14 days in advance</b> of the Client's Event. If there is 14 days or less before the Event, payment in full will be required at booking. If the operator uses the equipment for a time period in excess of the Service period agreed to in the invoice, the overage in rental time will be billed to the operator at the rates listed on our online booking system. Payment for any overage in time must be paid before additional hours are provided. Client agrees that in addition to any and all other legal rights and remedies <b><i>${B}</i></b> may have, <b><i>${client}</i></b> will pay a $50.00 fee for any and all returned checks which Client may write to Provider as payment for any Service provided.</p>
<h2>3. Venue, Location, Access</h2>
<p>It is Client's responsibility to ensure they have provided the venues contact information, address, name, and postal code for Provider's attendants to find the Client. Provider also require that the venue allows reasonable access for loading, and suitable parking once the booth and equipment has been unloaded. If parking for loading is restricted Client will be liable for any fines that occur as a result and or time used seeking a suitable location. Provider cannot be held responsible for any errors or delays resulting from incorrect or missing address details.</p>
<p>It is Client's responsibility to ensure that the venue has agreed for Provider to be in attendance at their venue and at the agreed time. This also includes ensuring that there is access to enter the venue and sufficient space to properly setup Provider's equipment.</p>
<p>It is Client's responsibility to inform the Provider of any circumstances that may make setting up take longer, these may include but are not exhaustive to; going upstairs, a long distance from unloading area to set-up area, restricted access. If the Provider is not aware of these and the set-up takes longer than normal the Service period may be affected.</p>
<h2>4. Tables, Space &amp; Power for Photo Booth</h2>
<p>Our Magic Mirror Photo booth requires ${oldSpace ? "12' x 12'" : "8' x 8'"} operational space. If the booth is placed outdoors, Client shall provide an overhead shelter for the photo booth and sufficient protection from the elements. Client is responsible for providing power for the photo booth (120 Volt, 3 prong standard power outlet), Wi-Fi Network Connection, ${oldSpace ? 'a table with two chairs, and approximately 10 feet of space in front of the booth' : 'and a table with two chairs'}. <b><i>${B}</i></b> reserves the right, in good faith, to cease the operation should the weather pose a potential danger to our personnel, the equipment, or guests. Since safety is paramount in all decisions, Provider's compensation will not be affected if the operation is ended.</p>
<h2>5. Date Changes &amp; Cancellations</h2>
<p>Any request for a date change must be made in writing at least thirty days in advance of the original event date. Change is subject to photo booth availability and receipt of a new Service Contract. If there is no availability for the alternate date, the non-refundable reservation fee shall be forfeited and the event cancelled. If the event is cancelled for any reason, the non-refundable reservation fee is forfeited.</p>
<h2>6. Force Majeure Event</h2>
<p><b>${B}</b> cannot be held responsible for any circumstances that may prevent Providers from attending the Event; these may include but are not limited to, severe weather conditions, traffic delays, breakdown of our vehicles, sickness, pandemics, lockdowns or equipment failure. In the case that Provider cannot attend or fulfill Client's your hire due to events beyond Provider's control Provider will contact the Client or the venue as soon as possible. In these instances, Provider's liability will be limited to the refunding of all payments received from the Client.</p>
<h2>7. Damage to Provider's Equipment</h2>
<p>Client acknowledges that it shall be responsible for any damage or loss to the Provider's Equipment caused by a) Any misuse of the Provider's Equipment by Client or its guests, or b) Any theft or disaster (including but not limited to fire, flood or earthquake).</p>
<h2>8. Indemnification</h2>
<p>Client agrees to, and understands the following: a) Client will indemnify the provider against any and all liability related to Client's Event; during or after Client's event. Client will indemnify Provider from the time of Service and on into the future, against any liability associated with Client. b) Client will indemnify Provider against any and all liability associated with the use of pictures taken with <b><i>${B}</i></b> its representatives, employees or affiliates at Client's event.</p>
<h2>9. Model Release Option</h2>
<p>Client agrees to, and understands the following: All guests using the photo booth hereby given <b><i>${B}</i></b> the right and permission to copyright and use, photographic portraits or pictures of any photo booth user who may be included intact or in part, made through any and all media now or hereafter known for illustration, art, promotion, advertising, trade, or any other purpose. In addition, Client, hereby release, discharge and agree to save <b><i>${B}</i></b>, from any liability, that may occur or be produced in the taking of said picture or in any subsequent processing thereof, as well as any publication thereof, including without limitation any claims for libel or invasion of privacy.</p>
<h2>10. Miscellaneous Terms</h2>
<p>If any provision of these terms shall be unlawful, void, or for any reason unenforceable under Contract Law, then that provision, or portion thereof, shall be deemed separate from the rest of this Contract and shall not affect the validity and enforceability of any remaining provisions, or portions thereof. This is the entire Contract between Provider and Client relating to the subject matter herein and shall not be modified except in writing, signed by both parties. In the event of a conflict between Parties, Client agrees to solve any arguments by way of arbitration. In the event Provider is unable to supply a working photo booth for at least 80% of the Service Period, Client shall be refunded a prorated amount based on the amount of Service received. If no Service is received, Provider's maximum liability will be the return of all payments received from Client. Provider is not responsible for any consequential damages or lost opportunities upon breach of this Contract.</p>`;
}

function contractHash_(html) {
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, html, Utilities.Charset.UTF_8)
    .map(b => ('0' + (b & 0xff).toString(16)).slice(-2)).join('');
}

function getContract_(f) {
  const signedAt = f.r[COL.SIGNED_AT - 1];
  const on = signedAt ? fmtStamp_(signedAt) : Utilities.formatDate(new Date(), CONFIG.TZ, 'MM/dd/yyyy');
  const html = contractHtml_(f.r, on);
  return { ok: true, html, hash: contractHash_(html), signedAt: signedAt ? fmtStamp_(signedAt) : '',
           signer: f.r[COL.SIGNER - 1] || '', consent: CONSENT_TEXT };
}

const CONSENT_TEXT = 'By signing, you agree to use an electronic signature and to receive this contract electronically. Your electronic signature is legally binding, and your name, IP address, date and time are recorded as proof of your intent to sign (US ESIGN Act and UETA).';

function signContract_(b, f) {
  if (f.r[COL.SIGNED_AT - 1]) return { ok: false, error: 'ALREADY_SIGNED' };
  if (String(f.r[COL.STATUS - 1]) === 'Cancelled') return { ok: false, error: 'CANCELLED' };
  const name = clip_(b.signerName, 120), title = clip_(b.signerTitle, 120);
  if (!name || !title) return { ok: false, error: 'Missing signer name or title' };
  if (!b.consent) return { ok: false, error: 'Consent to sign electronically is required' };
  const m = /^data:image\/png;base64,([A-Za-z0-9+\/=]+)$/.exec(String(b.signature || ''));
  if (!m || m[1].length < 200 || m[1].length > 400000) return { ok: false, error: 'Signature missing' };

  const now = new Date(), stamp = fmtStamp_(now);
  const body = contractHtml_(f.r, stamp);
  const hash = contractHash_(body);
  const ip = REQ.ip && REQ.ip !== 'unknown' ? REQ.ip + (REQ.verified ? '' : ' (not verified)') : 'not captured', ua = REQ.ua;
  const id = f.r[0];

  const doc = `<html><head><meta charset="utf-8"><style>
    body{font-family:Montserrat,'Helvetica Neue',Arial,sans-serif;font-size:10.5pt;line-height:1.5;color:${BRAND.ink};margin:0}
    .head{background:#000;padding:18px 36px} .head td{color:#ffffff;font-size:9.5pt;vertical-align:middle}
    .head a{color:${BRAND.gold};text-decoration:none}
    .bar{background:${BRAND.purple};height:6px}
    .page{margin:28px 36px}
    h1{font-size:19pt;margin:0 0 12px;color:${BRAND.purple}} h2{font-size:12pt;margin:18px 0 6px;color:${BRAND.purple}}
    .sig{margin-top:28px;background:${BRAND.paper};padding:16px 18px} .sig img{height:90px;background:#ffffff}
    .audit{margin-top:20px;font-size:8.5pt;color:${BRAND.muted};background:#f6f4f2;padding:12px 14px}
    .foot{margin-top:24px;font-size:8.5pt;color:${BRAND.muted}}
  </style></head><body>
  <div class="head"><table width="100%" cellpadding="0" cellspacing="0"><tr>
    <td><img src="data:image/png;base64,${LOGO_PNG_B64}" width="150" height="92" alt="Magic Mirror Rental Services"></td>
    <td style="text-align:right"><b style="color:${BRAND.gold}">Photo booth services contract</b><br>Booking #${esc_(id)}<br>
      <a href="mailto:${CONFIG.REPLY_TO}">${CONFIG.REPLY_TO}</a><br>magicmirrorrentalservices.com</td></tr></table></div>
  <div class="bar"></div>
  <div class="page">${body}
  <p><b>Model release:</b> ${b.modelRelease ? 'Client confirmed' : 'Client did not confirm'}</p>
  <div class="sig"><p><b>Client signature</b></p><img src="data:image/png;base64,${m[1]}"><p>${esc_(name)}, ${esc_(title)}<br>Signed ${esc_(stamp)}</p></div>
  <div class="audit"><b>Electronic signature record</b><br>Booking ID: ${esc_(id)}<br>Signer: ${esc_(name)} (${esc_(title)})<br>
  Signed: ${esc_(stamp)}<br>IP address: ${esc_(ip)}<br>Browser: ${esc_(ua)}<br>Contract SHA-256: ${hash}<br>Consent: ${esc_(CONSENT_TEXT)}</div>
  <p class="foot">${CONFIG.BUSINESS} · Serving Greater Boston since 2019 · Providing the magic for your next event.</p>
  </div></body></html>`;
  const pdf = Utilities.newBlob(doc, 'text/html', 'contract.html').getAs('application/pdf')
    .setName(`Contract #${id} - ${f.r[COL.FN - 1]} ${f.r[COL.LN - 1]} - ${fmtDate_(f.r[COL.DATE - 1]).replace(/\//g, '-')}.pdf`);
  const file = contractsFolder_().createFile(pdf);

  const sh = sheet_('Bookings');
  sh.getRange(f.index, COL.SIGNED_AT).setNumberFormat('MM/dd/yyyy h:mm am/pm');
  sh.getRange(f.index, COL.SIGNER, 1, 2).setNumberFormat('@');
  sh.getRange(f.index, COL.SIGNED_AT, 1, 5).setValues([[now, txt_(name + ' (' + title + ')'), txt_(ip), file.getUrl(), b.modelRelease ? 'Yes' : 'No']]);

  const subj = `${f.r[COL.FN - 1]}, your date is locked in! Signed copy inside (Booking #${id})`;
  sendMail_({ to: f.r[COL.EMAIL - 1], replyTo: CONFIG.REPLY_TO, name: CONFIG.BUSINESS, subject: subj,
    preheader: 'Your contract is signed and your date is locked in. A signed copy is attached for your records.',
    htmlBody: eHead_('Contract signed', `Thank you, ${esc_(f.r[COL.FN - 1])}.`, 'Your contract is signed and a copy is attached to this email for your records.') +
      eEventFacts_(f.r, [['Signed', esc_(stamp) + ' by ' + esc_(name)]]) +
      portalLink_(f.r, 'View your booking') + eSub_('Your progress') + eSteps_(Object.assign(f.r.slice(), { [COL.SIGNED_AT - 1]: now })) + eSign_(),
    attachments: [pdf] });
  sendMail_({ to: CONFIG.NOTIFY, subject: `Contract signed: ${f.r[COL.EVNAME - 1]}, ${shortDay_(f.r[COL.DATE - 1])} (Booking #${id})`,
    preheader: `${name} signed the contract on ${Utilities.formatDate(now, CONFIG.TZ, "MMM d 'at' h:mm a")}. The signed PDF is attached and saved in Drive.`,
    htmlBody: eHead_(`Contract signed &nbsp;${eTag_('Signed')}`, esc_(f.r[COL.EVNAME - 1])) +
      eEventFacts_(f.r, [['Signed by', esc_(name)], ['When', esc_(stamp)]]) +
      emailButton_(file.getUrl(), 'Open signed PDF in Drive') + eSmall_('The PDF is also attached.'),
    attachments: [pdf] });
  return { ok: true, signedAt: stamp };
}

function contractsFolder_() {
  const name = 'MMRS Signed Contracts';
  const it = DriveApp.getFoldersByName(name);
  return it.hasNext() ? it.next() : DriveApp.createFolder(name);
}

/* ---------------- Invoice ----------------
   One branded invoice per booking: Invoice #<booking ID>. It is attached as a PDF to the
   "Booking request received" email and to every "Payment received" email (updated with the payment),
   and the client can download it from the Invoice tab of their booking. Built from the sheet each time,
   so it always shows the current prices, payments and balance. */

// Payments recorded for one booking, oldest first: [{ date, method, amount }]
function paymentsFor_(id) {
  const ps = paymentsSheet_(), n = ps.getLastRow();
  if (n < 2) return [];
  return ps.getRange(2, 1, n - 1, 5).getValues().filter(p => String(p[0]) === String(id) && num_(p[2]) !== 0)
    .map(p => ({ date: fmtDate_(p[1]), method: /^stripe/i.test(String(p[3])) ? 'Card (online)' : String(p[3] || 'Payment'), amount: num_(p[2]),
      tip: /^tip\b/i.test(String(p[4])) }));
}

// Everything the invoice shows, worked out once so the PDF and the portal always agree.
function invoiceModel_(r, payments) {
  const v = bookingView_(r), total = num_(r[COL.TOTAL - 1]), paid = num_(r[COL.PAID - 1]);
  const balance = Math.round((total - paid) * 100) / 100;
  const created = r[COL.CREATED - 1] instanceof Date ? r[COL.CREATED - 1] : new Date();
  const ev = fmtDate_(r[COL.DATE - 1]);
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(ev);
  const evDay = m ? new Date(Date.UTC(+m[3], +m[1] - 1, +m[2], 17)) : null;
  const dueDay = evDay ? new Date(evDay.getTime() - 14 * 86400000) : null;
  const late = dueDay && dueDay.getTime() <= created.getTime();   // booked 14 days or less before the event: all due now
  const fee = Math.min(CONFIG.DEPOSIT, total), rest = Math.round((total - fee) * 100) / 100;
  const feePaid = paid >= fee - 0.005, restPaid = paid >= total - 0.005;
  const short = d => Utilities.formatDate(d, CONFIG.TZ, 'MMMM d, yyyy');
  const schedule = [{ label: 'Reservation fee (non-refundable)', due: 'Due now to reserve your date', amount: fee, paid: feePaid }];
  if (rest > 0.005) schedule.push({ label: 'Remaining balance', amount: rest, paid: restPaid,
    due: late ? 'Due now (your event is 14 days away or less)' : dueDay ? 'Due by ' + short(dueDay) : 'Due 14 days before your event' });
  return {
    number: String(r[0]), issued: short(created), status: String(r[COL.STATUS - 1] || ''),
    state: balance <= 0.005 ? 'Paid in full' : paid > 0.005 ? 'Partly paid' : 'Payment due',
    name: (v.fn + ' ' + v.ln).trim(), last: String(v.ln || '').trim(), email: v.email, phone: phone_(v.phone),
    address: [v.street, v.zip].filter(real_).join(' '),
    event: v.evName, date: evDay ? longDate_(ev) : String(v.date || ''),
    time: [fmtTime_(r[COL.START - 1]), fmtTime_(r[COL.END - 1])].filter(String).join(' – '),
    venue: [v.vName, [v.vAddr, v.vZip].filter(real_).join(' ')].filter(real_),
    items: v.items, total, paid, balance, schedule: paidOn_(schedule, payments || paymentsFor_(r[0]))
  };
}

// A value the client actually filled in (not blank, "Unknown", "N/A", "TBD" or "None").
function real_(x) { x = String(x == null ? '' : x).trim(); return !!x && !/^(unknown|n\/?a|tbd|none|-+)$/i.test(x); }
// "(857) 242-9741" for 10-digit US numbers, anything else as typed.
function phone_(p) {
  const d = String(p || '').replace(/\D/g, '').replace(/^1(?=\d{10}$)/, '');
  return d.length === 10 ? `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}` : String(p || '').trim();
}

// Marks each paid schedule line with the payment that completed it: "DEC 2 · CARD".
function paidOn_(schedule, payments) {
  const mon = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
  let need = 0;
  return schedule.map(s => {
    need += s.amount;
    if (!s.paid) return s;
    let sum = 0;
    const p = payments.find(x => (sum += x.amount) >= need - 0.005);
    const d = p && /^(\d{1,2})\/(\d{1,2})\//.exec(p.date);
    return d ? Object.assign({}, s, { on: mon[+d[1] - 1] + ' ' + +d[2] + ' · ' + String(p.method).replace(/\s*\(.*\)$/, '').toUpperCase() }) : s;
  });
}

// "Packages" design: the site's black header and gold button, and the three purples of the
// Bronze / Silver / Gold cards on the pricing page. Tables and inline styles only, for Google's PDF converter.
function invoiceHtml_(m) {
  const e = esc_, G = BRAND.gold, ink = BRAND.ink, mu = '#5c5262', line = '#e4dee7';
  const F = "font-family:Montserrat,'Helvetica Neue',Arial,sans-serif";
  const tiers = [['#b089c4', ink, '#2e2333'], ['#884c9e', '#ffffff', '#f0e4f4'], [BRAND.purpleDeep, '#ffffff', '#e6d4ea']];
  // "Label: value" lines in the three cards; empty values are left out.
  const kv = pairs => pairs.filter(p => real_(p[1])).map(p => `<b>${p[0]}:</b> ${e(p[1])}`).join('<br>');
  const cards = [
    ['From:', kv([['Business', CONFIG.BUSINESS], ['Location', 'Greater Boston Area'], ['Phone', CONFIG.PHONE], ['Web', 'magicmirrorrentalservices.com']])],
    ['Bill to:', kv([['Name', m.name], ['Email', m.email], ['Phone', m.phone], ['Address', m.address]])],
    ['Event:', kv([['Name', m.event], ['Date', m.date], ['Time', m.time], ['Venue', m.venue.join(', ')]])]];
  const row = (a, b, s) => `<tr><td style="padding:7px 0;border-bottom:1px solid ${line};${s || ''}">${a}</td><td align="right" style="padding:7px 0 7px 12px;border-bottom:1px solid ${line};white-space:nowrap;${s || ''}">${b}</td></tr>`;
  const head = (a, b) => `<tr><td style="padding:0 0 8px;border-bottom:2px solid ${ink};font-size:11pt;font-weight:bold">${a}</td><td align="right" style="padding:0 0 8px;border-bottom:2px solid ${ink};font-size:11pt;font-weight:bold">${b}</td></tr>`;
  const flag = (ok, on) => `<span style="font-size:7.5pt;font-weight:bold;letter-spacing:1px;color:${ok ? '#1d6b3a' : BRAND.purple}">${ok ? 'PAID' + (on ? ' ' + e(on) : '') : 'OPEN'}</span>`;
  return `<!doctype html><html><head><meta charset="utf-8"><style>@page{size:letter;margin:0}html,body{height:100%;background:#000000}*{-webkit-print-color-adjust:exact!important;print-color-adjust:exact!important;color-adjust:exact!important}@font-face{font-family:Montserrat;font-weight:100 900;src:url(${BRAND.site}assets/fonts/montserrat-latin.woff2) format("woff2")}</style></head>
<body style="margin:0;${F};font-size:10pt;line-height:1.4;color:${ink};background:#000000">
<table width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;height:10.95in"><tr><td valign="top" style="height:1px">
<table width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;background:#000000"><tr>
  <td style="padding:16px 40px;vertical-align:middle"><img src="data:image/png;base64,${LOGO_PNG_B64}" width="104" height="64" alt="Magic Mirror Rental Services"></td>
  <td align="right" style="padding:16px 40px;vertical-align:middle"><span style="display:inline-block;background:${G};color:#0e0b11;font-weight:bold;font-size:11pt;padding:10px 18px">Invoice #${e(m.number)}</span></td></tr></table>

</td></tr><tr><td valign="top" style="padding:20px 40px 0;background:#ffffff">
<table width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse"><tr>
  <td valign="bottom" style="font-size:26pt;font-weight:900;line-height:1">Invoice</td>
  <td valign="bottom" align="right" style="font-size:10pt;color:${mu};line-height:1.6">Issued: <b style="color:${ink}">${e(m.issued)}</b><br>Status: <b style="color:${ink}">${e(m.state)}</b></td></tr></table>

<table width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;table-layout:fixed;margin-top:16px"><tr>
${cards.map((c, i) => `${i ? '<td width="10" style="font-size:1px">&nbsp;</td>' : ''}<td valign="top" style="background:${tiers[i][0]};padding:12px 14px 14px;font-size:9pt;line-height:1.45;color:${tiers[i][2]};word-wrap:break-word">
  <div style="font-size:11pt;font-weight:bold;color:${tiers[i][1]};margin-bottom:4px">${c[0]}</div>${c[1].replace(/<b>/g, `<b style="color:${tiers[i][1]}">`)}</td>`).join('')}
</tr></table>

<table width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;margin-top:20px">
  ${head('Description:', 'Amount:')}
  ${m.items.map(i => row(e(i[0]), money_(i[1]), i[1] < 0 ? 'color:' + BRAND.purple : '')).join('')}
</table>

<table width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;margin-top:20px"><tr>
  <td valign="top" style="padding-right:30px">
    <table width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;font-size:9.5pt">
      ${head('Payment schedule:', '')}
      ${m.schedule.map(s => row(`<b>${e(s.label)}:</b><br><span style="color:${mu};font-size:8.5pt">${e(s.due)}</span>`, money_(s.amount) + '<br>' + flag(s.paid, s.on))).join('')}
    </table></td>
  <td width="38%" valign="top">
    <table width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse">
      ${head('Summary:', '')}
      ${row('<b>Total:</b>', '<b>' + money_(m.total) + '</b>')}${row('Paid to date:', money_(m.paid))}
    </table>
    <table width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;margin-top:14px;background:${BRAND.purpleDeep}"><tr>
      <td style="padding:14px 18px;color:#e6d4ea;font-size:10.5pt;white-space:nowrap;font-weight:bold">Balance due:</td>
      <td align="right" style="padding:14px 18px;color:${G};font-size:22pt;font-weight:900;white-space:nowrap">${money_(Math.max(0, m.balance))}</td></tr></table>
  </td></tr></table>

</td></tr><tr><td valign="bottom" style="padding:16px 40px 22px;background:#ffffff">
<table width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;border-top:2px solid ${ink}"><tr>
  <td valign="top" width="66%" style="padding:12px 30px 0 0;font-size:9pt;line-height:1.45;color:${mu}"><div style="font-size:11pt;font-weight:bold;color:${ink};margin-bottom:6px">How to pay:</div>
    <table cellpadding="0" cellspacing="0" style="border-collapse:collapse;font-size:9pt;line-height:1.45;color:${mu}">
      ${[['Pay online', `1. Go to the client portal at <b style="color:${ink}">magicmirrorrentalservices.com/booking</b>`
           + `<br>2. Enter Booking ID # <b style="color:${ink}">${e(m.number)}</b> and last name <b style="color:${ink}">${e(m.last || 'on your booking')}</b>`
           + `<br>3. Select Pay deposit or Pay balance on the Overview tab`],
         ['Reservation fee', `${money_(CONFIG.DEPOSIT)} - applied to your total, secures your date, and is non-refundable`],
         ['Questions', `Call: ${CONFIG.PHONE}<br>Email: ${CONFIG.REPLY_TO}`]]
        .map(p => `<tr><td valign="top" style="padding:0 10px 3px 0;white-space:nowrap;font-weight:bold;color:${ink}">${p[0]}:</td><td valign="top" style="padding:0 0 3px">${p[1]}</td></tr>`).join('')}
    </table></td>
  <td valign="top" style="padding:12px 0 0;font-size:9pt;line-height:1.5;color:${mu}"><div style="font-size:11pt;font-weight:bold;color:${ink};margin-bottom:4px">Thank you:</div>Thank you for choosing Magic Mirror for ${e(m.event)}. We can't wait to bring the magic to your event.</td></tr></table>
</td></tr><tr><td style="height:1px">
<table width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;background:#000000"><tr>
  <td style="padding:14px 40px;color:#b089c4;font-size:10pt;font-weight:bold;white-space:nowrap">Providing the magic for your next event.</td>
  <td align="right" style="padding:14px 40px;color:#c4bacb;font-size:9pt">magicmirrorrentalservices.com</td></tr></table>
</td></tr></table>
</body></html>`;
}

function invoicePdf_(r, payments) {
  return Utilities.newBlob(invoiceHtml_(invoiceModel_(r, payments)), 'text/html', 'invoice.html').getAs('application/pdf')
    .setName(`Invoice ${r[0]} - ${CONFIG.BUSINESS}.pdf`);
}

// The invoice as an email attachment list. A PDF problem must never stop the email itself.
function invoiceAttach_(r, payments) {
  try { return [invoicePdf_(r, payments)]; } catch (err) { Logger.log('Invoice PDF failed: ' + err); return []; }
}

// Portal: the invoice PDF for download. { ok, name, pdf: base64 }
function getInvoice_(b, f) {
  if (limited_('invoice:' + f.r[0], 30, 3600)) return tooMany_();
  const pdf = invoicePdf_(f.r);
  return { ok: true, name: pdf.getName(), pdf: Utilities.base64Encode(pdf.getBytes()) };
}

// Dashboard: add a booking taken by phone or email. f: the same fields as the booking page
// (eventType, evName, date, start, end, arrive, depart, vName, vAddr, vZip, fn, ln, email, phone, street, zip,
//  pkg, print, times, coupon, ref). opts: { status: 'Unconfirmed'|'Confirmed', notify, force, miles, preview }
//  preview: don't email here; d.created.email names the email for the Dashboard popup to send or schedule.
function adminCreateBooking(f, opts) {
  guard_(); f = Object.assign({}, f || {}); opts = opts || {};
  return withLock_(() => {
    const r = createBooking_(f, { status: opts.status, notify: !!opts.notify && !opts.preview, force: !!opts.force, miles: opts.miles });
    if (!r.ok) throw new Error(r.error === 'DATE_TAKEN' ? 'DATE_TAKEN' : (r.message || r.error));
    const d = adminData(); d.created = { id: r.booking.id, sentTo: opts.notify && !opts.preview ? f.email : '', email: opts.notify && opts.preview ? 'welcome' : '' };
    return d;
  });
}

// Dashboard: the same invoice PDF for any booking. { name, pdf: base64 }
function adminInvoicePdf(id) {
  guard_();
  const pdf = invoicePdf_(sheet_('Bookings').getRange(rowById_(id), 1, 1, NCOL).getValues()[0]);
  return { name: pdf.getName(), pdf: Utilities.base64Encode(pdf.getBytes()) };
}

/* ---------------- Template, details, messages ---------------- */

const clip_ = (v, n) => String(v == null ? '' : v).trim().slice(0, n);

function saveTemplate_(b, f) {
  if (limited_('tpl:' + f.r[0], 10, 3600)) return tooMany_();
  const t = clip_(b.template, 120); if (!t) return { ok: false, error: 'Choose a template' };
  const text = clip_(b.templateText, 300);
  const sh = sheet_('Bookings');
  sh.getRange(f.index, COL.TEMPLATE, 1, 2).setNumberFormat('@').setValues([[txt_(t), txt_(text)]]);
  sendMail_({ to: CONFIG.NOTIFY, replyTo: f.r[COL.EMAIL - 1],
    subject: `Print design chosen (${t}): ${f.r[COL.EVNAME - 1]} (Booking #${f.r[0]})`,
    preheader: `${f.r[COL.FN - 1]} ${f.r[COL.LN - 1]} chose the ${t} print design.` + (text ? ` Print text: ${text}` : ''),
    htmlBody: eHead_('Print template chosen', esc_(f.r[COL.EVNAME - 1])) +
      eEventFacts_(f.r, [['Client', esc_(f.r[COL.FN - 1] + ' ' + f.r[COL.LN - 1])], ['Template', esc_(t)], ['Print text', esc_(text) || '(none)']]) +
      emailButton_(BRAND.dashboard, 'Open the dashboard') });
  return { ok: true };
}

function saveDetails_(b, f) {
  if (limited_('details:' + f.r[0], 10, 3600)) return tooMany_();
  const name = clip_(b.onsiteName, 120), phone = clip_(b.onsitePhone, 40);
  if (!name || !phone) return { ok: false, error: 'On-site contact name and phone are required' };
  if (!b.confirm) return { ok: false, error: 'Please confirm the details' };
  const now = new Date(), sh = sheet_('Bookings');
  sh.getRange(f.index, COL.ONSITE_NAME, 1, 4).setNumberFormat('@').setValues([[txt_(name), txt_(phone), txt_(clip_(b.guests, 20)), txt_(clip_(b.setupNotes, 2000))]]);
  sh.getRange(f.index, COL.DETAILS_AT).setNumberFormat('MM/dd/yyyy h:mm am/pm').setValue(now);
  sendMail_({ to: CONFIG.NOTIFY, replyTo: f.r[COL.EMAIL - 1],
    subject: `Details confirmed: ${f.r[COL.EVNAME - 1]}, ${shortDay_(f.r[COL.DATE - 1])} (Booking #${f.r[0]})`,
    preheader: `${f.r[COL.FN - 1]} ${f.r[COL.LN - 1]} confirmed details. On-site contact ${name}` + (clip_(b.guests, 20) ? `, ${clip_(b.guests, 20)} guests` : '') +
      (clip_(b.setupNotes, 2000) ? ', setup notes inside.' : '.'),
    htmlBody: eHead_('Event details confirmed', esc_(f.r[COL.EVNAME - 1])) +
      eEventFacts_(f.r, [['On-site', esc_(name) + '<br>' + esc_(phone)], ['Guests', esc_(clip_(b.guests, 20)) || 'Not given'],
        ['Setup notes', esc_(clip_(b.setupNotes, 2000)).replace(/\n/g, '<br>') || 'None']]) +
      emailButton_(BRAND.dashboard, 'Open the dashboard') });
  return { ok: true, detailsAt: fmtStamp_(now) };
}

// Messages tab: Booking ID | Sent | From | Message | Via | Ref.
// Via says where a row came from: Portal (client wrote in their booking), Dashboard, Scheduled, Email button
// (a note that a Dashboard email button was used), Email (a reply sent by email, copied in by the timer) or
// Sheet (a row typed here by hand with From = "Magic Mirror"; the timer emails it to the client).
// Ref is for the timer: alert:pending / alert:sent on client messages, the Gmail message id on Email rows,
// wait:<hash> / sent on Sheet rows.
// Files: the files sent with a Dashboard reply, as JSON [{ id, name, size }] (Drive file ids; see Message files below).
const MSG_HEAD = ['Booking ID', 'Sent', 'From', 'Message', 'Via', 'Ref', 'Files'];
const MSG_COLS = MSG_HEAD.length;
function messagesSheet_() {
  const ss = SpreadsheetApp.getActive();
  let sh = ss.getSheetByName('Messages');
  if (!sh) { sh = ss.insertSheet('Messages'); sh.appendRow(MSG_HEAD); sh.setFrozenRows(1); }
  if (sh.getLastColumn() < MSG_COLS && sh.getRange(1, 5).getValue() !== MSG_HEAD[4]) {
    sh.getRange(1, 5, 1, 2).setValues([MSG_HEAD.slice(4, 6)]);
    // Rows already on the tab were sent the old way: the timer must never email them again.
    const props = PropertiesService.getScriptProperties();
    if (!props.getProperty('MSG_SCAN_ROW')) props.setProperty('MSG_SCAN_ROW', String(sh.getLastRow()));
  }
  if (sh.getRange(1, MSG_COLS).getValue() !== MSG_HEAD[MSG_COLS - 1]) sh.getRange(1, MSG_COLS).setValue(MSG_HEAD[MSG_COLS - 1]);
  return sh;
}
// All rows as objects. row is the sheet row number.
function messageRows_() {
  const sh = messagesSheet_(), n = sh.getLastRow();
  return n < 2 ? [] : sh.getRange(2, 1, n - 1, MSG_COLS).getValues().map((r, i) => ({
    row: i + 2, id: Number(r[0]) || 0, at: r[1], ts: r[1] instanceof Date ? r[1].getTime() : 0, from: String(r[2] || ''),
    text: String(r[3] || ''), via: String(r[4] || ''), ref: String(r[5] || ''), files: filesOf_(r[6]) }));
}
function logMessage_(id, from, text, via, ref, when, files) {
  const sh = messagesSheet_(), row = sh.getLastRow() + 1;
  sh.getRange(row, 4).setNumberFormat('@');
  sh.getRange(row, 7).setNumberFormat('@');
  sh.getRange(row, 1, 1, MSG_COLS).setValues([[Number(id), when || new Date(), from, text, via, ref || '', files && files.length ? JSON.stringify(files) : '']]);
}
// A real conversation message (not a note that an email button was used).
const isTalk_ = m => m.via !== 'Email button';

function getMessages_(f) {
  const sh = messagesSheet_(), n = sh.getLastRow();
  const list = n < 2 ? [] : sh.getRange(2, 1, n - 1, MSG_COLS).getValues()
    .filter(r => String(r[0]) === String(f.r[0]) && String(r[4]) !== 'Email button')
    .map(r => ({ at: fmtStamp_(r[1]), from: String(r[2]) === 'Client' ? 'You' : (r[2] || CONFIG.BUSINESS), text: String(r[3]).replace(/^'/, ''),
      files: filesOf_(r[6]).map(x => ({ id: x.id, name: x.name, size: x.size })) }));
  return { ok: true, messages: list };
}

// b.files: ids of files the client uploaded for this message (portal action "upload"), optional.
function addMessage_(b, f) {
  const text = clip_(b.text, 2000);
  let files = [];
  try { files = checkFiles_(f.r[0], b.files, 'mmrs:cpending'); } catch (e) { return { ok: false, error: e.message }; }
  if (!text && !files.length) return { ok: false, error: 'Message is empty' };
  if (limited_('msg:' + f.r[0], 10, 3600) || limited_('msg-ip:' + REQ.ip, 30, 3600)) return tooMany_();
  // The owner alert goes out from the timer once the client has stopped typing for a couple of minutes,
  // so several messages in a row arrive as one email.
  logMessage_(f.r[0], 'Client', txt_(text), 'Portal', 'alert:pending', null, files);
  files.forEach(x => markFile_(x.id, 'sent'));
  try { ensureTick_(); } catch (e) { Logger.log('ensureTick_: ' + e); }
  return getMessages_(f);
}

// One email to you per booking with every client message still waiting for an alert.
function ownerMessageAlert_(r, msgs) {
  const name = r[COL.FN - 1] + ' ' + r[COL.LN - 1], many = msgs.length > 1;
  sendMail_({ to: CONFIG.NOTIFY, replyTo: r[COL.EMAIL - 1],
    subject: `${many ? msgs.length + ' new messages' : 'New message'} from ${name}, ${r[COL.EVNAME - 1]} (Booking #${r[0]})`,
    preheader: (msgs[msgs.length - 1].text || 'Sent you a file').slice(0, 90),
    htmlBody: eHead_(`Message · booking #${esc_(r[0])}`, `${esc_(name)} wrote:`) +
      msgs.map(m => (many ? eSmall_(esc_(fmtStamp_(m.at))) : '') +
        `<div style="margin:0 0 ${many ? 16 : 24}px;padding:18px 20px;background:${EM.tint};border-left:4px solid ${BRAND.gold};font-size:16px">${esc_(m.text.replace(/^'/, '')).replace(/\n/g, '<br>')}` +
        (m.files.length ? `<div style="margin-top:${m.text ? 12 : 0}px;font-size:14px">📎 ${m.files.map(x => `<a href="https://drive.google.com/file/d/${encodeURIComponent(x.id)}/view" style="color:${BRAND.purple};font-weight:600">${esc_(x.name)}</a> (${esc_(fileSize_(x.size))})`).join(', ')}</div>` : '') +
        `</div>`).join('') +
      eSmall_(`${esc_(r[COL.EVNAME - 1])} · ${esc_(longDate_(r[COL.DATE - 1]))}`) +
      eSmall_(`Reply to this email to answer ${esc_(r[COL.FN - 1])} directly (your reply is copied into their booking within a few minutes), or reply from the dashboard.`) +
      emailButton_(BRAND.dashboard, 'Reply in the dashboard') });
}

/* ---------------- Owner dashboard ----------------
   Open it at the "Owner dashboard" deployment URL (access: Only myself) with ?admin on the end.
   Every function below checks that the signed-in Google user is OWNER_EMAIL, so the public
   deployment can never use them. */

function isOwner_() {
  const me = String(Session.getActiveUser().getEmail() || '').toLowerCase();
  return !!me && CONFIG.ADMINS.some(a => a.toLowerCase() === me);
}
let apiAdmin_ = '';   // set when a request comes from the app.* dashboard with a valid session
function guard_() { if (!apiAdmin_ && !isOwner_()) throw new Error('Not authorised'); }

function adminPage_() {
  if (!isOwner_()) return HtmlService.createHtmlOutput('<p style="font-family:sans-serif">Not authorised.</p>');
  return HtmlService.createHtmlOutputFromFile('Admin').setTitle('Magic Mirror · Dashboard')
    .setFaviconUrl('https://www.magicmirrorrentalservices.com/images/brand/apple-touch-icon.png')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

function paymentsSheet_() {
  const ss = SpreadsheetApp.getActive();
  let sh = ss.getSheetByName('Payments');
  if (!sh) { sh = ss.insertSheet('Payments'); sh.appendRow(['Booking ID', 'Date', 'Amount', 'Method', 'Note', 'Recorded']); sh.setFrozenRows(1); }
  return sh;
}

function ensureAdminCols_() { ensureCols_(); }

function num_(v) { const n = Number(v); return isFinite(n) ? n : 0; }

function adminData() {
  guard_(); ensureAdminCols_();
  const bookings = rows_().filter(r => r[0] !== '').map(r => ({
    id: Number(r[0]), created: fmtDate_(r[1]), status: String(r[COL.STATUS - 1]), date: fmtDate_(r[COL.DATE - 1]),
    type: String(r[COL.TYPE - 1]), evName: String(r[COL.EVNAME - 1]), start: fmtTime_(r[COL.START - 1]), end: fmtTime_(r[COL.END - 1]),
    arrive: fmtTime_(r[COL.ARRIVE - 1]), depart: fmtTime_(r[COL.DEPART - 1]),
    vName: String(r[COL.VNAME - 1]), vAddr: String(r[COL.VADDR - 1]), vZip: String(r[COL.VZIP - 1]), miles: r[COL.MILES - 1],
    fn: String(r[COL.FN - 1]), ln: String(r[COL.LN - 1]), email: String(r[COL.EMAIL - 1]), phone: String(r[COL.PHONE - 1]),
    pkg: String(r[COL.PKG - 1]), print: String(r[COL.PRINT - 1]), xtime: String(r[COL.XTIME - 1]),
    total: num_(r[COL.TOTAL - 1]), paid: num_(r[COL.PAID - 1]), tip: num_(r[COL.TIP - 1]), notes: String(r[COL.NOTES - 1]),
    signedAt: r[COL.SIGNED_AT - 1] ? fmtStamp_(r[COL.SIGNED_AT - 1]) : '', signer: String(r[COL.SIGNER - 1]),
    pdf: String(r[COL.CONTRACT_PDF - 1]), template: String(r[COL.TEMPLATE - 1]), templateText: String(r[COL.TEMPLATE_TEXT - 1]),
    onsiteName: String(r[COL.ONSITE_NAME - 1]), onsitePhone: String(r[COL.ONSITE_PHONE - 1]), guests: String(r[COL.GUESTS - 1]),
    setupNotes: String(r[COL.SETUP_NOTES - 1]), detailsAt: r[COL.DETAILS_AT - 1] ? fmtStamp_(r[COL.DETAILS_AT - 1]) : '',
    coupon: String(r[COL.COUPON - 1] || ''), ref: String(r[COL.REF - 1] || '').replace(/^'/, ''),
    staff: String(r[COL.STAFF - 1] || ''), adminNotes: String(r[COL.ADMIN_NOTES - 1] || ''), teamNotes: String(r[COL.TEAM_NOTES - 1] || '')
  }));
  try { ensureTick_(); } catch (e) { Logger.log('ensureTick_: ' + e); }
  const messages = messageRows_().filter(m => m.id)
    .map(m => ({ id: m.id, at: fmtStamp_(m.at), ts: m.ts, from: m.from, text: m.text.replace(/^'/, ''), via: m.via, files: m.files }));
  const ps = paymentsSheet_(), pn = ps.getLastRow();
  const payments = pn < 2 ? [] : ps.getRange(2, 1, pn - 1, 5).getValues().filter(r => r[0] !== '')
    .map(r => ({ id: Number(r[0]), date: fmtDate_(r[1]), amount: num_(r[2]), method: String(r[3]), note: String(r[4]) }));
  const bl = sheet_('Blocked Dates'), bn = bl.getLastRow();
  const blocked = bn < 2 ? [] : bl.getRange(2, 1, bn - 1, 2).getValues().filter(r => r[0])
    .map(r => ({ date: fmtDate_(r[0]), reason: String(r[1] || '') }));
  const promos = promos_().map(p => { const o = Object.assign({}, p); delete o.row; o.problem = promoProblem_(p); return o; });
  const scheduled = scheduled_().filter(m => m.status === 'Scheduled' || m.status === 'Failed' || m.status === 'Skipped')
    .map(m => ({ row: m.row, id: m.id, at: m.at, atText: fmtStamp_(new Date(m.at)), text: m.text, status: m.status, note: m.note, kind: m.kind, files: m.files }));
  const prices = { packages: CONFIG.PACKAGES, prints: CONFIG.PRINTS, times: CONFIG.TIMES, freeMiles: CONFIG.FREE_MILES, perMile: CONFIG.PER_MILE };
  const tm = teamForAdmin_();
  return { bookings, messages, payments, blocked, promos, prices, scheduled, cleared: cleared_(), staff: tm.team.filter(m => m.active).map(m => m.name), team: tm.team, crew: tm.crew,
    statuses: ['Unconfirmed', 'Confirmed', 'Completed', 'Cancelled'], today: Utilities.formatDate(new Date(), CONFIG.TZ, 'MM/dd/yyyy') };
}

function fmtTime_(v) { return v instanceof Date ? Utilities.formatDate(v, CONFIG.TZ, 'h:mm a').toLowerCase() : String(v || '').trim(); }

function rowById_(id) {
  const i = rows_().findIndex(x => String(x[0]) === String(id));
  if (i === -1) throw new Error('Booking #' + id + ' not found');
  return i + 2;
}

function withLock_(fn) {
  const lock = LockService.getScriptLock(); lock.waitLock(15000);
  try { return fn(); } finally { lock.releaseLock(); }
}

/* Delete a booking for good (meant for test bookings). Removes its row from Bookings and every row for it on
   Messages, Scheduled Messages, Payments and Automation Log. confirmId must repeat the booking number.
   The number is never handed out again. */
function adminDeleteBooking(id, confirmId) {
  guard_();
  id = String(id || '').trim();
  if (!/^\d+$/.test(id) || String(confirmId || '').trim() !== id) throw new Error('Type the booking number to confirm');
  return withLock_(() => {
    const props = PropertiesService.getScriptProperties();
    sheet_('Bookings').deleteRow(rowById_(id));
    const wipe = (sh, after) => {   // delete rows whose column A is this booking, bottom up; returns deleted row numbers
      const n = sh.getLastRow(); if (n < 2) return [];
      const ids = sh.getRange(2, 1, n - 1, 1).getValues(), gone = [];
      for (let i = ids.length - 1; i >= 0; i--) if (String(ids[i][0]).trim() === id) { sh.deleteRow(i + 2); gone.push(i + 2); }
      return gone;
    };
    const scan = Number(props.getProperty('MSG_SCAN_ROW') || 0), goneMsg = wipe(messagesSheet_());
    if (scan) props.setProperty('MSG_SCAN_ROW', String(scan - goneMsg.filter(r => r <= scan).length));
    wipe(schedSheet_()); wipe(paymentsSheet_());
    const log = SpreadsheetApp.getActive().getSheetByName('Automation Log'); if (log) wipe(log);
    try { const fo = bookingFilesFolder_(id, true); if (fo) fo.setTrashed(true); } catch (e) { Logger.log('Message files: ' + e); }
    props.deleteProperty('nudged:' + id);
    if (Number(id) > Number(props.getProperty('LAST_DELETED_ID') || 0)) props.setProperty('LAST_DELETED_ID', id);
    return adminData();
  });
}

// f: { status, staff, adminNotes, teamNotes }
function adminUpdate(id, f) {
  guard_();
  return withLock_(() => {
    const sh = sheet_('Bookings'), row = rowById_(id), r = sh.getRange(row, 1, 1, NCOL).getValues()[0];
    if (f.status !== undefined) {
      if (['Unconfirmed', 'Confirmed', 'Completed', 'Cancelled'].indexOf(f.status) === -1) throw new Error('Bad status');
      sh.getRange(row, COL.STATUS).setValue(f.status);
    }
    if (f.staff !== undefined && f.staff !== String(r[COL.STAFF - 1] || '')) {
      sh.getRange(row, COL.STAFF).setValue(clip_(f.staff, 100));
      syncCrew_(id, staffOf_(r), String(f.staff).split(',').map(s => s.trim()).filter(String));
      notifyStaff_(r, f.staff);
    }
    if (f.adminNotes !== undefined) sh.getRange(row, COL.ADMIN_NOTES).setNumberFormat('@').setValue(clip_(f.adminNotes, 5000));
    if (f.teamNotes !== undefined) sh.getRange(row, COL.TEAM_NOTES).setNumberFormat('@').setValue(clip_(f.teamNotes, 5000));
    return adminData();
  });
}


/* ---------------- Edit a booking (Dashboard) ----------------
   The owner can change what the client typed when they booked. Fields left out stay as they are.
   Prices always come from CONFIG: when the package, prints, extra time or miles change, the total is
   worked out again (a promo code on the booking still applies). Payments are kept, and the Balance
   column is a formula, so it follows the new total. Each save adds a line to the admin notes. */
const EDIT_FIELDS = {   // key: [column, max length, label, required]
  type: [COL.TYPE, 80, 'Event type'], evName: [COL.EVNAME, 150, 'Event name', 1], start: [COL.START, 20, 'Start', 1],
  end: [COL.END, 20, 'End'], arrive: [COL.ARRIVE, 20, 'Arrive'], depart: [COL.DEPART, 20, 'Depart'],
  vName: [COL.VNAME, 150, 'Venue'], vAddr: [COL.VADDR, 300, 'Venue address', 1], vZip: [COL.VZIP, 20, 'Venue ZIP', 1],
  fn: [COL.FN, 80, 'First name', 1], ln: [COL.LN, 80, 'Last name', 1], email: [COL.EMAIL, 200, 'Email', 1],
  phone: [COL.PHONE, 40, 'Phone', 1], street: [COL.STREET, 200, 'Client street'], zip: [COL.ZIP, 20, 'Client ZIP']
};
const keyByName_ = (tbl, name) => Object.keys(tbl).find(k => tbl[k][0] === name) || '';

// A real MM/DD/YYYY calendar date (past dates allowed, so old bookings can be corrected), or ''.
function realDate_(v) {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(String(v || '').trim()); if (!m) return '';
  const d = new Date(+m[3], +m[1] - 1, +m[2]);
  return d.getFullYear() === +m[3] && d.getMonth() === +m[1] - 1 && d.getDate() === +m[2] ? m[0] : '';
}

// f: { date, type, evName, start, end, arrive, depart, vName, vAddr, vZip, miles, fn, ln, email, phone, street, zip,
//      pkg, print, times: ['t30', ...] }   (pkg/print/times use the CONFIG keys)
// opts: { notify: email the client the updated booking and invoice, preview: don't email here, d.edit.email names it for the popup,
//         force: save even if the date is booked or blocked,
//         resign: the contract was signed and the edit changes it, so clear the signature and ask the client to sign again }
function adminEditBooking(id, f, opts) {
  guard_(); f = f || {}; opts = opts || {};
  const res = withLock_(() => {
    const sh = sheet_('Bookings'), row = rowById_(id), r = sh.getRange(row, 1, 1, NCOL).getValues()[0];
    const g = c => r[c - 1], writes = [], changed = [];
    const put = (col, v, label, fmt) => { writes.push([col, v, fmt || '@']); if (label) changed.push(label); };

    Object.keys(EDIT_FIELDS).forEach(k => {
      if (f[k] === undefined) return;
      const [col, len, label, req] = EDIT_FIELDS[k], v = clip_(f[k], len);
      if (req && !v) throw new Error(label + ' is required');
      const old = /^(start|end|arrive|depart)$/.test(k) ? fmtTime_(g(col)) : String(g(col) == null ? '' : g(col)).replace(/^'/, '');
      if (v !== old) put(col, txt_(v), label);
    });
    if (f.email !== undefined && !/^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/.test(clip_(f.email, 200))) throw new Error('Enter a valid email address');

    if (f.date !== undefined) {
      const d = realDate_(f.date);
      if (!d) throw new Error('Choose a valid event date');
      if (d !== fmtDate_(g(COL.DATE))) {
        if (!opts.force && g(COL.STATUS) !== 'Cancelled' && takenDates_().indexOf(d) !== -1) throw new Error('DATE_TAKEN');
        put(COL.DATE, d, 'Date');
      }
    }

    // Pricing
    const was = { pkg: keyByName_(CONFIG.PACKAGES, g(COL.PKG)), print: keyByName_(CONFIG.PRINTS, g(COL.PRINT)),
      times: String(g(COL.XTIME) || '').split(', ').map(n => keyByName_(CONFIG.TIMES, n)).filter(String),
      miles: Math.max(0, parseFloat(g(COL.MILES)) || 0) };
    const now = Object.assign({}, was);
    if (f.pkg !== undefined) { if (!has_(CONFIG.PACKAGES, f.pkg)) throw new Error('Choose a package'); now.pkg = f.pkg; }
    if (f.print !== undefined) { if (!has_(CONFIG.PRINTS, f.print)) throw new Error('Choose a print option'); now.print = f.print; }
    if (f.times !== undefined) {
      if (!Array.isArray(f.times)) throw new Error('Bad extra time');
      now.times = Object.keys(CONFIG.TIMES).filter(t => f.times.indexOf(t) !== -1);
    }
    let milesNote = '';
    if (f.miles !== undefined && String(f.miles).trim() !== '') {
      const m = Number(f.miles);
      if (!isFinite(m) || m < 0 || m > 1000) throw new Error('Miles must be between 0 and 1000');
      now.miles = Math.round(m * 10) / 10;
    } else if (changed.indexOf('Venue address') !== -1 || changed.indexOf('Venue ZIP') !== -1) {
      // New venue and the owner didn't type miles: work them out again from Google Maps.
      const mapped = routeMiles_(clip_(f.vAddr !== undefined ? f.vAddr : g(COL.VADDR), 300) + ', ' + clip_(f.vZip !== undefined ? f.vZip : g(COL.VZIP), 20));
      if (mapped !== null) now.miles = mapped;
      else milesNote = 'Google Maps could not find the new venue address: set the miles by hand';
    }
    const priced = ['pkg', 'print', 'miles'].filter(k => now[k] !== was[k]).concat(now.times.join() !== was.times.join() ? ['times'] : []);
    const oldTotal = num_(g(COL.TOTAL)), oldTip = num_(g(COL.TIP));
    const newTip = f.tip !== undefined ? tipAmt_(f.tip) : oldTip;
    let newTotal = oldTotal;
    if (priced.length) {
      const label = { pkg: 'Package', print: 'Prints', times: 'Extra time', miles: 'Miles' };
      priced.forEach(k => changed.push(label[k]));
      if (now.pkg !== was.pkg) put(COL.PKG, CONFIG.PACKAGES[now.pkg][0]);
      if (now.print !== was.print) put(COL.PRINT, CONFIG.PRINTS[now.print][0]);
      if (priced.indexOf('times') !== -1) put(COL.XTIME, now.times.map(t => CONFIG.TIMES[t][0]).join(', '));
      // The promo code on the booking still applies, even if it has since expired or been paused.
      const coupon = String(g(COL.COUPON) || '');
      let promo = coupon ? findPromo_(coupon) : null;
      if (coupon && !promo) {   // code was deleted: keep the dollar discount the booking had
        const listed = price_(was, null).total, gap = Math.round((listed - (oldTotal - oldTip)) * 100) / 100;
        if (gap > 0) promo = { code: normCode_(coupon), type: 'amount', amount: gap };
      }
      const p = price_(now, promo);
      newTotal = Math.round((p.total + newTip) * 100) / 100;
      put(COL.MILES, p.miles || '', '', '0.0');
      put(COL.FEE, p.fee, '', '$#,##0.00');
    }
    if (Math.abs(newTip - oldTip) > 0.005) {
      changed.push('Tip');
      put(COL.TIP, newTip || '', '', '$#,##0.00');
      if (!priced.length) newTotal = Math.round((oldTotal - oldTip + newTip) * 100) / 100;
    }
    if (Math.abs(newTotal - oldTotal) > 0.005) put(COL.TOTAL, newTotal, '', '$#,##0.00');
    if (!changed.length) return { changed: [], milesNote };

    writes.forEach(w => sh.getRange(row, w[0]).setNumberFormat(w[2]).setValue(w[1]));
    sh.getRange(row, COL.BALANCE).setFormula('=AB' + row + '-AC' + row);
    const stamp = Utilities.formatDate(new Date(), CONFIG.TZ, 'MM/dd/yyyy h:mm a');
    let line = `Edited ${stamp}: ${changed.join(', ')}` + (newTotal !== oldTotal ? ` (total ${money_(oldTotal)} → ${money_(newTotal)})` : '');
    const resign = !!opts.resign && !!g(COL.SIGNED_AT);
    if (resign) {   // keep a record of the old signature, then open the contract for signing again
      line += `. Contract needs signing again; previous one signed by ${g(COL.SIGNER)} on ${fmtStamp_(g(COL.SIGNED_AT))}` + (g(COL.CONTRACT_PDF) ? ` (${g(COL.CONTRACT_PDF)})` : '');
      sh.getRange(row, COL.SIGNED_AT, 1, 5).clearContent();
    }
    const notes = String(g(COL.ADMIN_NOTES) || '');
    sh.getRange(row, COL.ADMIN_NOTES).setNumberFormat('@').setValue(clip_((notes ? notes + '\n' : '') + line, 5000));
    return { changed, oldTotal, newTotal, row, milesNote, resign };
  });

  let sentTo = '', email = '';
  if (opts.preview) {   // the Dashboard shows the email in a popup first and sends or schedules it from there
    if (res.changed.length && (opts.notify || res.resign)) email = res.resign ? 'resign' : 'updated';
  } else if (res.changed.length && (opts.notify || res.resign)) {
    const r = sheet_('Bookings').getRange(res.row, 1, 1, NCOL).getValues()[0];
    sentTo = String(r[COL.EMAIL - 1]);
    notifyEdited_(r, res);
  }
  const d = adminData();
  d.edit = { changed: res.changed, oldTotal: res.oldTotal, newTotal: res.newTotal, sentTo, email, milesNote: res.milesNote, resign: !!res.resign };
  return d;
}

// Tells the client their booking was updated, with the new details and invoice attached.
function notifyEdited_(r, res) { sendMail_(editedMail_(r, !!res.resign, res.newTotal !== res.oldTotal)); }
// resign: ask them to sign the updated contract. showPaid: add what they've paid and what's left.
function editedMail_(r, resign, showPaid, noFiles) {
  const v = bookingView_(r), bal = v.total - v.paid;
  return { to: r[COL.EMAIL - 1], replyTo: CONFIG.REPLY_TO, name: CONFIG.BUSINESS,
    subject: resign ? `Please sign your updated contract for ${monthDay_(r[COL.DATE - 1])} (Booking #${r[0]})` : `We updated your Booking for ${monthDay_(r[COL.DATE - 1])} (Booking #${r[0]})`,
    preheader: `We updated your booking for ${monthDay_(r[COL.DATE - 1])}. ` + (resign ? 'Please review the changes and sign the updated contract.' : 'Your new details and updated invoice are inside.'),
    htmlBody: eHead_(resign ? 'Action needed' : 'Booking updated', `Hi ${esc_(r[COL.FN - 1])}, we've updated your booking.`,
        'Here are your booking details as they stand now. Your updated invoice is attached as a PDF.' +
        (resign ? ' Because the details changed, please sign the updated contract.' : '')) +
      eEventFacts_(r, [['Client', esc_(r[COL.FN - 1] + ' ' + r[COL.LN - 1])]]) +
      itemsTable_(v) +
      (showPaid ? eP_(v.paid > 0 ? `You've paid ${money_(v.paid)} so far. ` + (bal > 0.005 ? `Balance due: <b>${money_(bal)}</b>.` : 'Nothing more is due.') : '') : '') +
      portalLink_(r, resign ? 'Sign the updated contract' : 'View your booking') +
      eSmall_("If anything looks wrong, just reply to this email.") + eSign_(),
    attachments: noFiles ? [] : invoiceAttach_(r) };
}
// "You're working Lee Wedding on Sat, June 14. Arrive at 4:00 PM at The Barn."
function staffPre_(r) {
  const at = niceTime_(r[COL.ARRIVE - 1]) || fmtTime_(r[COL.ARRIVE - 1]), where = r[COL.VNAME - 1] || r[COL.VADDR - 1];
  return `You're working ${r[COL.EVNAME - 1]} on ${preDay_(r[COL.DATE - 1])}.` +
    (at ? ` Arrive at ${at}${where ? ' at ' + where : ''}.` : where ? ` It's at ${where}.` : '');
}
// Tells each newly assigned worker (Active on the Team tab, with an email) about the event and asks them to confirm.
function notifyStaff_(r, staffList) {
  const before = staffOf_(r), team = team_(), crew = crewMap_();
  String(staffList || '').split(',').map(s => s.trim()).filter(n => n && before.indexOf(n) === -1).forEach(n => {
    const s = team.find(x => x.name === n);
    if (!s || !s.active || !s.email || isOwnerAddr_(s.email)) return;   // no email to yourself
    const x = crew[crewKey_(r[0], n)], pay = x ? num_(x.v[CR.PAY]) : s.pay;
    sendMail_({ to: s.email, subject: `You're working ${r[COL.EVNAME - 1]} on ${shortDay_(r[COL.DATE - 1])} (Booking #${r[0]})`,
      preheader: staffPre_(r),
      htmlBody: eHead_("You're on the team", `Hi ${esc_(n.split(' ')[0])}, you're working ${esc_(r[COL.EVNAME - 1])}.`,
          "Please open the team portal and tap I'll be there, or Can't make it, so we know you've got it.") +
        staffFacts_(r, pay) + emailButton_(TEAM_URL, 'Confirm in the team portal') +
        eSmall_('Questions? Reply to this email.') });
  });
}

// New promo code. p: { code, type: 'percent'|'amount', amount, expires (MM/dd/yyyy or ''), maxUses (0 = no limit), note }
function adminPromoSave(p) {
  guard_(); p = p || {};
  const code = normCode_(p.code);
  if (!/^[A-Z0-9_-]{3,30}$/.test(code)) throw new Error('Use 3 to 30 letters or numbers for the code');
  const type = p.type === 'amount' ? 'amount' : 'percent', amount = Math.round(Number(p.amount) * 100) / 100;
  if (!(amount > 0)) throw new Error('Enter an amount above 0');
  if (type === 'percent' && amount > 100) throw new Error('A percent can be at most 100');
  const expires = String(p.expires || '');
  if (expires && !/^\d{2}\/\d{2}\/\d{4}$/.test(expires)) throw new Error('Choose a valid expiry date');
  const maxUses = Math.max(0, Math.floor(Number(p.maxUses) || 0));
  return withLock_(() => {
    if (findPromo_(code)) throw new Error('There is already a code named ' + code);
    const sh = promoSheet_(), row = sh.getLastRow() + 1;
    sh.getRange(row, 1).setNumberFormat('@');
    sh.getRange(row, 1, 1, PROMO_HEAD.length).setValues([[code, type, amount, expires, maxUses || '', 0, true, clip_(p.note, 200), new Date()]]);
    return adminData();
  });
}

// Pause (false) or turn back on (true) a promo code.
function adminPromoActive(code, on) {
  guard_();
  return withLock_(() => {
    const p = findPromo_(code); if (!p) throw new Error('Promo code not found');
    promoSheet_().getRange(p.row, 7).setValue(!!on);
    return adminData();
  });
}

/* ---------------- Operational budget ----------------
   Saved from the Dashboard (Money > Operational Budget) to the "Budget" tab, one row per line item.
   Each save replaces the whole tab. Billed is Monthly, Quarterly or Yearly. Suggested cut is "off", a new amount, or blank. */
const BUDGET_HEAD = ['Category', 'Line item', 'Amount', 'Billed', 'Included', 'Note', 'Check', 'Suggested cut', 'Saved'];
const BUDGET_FREQ = { m: 'Monthly', q: 'Quarterly', y: 'Yearly' };
function budgetSheet_() {
  const ss = SpreadsheetApp.getActive();
  let sh = ss.getSheetByName('Budget');
  if (!sh) {
    sh = ss.insertSheet('Budget'); sh.appendRow(BUDGET_HEAD); sh.setFrozenRows(1);
    sh.getRange(1, 1, 1, BUDGET_HEAD.length).setFontWeight('bold');
  }
  return sh;
}
// Returns { items: [...], savedAt } or { items: null } when nothing has been saved yet.
function adminBudgetGet() {
  guard_();
  const sh = budgetSheet_(), n = sh.getLastRow();
  if (n < 2) return { items: null, savedAt: '' };
  const rows = sh.getRange(2, 1, n - 1, BUDGET_HEAD.length).getValues().filter(r => String(r[1]).trim() !== '');
  const f = Object.keys(BUDGET_FREQ).reduce((o, k) => (o[BUDGET_FREQ[k]] = k, o), {});
  return {
    items: rows.map(r => ({ cat: String(r[0]), n: String(r[1]), a: num_(r[2]), f: f[String(r[3])] || 'm',
      on: r[4] === true || String(r[4]).toUpperCase() === 'TRUE' ? 1 : 0, h: String(r[5] || ''),
      flag: r[6] === true || String(r[6]).toUpperCase() === 'TRUE' ? 1 : 0, cut: String(r[7] === '' ? '' : r[7]) })),
    savedAt: rows.length && rows[0][8] instanceof Date ? fmtStamp_(rows[0][8]) : ''
  };
}
// items: [{ cat, n, a, f, on, h, flag, cut }]
function adminBudgetSave(items) {
  guard_();
  if (!Array.isArray(items) || items.length > 300) throw new Error('Budget is too long to save');
  const now = new Date();
  const rows = items.filter(i => i && String(i.n || '').trim()).map(i => {
    const a = Math.round(Math.max(0, Number(i.a) || 0) * 100) / 100;
    const cut = i.cut === 'off' ? 'off' : (i.cut === '' || i.cut == null || !isFinite(Number(i.cut)) ? '' : Math.max(0, Number(i.cut)));
    return [clip_(i.cat, 60), clip_(String(i.n).trim(), 80), a, BUDGET_FREQ[i.f] || 'Monthly', !!i.on, clip_(i.h, 200), !!i.flag, cut, now];
  });
  return withLock_(() => {
    const sh = budgetSheet_(), n = sh.getLastRow();
    if (n > 1) sh.getRange(2, 1, n - 1, BUDGET_HEAD.length).clearContent();
    if (rows.length) {
      sh.getRange(2, 1, rows.length, 2).setNumberFormat('@');
      sh.getRange(2, 1, rows.length, BUDGET_HEAD.length).setValues(rows);
      sh.getRange(2, 3, rows.length, 1).setNumberFormat('$#,##0.00');
    }
    return adminBudgetGet();
  });
}

// p: { amount, method, date (MM/dd/yyyy), note }
// p: { amount, method, date, note, refund }. A refund is recorded as a negative payment and lowers Paid.
function adminAddPayment(id, p) {
  guard_();
  const amt = Math.round(Number(p.amount) * 100) / 100;
  if (!(amt > 0)) throw new Error('Enter an amount above $0');
  return withLock_(() => {
    if (p.refund) {
      const paid = num_(sheet_('Bookings').getRange(rowById_(id), COL.PAID).getValue());
      if (amt > paid + 0.005) throw new Error(`You can refund at most ${money_(paid)}, the amount paid`);
      recordPayment_(id, -amt, 'Refund · ' + (clip_(p.method, 30) || 'Other'), clip_(p.date, 10), clip_(p.note, 300), '');
      return adminData();
    }
    if (p.tip) {   // a tip handed over (cash, Venmo…): raises Tip and Total as well as Paid, so the balance stays the same
      const tip = tipAmt_(amt);
      recordPayment_(id, tip, clip_(p.method, 40) || 'Other', clip_(p.date, 10), ('Tip ' + clip_(p.note, 290)).trim(), '');
      addTip_(id, tip);
      return adminData();
    }
    recordPayment_(id, amt, clip_(p.method, 40) || 'Other', clip_(p.date, 10), clip_(p.note, 300), '');
    return adminData();
  });
}

// Raises the Tip and Total columns of a booking. Callers hold the script lock.
function addTip_(id, amt) {
  const sh = sheet_('Bookings'), row = rowById_(id);
  const tip = sh.getRange(row, COL.TIP), tot = sh.getRange(row, COL.TOTAL);
  tip.setNumberFormat('$#,##0.00').setValue(Math.round((num_(tip.getValue()) + amt) * 100) / 100);
  tot.setValue(Math.round((num_(tot.getValue()) + amt) * 100) / 100);
  const notes = sh.getRange(row, COL.ADMIN_NOTES), old = String(notes.getValue() || '');
  notes.setNumberFormat('@').setValue(clip_((old ? old + '\n' : '') + `Tip ${money_(amt)} added ${Utilities.formatDate(new Date(), CONFIG.TZ, 'MM/dd/yyyy h:mm a')}`, 5000));
}

// Adds a row to the Payments tab and raises Paid on the booking. Callers hold the script lock.
// ref (e.g. a Stripe Checkout session id) makes it idempotent: the same ref is never recorded twice.
function recordPayment_(id, amt, method, date, note, ref) {
  const ps = paymentsSheet_();
  if (ps.getMaxColumns() < 7) ps.insertColumnsAfter(ps.getMaxColumns(), 7 - ps.getMaxColumns());
  if (!ps.getRange(1, 7).getValue()) ps.getRange(1, 7).setValue('Reference');
  if (ref) {
    const n = ps.getLastRow();
    if (n > 1 && ps.getRange(2, 7, n - 1, 1).getValues().some(r => String(r[0]) === String(ref))) return false;
  }
  const sh = sheet_('Bookings'), row = rowById_(id), cell = sh.getRange(row, COL.PAID);
  cell.setValue(Math.round((num_(cell.getValue()) + amt) * 100) / 100);
  const pr = ps.getLastRow() + 1;
  ps.getRange(pr, 2).setNumberFormat('@'); ps.getRange(pr, 3).setNumberFormat('$#,##0.00'); ps.getRange(pr, 7).setNumberFormat('@');
  ps.getRange(pr, 1, 1, 7).setValues([[Number(id), date || Utilities.formatDate(new Date(), CONFIG.TZ, 'MM/dd/yyyy'),
    amt, method, note || '', new Date(), ref || '']]);
  return true;
}

// fileIds: files uploaded with adminUpload for this booking (optional).
function adminReply(id, text, fileIds) {
  guard_();
  text = clip_(text, 2000);
  const files = checkFiles_(id, fileIds);
  if (!text && !files.length) throw new Error('Message is empty');
  return withLock_(() => { sendReply_(id, text, '', files); return adminData(); });
}

// Saves a message from us on the Messages tab and emails it to the client. Callers hold the script lock.
// files: [{ id, name, size }] from checkFiles_; they are attached to the email.
function sendReply_(id, text, via, files) {
  const r = sheet_('Bookings').getRange(rowById_(id), 1, 1, NCOL).getValues()[0];
  files = files || [];
  const blobs = files.map(x => DriveApp.getFileById(x.id).getBlob().setName(x.name));   // fails here, before logging, if a file is gone
  replyEmail_(r, text, files, blobs);
  // "Magic Mirror" matches the From dropdown (Client / Magic Mirror) on the Messages tab.
  logMessage_(id, 'Magic Mirror', text, via || 'Dashboard', '', null, files);
  files.forEach(x => markFile_(x.id, 'sent'));
}
function replyEmail_(r, text, files, blobs) {
  const id = r[0]; files = files || [];
  const list = files.length ? eSmall_(`Attached: ${files.map(x => esc_(x.name)).join(', ')}`) : '';
  sendMail_({ to: r[COL.EMAIL - 1], replyTo: CONFIG.REPLY_TO, name: CONFIG.BUSINESS,
    subject: `New message about your ${monthDay_(r[COL.DATE - 1])} event (Booking #${id})`,
    preheader: (text || `${files.length === 1 ? 'A file' : files.length + ' files'} from ${CONFIG.BUSINESS}`).slice(0, 90),
    attachments: blobs && blobs.length ? blobs : undefined,
    htmlBody: eHead_(`Booking #${esc_(id)}`, `Hi ${esc_(r[COL.FN - 1])},`) + (text ? eP_(esc_(text).replace(/\n/g, '<br>')) : '') + list +
      eSign_().replace('See you soon', 'Thanks') + `<div style="height:24px"></div>` +
      eSmall_('You can reply to this email, or send a message from your booking.') + portalLink_(r, 'Open your booking') });
}

/* ---------------- Message files ----------------
   Files attached to a Dashboard reply. Each file is uploaded on its own as soon as it is picked (adminUpload)
   and saved in Drive under "MMRS Message Files/Booking #N". Send and Schedule then pass the file ids, and the
   email attaches the files from Drive when it actually goes out, so scheduled replies keep their files.
   The Drive description of each file says where it stands: pending (picked, not sent yet), scheduled, or sent.
   Pending files more than 2 days old are trashed by the daily run. Clients download sent files from the
   Messages tab of their booking (portal action "file"). */
const FILE_MAX = 10 * 1024 * 1024, FILES_MAX = 20 * 1024 * 1024, FILES_PER_MSG = 5;
// Gmail refuses these, even inside a zip.
const FILE_BLOCKED = /\.(ade|adp|apk|appx|appxbundle|bat|cab|chm|cmd|com|cpl|diagcab|diagcfg|diagpack|dll|dmg|ex|ex_|exe|hta|img|ins|iso|isp|jar|jnlp|js|jse|lib|lnk|mde|msc|msi|msix|msixbundle|msp|mst|nsh|pif|ps1|scr|sct|shb|sys|vb|vbe|vbs|vhd|vxd|wsc|wsf|wsh|xll)$/i;

function filesOf_(v) {
  if (!v) return [];
  try { const a = JSON.parse(String(v)); return Array.isArray(a) ? a.filter(x => x && x.id) : []; } catch (e) { return []; }
}
function bookingFilesFolder_(id, existingOnly) {
  const root = 'MMRS Message Files', it = DriveApp.getFoldersByName(root);
  const top = it.hasNext() ? it.next() : existingOnly ? null : DriveApp.createFolder(root);
  if (!top) return null;
  const name = 'Booking #' + Number(id), sub = top.getFoldersByName(name);
  return sub.hasNext() ? sub.next() : existingOnly ? null : top.createFolder(name);
}
function markFile_(fileId, state) { try { DriveApp.getFileById(fileId).setDescription('mmrs:' + state); } catch (e) { Logger.log('markFile_: ' + e); } }
// The Drive file, only if it is in this booking's folder.
function bookingFile_(id, fileId) {
  if (!/^[\w-]{10,100}$/.test(String(fileId || ''))) return null;
  let file; try { file = DriveApp.getFileById(String(fileId)); } catch (e) { return null; }
  if (file.isTrashed()) return null;
  const want = 'Booking #' + Number(id), ps = file.getParents();
  while (ps.hasNext()) {
    const p = ps.next(), gp = p.getParents();
    if (p.getName() === want && gp.hasNext() && gp.next().getName() === 'MMRS Message Files') return file;
  }
  return null;
}

// name: the file's name; data: its contents, base64. Returns { id, name, size }.
function adminUpload(id, name, data) {
  guard_();
  rowById_(id);
  name = String(name || '').split(/[\\/]/).pop().replace(/[\u0000-\u001f<>:"|?*]/g, '').trim().slice(0, 120) || 'file';
  if (FILE_BLOCKED.test(name)) throw new Error(`Gmail doesn't allow this type of file (${name.split('.').pop()})`);
  let bytes; try { bytes = Utilities.base64Decode(String(data || '')); } catch (e) { throw new Error('That file could not be read'); }
  if (!bytes.length) throw new Error('That file is empty');
  if (bytes.length > FILE_MAX) throw new Error('Files can be up to 10 MB each');
  const file = bookingFilesFolder_(id).createFile(Utilities.newBlob(bytes, mimeOf_(name), name));
  file.setDescription('mmrs:pending');
  return { id: file.getId(), name, size: bytes.length };
}
// A chip removed before sending: trash the upload, unless it was already sent or scheduled.
function adminDiscardUpload(id, fileId) {
  guard_();
  const file = bookingFile_(id, fileId);
  if (file && file.getDescription() === 'mmrs:pending') file.setTrashed(true);
  return { ok: true };
}
/* Client uploads from the portal's Messages tab. Same 10 MB / 20 MB / 5 files limits, but only common
   document and photo types, at most 15 uploads an hour per booking (30 per IP) and 60 files per booking. */
const CLIENT_FILE_OK = /\.(pdf|jpe?g|png|gif|webp|heic|heif|docx?|xlsx?|pptx?|txt|csv|rtf|pages|numbers|key)$/i;
function clientUpload_(b, f) {
  const id = f.r[0];
  const name = String(b.name || '').split(/[\\/]/).pop().replace(/[\u0000-\u001f<>:"|?*]/g, '').trim().slice(0, 120);
  if (!name || !CLIENT_FILE_OK.test(name)) return { ok: false, error: 'TYPE' };
  if (limited_('up:' + id, 15, 3600) || limited_('up-ip:' + REQ.ip, 30, 3600)) return tooMany_();
  let bytes; try { bytes = Utilities.base64Decode(String(b.data || '')); } catch (e) { return { ok: false, error: 'That file could not be read' }; }
  if (!bytes.length) return { ok: false, error: 'That file is empty' };
  if (bytes.length > FILE_MAX) return { ok: false, error: 'TOO_BIG' };
  const folder = bookingFilesFolder_(id), all = folder.getFiles(); let n = 0;
  while (all.hasNext()) { const x = all.next(); if (!x.isTrashed()) n++; }
  if (n >= 60) return { ok: false, error: 'FULL' };
  const file = folder.createFile(Utilities.newBlob(bytes, mimeOf_(name), name));
  file.setDescription('mmrs:cpending');
  return { ok: true, file: { id: file.getId(), name, size: bytes.length } };
}
function clientDiscard_(b, f) {
  const file = bookingFile_(f.r[0], b.file);
  if (file && file.getDescription() === 'mmrs:cpending') file.setTrashed(true);
  return { ok: true };
}
function fileSize_(n) { return n >= 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB'; }

// Checks file ids passed with a reply: each must be an upload in this booking's folder. Returns [{ id, name, size }].
// state: the Drive description each file must have (Dashboard uploads: any but a client's; client: 'mmrs:cpending').
function checkFiles_(id, fileIds, state) {
  const ids = Array.isArray(fileIds) ? fileIds.map(String).filter((x, i, a) => x && a.indexOf(x) === i) : [];
  if (ids.length > FILES_PER_MSG) throw new Error(`Attach up to ${FILES_PER_MSG} files per message`);
  const files = ids.map(fid => {
    const f = bookingFile_(id, fid);
    if (!f || (state ? f.getDescription() !== state : f.getDescription() === 'mmrs:cpending')) throw new Error('One of the attached files is gone. Remove it and attach it again.');
    return { id: f.getId(), name: f.getName(), size: f.getSize() };
  });
  if (files.reduce((a, x) => a + x.size, 0) > FILES_MAX) throw new Error('Attachments can be up to 20 MB in all');
  return files;
}
function mimeOf_(name) {
  const ext = (String(name).split('.').pop() || '').toLowerCase();
  return ({ pdf: 'application/pdf', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp',
    heic: 'image/heic', txt: 'text/plain', csv: 'text/csv', doc: 'application/msword', zip: 'application/zip',
    docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    mp4: 'video/mp4', mov: 'video/quicktime' })[ext] || 'application/octet-stream';
}

// Client portal: download a file on a message of this booking (ours or theirs).
function getMessageFile_(b, f) {
  if (limited_('file:' + f.r[0], 40, 3600)) return tooMany_();
  const want = String(b.file || ''), id = f.r[0];
  const listed = messageRows_().some(m => String(m.id) === String(id) && m.files.some(x => x.id === want));
  const file = listed && bookingFile_(id, want);
  if (!file) return { ok: false, error: 'That file is no longer available' };
  const blob = file.getBlob();
  return { ok: true, name: file.getName(), type: blob.getContentType(), data: Utilities.base64Encode(blob.getBytes()) };
}

// Daily: trash files picked in the Dashboard but never sent (more than 2 days old).
function cleanUnsentFiles_() {
  const it = DriveApp.getFoldersByName('MMRS Message Files'); if (!it.hasNext()) return;
  const subs = it.next().getFolders(), cutoff = Date.now() - 2 * 864e5;
  while (subs.hasNext()) {
    const files = subs.next().getFiles();
    while (files.hasNext()) {
      const file = files.next();
      if (/^mmrs:c?pending$/.test(file.getDescription()) && file.getDateCreated().getTime() < cutoff && file.getLastUpdated().getTime() < cutoff) file.setTrashed(true);
    }
  }
}

/* ---------------- Scheduled replies and emails ----------------
   A reply written in the Dashboard, or one of the "Email the client" emails, can be sent later. Emails have
   their kind in the Email column and are built on the day they send, so the balance and progress are current. It waits on the "Scheduled Messages" tab and the
   message timer (messageTick, every 5 minutes) sends it through sendReply_, so it looks exactly like a
   reply sent by hand. Status: Scheduled, Sent, Cancelled, Failed, or Skipped (the booking was cancelled). */
const SCHED_HEAD = ['Booking ID', 'Send at', 'Message', 'Status', 'Created', 'Sent', 'Note', 'Email', 'Files'];
function schedSheet_() {
  const ss = SpreadsheetApp.getActive();
  let sh = ss.getSheetByName('Scheduled Messages');
  if (!sh) {
    sh = ss.insertSheet('Scheduled Messages'); sh.appendRow(SCHED_HEAD); sh.setFrozenRows(1);
    sh.getRange(1, 1, 1, SCHED_HEAD.length).setFontWeight('bold');
  } else if (sh.getRange(1, SCHED_HEAD.length).getValue() !== SCHED_HEAD[SCHED_HEAD.length - 1]) {
    sh.getRange(1, 8, 1, 2).setValues([SCHED_HEAD.slice(7)]).setFontWeight('bold');   // sheets made before scheduled emails or files
  }
  return sh;
}
function scheduled_() {
  const sh = schedSheet_(), n = sh.getLastRow();
  return n < 2 ? [] : sh.getRange(2, 1, n - 1, SCHED_HEAD.length).getValues().map((r, i) => ({
    row: i + 2, id: Number(r[0]), at: r[1] instanceof Date ? r[1].getTime() : Number(new Date(r[1])) || 0,
    text: String(r[2] || ''), status: String(r[3] || ''), note: String(r[6] || ''), kind: String(r[7] || ''), files: filesOf_(r[8]) })).filter(m => m.id);
}

// at: when to send, in milliseconds since 1970 (the browser turns the picked date and time into this).
function adminScheduleReply(id, text, at, fileIds) {
  guard_();
  text = clip_(text, 2000);
  const files = checkFiles_(id, fileIds);
  if (!text && !files.length) throw new Error('Message is empty');
  const t = checkWhen_(at);
  return withLock_(() => {
    rowById_(id);   // the booking must exist
    if (scheduled_().filter(m => m.status === 'Scheduled').length >= 200) throw new Error('Too many messages are waiting to be sent');
    const sh = schedSheet_(), row = sh.getLastRow() + 1;
    sh.getRange(row, 3).setNumberFormat('@');
    sh.getRange(row, 2).setNumberFormat('MM/dd/yyyy h:mm am/pm');
    sh.getRange(row, 9).setNumberFormat('@');
    sh.getRange(row, 1, 1, SCHED_HEAD.length).setValues([[Number(id), new Date(t), text, 'Scheduled', new Date(), '', '', '', files.length ? JSON.stringify(files) : '']]);
    files.forEach(x => markFile_(x.id, 'scheduled'));
    ensureTick_(true);
    return adminData();
  });
}

function checkWhen_(at) {
  const t = Math.round(Number(at));
  if (!(t > Date.now() + 60 * 1000)) throw new Error('Choose a time at least a minute from now');
  if (t > Date.now() + 366 * 86400000) throw new Error('Choose a time within the next year');
  return t;
}

// Schedules one of the "Email the client" emails. The Message column holds a readable name for the sheet.
function adminScheduleEmail(id, kind, at) {
  guard_();
  if (!RESEND_LABEL[kind]) throw new Error('Unknown email type');
  const t = checkWhen_(at);
  noTemplate_(bookingRow_(id), kind);
  return withLock_(() => {
    rowById_(id);
    if (scheduled_().filter(m => m.status === 'Scheduled').length >= 200) throw new Error('Too many messages are waiting to be sent');
    const sh = schedSheet_(), row = sh.getLastRow() + 1;
    sh.getRange(row, 3).setNumberFormat('@');
    sh.getRange(row, 2).setNumberFormat('MM/dd/yyyy h:mm am/pm');
    sh.getRange(row, 1, 1, SCHED_HEAD.length).setValues([[Number(id), new Date(t), `"${RESEND_LABEL[kind]}" email`, 'Scheduled', new Date(), '', '', kind, '']]);
    ensureTick_(true);
    return adminData();
  });
}

// Moves a scheduled reply or email to a new time.
function adminReschedule(id, row, at) {
  guard_();
  const t = checkWhen_(at);
  return withLock_(() => {
    const m = scheduled_().find(x => x.row === Number(row) && x.id === Number(id));
    if (!m) throw new Error('That scheduled message was not found');
    if (m.status !== 'Scheduled') throw new Error('That message was already ' + m.status.toLowerCase());
    schedSheet_().getRange(m.row, 2).setValue(new Date(t));
    return adminData();
  });
}

function adminCancelScheduled(id, row) {
  guard_();
  return withLock_(() => {
    const m = scheduled_().find(x => x.row === Number(row) && x.id === Number(id));
    if (!m) throw new Error('That scheduled message was not found');
    if (m.status !== 'Scheduled') throw new Error('That message was already ' + m.status.toLowerCase());
    schedSheet_().getRange(m.row, 4).setValue('Cancelled');
    m.files.forEach(x => markFile_(x.id, 'pending'));   // cleaned out of Drive with other unsent files
    return adminData();
  });
}

// Sends the scheduled replies that are due. Called by messageTick, which holds the lock.
function sendDueScheduled_() {
  const due = scheduled_().filter(m => m.status === 'Scheduled' && m.at <= Date.now()); if (!due.length) return;
  const sh = schedSheet_(), rows = {}; rows_().forEach(r => { rows[Number(r[0])] = r; });
  due.forEach(m => {
    const r = rows[m.id];
    if (r === undefined) { sh.getRange(m.row, 4, 1, 4).setValues([['Failed', '', '', 'Booking not found']]); return; }
    const skip = m.kind ? resendSkip_(r, m.kind) : (String(r[COL.STATUS - 1]) === 'Cancelled' ? 'Booking was cancelled' : '');
    if (skip) { sh.getRange(m.row, 4).setValue('Skipped'); sh.getRange(m.row, 7).setValue(skip); return; }
    try {
      if (m.kind) {   // built now, from the booking as it is today
        sendMail_(resendMail_(r, m.kind));
        logMessage_(m.id, 'Magic Mirror', `Sent the "${RESEND_LABEL[m.kind]}" email (scheduled)`, 'Email button', m.kind);
      } else sendReply_(m.id, m.text, 'Scheduled', m.files);
      sh.getRange(m.row, 4).setValue('Sent'); sh.getRange(m.row, 6).setValue(new Date());
    }
    catch (e) { Logger.log('Scheduled reply: ' + e); sh.getRange(m.row, 4).setValue('Failed'); sh.getRange(m.row, 7).setValue(clip_(e.message || e, 300)); }
  });
}
// Older name of the timer; kept so a timer made by an earlier version still works.
function sendScheduledReplies() { messageTick(); }

/* ---------------- Message timer ----------------
   messageTick runs every 5 minutes. It sends scheduled replies, sends the owner alert for client messages
   (bundled: it waits until the client has been quiet for 2 minutes), copies email replies into the
   Messages tab, and emails rows typed on the Messages tab by hand. */
const ALERT_QUIET_MS = 2 * 60 * 1000;

function ensureTick_(force) {
  const cache = CacheService.getScriptCache();
  if (!force && cache.get('tickOK')) return;
  const ts = ScriptApp.getProjectTriggers();
  ts.filter(t => t.getHandlerFunction() === 'sendScheduledReplies').forEach(t => { try { ScriptApp.deleteTrigger(t); } catch (e) {} });
  if (!ts.some(t => t.getHandlerFunction() === 'messageTick')) ScriptApp.newTrigger('messageTick').timeBased().everyMinutes(5).create();
  cache.put('tickOK', '1', 6 * 3600);
}
// Run once from the editor if the timer ever goes missing.
function installMessageTimer() { ensureTick_(true); Logger.log('Message timer runs every 5 minutes.'); }

function messageTick() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return;
  try {
    [sendDueScheduled_, sendTimedOutreach_, flushClientAlerts_, syncEmailReplies_, sendSheetRows_].forEach(fn => {
      try { fn(); } catch (e) { Logger.log(fn.name + ': ' + e); }
    });
  } finally { lock.releaseLock(); }
}

function bookingRows_() { const by = {}; rows_().forEach(r => { if (r[0] !== '') by[Number(r[0])] = r; }); return by; }

// Client messages waiting for an owner alert, bundled per booking.
function flushClientAlerts_(all) {
  const pending = messageRows_().filter(m => m.ref === 'alert:pending'); if (!pending.length) return;
  const sh = messagesSheet_(), by = bookingRows_(), groups = {};
  pending.forEach(m => { (groups[m.id] = groups[m.id] || []).push(m); });
  Object.keys(groups).forEach(id => {
    const g = groups[id].sort((a, b) => a.ts - b.ts);
    if (!all && Date.now() - g[g.length - 1].ts < ALERT_QUIET_MS) return;   // client may still be typing
    const r = by[Number(id)];
    if (r) ownerMessageAlert_(r, g);
    g.forEach(m => sh.getRange(m.row, 6).setValue(r ? 'alert:sent' : 'alert:no booking'));
  });
}

// Addresses that count as "us" when reading email.
function ourAddresses_() {
  let me = ''; try { me = Session.getEffectiveUser().getEmail(); } catch (e) {}
  return [me, CONFIG.OWNER_EMAIL, CONFIG.FROM, CONFIG.REPLY_TO].concat(CONFIG.ADMINS, String(CONFIG.NOTIFY).split(','))
    .map(a => String(a || '').trim().toLowerCase()).filter(Boolean);
}
const addrOf_ = s => { const m = /<([^>]+)>/.exec(String(s)); return String(m ? m[1] : s).trim().toLowerCase(); };

// Keeps only the new part of an email reply: drops the quoted earlier email and the signature.
function replyText_(body) {
  const out = [];
  const lines = String(body || '').replace(/\r/g, '').split('\n');
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i], t = l.trim();
    if (/^>/.test(t)) break;
    if (/^On .*(wrote:)?$/.test(t) && (/wrote:$/.test(t) || /wrote:$/.test(String(lines[i + 1] || '').trim()) || /wrote:$/.test(String(lines[i + 2] || '').trim()))) break;
    if (/^-{2,}\s*(Original Message|Forwarded message)/i.test(t) || /^_{5,}$/.test(t) || /^From: .+/.test(t) && out.length) break;
    if (out.some(x => x.trim()) && (t === '--' || t === '-- ' || /^Magic Mirror Rental Services\s*$/i.test(t) || /^Sent from my /i.test(t))) break;
    out.push(l);
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

// Copies email replies into the Messages tab: yours to a client (replying to a message alert) and the
// client's (replying to any booking email). Only "Re:" emails whose subject has "booking #123" count, and
// only ones newer than the day this feature was turned on, so old mail is never pulled in.
function syncEmailReplies_() {
  const props = PropertiesService.getScriptProperties();
  let since = Number(props.getProperty('EMAIL_SYNC_SINCE') || 0);
  if (!since) { since = Date.now(); props.setProperty('EMAIL_SYNC_SINCE', String(since)); return; }
  const threads = GmailApp.search('subject:"booking #" newer_than:3d', 0, 50); if (!threads.length) return;
  // Skip what is already copied, by Gmail id and by content (the same email can sit in two mailboxes).
  const seen = {}, same = k => 'txt:' + k;
  messageRows_().forEach(m => { if (m.via === 'Email') { seen[m.ref] = 1; seen[same(m.id + '|' + m.from + '|' + m.text.replace(/^'/, '').slice(0, 300))] = 1; } });
  const us = ourAddresses_(), by = bookingRows_();
  const add = [];
  threads.forEach(th => th.getMessages().forEach(msg => {
    const gid = msg.getId(); if (seen[gid]) return;
    const subj = String(msg.getSubject() || ''), when = msg.getDate();
    if (!/^\s*re:/i.test(subj) || !(when && when.getTime() > since)) return;
    const m = /booking #(\d+)/i.exec(subj); if (!m) return;
    const r = by[Number(m[1])]; if (!r) return;
    const client = String(r[COL.EMAIL - 1] || '').trim().toLowerCase(); if (!client) return;
    const from = addrOf_(msg.getFrom()), to = (msg.getTo() + ',' + msg.getCc()).toLowerCase();
    let who = '';
    if (from === client) who = 'Client';
    else if (us.indexOf(from) !== -1 && to.indexOf(client) !== -1) who = 'Magic Mirror';
    if (!who) return;
    const text = clip_(replyText_(msg.getPlainBody()), 2000); if (!text) return;
    const k = same(Number(m[1]) + '|' + who + '|' + text.slice(0, 300)); if (seen[k]) return;
    add.push({ id: Number(m[1]), who, text, when, gid }); seen[gid] = 1; seen[k] = 1;
  }));
  add.sort((a, b) => a.when - b.when).forEach(a => logMessage_(a.id, a.who, txt_(a.text), 'Email', a.gid, a.when));
}

// Rows typed on the Messages tab by hand (From = Magic Mirror, Via empty) are emailed to the client.
// A row is sent on the second timer run that sees it unchanged, so a half-typed row isn't sent.
function sendSheetRows_() {
  const start = Number(PropertiesService.getScriptProperties().getProperty('MSG_SCAN_ROW') || 0);
  const rows = messageRows_().filter(m => m.row > start && !m.via && m.from === 'Magic Mirror' && m.id && m.text.trim());
  if (!rows.length) return;
  const sh = messagesSheet_(), by = bookingRows_();
  rows.forEach(m => {
    const h = 'wait:' + sha_(m.id + '|' + m.text).slice(0, 12);
    if (m.ref !== h) { sh.getRange(m.row, 6).setValue(h); return; }
    const r = by[m.id];
    if (!r) { sh.getRange(m.row, 5, 1, 2).setValues([['Sheet', 'not sent: booking not found']]); return; }
    replyEmail_(r, m.text);
    if (!(m.at instanceof Date)) sh.getRange(m.row, 2).setValue(new Date());
    sh.getRange(m.row, 5, 1, 2).setValues([['Sheet', 'sent']]);
  });
}

/* Daily (with the 9 AM automations): one reminder to you for each client message that has waited more than
   24 hours without a reply. Each waiting message is only nudged once. */
/* "Clear" on the Dashboard: hides a Needs reply / Needs attention item for everyone signed in (stored in the
   script property CLEARED as {key: sig}). An item comes back by itself when its sig changes, e.g. a new client
   message (msg:<id> keeps the time of the last client message) or a different amount due. */
function cleared_() {
  try { return JSON.parse(PropertiesService.getScriptProperties().getProperty('CLEARED') || '{}'); } catch (e) { return {}; }
}
function adminClear(items, undo) {
  guard_();
  return withLock_(() => {
    const c = cleared_(), ids = {};
    rows_().forEach(r => { if (r[0] !== '') ids[String(r[0])] = 1; });
    (Array.isArray(items) ? items : []).slice(0, 50).forEach(it => {
      const k = String(it && it.key || '').slice(0, 60);
      if (!/^[a-z]+:\d+$/.test(k)) return;
      if (undo) delete c[k]; else c[k] = String(it.sig == null ? '' : it.sig).slice(0, 40);
    });
    Object.keys(c).forEach(k => { if (!ids[k.split(':')[1]]) delete c[k]; });   // forget deleted bookings
    PropertiesService.getScriptProperties().setProperty('CLEARED', JSON.stringify(c));
    return adminData();
  });
}

function nudgeUnanswered_() {
  if (!AUTOMATIONS.unansweredNudge) return;
  const props = PropertiesService.getScriptProperties(), by = bookingRows_(), last = {}, cleared = cleared_();
  messageRows_().filter(m => m.id && isTalk_(m)).forEach(m => { if (!last[m.id] || m.ts >= last[m.id].ts) last[m.id] = m; });
  const due = Object.keys(last).map(id => last[id]).filter(m => {
    const r = by[m.id];
    return m.from === 'Client' && m.ts && Date.now() - m.ts > 24 * 3600 * 1000 && r && String(r[COL.STATUS - 1]) !== 'Cancelled' &&
      cleared['msg:' + m.id] !== String(m.ts) &&
      props.getProperty('nudged:' + m.id) !== String(m.ts);
  });
  if (!due.length) return;
  sendMail_({ to: CONFIG.NOTIFY, subject: due.length === 1 ? `${by[due[0].id][COL.FN - 1]} ${by[due[0].id][COL.LN - 1]} is waiting for your reply` : `${due.length} clients are waiting for your reply`,
    preheader: due.length === 1 ? `${by[due[0].id][COL.FN - 1]} ${by[due[0].id][COL.LN - 1]}'s message from ${Utilities.formatDate(new Date(due[0].ts), CONFIG.TZ, 'MMM d')} is still waiting for a reply.`
      : `${due.length} client messages have been waiting more than a day for a reply.`,
    htmlBody: eHead_('Waiting for a reply', 'These messages are more than a day old.') +
      due.map(m => { const r = by[m.id];
        return eSmall_(`<b>${esc_(r[COL.FN - 1] + ' ' + r[COL.LN - 1])}</b> · booking #${esc_(m.id)} · ${esc_(r[COL.EVNAME - 1])} · ${esc_(fmtStamp_(m.at))}`) +
          `<div style="margin:0 0 18px;padding:14px 18px;background:${EM.tint};border-left:4px solid ${BRAND.gold};font-size:15px">${esc_(m.text.replace(/^'/, '').slice(0, 400)).replace(/\n/g, '<br>')}</div>`; }).join('') +
      emailButton_(BRAND.dashboard, 'Reply in the dashboard') });
  due.forEach(m => props.setProperty('nudged:' + m.id, String(m.ts)));
}

// The private "open your booking" button for emails. The key in the link is what lets the client in.
function portalLink_(r, label) {
  if (!CONFIG.PORTAL_URL) return '';
  return emailButton_(esc_(portalUrl_(r[0], keyOf_(r))), label || 'Open your booking');
}

// The six "Email the client" buttons in the Dashboard.
// kind: 'portal' | 'contract' | 'template' | 'details' | 'invoice' | 'payment'
const RESEND_LABEL = { portal: 'Booking link', contract: 'Sign contract', template: 'Choose template', details: 'Confirm details',
  invoice: 'Invoice', payment: 'Payment reminder',
  // sent from the New booking and Edit booking forms
  welcome: 'Booking confirmation', updated: 'Booking updated', resign: 'Sign updated contract' };

// Builds one of those emails from the booking row as it is right now. noFiles: skip the invoice PDF (for previews).
function resendMail_(r, kind, noFiles) {
  if (kind === 'welcome') return Object.assign(welcomeMail_(r, noFiles), { hasFile: true });
  if (kind === 'updated' || kind === 'resign') return Object.assign(editedMail_(r, kind === 'resign', true, noFiles), { hasFile: true });
  const bal = num_(r[COL.TOTAL - 1]) - num_(r[COL.PAID - 1]);
  const fn = esc_(r[COL.FN - 1]), day = monthDay_(r[COL.DATE - 1]);
  // [subject, label, headline, body, button, inbox preview line]
  const ask = {
    portal:   [`Your Magic Mirror Booking for ${day}`, 'Your booking', `Hi ${fn}, here's your booking.`, 'Use the button below to see your booking, invoice and next steps any time.', 'Open your booking',
      `Here's the link to your booking for ${day}, with your invoice and next steps.`],
    contract: ['Your contract is ready to sign', 'Action needed', `${fn}, your contract is ready.`, 'Open your booking and go to the Contract tab to read and sign it. It only takes a minute.', 'Sign your contract',
      `Your contract for ${day} is ready. Open your booking and sign it in about a minute.`],
    template: [`Please choose your print design for ${day}`, 'Action needed', `${fn}, choose your print design.`, 'Pick the design for your photo print-outs and add the names or date you want on them. Open your booking and go to the Choose Template tab.', 'Choose your design',
      `Pick the design for your ${day} photo prints and add the names or date you want on them.`],
    details:  [`Please confirm your event details for ${day}`, 'Action needed', `${fn}, please confirm your event details.`, "Tell us your on-site contact, guest count and any setup notes so we arrive ready. Open your booking and go to the Confirm Details tab.", 'Confirm details',
      `Tell us your on-site contact, guest count and setup notes for ${day} so we arrive ready.`],
    invoice:  [`Your invoice for ${day}`, `Invoice #${esc_(r[0])}`, `Hi ${fn}, here's your invoice.`, `Your invoice is attached as a PDF. ${bal > 0.005 ? 'Balance due: <b>' + money_(bal) + '</b>.' : 'Your booking is paid in full. Thank you!'} You can also view or download it from the Invoice tab of your booking.`, 'Open your booking',
      `Your invoice for ${day} is attached. ` + (bal > 0.005 ? `Balance due: ${pmoney_(bal)}.` : 'Your booking is paid in full.')],
    payment:  [`Reminder: ${money_(bal)} balance due before ${day}`, 'Payment reminder', `Hi ${fn}, a quick reminder.`, eAmount_('Remaining balance', bal, 'Due 14 days before your event'), 'Pay your balance',
      `Your remaining balance of ${pmoney_(bal)} is due 14 days before your ${day} event. You can pay online.`]
  }[kind];
  if (!ask) throw new Error('Unknown email type');
  const files = kind === 'invoice' || kind === 'payment';
  return { to: r[COL.EMAIL - 1], replyTo: CONFIG.REPLY_TO, name: CONFIG.BUSINESS, hasFile: files,
    subject: `${ask[0]} (Booking #${r[0]})`, preheader: ask[5],
    htmlBody: eHead_(ask[1], ask[2]) + (kind === 'payment' ? ask[3] : eP_(ask[3])) + portalLink_(r, ask[4]) + eEventFacts_(r) +
      (kind === 'payment' ? eSmall_('Questions about your balance? Just reply to this email.') : eSub_('Your progress') + eSteps_(r)) + eSign_(),
    attachments: files && !noFiles ? invoiceAttach_(r) : [] };
}

// Why a scheduled email is no longer needed, or '' if it should still go out. Checked on the day it sends.
function resendSkip_(r, kind) {
  const st = String(r[COL.STATUS - 1]);
  if (st === 'Cancelled') return 'Booking was cancelled';
  const bal = num_(r[COL.TOTAL - 1]) - num_(r[COL.PAID - 1]);
  if ((kind === 'contract' || kind === 'resign') && r[COL.SIGNED_AT - 1]) return 'Contract already signed';
  if (kind === 'template' && !usesTemplate_(r)) return 'Booking is not using a template print';
  if (kind === 'template' && r[COL.TEMPLATE - 1]) return 'Print design already chosen';
  if (kind === 'details' && r[COL.DETAILS_AT - 1]) return 'Details already confirmed';
  if (kind === 'payment' && bal <= 0.005) return 'Already paid in full';
  return '';
}

// The Choose template email only applies when the client picked the Template Design Print-out when booking.
function usesTemplate_(r) { return String(r[COL.PRINT - 1]) === CONFIG.PRINTS.tpl[0]; }
function noTemplate_(r, kind) { if (kind === 'template' && !usesTemplate_(r)) throw new Error('This booking did not choose the Template Design Print-out'); }

function bookingRow_(id) { return sheet_('Bookings').getRange(rowById_(id), 1, 1, NCOL).getValues()[0]; }

// What the popup shows before anything is sent: the exact email, with the logo inline.
function adminEmailPreview(id, kind) {
  guard_();
  const r = bookingRow_(id), m = resendMail_(r, kind, true);
  const html = emailHtml_(m.htmlBody, m.preheader).replace('cid:mmrslogo', 'data:image/png;base64,' + LOGO_PNG_B64);
  return { to: m.to, name: [r[COL.FN - 1], r[COL.LN - 1]].filter(String).join(' '), subject: m.subject, html,
    attach: m.hasFile ? `Invoice-${r[0]}.pdf` : '', skip: resendSkip_(r, kind) };
}

function adminResend(id, kind) {
  guard_();
  const r = bookingRow_(id); noTemplate_(r, kind);
  sendMail_(resendMail_(r, kind));
  return withLock_(() => {
    logMessage_(id, 'Magic Mirror', `Sent the "${RESEND_LABEL[kind]}" email`, 'Email button', kind);
    return { ok: true, sentTo: r[COL.EMAIL - 1], data: adminData() };
  });
}

function adminBlock(date, reason) {
  guard_();
  if (!/^\d{2}\/\d{2}\/\d{4}$/.test(String(date))) throw new Error('Use MM/DD/YYYY');
  return withLock_(() => {
    const bl = sheet_('Blocked Dates'), row = bl.getLastRow() + 1;
    bl.getRange(row, 1).setNumberFormat('@');
    bl.getRange(row, 1, 1, 2).setValues([[date, clip_(reason, 200)]]);
    return adminData();
  });
}

function adminUnblock(date) {
  guard_();
  return withLock_(() => {
    const bl = sheet_('Blocked Dates'), n = bl.getLastRow();
    if (n > 1) {
      const vals = bl.getRange(2, 1, n - 1, 1).getValues();
      for (let i = vals.length - 1; i >= 0; i--) if (fmtDate_(vals[i][0]) === date) bl.deleteRow(i + 2);
    }
    return adminData();
  });
}

/* ---------------- Dashboard API (app.magicmirrorrentalservices.com) ----------------
   Sign-in: the admin enters a password, or their email and a 6-digit code sent to it, and receives a
   session token valid for 7 days. Tokens are stored hashed in Script Properties. Every new sign-in
   is emailed to that admin, and "Sign out all" ends all of their sessions. */

const ADMIN_FNS = { adminClear, adminTeamSave, adminCrewSet, adminCrewPaid, adminShiftDecide, adminUpload, adminDiscardUpload, adminData, adminUpdate, adminDeleteBooking, adminScheduleReply, adminCancelScheduled, adminEditBooking, adminCreateBooking, adminInvoicePdf, adminAddPayment, adminReply, adminResend, adminEmailPreview, adminScheduleEmail, adminReschedule, adminBlock, adminUnblock, adminPromoSave, adminPromoActive, adminBudgetGet, adminBudgetSave };
const SESSION_DAYS = 7;

function sha_(t) {
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(t), Utilities.Charset.UTF_8)
    .map(b => ('0' + (b & 0xff).toString(16)).slice(-2)).join('');
}
function isAdminEmail_(e) { e = String(e || '').trim().toLowerCase(); return CONFIG.ADMINS.some(a => a.toLowerCase() === e) ? e : ''; }

function sessionEmail_(token) {
  if (!token || String(token).length < 30) return '';
  const props = PropertiesService.getScriptProperties();
  const raw = props.getProperty('sess:' + sha_(token)); if (!raw) return '';
  const s = JSON.parse(raw);
  if (Date.now() > s.exp) { props.deleteProperty('sess:' + sha_(token)); return ''; }
  return isAdminEmail_(s.email);
}

function adminApi_(a) {
  const cache = CacheService.getScriptCache();
  if (a.action === 'adminCode') {
    const email = isAdminEmail_(a.email);
    if (limited_('acode-ip:' + REQ.ip, 6, 900)) return tooMany_();
    if (email && !cache.get('codeSent:' + email)) {
      const code = code6_();
      cache.put('code:' + email, JSON.stringify({ h: sha_(code), tries: 0 }), 600);
      cache.put('codeSent:' + email, '1', 45);
      sendMail_({ to: email, subject: `${code} is your dashboard sign-in code`, preheader: 'Enter this code to sign in to the dashboard. It expires in 10 minutes.',
        htmlBody: eHead_('Dashboard', 'Your sign-in code') + eCode_(code) +
          eSmall_("It expires in 10 minutes. If you didn't try to sign in, you can ignore this email.") });
    }
    return { ok: true };   // same answer either way, so the form can't be used to test addresses
  }
  if (a.action === 'adminVerify') {
    const email = isAdminEmail_(a.email), key = 'code:' + email, raw = email && cache.get(key);
    if (!raw) return { ok: false, error: 'That code has expired. Request a new one.' };
    const c = JSON.parse(raw);
    if (c.tries >= 5) { cache.remove(key); return { ok: false, error: 'Too many tries. Request a new code.' }; }
    if (sha_(String(a.code || '').trim()) !== c.h) {
      c.tries++; cache.put(key, JSON.stringify(c), 600);
      return { ok: false, error: 'That code is not right. Check the email and try again.' };
    }
    cache.remove(key);
    return withData_(newSession_(email));
  }
  if (a.action === 'adminLogin') {
    const email = isAdminEmail_(a.email), lockKey = 'pwfail:' + String(a.email || '').toLowerCase().slice(0, 200);
    const ipKey = 'pwfail-ip:' + REQ.ip;
    const fails = Number(cache.get(lockKey) || 0), ipFails = Number(cache.get(ipKey) || 0);
    if (fails >= 5 || ipFails >= 15) return { ok: false, error: 'Too many tries. Wait 15 minutes, or sign in with an emailed code.' };
    const props = PropertiesService.getScriptProperties();
    const stored = email && props.getProperty('pw:' + email), pw = String(a.password || '').slice(0, 200);
    if (!stored || !checkPassword_(pw, stored)) {
      cache.put(lockKey, String(fails + 1), 900); cache.put(ipKey, String(ipFails + 1), 900);
      return { ok: false, error: stored || !email ? 'Email or password is not right.' : 'No password set for this account yet. Use an emailed code, then set one.' };
    }
    cache.remove(lockKey);
    if (String(stored).indexOf('v3$') !== 0) props.setProperty('pw:' + email, hashPassword_(pw));   // upgrade older hashes
    return withData_(newSession_(email));
  }
  if (a.action === 'adminSetPassword') {
    const email = sessionEmail_(a.token);
    if (!email) return { ok: false, error: 'SIGNED_OUT' };
    const pw = String(a.password || '');
    if (pw.length < 10) return { ok: false, error: 'Use at least 10 characters.' };
    if (pw.length > 200) return { ok: false, error: 'Use 200 characters or fewer.' };
    PropertiesService.getScriptProperties().setProperty('pw:' + email, hashPassword_(pw));
    return { ok: true };
  }
  if (a.action === 'adminSignOutAll') {
    const email = sessionEmail_(a.token);
    if (!email) return { ok: false, error: 'SIGNED_OUT' };
    const props = PropertiesService.getScriptProperties(), all = props.getProperties();
    Object.keys(all).filter(k => k.indexOf('sess:') === 0).forEach(k => {
      try { if (JSON.parse(all[k]).email === email) props.deleteProperty(k); } catch (e) { props.deleteProperty(k); }
    });
    return { ok: true };
  }
  if (a.action === 'adminLogout') {
    if (a.token) PropertiesService.getScriptProperties().deleteProperty('sess:' + sha_(a.token));
    return { ok: true };
  }
  if (a.action === 'adminCall') {
    const email = sessionEmail_(a.token);
    if (!email) return { ok: false, error: 'SIGNED_OUT' };
    const fn = ADMIN_FNS[a.fn]; if (!fn) return { ok: false, error: 'Unknown action' };
    apiAdmin_ = email;
    try { return { ok: true, value: fn.apply(null, Array.isArray(a.args) ? a.args : []), email }; }
    catch (err) { return { ok: false, error: String(err.message || err) }; }
    finally { apiAdmin_ = ''; }
  }
  return { ok: false, error: 'Unknown action' };
}

function newSession_(email) {
  const token = Utilities.getUuid() + Utilities.getUuid().replace(/-/g, '');
  const props = PropertiesService.getScriptProperties();
  props.setProperty('sess:' + sha_(token), JSON.stringify({ email, exp: Date.now() + SESSION_DAYS * 864e5, ip: REQ.ip, at: Date.now() }));
  pruneSessions_(props);
  queueSignInAlert_({ email, when: fmtStamp_(new Date()), ip: REQ.ip, ua: REQ.ua || 'unknown' });
  return { ok: true, token, email };
}

// Adds the dashboard data to a sign-in answer, so the dashboard opens without a second trip.
function withData_(res) {
  if (!res || !res.ok) return res;
  const t = Date.now();
  apiAdmin_ = res.email;
  try { res.data = adminData(); } catch (e) { Logger.log('Sign-in data: ' + e); }   // the page loads it itself if this fails
  finally { apiAdmin_ = ''; }
  console.log('Sign-in: dashboard data took ' + (Date.now() - t) + ' ms');
  return res;
}

/* Sign-in alerts. Sending an email takes a few seconds, so instead of making the person signing in
   wait for it, each alert is saved in Script Properties and a one-off trigger sends it about a
   minute later. If the trigger can't be created, the alert is sent straight away as before.
   runAutomations() also sends any alert still waiting, as a safety net. */
function queueSignInAlert_(a) {
  const props = PropertiesService.getScriptProperties(), cache = CacheService.getScriptCache();
  props.setProperty('alert:' + Date.now() + ':' + newKey_().slice(0, 8), JSON.stringify(a));
  if (cache.get('alertTrigger')) return;   // a send is already scheduled and will pick this one up
  try {
    ScriptApp.newTrigger('sendSignInAlerts').timeBased().after(30 * 1000).create();
    cache.put('alertTrigger', '1', 600);
  } catch (e) { Logger.log('Alert trigger: ' + e); sendSignInAlerts(); }
}
function sendSignInAlerts() {
  ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'sendSignInAlerts').forEach(t => {
    try { ScriptApp.deleteTrigger(t); } catch (e) {}
  });
  CacheService.getScriptCache().remove('alertTrigger');   // removed before reading, so a sign-in right now schedules a new send
  const props = PropertiesService.getScriptProperties(), all = props.getProperties();
  Object.keys(all).filter(k => k.indexOf('alert:') === 0).sort().forEach(k => {
    props.deleteProperty(k);
    let a; try { a = JSON.parse(all[k]); } catch (e) { return; }
    try {
      sendMail_({ to: a.email, subject: 'New sign-in to your Magic Mirror dashboard',
        preheader: "Someone signed in to your dashboard. If this was you, there's nothing to do.",
        htmlBody: eHead_('Security alert', 'New sign-in to your dashboard') +
          eFacts_([['Account', esc_(a.email)], ['When', esc_(a.when)], ['IP address', esc_(a.ip)], ['Browser', esc_(a.ua)]]) +
          eP_("If this was you, there's nothing to do. If it wasn't, open the dashboard, click <b>Sign out all</b>, then set a new password.") +
          emailButton_(BRAND.dashboard, 'Open the dashboard') });
    } catch (e) { Logger.log('Sign-in alert: ' + e); }
  });
}

/* Salted, stretched password hash: "v3$salt$hash". The plain password is never stored.
   Same idea as OpenPGP's iterated-and-salted S2K (RFC 4880 3.7.1.3): salt+password is repeated to
   2 MB and hashed with SHA-256 in one call. That is about 32,000 SHA-256 blocks per guess, more
   work for anyone guessing than the old v2 hash (about 10,000), but it takes Apps Script one call
   instead of 5,000, so signing in no longer waits on it. */
const PW_BYTES = 2 * 1024 * 1024;
function hashPassword_(pw, salt) {
  salt = salt || newKey_();
  const unit = salt + pw, stream = unit.repeat(Math.ceil(PW_BYTES / unit.length)).slice(0, PW_BYTES);
  return 'v3$' + salt + '$' + Utilities.base64Encode(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, stream, Utilities.Charset.UTF_8));
}
// Older formats, kept so existing passwords still work; they are upgraded at the next sign-in.
const PW_ROUNDS = 5000;
function hashPasswordV2_(pw, salt) {
  const A = Utilities.DigestAlgorithm.SHA_256, s = Utilities.newBlob(salt).getBytes();
  let h = Utilities.computeDigest(A, salt + pw, Utilities.Charset.UTF_8);
  for (let i = 0; i < PW_ROUNDS; i++) h = Utilities.computeDigest(A, h.concat(s));
  return 'v2$' + salt + '$' + Utilities.base64Encode(h);
}
function hashPasswordV1_(pw, salt) {
  let h = salt + pw;
  for (let i = 0; i < 1000; i++) h = sha_(h + salt);
  return salt + '$' + h;
}
function checkPassword_(pw, stored) {
  const parts = String(stored).split('$');
  const t = Date.now();
  const ok = parts[0] === 'v3' ? hashPassword_(pw, parts[1]) === stored
    : parts[0] === 'v2' ? hashPasswordV2_(pw, parts[1]) === stored : hashPasswordV1_(pw, parts[0]) === stored;
  console.log('Sign-in: password check (' + (parts[0] === 'v3' || parts[0] === 'v2' ? parts[0] : 'v1') + ') took ' + (Date.now() - t) + ' ms');
  return ok;
}

function pruneSessions_(props) {
  const all = props.getProperties(), now = Date.now();
  Object.keys(all).filter(k => k.indexOf('sess:') === 0 || k.indexOf('tsess:') === 0).forEach(k => {
    try { if (JSON.parse(all[k]).exp < now) props.deleteProperty(k); } catch (e) { props.deleteProperty(k); }
  });
}

/* ---------------- Stripe payments ----------------
   Setup (one time): Apps Script → Project Settings → Script properties → add
     STRIPE_SECRET_KEY = sk_test_… (test) or sk_live_… (live)
   The key never goes in this file or on GitHub. Clients pay on Stripe Checkout; on return the
   portal calls confirmPay, which re-checks the session with Stripe before recording anything.
   runAutomations() also reconciles the last 3 days of completed sessions, in case a client
   closed the tab before returning. */

function stripeKey_() {
  const k = PropertiesService.getScriptProperties().getProperty('STRIPE_SECRET_KEY');
  if (!k) throw new Error('Online payments are not set up yet');
  return k;
}

function stripe_(method, path, payload) {
  const res = UrlFetchApp.fetch('https://api.stripe.com/v1/' + path, {
    method, payload, muteHttpExceptions: true, headers: { Authorization: 'Bearer ' + stripeKey_() } });
  const body = JSON.parse(res.getContentText());
  if (res.getResponseCode() >= 300) throw new Error((body.error && body.error.message) || 'Stripe error');
  return body;
}

function portalUrl_(id, key) {
  return CONFIG.PORTAL_URL + '?id=' + encodeURIComponent(id) + '&k=' + encodeURIComponent(key);
}

// b: { id, ln, amount } → { ok, url } of a Stripe Checkout page for that amount.
function startPayment_(b, f) {
  if (limited_('pay:' + f.r[0], 20, 3600)) return tooMany_();
  const r = f.r, bal = Math.round((num_(r[COL.TOTAL - 1]) - num_(r[COL.PAID - 1])) * 100) / 100;
  const amt = Math.round(Number(b.amount) * 100) / 100;
  if (!(bal > 0)) return { ok: false, error: 'Your booking is already paid in full.' };
  if (!(amt >= 1) || amt > bal + 0.001) return { ok: false, error: `Enter an amount between $1.00 and $${bal.toFixed(2)}.` };
  const id = String(r[0]), back = portalUrl_(id, keyOf_(r));
  const s = stripe_('post', 'checkout/sessions', {
    mode: 'payment',
    success_url: back + '&paid={CHECKOUT_SESSION_ID}',
    cancel_url: back + '&paycancel=1',
    customer_email: String(r[COL.EMAIL - 1]),
    client_reference_id: id,
    'metadata[booking_id]': id,
    'payment_intent_data[metadata][booking_id]': id,
    'payment_intent_data[description]': `Booking #${id} – ${r[COL.EVNAME - 1]} on ${fmtDate_(r[COL.DATE - 1])}`,
    'line_items[0][quantity]': '1',            // strings: Apps Script would send numbers as "1.0"
    'line_items[0][price_data][currency]': 'usd',
    'line_items[0][price_data][unit_amount]': String(Math.round(amt * 100)),
    'line_items[0][price_data][product_data][name]': `${CONFIG.BUSINESS} – booking #${id}`,
    'line_items[0][price_data][product_data][description]': `${r[COL.EVNAME - 1]}, ${fmtDate_(r[COL.DATE - 1])}`
  });
  return { ok: true, url: s.url };
}

// b: { id, ln, amount } → { ok, url } of a Stripe Checkout page for an optional tip.
// A tip is paid on its own (any time, even when the booking is paid in full) and never counts toward the balance.
function startTip_(b, f) {
  if (limited_('pay:' + f.r[0], 20, 3600)) return tooMany_();
  const r = f.r, amt = Math.round(Number(b.amount) * 100) / 100;
  if (String(r[COL.STATUS - 1]) === 'Cancelled') return { ok: false, error: 'This booking was cancelled.' };
  if (!(amt >= 1) || amt > TIP_MAX) return { ok: false, error: `Enter a tip between $1.00 and ${money_(TIP_MAX)}.` };
  const id = String(r[0]), back = portalUrl_(id, keyOf_(r));
  const s = stripe_('post', 'checkout/sessions', {
    mode: 'payment',
    success_url: back + '&paid={CHECKOUT_SESSION_ID}',
    cancel_url: back + '&paycancel=1',
    customer_email: String(r[COL.EMAIL - 1]),
    client_reference_id: id,
    'metadata[booking_id]': id,
    'metadata[kind]': 'tip',
    'payment_intent_data[metadata][booking_id]': id,
    'payment_intent_data[metadata][kind]': 'tip',
    'payment_intent_data[description]': `Tip for booking #${id} – ${r[COL.EVNAME - 1]} on ${fmtDate_(r[COL.DATE - 1])}`,
    'line_items[0][quantity]': '1',
    'line_items[0][price_data][currency]': 'usd',
    'line_items[0][price_data][unit_amount]': String(Math.round(amt * 100)),
    'line_items[0][price_data][product_data][name]': `${CONFIG.BUSINESS} – tip for your attendants`,
    'line_items[0][price_data][product_data][description]': `${r[COL.EVNAME - 1]}, ${fmtDate_(r[COL.DATE - 1])}. Thank you!`
  });
  return { ok: true, url: s.url };
}

// Records a completed Checkout session once. Returns true if it was new.
function applySession_(s) {
  const id = s.metadata && s.metadata.booking_id;
  if (!id || s.payment_status !== 'paid') return false;
  const amt = Math.round(s.amount_total) / 100;
  const isTip = s.metadata.kind === 'tip';
  const note = (isTip ? 'Tip · ' : '') + 'Stripe' + (s.livemode ? '' : ' (TEST MODE)') + (s.payment_intent ? ' ' + s.payment_intent : '');
  if (!recordPayment_(id, amt, s.livemode ? 'Stripe' : 'Stripe (test)', '', note, s.id)) return false;
  if (isTip) { addTip_(id, amt); tipEmails_(id, amt, s.livemode); return true; }
  const r = sheet_('Bookings').getRange(rowById_(id), 1, 1, NCOL).getValues()[0];
  const bal = num_(r[COL.TOTAL - 1]) - num_(r[COL.PAID - 1]);
  const full = bal <= 0.005;
  sendMail_({ to: r[COL.EMAIL - 1], replyTo: CONFIG.REPLY_TO, subject: `Thank you, ${r[COL.FN - 1]}! Your ${money_(amt)} payment is in (Booking #${id})`,
    preheader: `We received your ${pmoney_(amt)} payment. ` + (full ? 'Your booking is paid in full, and your updated invoice is attached.' : `Your remaining balance is ${pmoney_(bal)}, and your updated invoice is attached.`),
    htmlBody: eHead_('Payment received', `Thank you, ${esc_(r[COL.FN - 1])}.`, `We've received your payment for <b style="color:${EM.ink}">${esc_(r[COL.EVNAME - 1])}</b>.`) +
      eAmount_('Amount paid', amt, full ? 'Your booking is paid in full' : `Remaining balance ${money_(bal)}, due 14 days before your event`) +
      eEventFacts_(r) + eSmall_('Your updated invoice is attached.') + portalLink_(r, 'View your booking') + eSign_(),
    attachments: invoiceAttach_(r) });
  sendMail_({ to: CONFIG.NOTIFY, subject: `${s.livemode ? '' : '(TEST) '}Paid online: ${money_(amt)} from ${r[COL.FN - 1]} ${r[COL.LN - 1]}, ${r[COL.EVNAME - 1]} (Booking #${id})`,
    preheader: `${r[COL.FN - 1]} ${r[COL.LN - 1]} paid ${pmoney_(amt)} online. ` + (full ? 'The booking is paid in full.' : `Balance left: ${pmoney_(bal)}.`),
    htmlBody: eHead_(`Payment received${s.livemode ? '' : ' &nbsp;' + eTag_('Test mode', true)}`, `${esc_(r[COL.FN - 1] + ' ' + r[COL.LN - 1])} paid ${money_(amt)}`) +
      eEventFacts_(r, [['Status', esc_(String(r[COL.STATUS - 1]))], ['Paid so far', money_(num_(r[COL.PAID - 1]))], ['Balance', full ? 'Paid in full' : money_(bal)]]) +
      emailButton_(BRAND.dashboard, 'Open the dashboard') });
  return true;
}

// Thank-you to the client and a heads-up to the owner when a tip comes in online.
function tipEmails_(id, amt, live) {
  const r = sheet_('Bookings').getRange(rowById_(id), 1, 1, NCOL).getValues()[0];
  sendMail_({ to: r[COL.EMAIL - 1], replyTo: CONFIG.REPLY_TO, subject: `Thank you for the tip, ${r[COL.FN - 1]}! (Booking #${id})`,
    preheader: `We received your ${pmoney_(amt)} tip. Thank you so much! Your updated invoice is attached.`,
    htmlBody: eHead_('Tip received', `Thank you, ${esc_(r[COL.FN - 1])}!`, `Your ${money_(amt)} tip for <b style="color:${EM.ink}">${esc_(r[COL.EVNAME - 1])}</b> was received. Thank you so much!`) +
      eAmount_('Tip', amt, 'Paid by card') + eSmall_('Your updated invoice is attached.') + portalLink_(r, 'View your booking') + `<p style="margin:28px 0 0">Thanks again,<br><b>The Magic Mirror team</b></p>`,
    attachments: invoiceAttach_(r) });
  sendMail_({ to: CONFIG.NOTIFY, subject: `${live ? '' : '(TEST) '}Tip: ${money_(amt)} from ${r[COL.FN - 1]} ${r[COL.LN - 1]}, ${r[COL.EVNAME - 1]} (Booking #${id})`,
    preheader: `${r[COL.FN - 1]} ${r[COL.LN - 1]} left a ${pmoney_(amt)} tip online.` + (r[COL.STAFF - 1] ? ` Staff on this event: ${r[COL.STAFF - 1]}.` : ''),
    htmlBody: eHead_(`Tip received${live ? '' : ' &nbsp;' + eTag_('Test mode', true)}`, `${esc_(r[COL.FN - 1] + ' ' + r[COL.LN - 1])} left a ${money_(amt)} tip`) +
      eEventFacts_(r, [['Tips on this booking', money_(num_(r[COL.TIP - 1]))], ['Staff', esc_(String(r[COL.STAFF - 1] || 'Not assigned'))]]) +
      emailButton_(BRAND.dashboard, 'Open the dashboard') });
}

// b: { id, ln, session } — called by the portal when Stripe sends the client back.
function confirmPayment_(b, f) {
  if (limited_('confirm:' + f.r[0], 20, 3600)) return tooMany_();
  const s = stripe_('get', 'checkout/sessions/' + encodeURIComponent(String(b.session || '').slice(0, 200)));
  if (!s.metadata || String(s.metadata.booking_id) !== String(f.r[0])) return { ok: false, error: 'This payment is for a different booking.' };
  if (s.payment_status !== 'paid') return { ok: false, error: 'Payment not completed.' };
  const isNew = applySession_(s);
  const r = sheet_('Bookings').getRange(f.index, 1, 1, NCOL).getValues()[0];
  return { ok: true, recorded: isNew, amount: s.amount_total / 100, tip: !!(s.metadata && s.metadata.kind === 'tip'), booking: bookingView_(r) };
}

// Catches payments whose clients never came back to the portal.
function reconcileStripe_() {
  if (!PropertiesService.getScriptProperties().getProperty('STRIPE_SECRET_KEY')) return 0;
  const since = Math.floor(Date.now() / 1000) - 3 * 86400;
  const list = stripe_('get', `checkout/sessions?status=complete&limit=100&created[gte]=${since}`);
  let n = 0; (list.data || []).forEach(s => { if (applySession_(s)) n++; });
  return n;
}

/* ---------------- Automations (daily) ----------------
   Run installAutomations() once from the editor to start the daily 9 AM run.
   Run previewAutomations() any time to see what would be sent today without sending anything.
   Every email is logged in the "Automation Log" tab, so nothing is sent twice. */

const AUTOMATIONS = {
  contractReminder: true,   // client: 3+ days after booking, and again 14 days before the event, contract still unsigned
  templateReminder: true,   // client: chose the Template Design print but no design yet, 30 and 14 days before
  detailsReminder: true,    // client: event details not confirmed, 14 and 7 days before
  arrivalNotice: true,      // client: the day before, what time our team arrives to set up
  payment14: true,          // client: balance owed, 14 days before the event
  payment7: true,           // client: balance owed, 7 days before
  paymentOverdue: true,     // client: balance still owed 5 days after the event
  ownerHeadsUp: true,       // you: event reminders 8 and 2 days before
  reviewRequest: true,      // client: thank-you + 15% code for next time + review request, 2 days after a Completed event
  reviewFollowUp: true,     // client: one gentle reminder 7 business days after the review request
  reviewOutreach: true,     // past clients: one-time Google review request, from the "Review Outreach" tab
  unansweredNudge: true,    // you: one reminder for a client message still unanswered after 24 hours
  teamReminder: true        // team: the night before, arrival time, address, contact and packing list for each worker on the event
};

/* ---------------- Thank-you codes and review requests ----------------
   Two days after an event marked Completed, the client gets a thank-you email with their own 15% off code
   for their next event (one use, expires exactly one year after it is made) and a request for a Google review.
   The code is a thank-you to every client and never depends on leaving a review: Google, Yelp and the FTC
   don't allow rewards for reviews. Seven business days later, one follow-up reminder goes out,
   unless Google has already told us that client left a review. */
const THANKS = { percent: 15, note: id => `Thank-you code, booking #${id}` };
const reviewUrl_ = () => CONFIG.REVIEW_URL || 'https://www.google.com/search?q=' + encodeURIComponent(CONFIG.BUSINESS + ' reviews');

// The client's thank-you code, made the first time it is needed. Returns { code, expires (MM/dd/yyyy) }.
// Runs inside runAutomations, which already holds the script lock.
function thanksCode_(id) {
  const note = THANKS.note(id), have = promos_().find(p => p.note === note);
  if (have) return { code: have.code, expires: have.expires };
  const abc = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';   // no 0/O or 1/I/L, so codes are easy to type
  let code;
  do { code = 'THANKS-' + Array.from({ length: 5 }, () => abc[Math.floor(Math.random() * abc.length)]).join(''); } while (findPromo_(code));
  const exp = new Date(); exp.setFullYear(exp.getFullYear() + 1);   // the same date next year
  const expires = Utilities.formatDate(exp, CONFIG.TZ, 'MM/dd/yyyy');
  const sh = promoSheet_(), row = sh.getLastRow() + 1;
  sh.getRange(row, 1).setNumberFormat('@');
  sh.getRange(row, 1, 1, PROMO_HEAD.length).setValues([[code, 'percent', THANKS.percent, expires, 1, 0, true, note, new Date()]]);
  return { code, expires };
}

// Mon to Fri between two day numbers (after a, up to and including b).
function businessDays_(a, b) {
  let n = 0;
  for (let d = a + 1; d <= b; d++) { const w = (d + 4) % 7; if (w !== 0 && w !== 6) n++; }   // day 0 (1 Jan 1970) was a Thursday
  return n;
}

// The two client emails. {{CODE}} and {{EXPIRES}} are filled in when the email is sent.
function reviewEmail_(r) {
  const fn = esc_(r[COL.FN - 1]), ev = esc_(r[COL.EVNAME - 1] || 'your event'), date = esc_(longDate_(r[COL.DATE - 1]));
  return eHead_('Thank you', `Thank you for having us, ${fn}!`,
      `We hope you and your guests loved the Magic Mirror at ${ev} on ${date}. It was a pleasure to be part of it.`) +
    eSub_('A thank-you for next time') +
    eP_(`Here is ${THANKS.percent}% off your next event with us. It's our thank-you for choosing Magic Mirror, and it's yours to keep.`) +
    eCode_('{{CODE}}', true) +
    eFacts_([['Discount', `${THANKS.percent}% off the package, prints and extra time`], ['Expires', '{{EXPIRES}}'], ['How', 'Enter the code on the booking page']]) +
    emailButton_(esc_(CONFIG.PORTAL_URL), 'Book your next event') +
    eSub_('How did we do?') +
    eP_('If you have a minute, we would love to hear about your experience. A Google review helps other hosts and planners find us, and honest feedback of any kind helps us get better.') +
    emailButton_(esc_(reviewUrl_()), 'Leave a Google review') +
    eSmall_(`Your code works whether or not you leave a review. If anything wasn't right, reply to this email and we'll make it right.`) +
    (num_(r[COL.TIP - 1]) > 0 ? '' : eSub_('Thank your attendants') +
      eP_('If our team made your night, you can leave them an optional tip from your booking page.') +
      emailButton_(esc_(portalUrl_(r[0], keyOf_(r)) + '&tip=1'), 'Leave a tip')) +
    `<p style="margin:28px 0 0">Thanks again,<br><b>The Magic Mirror team</b></p>`;
}
function reviewFollowUpEmail_(r) {
  const fn = esc_(r[COL.FN - 1]), ev = esc_(r[COL.EVNAME - 1] || 'your event');
  return eHead_('A quick reminder', `${fn}, how did we do?`,
      `We hope everyone is still smiling about ${ev}. If you haven't had a chance yet, we would really value a few words about your experience.`) +
    emailButton_(esc_(reviewUrl_()), 'Leave a Google review') +
    eSub_('Your thank-you code') +
    eP_(`In case it got buried, here is your ${THANKS.percent}% off code for your next event again. It's yours either way.`) +
    eCode_('{{CODE}}', true) +
    eSmall_('Expires {{EXPIRES}}. Enter it on the booking page when you book.') +
    eSmall_(`Already left a review? Thank you so much. You can ignore this email.`) +
    `<p style="margin:28px 0 0">Thanks again,<br><b>The Magic Mirror team</b></p>`;
}

// True when Google has emailed us that this client left a review, so the follow-up reminder can be skipped.
// The first and last name both have to match the booking, and the review has to come after the event.
// A review under a nickname or someone else's name isn't matched, and that client just gets the reminder.
let reviewers__ = null;
const nameWords_ = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/['’]/g, '')
  .split(/[^\p{L}\p{N}]+/u).filter(String);
function reviewers_() {   // everyone Google has told us about in the last 60 days, as { name: [words], day }
  if (!reviewers__) {
    reviewers__ = [];
    try {
      GmailApp.search('in:anywhere from:businessprofile-noreply@google.com subject:"left a review" newer_than:60d', 0, 100).forEach(th => th.getMessages().forEach(msg => {
        // This inbox also gets review alerts for other businesses.
        if (!/businessprofile-noreply@google\.com>?$/i.test(msg.getFrom()) || !String(msg.getSubject()).endsWith(` left a review for ${CONFIG.BUSINESS}`)) return;
        const lines = msg.getPlainBody().split(/\r?\n/).map(l => l.trim()), at = lines.findIndex(l => /^Read review\b/i.test(l));
        const name = at < 0 ? '' : lines.slice(at + 1).find(l => l && !/^[<(]?https?:/i.test(l));   // the full name is the line under the "Read review" link
        if (name) reviewers__.push({ name: nameWords_(name), day: dayNum_(new Date(msg.getDate().getTime())) });
      }));
    } catch (e) { Logger.log('Review check: ' + e); }
  }
  return reviewers__;
}
function hasReviewed_(r) {
  const fn = nameWords_(r[COL.FN - 1]), ln = nameWords_(r[COL.LN - 1]), ev = dayNum_(r[COL.DATE - 1]);
  return fn.length > 0 && ln.length > 0 && reviewers_().some(v => v.day >= ev && v.name[0] === fn[0] && ln.every(w => v.name.slice(1).includes(w)));
}

function autoLog_() {
  const ss = SpreadsheetApp.getActive();
  let sh = ss.getSheetByName('Automation Log');
  if (!sh) { sh = ss.insertSheet('Automation Log'); sh.appendRow(['Booking ID', 'Reminder', 'Sent', 'To']); sh.setFrozenRows(1); }
  return sh;
}

function dayNum_(v) {   // whole days since epoch in the business time zone
  const s = v instanceof Date ? Utilities.formatDate(v, CONFIG.TZ, 'MM/dd/yyyy') : String(v || '').trim();
  const m = /^(\d{2})\/(\d{2})\/(\d{4})/.exec(s); if (!m) return null;
  return Math.round(Date.UTC(+m[3], +m[1] - 1, +m[2]) / 864e5);
}

// A booking time as "5:00 PM", from a sheet time or typed text such as "5pm" or "5:30 pm". '' if it can't be read.
function niceTime_(v) {
  const m = /^\s*(\d{1,2})(?::(\d{2}))?\s*([ap])\.?\s*m\.?\s*$/i.exec(fmtTime_(v));
  return m ? `${+m[1]}:${m[2] || '00'} ${m[3].toUpperCase()}M` : '';
}
function timeMin_(t) {   // "5:00 PM" -> minutes after midnight
  const m = /^(\d{1,2}):(\d{2}) ([AP])M$/.exec(t || ''); if (!m) return null;
  return (+m[1] % 12 + (m[3] === 'P' ? 12 : 0)) * 60 + +m[2];
}
function minTime_(n) {   // minutes after midnight -> "5:00 PM"
  n = ((n % 1440) + 1440) % 1440; const h = Math.floor(n / 60), mm = n % 60;
  return `${h % 12 || 12}:${String(mm).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
}
function spanText_(n) {   // 60 -> "an hour", 90 -> "an hour and 30 minutes", 45 -> "45 minutes"
  const h = Math.floor(n / 60), mm = n % 60;
  const hs = h === 0 ? '' : h === 1 ? 'an hour' : h + ' hours', ms = mm ? mm + ' minutes' : '';
  return [hs, ms].filter(String).join(' and ');
}

// The day-before email telling the client when our team arrives. null when the booking has no times to go on.
function arrivalEmail_(r) {
  const start = niceTime_(r[COL.START - 1]), end = niceTime_(r[COL.END - 1]);
  let arrive = niceTime_(r[COL.ARRIVE - 1]);
  if (!arrive && start) arrive = minTime_(timeMin_(start) - 60);   // the contract's "at least 60 minutes before"
  if (!arrive) return null;
  const fn = esc_(r[COL.FN - 1]), day = monthDay_(r[COL.DATE - 1]);
  const venue = String(r[COL.VNAME - 1] || '').trim(), addr = String(r[COL.VADDR - 1] || '').trim();
  const lead = start ? timeMin_(start) - timeMin_(arrive) : 0;
  const before = lead > 0 ? `about ${spanText_(lead)} before your event starts at ${start}` : 'before your event starts';
  const where = venue ? 'get to ' + esc_(venue) : 'arrive';
  const onsite = r[COL.ONSITE_NAME - 1] ? esc_(r[COL.ONSITE_NAME - 1]) + (r[COL.ONSITE_PHONE - 1] ? '<br>' + esc_(r[COL.ONSITE_PHONE - 1]) : '') : '';
  const imported = /imported from boothbook/i.test(String(r[COL.NOTES - 1]));
  const needDetails = !imported && !r[COL.DETAILS_AT - 1];
  const html = eHead_('See you tomorrow', `${fn}, we arrive at ${arrive} tomorrow.`,
      `Our team will ${where} ${before} to set up the Magic Mirror. Setup takes 30 to 45 minutes and doesn't count toward your booked hours, so everything is ready when your guests arrive.`) +
    eFacts_([['We arrive', `<span style="color:${BRAND.purple}">${esc_(arrive)}</span>`], ['Event time', esc_([start, end].filter(String).join(' – '))],
      ['Date', esc_(longDate_(r[COL.DATE - 1]))], ['Venue', esc_([venue, addr].filter(String).join(', '))], ['On-site', onsite], ['Booking', '#' + esc_(r[0])]]) +
    eSub_('Before we get there') +
    `<ul style="margin:0 0 20px;padding-left:20px">` +
      [`Let your venue know we arrive at ${esc_(arrive)}, so we can get in and unload.`,
       'Please save us an 8 by 8 foot space with a standard outlet and a table with two chairs.',
       'Have the Wi-Fi name and password handy so guests can text and email their photos.'].map(x => `<li style="margin:0 0 8px">${x}</li>`).join('') +
    `</ul>` +
    (needDetails ? eP_(`We don't have your on-site contact yet. Please confirm your event details today so we know who to find when we arrive.`) : '') +
    portalLink_(r, needDetails ? 'Confirm your details' : 'Open your booking') +
    eSmall_('If the start time or your setup spot changes, just reply to this email and we will adjust.') +
    `<p style="margin:28px 0 0">See you tomorrow,<br><b>The Magic Mirror team</b></p>`;
  return { subject: `Our arrival time for ${day}: ${arrive}`, html,
    pre: `We arrive at ${arrive} tomorrow${start ? ' to set up before your ' + start + ' start' : ''}.` };
}

// Works out which reminders are due today. Returns [{ id, kind, to, subject, html }].
function dueReminders_() {
  const today = dayNum_(new Date());
  const logSh = autoLog_(), ln = logSh.getLastRow();
  const sent = {};   // 'id|kind' -> day number it was sent
  if (ln > 1) logSh.getRange(2, 1, ln - 1, 3).getValues().forEach(r => sent[r[0] + '|' + r[1]] = dayNum_(r[2]) || 0);
  const out = [], crew = crewMap_();
  const add = (r, kind, to, subject, body, o) => {
    if ((r[0] + '|' + kind) in sent || !to) return;
    o = o || {};
    out.push({ id: r[0], kind, to, subject: o.plainSubject ? subject : `${subject} (Booking #${r[0]})`, html: body,
      pre: o.pre || `${r[COL.EVNAME - 1]} · ${longDate_(r[COL.DATE - 1])}`, code: !!o.code });
  };
  rows_().forEach(r => {
    const id = r[0], status = String(r[COL.STATUS - 1]);
    if (!id || status === 'Cancelled') return;
    const ev = dayNum_(r[COL.DATE - 1]); if (ev === null) return;
    const until = ev - today, bal = num_(r[COL.TOTAL - 1]) - num_(r[COL.PAID - 1]);
    const imported = /imported from boothbook/i.test(String(r[COL.NOTES - 1]));
    const client = String(r[COL.EMAIL - 1]), fn = esc_(r[COL.FN - 1]);
    const tail = (btn, steps) => portalLink_(r, btn) + eEventFacts_(r) + (steps ? eSub_('Your progress') + eSteps_(r) : '') + eSign_();
    const when = until === 0 ? 'today' : until === 1 ? 'tomorrow' : 'in ' + until + ' days';
    const day = monthDay_(r[COL.DATE - 1]), owed = money_(bal);

    if (AUTOMATIONS.contractReminder && !imported && until > 0 && !r[COL.SIGNED_AT - 1]) {
      const made = dayNum_(r[COL.CREATED - 1]);
      if (made !== null && today - made >= 3)
        add(r, 'contract', client, 'Your contract is ready to sign',
          eHead_('Friendly reminder', `${fn}, your contract is waiting.`,
            'Your contract is still waiting for your signature. Open your booking and go to the Contract tab to sign it. It only takes a minute.') +
          tail('Sign your contract', true), { pre: `Your contract for ${day} is still waiting for your signature. It only takes a minute.` });
    }
    // Second contract nudge, then template and event-details nudges, while the event is still ahead.
    if (!imported && status !== 'Completed' && until >= 1) {
      if (AUTOMATIONS.contractReminder && until <= 14 && !r[COL.SIGNED_AT - 1])
        add(r, 'contract14', client, `Please sign your contract before ${day}`,
          eHead_('Friendly reminder', `${fn}, your event is ${when}.`,
            'Your contract still needs your signature. Open your booking and go to the Contract tab to sign it. It only takes a minute.') +
          tail('Sign your contract', true), { pre: `Your event is ${when} and your contract still needs your signature. It only takes a minute.` });
      // Only for clients who chose the Template Design print and haven't picked a design yet.
      const tplPrint = String(r[COL.PRINT - 1]) === CONFIG.PRINTS.tpl[0];
      if (AUTOMATIONS.templateReminder && tplPrint && !String(r[COL.TEMPLATE - 1] || '').trim()) {
        const tpl = (kind, subj) => add(r, kind, client, subj,
          eHead_('Action needed', `${fn}, choose your print design.`,
            `Your event is ${when}. Pick the design for your photo print-outs and add the names or date you want on them. Open your booking and go to the Choose Template tab.`) +
          tail('Choose your design', true), { pre: `Your event is ${when}. Pick your print design and add the names or date you want on it.` });
        if (until <= 30 && until > 14) tpl('template30', `Time to choose your print design for ${day}`);
        if (until <= 14) tpl('template14', `Reminder: please choose your print design for ${day}`);
      }
      if (AUTOMATIONS.detailsReminder && !r[COL.DETAILS_AT - 1]) {
        const det = (kind, subj) => add(r, kind, client, subj,
          eHead_('Action needed', `${fn}, please confirm your event details.`,
            `Your event is ${when}. Tell us your on-site contact, guest count and any setup notes so we arrive ready. Open your booking and go to the Confirm Details tab.`) +
          tail('Confirm details', true), { pre: `Your event is ${when}. Please confirm your on-site contact, guest count and setup notes.` });
        if (until <= 14 && until > 7) det('details14', `Please confirm your event details for ${day}`);
        if (until <= 7) det('details7', 'One week to go: please confirm your event details');
      }
    }
    // The day before: when our team arrives, worked out from the booking's arrival time (event start minus an hour
    // unless it was changed in the dashboard).
    if (AUTOMATIONS.arrivalNotice && status !== 'Completed' && until === 1) {
      const a = arrivalEmail_(r);
      if (a) add(r, 'arrival', client, a.subject, a.html, { pre: a.pre });
    }
    if (AUTOMATIONS.teamReminder && status !== 'Completed' && until === 1) teamNightBefore_(r, add, crew);
    if (bal > 0.005 && status !== 'Completed') {
      if (AUTOMATIONS.payment14 && until <= 14 && until > 7)
        add(r, 'pay14', client, `Your ${owed} balance is due for ${day}`,
          eHead_('Balance due', `${fn}, your event is almost here.`, `Your remaining balance is due now, 14 days before your event. Reply to this email with any questions.`) +
          eAmount_('Remaining balance', bal, 'Due now') + tail('Pay your balance'),
          { pre: `Your remaining balance of ${pmoney_(bal)} is due now, 14 days before your event. You can pay online.` });
      if (AUTOMATIONS.payment7 && until <= 7 && until >= 0)
        add(r, 'pay7', client, `Reminder: ${owed} balance due before ${day}`,
          eHead_('Payment reminder', `${fn}, your event is ${when}.`, 'Please pay your remaining balance as soon as you can so everything is set for the big day.') +
          eAmount_('Remaining balance', bal, 'Please pay before your event') + tail('Pay your balance'),
          { pre: `Your event is ${when}. Please pay your ${pmoney_(bal)} balance so everything is set.` });
    }
    if (AUTOMATIONS.paymentOverdue && bal > 0.005 && until <= -5 && until >= -30 && !imported)
      add(r, 'overdue', client, `A balance of ${owed} is still open from ${day}`,
        eHead_('Balance overdue', `Thank you for having us, ${fn}.`, 'Our records show a remaining balance from your event. Please pay it at your earliest convenience, or reply if you think this is a mistake.') +
        eAmount_('Balance overdue', bal) + tail('Pay your balance'),
        { pre: `Thank you for having us. A balance of ${pmoney_(bal)} is still open from your ${day} event.` });
    // Thank-you + review request: 2 days after the event, once it is marked Completed (up to a week late, in case
    // it was marked Completed after the fact). The follow-up goes 7 business days after the first one.
    if (AUTOMATIONS.reviewRequest && status === 'Completed' && until <= -2 && until >= -9)
      add(r, 'review', client, `${r[COL.FN - 1]}, we loved being part of your day. A gift for next time`, reviewEmail_(r),
        { plainSubject: true, code: true, pre: `${THANKS.percent}% off your next event, plus a quick favor if you have a minute.` });
    const asked = sent[id + '|review'];
    if (AUTOMATIONS.reviewFollowUp && asked && status === 'Completed') {
      const bd = businessDays_(asked, today);
      if (bd >= 7 && bd <= 12 && !hasReviewed_(r))
        add(r, 'review2', client, `${r[COL.FN - 1]}, we'd love to hear about your event`, reviewFollowUpEmail_(r),
          { plainSubject: true, code: true, pre: 'Could you share a few words about your event? It takes about a minute and means a lot to us.' });
    }
    if (AUTOMATIONS.ownerHeadsUp && status !== 'Completed' && (until === 8 || until === 2)) {
      const flags = [status === 'Unconfirmed' ? 'Not confirmed' : '', !r[COL.SIGNED_AT - 1] && !imported ? 'Contract unsigned' : '',
        bal > 0.005 ? `${money_(bal)} owed` : '', !r[COL.STAFF - 1] ? 'No staff assigned' : '', !r[COL.DETAILS_AT - 1] && !imported ? 'Details not confirmed' : ''].filter(String);
      add(r, 'owner' + until, CONFIG.NOTIFY, `${until} days out: ${r[COL.EVNAME - 1]}, ${shortDay_(r[COL.DATE - 1])} (${flags.length ? flags.length + (flags.length === 1 ? ' thing' : ' things') + ' to check' : 'all set'})`,
        eHead_(`Coming up in ${until} days`, esc_(r[COL.EVNAME - 1])) +
        `<p style="margin:0 0 20px;line-height:2">${flags.length ? flags.map(f => eTag_(esc_(f), true)).join(' ') : eTag_('Everything is in order')}</p>` +
        eEventFacts_(r, [['Arrive', esc_(fmtTime_(r[COL.ARRIVE - 1]))], ['Package', esc_(r[COL.PKG - 1])], ['Staff', esc_(r[COL.STAFF - 1] || 'None')],
          ['Client', esc_(r[COL.FN - 1] + ' ' + r[COL.LN - 1]) + '<br>' + esc_(r[COL.PHONE - 1])],
          ['On-site', r[COL.ONSITE_NAME - 1] ? esc_(r[COL.ONSITE_NAME - 1]) + '<br>' + esc_(r[COL.ONSITE_PHONE - 1]) : '']]) +
        emailButton_(BRAND.dashboard, 'Open the dashboard'),
        { pre: `${r[COL.EVNAME - 1]} is in ${until} days. ` + (flags.length ? `To check: ${flags.join(', ').toLowerCase()}.` : 'Everything is in order.') });
    }
  });
  return out;
}

function runAutomations() {
  const lock = LockService.getScriptLock(); lock.waitLock(30000);
  try {
    try { reconcileStripe_(); } catch (e) { Logger.log('Stripe reconcile: ' + e); }
    try { sendSignInAlerts(); } catch (e) { Logger.log('Sign-in alerts: ' + e); }
    try { flushClientAlerts_(true); } catch (e) { Logger.log('Client alerts: ' + e); }
    try { nudgeUnanswered_(); } catch (e) { Logger.log('Unanswered nudge: ' + e); }
    try { cleanUnsentFiles_(); } catch (e) { Logger.log('Message files cleanup: ' + e); }
    const log = autoLog_();
    dueReminders_().forEach(m => {
      const isOwner = m.to === CONFIG.NOTIFY;
      if (m.code) {   // fill in the client's thank-you code, making it the first time
        const t = thanksCode_(m.id);
        m.html = m.html.split('{{CODE}}').join(esc_(t.code)).split('{{EXPIRES}}').join(esc_(longDate_(t.expires)));
      }
      sendMail_(Object.assign({ to: m.to, subject: m.subject, htmlBody: m.html, preheader: m.pre, name: CONFIG.BUSINESS },
        isOwner ? {} : { replyTo: CONFIG.REPLY_TO }));
      log.appendRow([m.id, m.kind, new Date(), m.to]);
    });
    try { sendReviewOutreach_(); } catch (e) { Logger.log('Review outreach: ' + e); }
  } finally { lock.releaseLock(); }
}

/* ---------------- One-time review request to past clients ----------------
   The "Review Outreach" tab has one row per past client. Each weekday morning, rows whose Send on date
   (MM/dd/yyyy) has arrived get one email, up to OUTREACH_PER_DAY, and the Sent column is filled in.
   A Send on with a time (MM/dd/yyyy h:mm AM/PM) goes out at that time instead, within about 5 minutes (messageTick).
   Photos come from the private Drive folder "MMRS Review Photos", named <Booking ID>-print.jpg and
   <Booking ID>-photo.jpg (or <Booking ID>-print2.jpg for a second printout). They are shown in the email and attached; with no files, that section is left out.
   For a client with several events, put their IDs in Booking ID, newest first ("113, 112, 94"): the email then shows
   the printout from each one, labelled with its name and month from the Bookings tab.
   A row with "Follow-up" under Type gets the short reminder instead, with the same pictures. It is skipped if a Google
   review has come in under any part of that client's name.
   A row with no Send on date is on hold. Clear a row's Send on date to stop that email.
   Everyone is asked the same way and nothing is offered in return: Google doesn't allow rewards for reviews. */
const OUTREACH_PER_DAY = 15;
const OUTREACH_HEAD = ['Send on', 'Greeting', 'Name', 'Email', 'Event', 'Event month', 'Booking ID', 'Sent', 'Notes', 'Type'];
const OR = { ON: 0, HI: 1, NAME: 2, EMAIL: 3, EVENT: 4, MONTH: 5, ID: 6, SENT: 7, TYPE: 9 };
const isFollowUp_ = r => /^follow/i.test(String(r[OR.TYPE] || '').trim());

// The pictures for a booking, as { print, print2, photo } blobs. Any of them may be missing.
const OUTREACH_PICS = { print: 'printout', print2: 'second printout', photo: 'photo' };
const outreachIds_ = v => String(v).split(',').map(x => x.trim()).filter(Boolean);
function outreachPhotos_(id) {
  if (outreachIds_(id).length > 1) return outreachEventPrints_(outreachIds_(id));
  const out = {}, dirs = DriveApp.getFoldersByName('MMRS Review Photos'); if (!dirs.hasNext()) return out;
  const dir = dirs.next();
  Object.keys(OUTREACH_PICS).forEach(k => { const it = dir.getFilesByName(`${String(id).trim()}-${k}.jpg`); if (it.hasNext()) out[k] = it.next().getBlob(); });
  return out;
}

// One printout per event, as { event113: blob }. The blob's name is the event's label, such as "Kids Night, November 2024".
function outreachEventPrints_(ids) {
  const out = {}, dirs = DriveApp.getFoldersByName('MMRS Review Photos'); if (!dirs.hasNext()) return out;
  const dir = dirs.next(), by = bookingRows_();
  ids.forEach(id => {
    const it = dir.getFilesByName(`${id}-print.jpg`), b = by[Number(id)]; if (!it.hasNext() || !b) return;
    const name = String(b[COL.EVNAME - 1]).split(':')[0].trim();   // "Equity Week: Friday Night Live" is just "Equity Week"
    out['event' + id] = it.next().getBlob().setName(`${name}, ${fmtDay_(b[COL.DATE - 1], 'MMMM yyyy')}`);
  });
  return out;
}

// Two columns, each picture going to the shorter one, so portrait and landscape printouts sit together neatly.
function outreachEventPrintsHtml_(pics) {
  const cols = [[], []], tall = [0, 0], keys = Object.keys(pics), n = ['', 'one', 'two', 'three', 'four', 'five', 'six'][keys.length] || keys.length;
  keys.forEach(k => { const c = tall[1] < tall[0] ? 1 : 0; cols[c].push(k); tall[c] += isPortraitJpg_(pics[k]) ? 1.6 : 0.77; });
  return eSub_('Your Magic Mirror photos') +
    eP_(`We attached a printout from ${n} of your ${keys.every(k => /prom/i.test(pics[k].getName())) ? 'proms' : 'events'} for you to keep. Save them to your phone or computer, and add them to your review if you like.`) +
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:4px 0 8px"><tr>' + cols.map(c => '<td width="50%" valign="top" style="padding-right:8px">' + c.map(k => {
      const label = esc_(pics[k].getName());
      return `<img src="cid:${k}" alt="${label}" width="100%" style="display:block;width:100%;height:auto"><p style="margin:8px 0 18px;font-size:13px;color:#5c5262">${label}</p>`;
    }).join('') + '</td>').join('') + '</tr></table>';
}

// Reads the size from the JPEG header: true when it is taller than it is wide.
function isPortraitJpg_(blob) {
  const b = blob.getBytes(), at = i => b[i] & 255;
  for (let i = 2; i + 9 < b.length && at(i) === 255;) {
    const m = at(i + 1);
    if (m >= 0xC0 && m <= 0xCF && m !== 0xC4 && m !== 0xC8 && m !== 0xCC) return at(i + 5) * 256 + at(i + 6) > at(i + 7) * 256 + at(i + 8);
    i += 2 + at(i + 2) * 256 + at(i + 3);
  }
  return false;
}

function outreachPhotoHtml_(pics) {
  if (Object.keys(pics).some(k => /^event/.test(k))) return Object.keys(pics).length > 1 ? outreachEventPrintsHtml_(pics) : '';
  const cells = Object.keys(OUTREACH_PICS).filter(k => pics[k]).map(k => [k, 'Your ' + OUTREACH_PICS[k]]); if (!cells.length) return '';
  const many = cells.length > 1, what = pics.print && pics.print2 && !pics.photo ? 'two printouts' : cells.length === 2 ? 'a printout and a photo' : many ? 'some pictures' : 'a picture';
  return eSub_('Your Magic Mirror photos') +
    eP_(`We attached ${what} for you to keep. Save ${many ? 'them' : 'it'} to your phone or computer, and add ${many ? 'them' : 'it'} to your review if you like.`) +
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:4px 0 24px"><tr>` + cells.map(([k, label]) =>
      `<td width="50%" valign="top" style="padding-right:8px"><img src="cid:${k}" alt="${label}" width="100%" style="display:block;width:100%;height:auto"><p style="margin:8px 0 0;font-size:13px;color:#5c5262">${label}</p></td>`).join('') +
    '</tr></table>';
}

function outreachEmail_(r, pics) {
  return eHead_('A quick favor', `Hi ${esc_(r[OR.HI])},`, `Thank you for having the Magic Mirror at ${esc_(r[OR.EVENT])} in ${esc_(r[OR.MONTH])}.`) +
    eP_((outreachIds_(r[OR.ID]).length > 1 ? "We're rebranding and building more of an online presence. Our Google page is new" : 'Our Google page is new') +
      ', and reviews from people who have booked us help other hosts decide. If you have a minute, would you share what your experience was like? Honest feedback helps the most.') +
    outreachPhotoHtml_(pics || {}) +
    emailButton_(esc_(reviewUrl_()), 'Leave a Google review') +
    eSmall_('Google will ask you to sign in to a Google account first.') +
    eSmall_("If there is anything you'd rather tell us directly, just reply to this email. If you'd prefer not to get emails like this, reply and let us know.") +
    `<p style="margin:28px 0 0">Thank you,<br><b>The Magic Mirror team</b></p>`;
}

function outreachFollowUpEmail_(r, pics) {
  return eHead_('A quick reminder', `Hi ${esc_(r[OR.HI])},`, `We hope you're enjoying the photos from ${esc_(r[OR.EVENT])}.`) +
    eP_("If you haven't had a chance yet, would you share a few words on Google about your experience with the Magic Mirror? It takes about a minute, and honest feedback helps the most.") +
    outreachPhotoHtml_(pics || {}) +
    emailButton_(esc_(reviewUrl_()), 'Leave a Google review') +
    eSmall_("Already left a review? Thank you so much, and please ignore this email. If there is anything you'd rather tell us directly, just reply. This is the only reminder we'll send.") +
    `<p style="margin:28px 0 0">Thank you,<br><b>The Magic Mirror team</b></p>`;
}
// True when any word of the client's name is in a reviewer's name. Loose on purpose: a partner may have
// written the review, and wrongly skipping a reminder does no harm.
function outreachReviewed_(r) {
  const mine = nameWords_(r[OR.NAME]).filter(w => w.length > 2 && w !== 'and');
  return reviewers_().some(v => v.name.some(w => mine.includes(w)));
}

const outreachTimed_ = v => v instanceof Date && Utilities.formatDate(v, CONFIG.TZ, 'HH:mm') !== '00:00';

// The rows to email now, as [{ row, r }], never more than the daily limit. timed: only the rows with a time
// that has passed. Otherwise only the rows with just a date, and nothing on weekends.
function dueOutreach_(rows, timed) {
  const now = new Date(), today = dayNum_(now), wd = (today + 4) % 7;   // day 0 (1 Jan 1970) was a Thursday
  if (!timed && (wd === 0 || wd === 6)) return [];
  const sentToday = rows.filter(r => r[OR.SENT] && dayNum_(r[OR.SENT]) === today).length;
  return rows.map((r, i) => ({ row: i + 2, r }))
    .filter(x => {
      const v = x.r[OR.ON], on = dayNum_(v);
      return on !== null && outreachTimed_(v) === !!timed && (timed ? v.getTime() <= now.getTime() : on <= today) &&
        !x.r[OR.SENT] && /^\S+@\S+\.\S+$/.test(String(x.r[OR.EMAIL]).trim());
    })
    .slice(0, Math.max(0, OUTREACH_PER_DAY - sentToday));
}

function outreachRows_() {
  const sh = sheet_('Review Outreach');
  return sh && sh.getLastRow() > 1 ? sh.getRange(2, 1, sh.getLastRow() - 1, OUTREACH_HEAD.length).getValues() : [];
}

// Runs inside runAutomations (dates) and messageTick (times), which already hold the script lock.
function sendTimedOutreach_() { sendReviewOutreach_(true); }
function sendReviewOutreach_(timed) {
  if (!AUTOMATIONS.reviewOutreach) return;
  const sh = sheet_('Review Outreach');
  dueOutreach_(outreachRows_(), timed).forEach(({ row, r }) => {
    const cell = sh.getRange(row, OR.SENT + 1);
    cell.setValue(new Date()); SpreadsheetApp.flush();   // marked first, so nobody can be emailed twice
    try {
      const again = isFollowUp_(r);
      if (again && outreachReviewed_(r)) { cell.setValue('Skipped: already left a review'); return; }
      const pics = outreachPhotos_(r[OR.ID]), ids = outreachIds_(r[OR.ID]), many = ids.length > 1;
      if (many && Object.keys(pics).length !== ids.length) throw new Error('a printout is missing for one of these events');
      sendMail_({ to: String(r[OR.EMAIL]).trim(), subject: again ? 'A quick reminder about your Magic Mirror review' : `How was the Magic Mirror at your event${many ? 's' : ''}?`,
        htmlBody: again ? outreachFollowUpEmail_(r, pics) : outreachEmail_(r, pics),
        inlineImages: pics, attachments: Object.keys(pics).map(k => pics[k].copyBlob().setName(`Magic Mirror ${OUTREACH_PICS[k] || pics[k].getName()}.jpg`)),
        preheader: again ? 'If you have a minute, we would love to hear how it went.' : `Could you share a few words about your event${many ? 's' : ''}? It takes about a minute.`, name: CONFIG.BUSINESS, replyTo: CONFIG.REPLY_TO });
    } catch (e) { cell.setValue('Failed: ' + e); }
  });
}

// Run from the editor to see who is waiting, when, and with which pictures. Sends nothing.
function previewReviewOutreach() {
  const rows = outreachRows_(), wait = rows.filter(r => !r[OR.SENT] && dayNum_(r[OR.ON]) !== null);
  Logger.log(`${wait.length} waiting, ${rows.filter(r => r[OR.SENT]).length} sent` + wait.slice(0, 20).map(r => {
    const v = r[OR.ON], when = v instanceof Date ? Utilities.formatDate(v, CONFIG.TZ, outreachTimed_(v) ? 'EEE MMM d, h:mm a' : 'EEE MMM d') : v;
    return `\n${when} | ${r[OR.EMAIL]} | ${r[OR.EVENT]} | ${isFollowUp_(r) ? `follow-up${outreachReviewed_(r) ? ', will be skipped: already reviewed' : ''} | ` : ''}${Object.keys(outreachPhotos_(r[OR.ID])).join(' + ') || 'no pictures'}`;
  }).join(''));
}

function previewAutomations() {
  const due = dueReminders_();
  Logger.log(due.length ? due.map(m => `#${m.id} ${m.kind} → ${m.to}: ${m.subject}`).join('\n') : 'Nothing due today.');
  return due.map(m => ({ id: m.id, kind: m.kind, to: m.to, subject: m.subject }));
}

function installAutomations() {
  ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'runAutomations').forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('runAutomations').timeBased().everyDays(1).atHour(9).inTimezone(CONFIG.TZ).create();
  Logger.log('Daily automations scheduled for about 9 AM ' + CONFIG.TZ);
}

function stopAutomations() {
  ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'runAutomations').forEach(t => ScriptApp.deleteTrigger(t));
  Logger.log('Automations stopped.');
}

// Run once from the editor: lets every admin open the signed-contract PDFs.
function shareWithAdmins() {
  const f = contractsFolder_();
  CONFIG.ADMINS.filter(a => a.toLowerCase() !== CONFIG.OWNER_EMAIL.toLowerCase()).forEach(a => f.addViewer(a));
  Logger.log('Contracts folder shared with: ' + CONFIG.ADMINS.join(', '));
}

/* ---------------- One-time test (run from the editor to grant permissions) ---------------- */

function testSetup() {
  Logger.log('Taken dates: ' + JSON.stringify(takenDates_()));
  Logger.log('Contracts folder: ' + contractsFolder_().getUrl());   // asks for Drive access the first time
  MailApp.sendEmail(CONFIG.OWNER_EMAIL, 'MMRS booking system connected', 'Your booking back end can send email.');
}

/* ---------------- Team portal (team.magicmirrorrentalservices.com) ----------------
   For the people who work events. A worker signs in with a code emailed to the address on the "Team" tab, and
   only while they are Active there. Their sessions are kept apart from Dashboard sessions ('tsess:'), so a
   worker can never reach the Dashboard. They only see events they are on (the Bookings Staff column), plus
   open events nobody is on yet. They never see prices, payments, tips or the client's email.

   Team tab:        one row per worker. Pay per event is their usual flat pay; each event can be changed.
   Event Team tab:  one row per worker per event: their pay, reply, clock times, setup photo, packing ticks,
                    event report and when they were paid. A row is made the first time something is saved;
                    until then a worker on the Staff column counts as "Waiting" at their usual pay.
   Reply values:    Waiting, Confirmed, Can't make it, Requested (asked for an open event), Request declined. */
const TEAM_URL = 'https://team.magicmirrorrentalservices.com/';
const TEAM_SESSION_DAYS = 14;
const TEAM_HEAD = ['Name', 'Email', 'Phone', 'Pay per event', 'Active', 'Added'];
const CREW_HEAD = ['Booking ID', 'Name', 'Pay', 'Reply', 'Replied', 'Arrived', 'Set up', 'Done', 'Setup photo', 'Packed',
  'Prints used', 'Paper left', 'Issues', 'Restock', 'Report sent', 'Paid on'];
const CR = { ID: 0, NAME: 1, PAY: 2, REPLY: 3, REPLIED: 4, ARRIVED: 5, SETUP: 6, DONE: 7, PHOTO: 8, PACKED: 9,
  PRINTS: 10, PAPER: 11, ISSUES: 12, RESTOCK: 13, REPORT: 14, PAID: 15 };
const REPLIES = { wait: 'Waiting', yes: 'Confirmed', no: "Can't make it", ask: 'Requested', askNo: 'Request declined' };
const PHOTO_OK = /\.(jpe?g|png|gif|webp|heic|heif)$/i;

// What to load for an event, built from what the client booked. Edit the wording here.
const PACKING = {
  base: ['Magic mirror booth in its padded case, with the hand truck', 'Camera, battery and charger', 'Printer and 2 rolls of 4x6 print paper',
    'Props box', 'Extension cord, power strip and gaffer tape', 'Microfiber cloth for the mirror'],
  gold: ['Photo booth backdrop and stand', "USB drive for the client's photos"],
  silver: ["USB drive for the client's photos"],
  extraTime: 'A spare roll of print paper (extra time booked)',
  custom: 'Custom print design loaded on the booth',
  template: name => `Print template loaded: ${name}`
};
function packList_(r) {
  const pkg = String(r[COL.PKG - 1] || '').toLowerCase(), list = PACKING.base.slice();
  if (/gold/.test(pkg)) list.push.apply(list, PACKING.gold); else if (/silver/.test(pkg)) list.push.apply(list, PACKING.silver);
  if (String(r[COL.XTIME - 1] || '').trim()) list.push(PACKING.extraTime);
  if (String(r[COL.PRINT - 1]) === CONFIG.PRINTS.cus[0]) list.push(PACKING.custom);
  else if (String(r[COL.TEMPLATE - 1] || '').trim()) list.push(PACKING.template(String(r[COL.TEMPLATE - 1]).trim()));
  return list;
}

function teamSheet_() {
  const ss = SpreadsheetApp.getActive();
  let sh = ss.getSheetByName('Team');
  if (!sh) {   // first run: start from the names that used to live in CONFIG.STAFF
    sh = ss.insertSheet('Team'); sh.appendRow(TEAM_HEAD); sh.setFrozenRows(1); sh.getRange(1, 1, 1, TEAM_HEAD.length).setFontWeight('bold');
    (CONFIG.STAFF || []).forEach(s => sh.appendRow([s.name, s.email || '', '', 0, true, new Date()]));
  }
  return sh;
}
function team_() {
  const sh = teamSheet_(), n = sh.getLastRow();
  return n < 2 ? [] : sh.getRange(2, 1, n - 1, TEAM_HEAD.length).getValues().map((r, i) => ({
    row: i + 2, name: String(r[0] || '').trim(), email: String(r[1] || '').trim().toLowerCase(), phone: String(r[2] || ''),
    pay: num_(r[3]), active: r[4] === true || /^(yes|true|y|1)$/i.test(String(r[4])) })).filter(m => m.name);
}
const member_ = name => team_().find(m => m.name === name);
const isOwnerAddr_ = e => !!e && CONFIG.ADMINS.some(a => a.toLowerCase() === String(e).toLowerCase());

function crewSheet_() {
  const ss = SpreadsheetApp.getActive();
  let sh = ss.getSheetByName('Event Team');
  if (!sh) { sh = ss.insertSheet('Event Team'); sh.appendRow(CREW_HEAD); sh.setFrozenRows(1); sh.getRange(1, 1, 1, CREW_HEAD.length).setFontWeight('bold'); }
  return sh;
}
function crewRows_() {
  const sh = crewSheet_(), n = sh.getLastRow();
  return n < 2 ? [] : sh.getRange(2, 1, n - 1, CREW_HEAD.length).getValues().map((v, i) => ({ row: i + 2, v }))
    .filter(x => x.v[CR.ID] !== '' && x.v[CR.NAME] !== '');
}
const crewKey_ = (id, name) => Number(id) + '|' + String(name).trim();
function crewMap_() { const m = {}; crewRows_().forEach(x => { m[crewKey_(x.v[CR.ID], x.v[CR.NAME])] = x; }); return m; }
const staffOf_ = r => String(r[COL.STAFF - 1] || '').split(',').map(s => s.trim()).filter(String);

// The worker's row for this event, made if it doesn't exist yet. reply: what a new row starts as.
function crewRow_(id, name, reply) {
  const hit = crewMap_()[crewKey_(id, name)]; if (hit) return hit;
  const m = member_(name), v = CREW_HEAD.map(() => '');
  v[CR.ID] = Number(id); v[CR.NAME] = name; v[CR.PAY] = m ? m.pay : 0;
  v[CR.REPLY] = reply || (m && isOwnerAddr_(m.email) ? REPLIES.yes : REPLIES.wait);
  const sh = crewSheet_(); sh.appendRow(v);
  return { row: sh.getLastRow(), v };
}
function crewSet_(x, idx, val) { x.v[idx] = val; crewSheet_().getRange(x.row, idx + 1).setValue(val); }

// After the Staff column changes: removed workers lose their row (unless they already clocked in for it).
// Someone who had asked for the event and is now put on it counts as Confirmed.
function syncCrew_(id, before, after) {
  const sh = crewSheet_(), map = crewMap_();
  after.filter(n => before.indexOf(n) === -1).map(n => map[crewKey_(id, n)])
    .filter(x => x && (String(x.v[CR.REPLY]) === REPLIES.ask || String(x.v[CR.REPLY]) === REPLIES.askNo)).forEach(x => crewSet_(x, CR.REPLY, REPLIES.yes));
  const gone = before.filter(n => after.indexOf(n) === -1); if (!gone.length) return;
  gone.map(n => map[crewKey_(id, n)]).filter(x => x && !x.v[CR.ARRIVED]).sort((a, b) => b.row - a.row).forEach(x => sh.deleteRow(x.row));
}

/* ----- sign in ----- */
function teamApi_(a) {
  const cache = CacheService.getScriptCache();
  if (a.action === 'teamCode') {
    if (limited_('tcode-ip:' + REQ.ip, 6, 900)) return tooMany_();
    const email = String(a.email || '').trim().toLowerCase().slice(0, 200), m = email && team_().find(x => x.active && x.email === email);
    if (m && !cache.get('tcodeSent:' + email)) {
      const code = code6_();
      cache.put('tcode:' + email, JSON.stringify({ h: sha_(code), tries: 0 }), 600);
      cache.put('tcodeSent:' + email, '1', 45);
      sendMail_({ to: email, subject: `${code} is your Magic Mirror team sign-in code`, preheader: 'Enter this code to open the team portal. It expires in 10 minutes.',
        htmlBody: eHead_('Team portal', 'Your sign-in code') + eCode_(code) +
          eSmall_("It expires in 10 minutes. If you didn't try to sign in, you can ignore this email.") });
    }
    return { ok: true };   // same answer either way
  }
  if (a.action === 'teamVerify') {
    const email = String(a.email || '').trim().toLowerCase().slice(0, 200), key = 'tcode:' + email, raw = email && cache.get(key);
    if (!raw) return { ok: false, error: 'That code has expired. Request a new one.' };
    const c = JSON.parse(raw);
    if (c.tries >= 5) { cache.remove(key); return { ok: false, error: 'Too many tries. Request a new code.' }; }
    if (sha_(String(a.code || '').trim()) !== c.h) { c.tries++; cache.put(key, JSON.stringify(c), 600); return { ok: false, error: 'That code is not right. Check the email and try again.' }; }
    cache.remove(key);
    const m = team_().find(x => x.active && x.email === email); if (!m) return { ok: false, error: 'This email is not on the team.' };
    const token = Utilities.getUuid() + Utilities.getUuid().replace(/-/g, ''), props = PropertiesService.getScriptProperties();
    props.setProperty('tsess:' + sha_(token), JSON.stringify({ email, exp: Date.now() + TEAM_SESSION_DAYS * 864e5, at: Date.now() }));
    pruneSessions_(props);
    return { ok: true, token, data: teamData_(m) };
  }
  if (a.action === 'teamLogout') {
    if (a.token) PropertiesService.getScriptProperties().deleteProperty('tsess:' + sha_(a.token));
    return { ok: true };
  }
  if (a.action === 'teamCall') {
    const me = teamMember_(a.token); if (!me) return { ok: false, error: 'SIGNED_OUT' };
    const fn = TEAM_FNS[a.fn]; if (!fn) return { ok: false, error: 'Unknown action' };
    if (limited_('tcall:' + me.email, 400, 3600)) return tooMany_();
    try { return { ok: true, value: withLock_(() => fn.apply(null, [me].concat(Array.isArray(a.args) ? a.args : []))) }; }
    catch (err) { return { ok: false, error: String(err.message || err) }; }
  }
  return { ok: false, error: 'Unknown action' };
}
// The Team member behind a session, only while they are still Active on the Team tab.
function teamMember_(token) {
  if (!token || String(token).length < 30) return null;
  const props = PropertiesService.getScriptProperties(), k = 'tsess:' + sha_(token), raw = props.getProperty(k);
  if (!raw) return null;
  const s = JSON.parse(raw);
  if (Date.now() > s.exp) { props.deleteProperty(k); return null; }
  return team_().find(x => x.active && x.email === s.email) || null;
}

/* ----- what a worker sees ----- */
const stamp_ = v => v instanceof Date ? fmtTime_(v) : '';
function contactOf_(r) {
  return r[COL.ONSITE_NAME - 1] ? { name: String(r[COL.ONSITE_NAME - 1]), phone: String(r[COL.ONSITE_PHONE - 1] || '') }
    : { name: `${r[COL.FN - 1]} ${r[COL.LN - 1]}`.trim(), phone: String(r[COL.PHONE - 1] || '') };
}
function teamEvent_(r, me, x) {
  const v = x ? x.v : null, ev = dayNum_(r[COL.DATE - 1]), today = dayNum_(new Date());
  let report = null;
  if (v && v[CR.REPORT]) report = { prints: String(v[CR.PRINTS]), paper: String(v[CR.PAPER]), issues: String(v[CR.ISSUES]), restock: String(v[CR.RESTOCK]), at: fmtStamp_(v[CR.REPORT]) };
  let packed = []; try { packed = v && v[CR.PACKED] ? JSON.parse(String(v[CR.PACKED])) : []; } catch (e) { packed = []; }
  const c = contactOf_(r);
  return { id: Number(r[0]), date: fmtDate_(r[COL.DATE - 1]), dayText: preDay_(r[COL.DATE - 1]), until: ev === null ? null : ev - today,
    status: String(r[COL.STATUS - 1]), evName: String(r[COL.EVNAME - 1]), type: String(r[COL.TYPE - 1]),
    start: niceTime_(r[COL.START - 1]) || fmtTime_(r[COL.START - 1]), end: niceTime_(r[COL.END - 1]) || fmtTime_(r[COL.END - 1]),
    arrive: niceTime_(r[COL.ARRIVE - 1]) || fmtTime_(r[COL.ARRIVE - 1]) || (niceTime_(r[COL.START - 1]) ? minTime_(timeMin_(niceTime_(r[COL.START - 1])) - 60) : ''),
    vName: String(r[COL.VNAME - 1] || ''), vAddr: [r[COL.VADDR - 1], r[COL.VZIP - 1]].filter(String).join(' '),
    pkg: String(r[COL.PKG - 1] || ''), print: String(r[COL.PRINT - 1] || ''), xtime: String(r[COL.XTIME - 1] || ''),
    template: String(r[COL.TEMPLATE - 1] || ''), guests: String(r[COL.GUESTS - 1] || ''),
    contact: c.name, contactPhone: c.phone, setupNotes: String(r[COL.SETUP_NOTES - 1] || ''), teamNotes: String(r[COL.TEAM_NOTES - 1] || ''),
    others: staffOf_(r).filter(n => n !== me.name),
    pay: v ? num_(v[CR.PAY]) : me.pay, reply: v ? String(v[CR.REPLY]) : REPLIES.wait,
    arrived: v ? stamp_(v[CR.ARRIVED]) : '', setup: v ? stamp_(v[CR.SETUP]) : '', done: v ? stamp_(v[CR.DONE]) : '',
    photo: !!(v && v[CR.PHOTO]), packList: packList_(r), packed, report, paid: v && v[CR.PAID] ? fmtDate_(v[CR.PAID]) : '' };
}
function teamData_(me) {
  const today = dayNum_(new Date()), map = crewMap_(), events = [], open = [], pay = { owed: [], paid: [] };
  rows_().forEach(r => {
    if (!r[0] || String(r[COL.STATUS - 1]) === 'Cancelled') return;
    const ev = dayNum_(r[COL.DATE - 1]); if (ev === null) return;
    const x = map[crewKey_(r[0], me.name)], on = staffOf_(r).indexOf(me.name) !== -1;
    if (on) {
      const e = teamEvent_(r, me, x);
      if (ev >= today - 60) events.push(e);
      if (e.reply !== REPLIES.no && (ev < today || e.done)) (e.paid ? pay.paid : pay.owed).push({ id: e.id, date: e.date, dayText: e.dayText, evName: e.evName, pay: e.pay, paid: e.paid });
    } else if (ev >= today && String(r[COL.STATUS - 1]) === 'Confirmed') {   // every confirmed upcoming event they're not on
      const reply = x ? String(x.v[CR.REPLY]) : '';
      open.push({ id: Number(r[0]), date: fmtDate_(r[COL.DATE - 1]), dayText: preDay_(r[COL.DATE - 1]), evName: String(r[COL.EVNAME - 1]),
        type: String(r[COL.TYPE - 1]), start: niceTime_(r[COL.START - 1]) || fmtTime_(r[COL.START - 1]), end: niceTime_(r[COL.END - 1]) || fmtTime_(r[COL.END - 1]),
        arrive: teamEvent_(r, me, null).arrive, vName: String(r[COL.VNAME - 1] || ''), vAddr: String(r[COL.VADDR - 1] || ''),
        pkg: String(r[COL.PKG - 1] || ''), pay: x ? num_(x.v[CR.PAY]) : me.pay, reply, onCount: staffOf_(r).length });
    }
  });
  const byDate = (a, b) => (dayNum_(a.date) || 0) - (dayNum_(b.date) || 0);
  events.sort(byDate); open.sort(byDate); pay.owed.sort(byDate); pay.paid.sort((a, b) => byDate(b, a));
  return { me: { name: me.name, email: me.email }, events, open, pay, today: fmtDate_(new Date()) };
}

/* ----- what a worker can do ----- */
// The booking row and this worker's place on it. Throws unless they are on the event (Staff column).
function myEvent_(me, id) {
  const sh = sheet_('Bookings'), r = sh.getRange(rowById_(id), 1, 1, NCOL).getValues()[0];
  if (String(r[COL.STATUS - 1]) === 'Cancelled' || staffOf_(r).indexOf(me.name) === -1) throw new Error("You're not on this event.");
  return r;
}
function teamData(me) { return teamData_(me); }
function teamRespond(me, id, yes) {
  const r = myEvent_(me, id), x = crewRow_(id, me.name), want = yes ? REPLIES.yes : REPLIES.no;
  if (x.v[CR.ARRIVED] && !yes) throw new Error("You've already checked in for this event.");
  if (String(x.v[CR.REPLY]) !== want) {
    crewSet_(x, CR.REPLY, want); crewSet_(x, CR.REPLIED, new Date());
    if (!yes) sendMail_({ to: CONFIG.NOTIFY, subject: `${me.name} can't make ${r[COL.EVNAME - 1]} on ${shortDay_(r[COL.DATE - 1])} (Booking #${r[0]})`,
      preheader: `${me.name} turned down ${r[COL.EVNAME - 1]}. You may need someone else for ${preDay_(r[COL.DATE - 1])}.`,
      htmlBody: eHead_('Team', `${esc_(me.name)} can't make this event.`, "Open the Dashboard to pick someone else. Your team can also tell you they're free for it in the team portal.") +
        eEventFacts_(r) + emailButton_(BRAND.dashboard, 'Open the dashboard') });
  }
  return teamData_(me);
}
// Arrived, Set up, Done: on the event day (or the morning after, for events that run past midnight).
function teamClock(me, id, step) {
  const r = myEvent_(me, id), idx = { arrived: CR.ARRIVED, setup: CR.SETUP, done: CR.DONE }[step];
  if (idx === undefined) throw new Error('Unknown step');
  const off = dayNum_(new Date()) - dayNum_(r[COL.DATE - 1]);
  if (off < 0 || off > 1) throw new Error('You can check in on the day of the event.');
  const x = crewRow_(id, me.name);
  if (String(x.v[CR.REPLY]) === REPLIES.no) throw new Error("You said you can't make this event. Tap I'll be there first.");
  if (String(x.v[CR.REPLY]) !== REPLIES.yes) { crewSet_(x, CR.REPLY, REPLIES.yes); crewSet_(x, CR.REPLIED, new Date()); }
  if (idx === CR.SETUP && !x.v[CR.ARRIVED]) crewSet_(x, CR.ARRIVED, new Date());
  if (idx === CR.DONE && !x.v[CR.SETUP]) throw new Error('Tap Set up and tested first.');
  if (!x.v[idx]) crewSet_(x, idx, new Date());
  return teamData_(me);
}
// The setup photo, kept in Drive under "MMRS Team Photos/Booking #N". One per worker per event; a new one replaces it.
function teamPhoto(me, id, name, data) {
  myEvent_(me, id);
  name = String(name || '').split(/[\\/]/).pop().replace(/[\u0000-\u001f<>:"|?*]/g, '').trim().slice(0, 120);
  if (!PHOTO_OK.test(name)) throw new Error('Choose a photo (JPG, PNG or HEIC).');
  if (limited_('tphoto:' + me.email, 20, 3600)) throw new Error('Too many uploads. Try again in an hour.');
  let bytes; try { bytes = Utilities.base64Decode(String(data || '')); } catch (e) { throw new Error('That photo could not be read'); }
  if (!bytes.length) throw new Error('That photo is empty');
  if (bytes.length > FILE_MAX) throw new Error('Photos can be up to 10 MB');
  const top = (it => it.hasNext() ? it.next() : DriveApp.createFolder('MMRS Team Photos'))(DriveApp.getFoldersByName('MMRS Team Photos'));
  const sub = (it => it.hasNext() ? it.next() : top.createFolder('Booking #' + Number(id)))(top.getFoldersByName('Booking #' + Number(id)));
  const x = crewRow_(id, me.name);
  if (x.v[CR.PHOTO]) { try { DriveApp.getFileById(String(x.v[CR.PHOTO])).setTrashed(true); } catch (e) { Logger.log('Old photo: ' + e); } }
  const file = sub.createFile(Utilities.newBlob(bytes, mimeOf_(name), `${me.name} setup.${name.split('.').pop()}`));
  crewSet_(x, CR.PHOTO, file.getId());
  return teamData_(me);
}
function teamPack(me, id, ticks) {
  const r = myEvent_(me, id), n = packList_(r).length;
  const t = (Array.isArray(ticks) ? ticks : []).map(Number).filter(i => i >= 0 && i < n && Math.floor(i) === i);
  crewSet_(crewRow_(id, me.name), CR.PACKED, JSON.stringify(Array.from(new Set(t)).sort((a, b) => a - b)));
  return teamData_(me);
}
// The after-event report. Emails the owner every time it is sent (a second send updates it).
function teamReport(me, id, f) {
  const r = myEvent_(me, id); f = f || {};
  if (dayNum_(new Date()) < dayNum_(r[COL.DATE - 1])) throw new Error('You can send the report once the event has started.');
  const x = crewRow_(id, me.name), prints = clip_(f.prints, 20), paper = clip_(f.paper, 200), issues = clip_(f.issues, 2000), restock = clip_(f.restock, 1000);
  [[CR.PRINTS, prints], [CR.PAPER, paper], [CR.ISSUES, issues], [CR.RESTOCK, restock]].forEach(p => crewSet_(x, p[0], txt_(p[1])));
  crewSet_(x, CR.REPORT, new Date());
  const flag = issues || restock;
  sendMail_({ to: CONFIG.NOTIFY, subject: `Event report: ${r[COL.EVNAME - 1]}, ${shortDay_(r[COL.DATE - 1])}${flag ? ' (needs a look)' : ''} (Booking #${r[0]})`,
    preheader: `${me.name} sent the report.` + (issues ? ' Issues: ' + issues.slice(0, 80) : ' No issues.'),
    htmlBody: eHead_('Event report', esc_(r[COL.EVNAME - 1]), `From ${esc_(me.name)}.`) +
      eFacts_([['Prints used', esc_(prints || '—')], ['Paper left', esc_(paper || '—')], ['Issues', esc_(issues || 'None')], ['Restock', esc_(restock || 'Nothing')],
        ['Arrived', esc_(stamp_(x.v[CR.ARRIVED]) || '—')], ['Done', esc_(stamp_(x.v[CR.DONE]) || '—')]]) +
      emailButton_(BRAND.dashboard, 'Open the dashboard') });
  return teamData_(me);
}
// Say you can work a confirmed upcoming event. The owner approves it in the Dashboard.
function teamRequest(me, id) {
  const r = sheet_('Bookings').getRange(rowById_(id), 1, 1, NCOL).getValues()[0];
  if (String(r[COL.STATUS - 1]) !== 'Confirmed' || dayNum_(r[COL.DATE - 1]) < dayNum_(new Date())) throw new Error('This event is no longer available.');
  if (staffOf_(r).indexOf(me.name) !== -1) throw new Error("You're already on this event.");
  const x = crewRow_(id, me.name, REPLIES.ask);
  if (String(x.v[CR.REPLY]) !== REPLIES.ask) { crewSet_(x, CR.REPLY, REPLIES.ask); }
  crewSet_(x, CR.REPLIED, new Date());
  const already = staffOf_(r).join(', ');
  sendMail_({ to: CONFIG.NOTIFY, subject: `${me.name} can work ${r[COL.EVNAME - 1]} on ${shortDay_(r[COL.DATE - 1])} (Booking #${r[0]})`,
    preheader: `${me.name} is available for ${r[COL.EVNAME - 1]}. Approve or decline it in the Dashboard.`,
    htmlBody: eHead_('Shift request', `${esc_(me.name)} can work this event.`, 'Approve or decline it on the Team tab of the Dashboard.') +
      eEventFacts_(r, [['Pay', esc_(pmoney_(num_(x.v[CR.PAY])))], ['Already on it', esc_(already || 'Nobody yet')]]) + emailButton_(BRAND.dashboard, 'Open the dashboard') });
  return teamData_(me);
}
function teamUnrequest(me, id) {
  const x = crewMap_()[crewKey_(id, me.name)];
  if (x && String(x.v[CR.REPLY]) === REPLIES.ask) crewSheet_().deleteRow(x.row);
  return teamData_(me);
}
const TEAM_FNS = { teamData, teamRespond, teamClock, teamPhoto, teamPack, teamReport, teamRequest, teamUnrequest };

/* ----- Dashboard side ----- */
function teamForAdmin_() {
  const crew = crewRows_().map(x => {
    const v = x.v;
    return { id: Number(v[CR.ID]), name: String(v[CR.NAME]), pay: num_(v[CR.PAY]), reply: String(v[CR.REPLY]),
      replied: v[CR.REPLIED] instanceof Date ? fmtStamp_(v[CR.REPLIED]) : '', arrived: stamp_(v[CR.ARRIVED]), setup: stamp_(v[CR.SETUP]), done: stamp_(v[CR.DONE]),
      photo: String(v[CR.PHOTO] || ''), prints: String(v[CR.PRINTS]), paper: String(v[CR.PAPER]), issues: String(v[CR.ISSUES]), restock: String(v[CR.RESTOCK]),
      report: v[CR.REPORT] instanceof Date ? fmtStamp_(v[CR.REPORT]) : '', paid: v[CR.PAID] ? fmtDate_(v[CR.PAID]) : '' };
  });
  return { team: team_().map(m => ({ name: m.name, email: m.email, phone: m.phone, pay: m.pay, active: m.active, owner: isOwnerAddr_(m.email) })), crew };
}
// Add or change a worker. m: { name, email, phone, pay, active, isNew, welcome }. Names can't change once added.
function adminTeamSave(m) {
  guard_(); m = m || {};
  const name = clip_(m.name, 60).replace(/,/g, ''), email = clip_(m.email, 200).toLowerCase(), phone = clip_(m.phone, 30);
  const pay = Math.round(Number(m.pay) * 100) / 100;
  if (!name) throw new Error('Enter a name');
  if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new Error('Check the email address');
  if (!(pay >= 0) || pay > 5000) throw new Error('Enter a pay amount between $0 and $5,000');
  return withLock_(() => {
    const sh = teamSheet_(), all = team_(), hit = all.find(x => x.name.toLowerCase() === name.toLowerCase());
    if (m.isNew && hit) throw new Error('There is already someone named ' + name);
    if (email && all.some(x => x.email === email && x !== hit)) throw new Error('Someone else on the team has that email');
    const row = [hit ? hit.name : name, email, txt_(phone), pay, m.active !== false, hit ? sh.getRange(hit.row, 6).getValue() : new Date()];
    if (hit) sh.getRange(hit.row, 1, 1, row.length).setValues([row]); else sh.appendRow(row);
    if (m.welcome && email && m.active !== false && !isOwnerAddr_(email)) sendMail_({ to: email, subject: 'Welcome to the Magic Mirror team',
      preheader: 'Sign in to the team portal to see your events, your pay and the events you can pick up.',
      htmlBody: eHead_('Team portal', `Welcome, ${esc_(row[0].split(' ')[0])}.`,
        "This is where you'll see the events you're working: arrival times, addresses, packing lists and your pay. You'll also see every confirmed event, so you can tell us which ones you can work.") +
        emailButton_(TEAM_URL, 'Open the team portal') +
        eSmall_(`Sign in with this email address (${esc_(email)}). We'll send you a 6-digit code each time.`) });
    return adminData();
  });
}
// f: { pay } or { paid: true|false } for one worker on one event.
function adminCrewSet(id, name, f) {
  guard_(); f = f || {};
  return withLock_(() => {
    rowById_(id);
    const x = crewRow_(id, name);
    if (f.pay !== undefined) { const p = Math.round(Number(f.pay) * 100) / 100; if (!(p >= 0) || p > 5000) throw new Error('Enter a pay amount between $0 and $5,000'); crewSet_(x, CR.PAY, p); }
    if (f.paid !== undefined) crewSet_(x, CR.PAID, f.paid ? new Date() : '');
    return adminData();
  });
}
// Mark several events paid for one worker at once (the Team tab's "Mark paid").
function adminCrewPaid(name, ids) {
  guard_();
  return withLock_(() => { (Array.isArray(ids) ? ids : []).slice(0, 200).forEach(id => { const x = crewRow_(id, name); if (!x.v[CR.PAID]) crewSet_(x, CR.PAID, new Date()); }); return adminData(); });
}
// Approve or decline a request for an open event. Approving puts the worker on the Staff column as Confirmed.
function adminShiftDecide(id, name, approve) {
  guard_();
  return withLock_(() => {
    const sh = sheet_('Bookings'), row = rowById_(id), r = sh.getRange(row, 1, 1, NCOL).getValues()[0];
    const x = crewMap_()[crewKey_(id, name)];
    if (!x || String(x.v[CR.REPLY]) !== REPLIES.ask) throw new Error('That request is no longer waiting');
    const m = member_(name), to = m && m.email && !isOwnerAddr_(m.email) ? m.email : '';
    if (approve) {
      const staff = staffOf_(r); if (staff.indexOf(name) === -1) staff.push(name);
      sh.getRange(row, COL.STAFF).setValue(clip_(staff.join(', '), 100));
      crewSet_(x, CR.REPLY, REPLIES.yes); crewSet_(x, CR.REPLIED, new Date());
      if (to) sendMail_({ to, subject: `You're working ${r[COL.EVNAME - 1]} on ${shortDay_(r[COL.DATE - 1])} (Booking #${r[0]})`, preheader: staffPre_(r),
        htmlBody: eHead_('Shift approved', `It's yours, ${esc_(name.split(' ')[0])}.`, 'Your request was approved. Everything you need is in the team portal.') +
          staffFacts_(r, num_(x.v[CR.PAY])) + emailButton_(TEAM_URL, 'Open the team portal') });
    } else {
      crewSet_(x, CR.REPLY, REPLIES.askNo);
      if (to) sendMail_({ to, subject: `Update on ${r[COL.EVNAME - 1]}, ${shortDay_(r[COL.DATE - 1])}`, preheader: 'This shift has been covered. Thanks for offering.',
        htmlBody: eHead_('Available events', 'This one is covered.', `Thanks for offering to work ${esc_(r[COL.EVNAME - 1])}. It has been covered, so keep an eye on the team portal for the next one.`) +
          emailButton_(TEAM_URL, 'See available events') });
    }
    return adminData();
  });
}
function staffFacts_(r, pay) {
  const c = contactOf_(r);
  return eFacts_([['Date', esc_(longDate_(r[COL.DATE - 1]))], ['Arrive', esc_(niceTime_(r[COL.ARRIVE - 1]) || fmtTime_(r[COL.ARRIVE - 1]))],
    ['Event', `${esc_(fmtTime_(r[COL.START - 1]))} – ${esc_(fmtTime_(r[COL.END - 1]))}`], ['Venue', esc_([r[COL.VNAME - 1], r[COL.VADDR - 1]].filter(String).join(', '))],
    ['Package', esc_(r[COL.PKG - 1])], ['Day-of contact', esc_([c.name, c.phone].filter(String).join(' · '))], ['Your pay', pay ? esc_(pmoney_(pay)) : ''],
    ['Team notes', esc_(r[COL.TEAM_NOTES - 1] || '')], ['Booking', '#' + esc_(r[0])]]);
}
// The night before: each worker on the event (except you) gets the arrival time, address, parking and setup
// notes, the day-of contact and a link to the packing list. Skipped for anyone who said they can't make it.
function teamNightBefore_(r, add, crewMap) {
  staffOf_(r).forEach(n => {
    const m = member_(n); if (!m || !m.active || !m.email || isOwnerAddr_(m.email)) return;
    const x = crewMap[crewKey_(r[0], n)];
    if (x && String(x.v[CR.REPLY]) === REPLIES.no) return;
    const at = niceTime_(r[COL.ARRIVE - 1]) || (niceTime_(r[COL.START - 1]) ? minTime_(timeMin_(niceTime_(r[COL.START - 1])) - 60) : '');
    const addr = [r[COL.VADDR - 1], r[COL.VZIP - 1]].filter(String).join(' '), maps = 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent([r[COL.VNAME - 1], addr].filter(String).join(', '));
    const notes = [r[COL.SETUP_NOTES - 1], r[COL.TEAM_NOTES - 1]].map(s => String(s || '').trim()).filter(String);
    add(r, 'team:' + n, m.email, `Tomorrow: ${r[COL.EVNAME - 1]}, arrive ${at || 'early'}`,
      eHead_('Tomorrow', `${esc_(n.split(' ')[0])}, you're on ${esc_(r[COL.EVNAME - 1])} tomorrow.`, at ? `Please arrive by <b>${esc_(at)}</b> to load in and set up.` : '') +
      staffFacts_(r, x ? num_(x.v[CR.PAY]) : m.pay) +
      (addr ? `<p style="margin:-8px 0 20px"><a href="${maps}" style="color:${BRAND.purple};font-weight:700">Get directions</a></p>` : '') +
      (notes.length ? eSub_('Parking and setup notes') + eP_(notes.map(esc_).join('<br>')) : '') +
      eSub_('Before you leave') + `<ul style="margin:0 0 20px;padding-left:20px">${packList_(r).map(i => `<li style="margin:0 0 6px">${esc_(i)}</li>`).join('')}</ul>` +
      emailButton_(TEAM_URL, 'Open the event in the team portal') + eSmall_('Tick off the packing list and check in at the venue from the team portal.'),
      { plainSubject: false, pre: `Arrive ${at ? 'by ' + at : 'early'} at ${r[COL.VNAME - 1] || addr}. Directions, contact and packing list inside.` });
  });
}
