-- =====================================================================
-- Trick2 · Lizenzpreis Fr. 35.– pro Lizenz und Monat
-- Nach 0001–0022 im SQL Editor ausführen. Darf mehrmals laufen.
--
-- Neue Firmen erhalten Fr. 35.– als Preis pro Lizenz und Monat (bisher Fr. 40.–).
-- Bestehende Firmen behalten ihren Preis; der Superadmin ändert ihn bei Bedarf im Firmenprofil
-- («Preis pro Lizenz und Monat»). Bereits erstellte Lizenzrechnungen bleiben unverändert.
-- =====================================================================

alter table public.companies alter column price_per_license set default 35.00;
