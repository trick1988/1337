-- =====================================================================
-- Trick2 · Monitoring: neue Firmen starten ohne Artikel
-- Nach 0001–0031 im SQL Editor ausführen. Kann mehrfach laufen.
--
-- Bisher bekam jede neue Firma automatisch 6 Artikel (Köderbox klein/mittel/gross, Tunnelfalle, T-Rex klein/gross).
-- Das passt nur zur Schädlingsbekämpfung und verwirrt andere Betriebe (Sicherheit, Werkhof, Facility …).
-- Ab jetzt legt jede Firma ihre eigenen Artikel an (Monitoring → Plan → «Artikel»).
-- Bestehende Firmen behalten ihre Artikel unverändert; es wird nichts gelöscht.
-- =====================================================================

drop trigger if exists companies_articles on public.companies;
drop function if exists public.companies_articles();
drop function if exists public.plan_articles_seed(uuid);
