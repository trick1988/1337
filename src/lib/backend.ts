import type { Backend } from './types';
import { supabaseBackend } from './backend.supabase';
import { demoBackend } from './backend.demo';

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const key = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;

/** Mit Supabase-Zugangsdaten: echte Datenbank. Ohne: Demo-Modus mit Beispieldaten im Browser. */
export const backend: Backend = url && key ? supabaseBackend(url, key) : demoBackend();
