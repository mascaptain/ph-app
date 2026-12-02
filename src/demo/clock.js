// Horloge du mode demo : "aujourd'hui" = mardi 2026-12-01, 09:00 (heure locale).
//
// On DECALE l'horloge au lieu de la geler : les chronos (CircuitPlayer, circuit-clock,
// useStopwatch) mesurent des ecarts de Date.now() et resteraient bloques sur un temps fige.
// Seuls `new Date()` sans argument et `Date.now()` sont decales ; `new Date(x)`, `Date.UTC`
// et `Date.parse` gardent le comportement natif.
//
// L'ancre (instant reel du premier lancement) est memorisee : un rechargement ne remet pas
// l'horloge a 09:00, sinon un chrono sauvegarde a 09:05 deviendrait negatif. Si la journee
// demo est depassee (plus de 14 h ecoulees), l'horloge repart de 09:00.

const ANCHOR_KEY = "ph_demo_clock_anchor_v1";
const MAX_SPAN_MS = 14 * 3600 * 1000;

export const DEMO_START = { y: 2026, m: 11, d: 1, h: 9 }; // mois 0-based : 11 = decembre

function readAnchor(storage, realNow) {
  try {
    const raw = storage && storage.getItem(ANCHOR_KEY);
    const n = raw ? Number(raw) : NaN;
    if (Number.isFinite(n) && n <= realNow && realNow - n < MAX_SPAN_MS) return n;
  } catch (_e) { /* stockage indisponible : ancre volatile */ }
  try { storage && storage.setItem(ANCHOR_KEY, String(realNow)); } catch (_e) { /* idem */ }
  return realNow;
}

export function resetDemoClock(storage) {
  try { storage && storage.removeItem(ANCHOR_KEY); } catch (_e) { /* rien */ }
}

// Remplace globalThis.Date par une sous-classe decalee. Idempotent.
export function installDemoClock({ storage = null, start = DEMO_START } = {}) {
  const RealDate = globalThis.Date;
  if (RealDate.__phDemo) return RealDate.__phDemo;
  const realNow = RealDate.now();
  const anchor = readAnchor(storage, realNow);
  const target = new RealDate(start.y, start.m, start.d, start.h, 0, 0, 0).getTime();
  const offset = target - anchor;

  class DemoDate extends RealDate {
    constructor(...args) {
      if (args.length === 0) super(RealDate.now() + offset);
      else super(...args);
    }
    static now() { return RealDate.now() + offset; }
  }
  // `Date()` appele sans `new` renvoie une chaine dans la version native.
  const Wrapped = new Proxy(DemoDate, {
    apply() { return new DemoDate().toString(); },
  });
  const info = { offset, anchor, RealDate };
  Object.defineProperty(DemoDate, "__phDemo", { value: info });
  globalThis.Date = Wrapped;
  return info;
}
