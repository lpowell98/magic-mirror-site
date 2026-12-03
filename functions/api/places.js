// Cloudflare Pages Function: POST /api/places
// Address suggestions for the booking form, from Google Places API (New). The browser never sees the key:
// the page asks this endpoint, and this endpoint asks Google.
// Set in Cloudflare Pages > Settings > Variables and secrets (Production):
//   GOOGLE_PLACES_KEY  (secret)  a Google Cloud API key restricted to "Places API (New)"
// Until it is set, this answers { ok:false, error:'OFF' } and the form works as a plain text box.
//
// Billing: suggestions in a session are free when the session ends with one place lookup (Google's
// "session" pricing), so a customer picking an address costs one Place Details call.
const MAX_Q = 120;
const BIAS = { circle: { center: { latitude: 42.30, longitude: -71.55 }, radius: 50000 } };   // Massachusetts

export async function onRequestPost({ request, env }) {
  if (!allowedOrigin(request)) return json({ ok: false, error: 'FORBIDDEN' }, 403);
  const key = env.GOOGLE_PLACES_KEY;
  if (!key) return json({ ok: false, error: 'OFF' });
  let b;
  try { b = await request.json(); } catch { return json({ ok: false, error: 'Bad request' }, 400); }
  if (!b || typeof b !== 'object') return json({ ok: false, error: 'Bad request' }, 400);
  const session = /^[A-Za-z0-9-]{8,64}$/.test(String(b.session || '')) ? String(b.session) : undefined;
  try {
    if (b.action === 'suggest') {
      const q = String(b.q || '').trim().slice(0, MAX_Q);
      if (q.length < 3) return json({ ok: true, list: [] });
      const r = await fetch('https://places.googleapis.com/v1/places:autocomplete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Goog-Api-Key': key },
        body: JSON.stringify({ input: q, sessionToken: session, includedRegionCodes: ['us'], locationBias: BIAS }),
      });
      const d = await r.json();
      if (!r.ok) return json({ ok: false, error: 'LOOKUP' });
      const list = (d.suggestions || []).filter(s => s.placePrediction).slice(0, 5).map(s => {
        const p = s.placePrediction, f = p.structuredFormat || {};
        return { id: p.placeId, main: (f.mainText && f.mainText.text) || (p.text && p.text.text) || '', sub: (f.secondaryText && f.secondaryText.text) || '' };
      });
      return json({ ok: true, list });
    }
    if (b.action === 'place') {
      const id = String(b.id || '');
      if (!/^[A-Za-z0-9_-]{10,300}$/.test(id)) return json({ ok: false, error: 'Bad request' }, 400);
      const url = 'https://places.googleapis.com/v1/places/' + encodeURIComponent(id) + (session ? '?sessionToken=' + encodeURIComponent(session) : '');
      const r = await fetch(url, { headers: { 'X-Goog-Api-Key': key, 'X-Goog-FieldMask': 'displayName,formattedAddress,addressComponents,types' } });
      const d = await r.json();
      if (!r.ok) return json({ ok: false, error: 'LOOKUP' });
      const part = (t, short) => { const c = (d.addressComponents || []).find(x => (x.types || []).includes(t)); return c ? (short ? c.shortText : c.longText) || '' : ''; };
      const street = [part('street_number'), part('route', true)].filter(Boolean).join(' ');
      const city = part('locality') || part('postal_town') || part('sublocality') || part('administrative_area_level_3');
      const isAddress = (d.types || []).some(t => ['street_address', 'premise', 'subpremise', 'route'].includes(t));
      return json({ ok: true, place: {
        name: isAddress ? '' : ((d.displayName && d.displayName.text) || ''),
        street, city, state: part('administrative_area_level_1', true), zip: part('postal_code'),
        formatted: d.formattedAddress || '', exact: !!part('street_number') } });
    }
    return json({ ok: false, error: 'Bad request' }, 400);
  } catch { return json({ ok: false, error: 'LOOKUP' }, 502); }
}
export const onRequest = () => json({ ok: false, error: 'Use POST' }, 405);

function allowedOrigin(request) {
  const origin = request.headers.get('Origin');
  if (!origin) return false;   // only the site's own pages may use this
  try {
    const h = new URL(origin).hostname;
    return h === 'magicmirrorrentalservices.com' || h.endsWith('.magicmirrorrentalservices.com') ||
      h === 'magic-mirror-site-gna.pages.dev' || h.endsWith('.magic-mirror-site-gna.pages.dev') ||
      h === 'localhost' || h === '127.0.0.1';
  } catch { return false; }
}
function json(o, status) { return new Response(JSON.stringify(o), { status: status || 200, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } }); }
