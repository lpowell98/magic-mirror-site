// Draws the link-share pictures (1200x630) that show when a page is texted or posted.
//   node content/share/render.js        (needs Playwright)
// Photo pages go to public/images/brand/og-<page>.jpg. The three print pages are only drawn as
// plates (content/share/plate-*.png); scripts/build-events.py puts the newest prints on them.
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path');
const ROOT = path.resolve(__dirname, '../..'), OUT = ROOT + '/public/images/brand';
const uri = (f, t) => `data:${t};base64,` + fs.readFileSync(path.join(ROOT, f)).toString('base64');
const font = uri('public/assets/fonts/montserrat-latin.woff2', 'font/woff2');
const logo = uri('src-images/brand/logo.png', 'image/png'), mirror = uri('src-images/about/mirror-air.png', 'image/png');

const PHOTO = { // page: [headline, second line, photo position]
  'home': ['Providing the magic for your next&nbsp;event', '', '22% 30%'],
  'wedding': ['Wedding photo&nbsp;booth', 'Greater Boston', '50% 45%'],
  'corporate': ['Corporate photo&nbsp;booth', 'Greater Boston', '45% 50%'],
  'campus': ['Prom and campus photo&nbsp;booth', 'Greater Boston', '50% 60%'],
  'birthday': ['Birthday photo&nbsp;booth', 'Greater Boston', '88% 50%'],
  'about-us': ['Boston events since&nbsp;2019', '', '50% 60%'],
  'contact-us': ['Tell us about your&nbsp;event', '', '45% 90%'],
  'book-now': ['Check your&nbsp;date', 'Book online', '100% 40%'],
  'pricing': ['Packages and&nbsp;prices', 'Greater Boston', '64% 50%'],
};
const MIRROR = {
  'magic-mirror': ['Meet the Magic Mirror', 'Full-length mirror photo&nbsp;booth'],
  'faq': ['Your questions, answered', ''],
  'terms': ['Booking terms', ''],
  'privacy': ['Privacy policy', ''],
};
const PLATE = {
  'gallery': ['Prints from real&nbsp;events', ''],
  'template-gallery': ['Pick your print&nbsp;design', ''],
  'image': ['Mirror photo booth&nbsp;rental', 'Greater Boston'],
};
const css = `@font-face{font-family:M;src:url(${font});font-weight:100 900}*{box-sizing:border-box;margin:0}
body{width:1200px;height:630px;background:#0b080e;color:#fff;font-family:M;position:relative;overflow:hidden}
.l{position:absolute;left:0;top:0;width:770px;height:630px;overflow:hidden}.ph{width:100%;height:100%;object-fit:cover;display:block}
.glow{background:radial-gradient(520px 520px at 50% 52%,#7a2c88 0,#3a1442 55%,#1c0a21 100%)}
.booth{position:absolute;height:590px;left:50%;top:22px;transform:translateX(-50%);filter:drop-shadow(0 0 40px rgba(168,70,230,.55))}
.r{position:absolute;left:770px;right:0;top:0;bottom:0;padding:52px 34px 48px 44px;display:flex;flex-direction:column}
.r img{width:288px;margin-left:-4px}h1{margin-top:auto;font-weight:800;font-size:52px;line-height:1.06;letter-spacing:-1.2px;color:#fba924}
p{margin-top:16px;font-weight:600;font-size:26px;line-height:1.3}`;
const page = (left, [h, s]) => `<!doctype html><meta charset=utf-8><style>${css}</style>${left}<div class=r><img src="${logo}"><h1>${h}</h1>${s ? `<p>${s}</p>` : ''}</div>`;

(async () => {
  const b = await chromium.launch(), p = await b.newPage({ viewport: { width: 1200, height: 630 } });
  const shot = async (html, opt) => { await p.setContent(html); await p.evaluate(() => document.fonts.ready); await p.screenshot(opt); };
  for (const [k, v] of Object.entries(PHOTO))
    await shot(page(`<div class=l><img class=ph style="object-position:${v[2]}" src="${uri(`content/share/photos/${k}.jpg`, 'image/jpeg')}"></div>`, v), { path: `${OUT}/og-${k}.jpg`, type: 'jpeg', quality: 86 });
  for (const [k, v] of Object.entries(MIRROR))
    await shot(page(`<div class="l glow"><img class=booth src="${mirror}"></div>`, v), { path: `${OUT}/og-${k}.jpg`, type: 'jpeg', quality: 88 });
  for (const [k, v] of Object.entries(PLATE))
    await shot(page('<div class="l glow"></div>', v), { path: `${__dirname}/plate-${k}.png` });
  await b.close();
})();
