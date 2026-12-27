/* "Try the mirror" on the Magic Mirror page: pick an event, a print design and your own wording, touch the glass,
   and a 4x6 fills in. The print artwork has no name or date on it (print-designs/demo.py); this writes the visitor's.
   Nothing typed here is sent or saved. */
(() => {
  const root = document.querySelector('.demo');
  if (!root) return;
  const DIR = '/images/magic-mirror/demo/';
  const POSES = [1, 2, 3].map((n) => `${DIR}pose-${n}.webp`);
  const EVENTS = {
    wedding: ['Wedding', 'Olivia & James', 'June 14, 2027'],
    birthday: ['Birthday', 'Sofia’s 30th', 'March 8, 2027'],
    graduation: ['Graduation', 'Maya Johnson', 'Class of 2027'],
    corporate: ['Corporate', 'Launch Night', 'March 18, 2027'],
  };
  // Photo windows [x, y, w, h] on the 4x6 at 300 dpi, the same as in print-designs/
  const BAND = [[145, 75, 1000, 667], [1189, 75, 467, 311], [1189, 431, 467, 311]];
  const rows = (x, y, w, h, step) => [0, 1, 2].map((i) => [x, y + i * step, w, h]);
  // name and date: [center x, center y, widest, font size, style class, color ('' = gold foil)]
  const LOOKS = [
    ['wedding', 'ivory-script', 'Ivory Script', 1800, BAND, [900, 945, 1250, 150, 'pinyon', '#2a2522'], [900, 1055, 290, 30, 'cormorant', '#7a5d24']],
    ['wedding', 'navy-and-gold', 'Navy & Gold', 1800, BAND, [900, 932, 1350, 103, 'italiana', ''], [900, 1023, 260, 23, 'mont', '#d8bf86']],
    ['wedding', 'emerald-frame', 'Emerald Frame', 1200, rows(100, 400, 1000, 410, 460), [600, 190, 960, 128, 'pinyon', ''], [600, 300, 800, 32, 'cormorant', '#d8bf86'], 'cut'],
    ['birthday', 'confetti-pop', 'Confetti Pop', 1800, BAND, [900, 957, 1100, 142, 'fraunces', '#6e266c'], [900, 1056, 700, 23, 'mont', '#a5650c']],
    ['birthday', 'midnight-sparkle', 'Midnight Sparkle', 1800, BAND, [900, 940, 1150, 130, 'yellowtail', '#fdd486'], [900, 1050, 800, 23, 'mont', '#fdd486']],
    ['birthday', 'terrazzo', 'Terrazzo', 1200, rows(110, 110, 980, 400, 445), [600, 1556, 840, 112, 'fraunces', '#24172a'], [600, 1650, 640, 24, 'mont', '#a5650c']],
    ['graduation', 'diploma', 'Diploma', 1800, BAND, [900, 958, 960, 112, 'fraktur', '#1d1d1f'], [900, 1046, 800, 36, 'garamond', '#1d1d1f']],
    ['graduation', 'chalk-notes', 'Chalk Notes', 1800, BAND, [900, 940, 900, 142, 'caveat', '#ecebe4'], [900, 1061, 700, 25, 'mont', '#e2b33c']],
    ['graduation', 'commencement', 'Commencement', 1200, rows(110, 440, 980, 400, 440), [600, 300, 860, 52, 'garamond', '#f4ead3'], [600, 352, 640, 19, 'mont', '#e2b33c'], 'round'],
    ['corporate', 'velvet-rope', 'Velvet Rope', 1800, BAND, [900, 936, 520, 61, 'cinzel', '#eeeae3'], [900, 990, 460, 18, 'mont', '#d9bf86']],
    ['corporate', 'step-and-repeat', 'Step and Repeat', 1800, BAND, [900, 970, 840, 72, 'archivo', '#15171a'], [900, 1033, 760, 21, 'mont', '#4b5159']],
    ['corporate', 'leather-folio', 'Leather Folio', 1200, rows(110, 440, 980, 400, 440), [600, 280, 860, 84, 'fraunces-i', '#e3a981'], [600, 352, 640, 20, 'mont', '#e3a981'], 'round'],
  ].map(([event, id, label, w, wins, name, date, shape]) => ({ event, id, label, w, h: w === 1800 ? 1200 : 1800, wins, name, date, shape, art: `${DIR}${event}-${id}` }));

  const $ = (s) => root.querySelector(s);
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const glass = $('.demo-glass'), video = $('.demo-video'), print = $('.demo-print'), shots = $('.demo-shots');
  const reflect = root.querySelectorAll('.demo-reflect img'), nameIn = $('#demo-name'), dateIn = $('#demo-date'), note = $('.demo-note'), cta = $('.demo-out .btn');
  const state = { event: 'wedding', look: LOOKS[0], tone: 'color', taken: 0 };
  let run = 0;   // goes up on every start or reset, so an old countdown stops by itself

  // ---------- the print ----------
  const pct = (v, of) => `${(v / of * 100).toFixed(3)}%`;
  const line = ([x, y, max, size, font, color], text) => {
    const p = document.createElement('p'), s = state.look;
    p.className = `f-${font}${color ? '' : ' foil'}`;
    p.style.cssText = `left:${pct(x, s.w)};top:${pct(y, s.h)};${color ? `color:${color};` : ''}`;
    text.split(/(&)/).forEach((part) => {
      if (part !== '&') { p.append(part); return; }
      const amp = document.createElement('span'); amp.className = 'amp'; amp.textContent = '&'; p.append(amp);
    });
    p.fit = () => {
      p.style.fontSize = `${size / s.w * 100}cqw`;
      const room = print.clientWidth * max / s.w, wide = p.offsetWidth;
      if (wide > room) p.style.fontSize = `${size / s.w * 100 * room / wide}cqw`;
    };
    return p;
  };
  const words = () => [nameIn.value.trim() || EVENTS[state.event][1], dateIn.value.trim() || EVENTS[state.event][2]];
  const fit = () => print.querySelectorAll('p').forEach((p) => p.fit());
  const drawText = () => {
    const [name, date] = words();
    print.querySelectorAll('p').forEach((p) => p.remove());
    print.append(line(state.look.name, name), line(state.look.date, date));
    print.setAttribute('aria-label', `Your print: ${state.look.label} design, ${name}, ${date}, ${state.taken} of 3 photos`);
    fit(); document.fonts.ready.then(fit);
  };
  const drawPhotos = () => print.querySelectorAll('.win').forEach((w, i) => w.classList.toggle('on', i < state.taken));
  const drawPrint = () => {
    const s = state.look;
    print.style.aspectRatio = `${s.w} / ${s.h}`;
    print.className = `demo-print ${s.w > s.h ? 'is-land' : 'is-port'} ${s.shape || ''}`;
    print.style.backgroundImage = `url(${s.art}.webp)`;
    print.replaceChildren(...s.wins.map(([x, y, w, h], i) => {
      const d = document.createElement('div'); d.className = 'win';
      d.style.cssText = `left:${pct(x, s.w)};top:${pct(y, s.h)};width:${pct(w, s.w)};height:${pct(h, s.h)};background-image:url(${POSES[i]})`;
      return d;
    }));
    drawPhotos(); drawText();
  };

  // ---------- the choices ----------
  const radios = (group, items, onPick) => {
    const box = root.querySelector(`[data-group="${group}"]`);
    box.replaceChildren(...items.map(([value, label, img]) => {
      const l = document.createElement('label'), r = document.createElement('input'), t = document.createElement('span');
      r.type = 'radio'; r.name = `demo-${group}`; r.value = value; t.textContent = label;
      r.checked = value === (group === 'look' ? state.look.id : state[group]);
      r.addEventListener('change', () => onPick(value));
      l.append(r); if (img) { const i = new Image(); i.src = img; i.alt = ''; l.append(i); } l.append(t);
      return l;
    }));
  };
  const drawLooks = () => radios('look', LOOKS.filter((l) => l.event === state.event).map((l) => [l.id, l.label, `${l.art}-thumb.webp`]), (id) => { state.look = LOOKS.find((l) => l.id === id); drawPrint(); });
  const pickEvent = (e) => {
    state.event = e; state.look = LOOKS.find((l) => l.event === e);
    nameIn.placeholder = EVENTS[e][1]; dateIn.placeholder = EVENTS[e][2];
    drawLooks(); drawPrint(); startScreen();
  };

  // ---------- the mirror ----------
  let near = false, inView = false;
  const startScreen = () => {   // the same start screens the booth plays at each kind of event
    if (!near) return;
    const src = `${DIR}start-${state.event}`;
    if (video.poster !== new URL(`${src}.webp`, location).href) { video.poster = `${src}.webp`; if (!reduce) video.src = `${src}.mp4`; }
    playVideo();
  };
  const playVideo = () => { if (reduce) return; if (inView && glass.dataset.step === 'start') video.play().catch(() => {}); else video.pause(); };
  const say = (big, small = '', announce = true) => {
    $('.demo-big').textContent = big; $('.demo-small').textContent = small;
    if (announce) $('[role="status"]').textContent = `${big}. ${small}`;
  };
  const step = (name) => { glass.dataset.step = name; playVideo(); };
  const wait = (ms, id) => new Promise((ok) => setTimeout(() => { if (id === run) ok(); }, ms));   // a stale run never continues
  const PROMPTS = ['Strike a pose', 'Closer together', 'One more, get silly'];

  const session = async () => {
    const id = ++run;
    state.taken = 0; drawPhotos(); shots.replaceChildren(); cta.hidden = true; print.classList.remove('done');
    note.textContent = 'Your print fills in here.';
    for (let i = 0; i < 3; i++) {
      step('count'); reflect.forEach((r) => { r.src = POSES[i]; r.hidden = false; });
      say('', PROMPTS[i]); await wait(900, id);
      for (const n of [3, 2, 1]) { say(n, PROMPTS[i], false); await wait(650, id); }
      const shot = new Image(); shot.src = POSES[i]; shot.alt = '';
      shots.append(shot); step('shot'); state.taken = i + 1; drawPhotos();
      say('', `Photo ${i + 1} of 3`); await wait(1300, id);
    }
    step('review'); say('Love them?', ''); $('[data-act="print"]').focus({ preventScroll: true });
  };
  const printIt = async () => {
    const id = ++run;
    step('done'); say('Perfect', 'Grab your print'); drawText();
    print.classList.remove('done'); void print.offsetWidth; print.classList.add('done');
    note.textContent = 'Prints in seconds, with a copy by text or email.'; cta.hidden = false;
    const r = print.getBoundingClientRect();
    if (r.top < 90 || r.bottom > innerHeight) print.scrollIntoView({ block: 'center', behavior: reduce ? 'auto' : 'smooth' });
    await wait(5000, id); step('start');
  };
  $('.demo-start').addEventListener('click', session);
  $('[data-act="print"]').addEventListener('click', printIt);
  $('[data-act="retake"]').addEventListener('click', session);

  // ---------- start ----------
  radios('event', Object.entries(EVENTS).map(([k, v]) => [k, v[0]]), pickEvent);
  radios('tone', [['color', 'Color'], ['bw', 'Black and white']], (t) => { state.tone = t; root.classList.toggle('is-bw', t === 'bw'); });
  [nameIn, dateIn].forEach((i) => i.addEventListener('input', drawText));
  // Artwork, photos and video load only when the visitor gets close
  new IntersectionObserver((e, o) => { if (e.some((x) => x.isIntersecting)) { near = true; o.disconnect(); pickEvent('wedding'); } }, { rootMargin: '600px' }).observe(root);
  new IntersectionObserver((e) => { inView = e[e.length - 1].isIntersecting; playVideo(); }).observe(glass);
  new ResizeObserver(() => fit()).observe(print);
})();
