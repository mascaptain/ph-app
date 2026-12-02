// Remplace src/supabase.js en mode demo (vite --mode demo) : client en memoire,
// donnees reelles exportees en lecture depuis Supabase, horloge au mardi 2026-12-01.
import fixture from "../../demo/fixture.json";
import { installDemoClock } from "./clock.js";
import { createMockSupabase } from "./mock-supabase.js";

const store = (() => { try { const s = globalThis.localStorage; s.getItem("x"); return s; } catch (_e) { return null; } })();
installDemoClock({ storage: store });

export const supabase = createMockSupabase({ fixture, storage: store, userName: "Démo" });
if (typeof window !== "undefined") window.__phDemo = supabase.__demo;
