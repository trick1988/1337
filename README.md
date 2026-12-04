# Trick2

Abo-Software für Aussendienst-Betriebe (Schädlingsbekämpfung, Security, Gemeinden, Werkhöfe …).
React + TypeScript als installierbare Web-App (PWA), Daten und Login über Supabase. Neue Versionen lädt die App von selbst, sobald gerade kein Dialog offen ist und nichts eingetippt wird.
**Alles läuft auf Gratis-Stufen.**

## Was diese Etappe kann

| Bereich | Umfang |
|---|---|
| Login | E-Mail + Passwort, «Passwort vergessen» (Link per E-Mail → neues Passwort festlegen), **«Passwort ändern»** im Benutzermenü für alle (bisheriges Passwort nötig). Gesperrte Firmen und deaktivierte Zugänge (auch Superadmins) sehen nur einen Hinweis |
| Firmen | Superadmin legt Firmen samt Admin an, setzt Status (Test / Aktiv / Gesperrt), Abo-Ende, Preis pro Lizenz, schaltet Module pro Firma frei |
| Lizenzen | Fr. 40.– pro Lizenz und Monat. Nie mehr aktive Benutzer als Lizenzen; nie weniger Lizenzen als aktive Benutzer. Deaktivierte Zugänge belegen keine Lizenz |
| Mitarbeiter | Firmen-Admin legt Logins an, setzt Passwörter zurück, deaktiviert, macht jemanden zum Admin |
| Rechte pro Modul | Pro Person und Modul: *Zugriff* und *Darf bearbeiten*. Vorlagen (Techniker, Disposition, Buchhaltung, Security, Grundfunktionen) |
| Kacheln | Startseite zeigt nur freigegebene Module, auf dem Handy 3 Kacheln pro Reihe. Nicht freigegebene Module erscheinen nirgends |
| Superadmin | Kennzahlen (Firmen, Lizenzen, Monatsumsatz, Verlängerungen), alle Firmen und Benutzer, Firma sperren, Protokoll. **Weitere Superadmins** anlegen (Stellvertretung), deaktivieren und ihnen ein neues Passwort setzen. Die Datenbank lässt den letzten aktiven Superadmin nie deaktivieren oder löschen, damit der Zugang nicht verloren geht |
| Protokoll | Jede Änderung an Firmen, Lizenzen, Benutzern und Rechten wird mit Name und Zeit festgehalten |
| Einstellungen | Nur Firmen-Admin: **Firmenlogo** (PNG, JPG oder SVG; erscheint automatisch oben rechts auf Rechnungen, Offerten und Zahlungserinnerungen und oben links auf Rapporten), Standard «Rapport mit Rechnung» oder «ohne Rechnung», Stundenansatz, Anfahrtspauschale, MWST, Angaben für Rechnungen (IBAN, MWST-Nr., Zahlungsfrist), Sollzeit pro Woche |

### Module (Etappe 3)

| Modul | Umfang |
|---|---|
| Kunden | Drei Kundenarten: **Liegenschaftskunde** (z. B. Verwaltung: einmal erfasst, danach nur neue Liegenschaften als Einsatzorte), **Privatperson**, **Unternehmen**. Kein Kunde doppelt: gleicher Name + PLZ wird von der Datenbank abgelehnt, ähnliche Namen (auch «ae» statt «ä», ohne «AG»), gleiche Telefonnummer oder E-Mail zeigen «Diesen verwenden». **Dokumente** pro Kunde: Rapporte nach jedem Einsatz (Titel mit Strasse und Datum), eigene Uploads (Verträge, Offerten), dazu Rechnungen und Offerten für Personen mit Buchhaltungs-Zugriff |
| Einsatzplanung | Wochenboard (Mitarbeitende untereinander), Tagesansicht als **Zeitleiste** (Mitarbeitende untereinander, ihre Termine rechts davon auf der Zeitachse, mit Arbeitszeit und Pausen aus der Personalplanung; am Computer passt der ganze Tag in die Breite, auf dem Handy waagrecht blättern), **Reihenfolge der Mitarbeitenden** frei wählbar: Namen links gedrückt halten (Maus: drücken und ziehen) und nach oben oder unten ziehen, gilt für Woche und Tag und wird pro Person gespeichert, «Neuer Auftrag»: Kunde suchen oder direkt neu erfassen (wird sofort in der Kundendatenbank gespeichert), Einsatzort wählen oder neu (gleiche Adresse wird wiederverwendet), Kontaktperson vor Ort, Überschneidungswarnung, **mehrere Mitarbeitende pro Termin** (eine verantwortliche Person und «Weitere Mitarbeitende» per Klick, z. B. für Arbeiten zu zweit; der Auftrag steht bei allen im Wochenplan, in der Zeitleiste und auf der Tageskarte mit «mit …», alle sehen ihn unter «Meine Einsätze», melden den Status und dürfen den Rapport abschliessen; Überschneidungswarnung für jede eingeteilte Person), **Rapport mit oder ohne Rechnung** pro Auftrag (nur Disposition/Admin darf das ändern). **Tageskarte** unter dem Plan: alle Termine des gewählten Tages vom ersten bis zum letzten als nummerierte Punkte auf der Landeskarte (swisstopo), pro Person in eigener Farbe und als Linie in zeitlicher Reihenfolge ab der Firmenadresse, dazu die **Pausen** aus der Personalplanung, freie Zeit, Überschneidungen und Luftlinie in km; Personen einzeln wählbar, «Google Maps» für die Fahrstrecke. «Meine Einsätze» zeigt dem Techniker seine eigene Route des Tages auf der Karte und die Pausen zwischen den Einsätzen. **Verschieben**: Auftrag mit der Maus ziehen oder auf Handy und Tablet kurz gedrückt halten und ziehen, loslassen = gespeichert (andere Person, anderer Tag; in der Zeitleiste nach links oder rechts auch andere Uhrzeit). Bei einem Auftrag zu mehreren wird nur die Person ersetzt, aus deren Zeile man ihn zieht; die übrigen bleiben eingeteilt. Nur wer in der Einsatzplanung «bearbeiten» darf, kann Termine verschieben und die Reihenfolge ändern. Termine immer im **15-Minuten-Takt** (z. B. 15:00, 15:15, 15:30, 15:45, 16:00). **Erledigt** = Rapport erfassen (Arbeiten, Befund, Material, Unterschrift): PDF wird beim Kunden unter «Dokumente» abgelegt, bei «mit Rechnung» entsteht ein Rechnungsentwurf (Arbeitszeit × Stundenansatz, bei mehreren Mitarbeitenden pro Person, z. B. 1½ Std. zu zweit = 3 Std.; Anfahrt, Material zum Verkaufspreis, MWST; der Entwurf lässt sich vor dem Versand anpassen) |
| Monitoringpläne & Karten | Gebäudeplan oder Karte hochladen (Bild oder PDF), Köderboxen klein/mittel/gross, Tunnelfalle, T-Rex klein/gross und **beliebig viele eigene Artikel** (Name, Kürzel für die Nummer, Form, Farbe; ausblenden statt löschen, solange sie in Plänen stehen) setzen. Beschriftung mit Linie frei ziehbar, mit jedem Werkzeug und **auch neben den Plan** (die Ansicht wandert am Rand mit), der Punkt bleibt fest. Kontrollflächen als Polygon zeichnen, Status OK/Befall/Defekt, **mehrere Fotos pro Falle mit Aufnahmedatum** (Verlauf über alle Kontrollen, gross ansehen, blättern, Bemerkung). **PDF für den Kunden** mit dem ganzen Plan, allen Beschriftungen, Legende, Fallenliste und Fotos der letzten Kontrolle; auf Wunsch im Kundendossier abgelegt, auf dem Handy direkt teilen. Drucken |
| Personalplanung | Schichtplan mit **Tages-, Wochen- und Monatsansicht**. Der Admin gibt Teamleiter/innen das Recht «Personalplanung: Darf bearbeiten» (Vorlage «Teamleiter/in»). Teamleiter legen **Gruppen** an (z. B. Gruppe A, Gruppe B), nehmen Mitarbeitende auf und planen sie ein; der Admin bestimmt auf Wunsch die Leitung jeder Gruppe. **Schichtarten** als Vorlage (z. B. F = Frühschicht 06:00–14:30, N = Nachtschicht über Mitternacht) mit Standardpausen. **Pausen** pro Schicht: wann und wie lange (bis 6 pro Schicht), auch nach Mitternacht. «Einteilen»: mehrere Personen über Tage, Wochen oder einen Monat (Wochentage wählbar, bestehende ersetzen oder überspringen), «Vorwoche übernehmen», Drucken. Niemand wird doppelt eingeplant (auch nicht über Mitternacht). Eingeplant werden nur aktive Zugänge mit Login und Lizenz. **Mitarbeitende sehen nur ihren eigenen Plan** (Woche, Monat, nächste Schicht auf der Startseite), Teamleiter nur ihre Gruppen, der Admin alle (auch «Ohne Gruppe») |
| Zeiterfassung | Stempeluhr, Zeit nachtragen, Wochenübersicht mit Soll/Ist/Saldo, Teamansicht und CSV für den Lohn (mit «bearbeiten») |
| Lagerverwaltung | Artikel mit Einstands- und Verkaufspreis, Mindestbestand, Entnahme/Zugang/Inventur, Nachbestellliste, Material direkt im Auftrag buchen (kommt auf Rapport und Rechnung) |
| Interne Nachrichten | Firmenchat, Gruppen (Admin bestimmt Mitglieder), Direktchats, ungelesene Nachrichten im Menü und auf der Kachel |
| Fahrzeugverwaltung | Kennzeichen (wird zu «ZH 123 456» formatiert), Fahrer/in, Kilometerstand, nächste MFK und nächster Service mit Ampel (30 Tage vorher gelb, danach rot), Fahrzeugausweis als Foto oder PDF, Protokoll (Service, MFK, Reparatur) mit Kosten. «Service / MFK erfassen» schlägt den nächsten Termin vor und aktualisiert Kilometerstand und Fälligkeit. Mitarbeitende ohne «bearbeiten» sehen ihr eigenes Fahrzeug im Filter «Mein Fahrzeug» |
| Maschinenverwaltung | Geräte mit Seriennummer, Standort, zuständiger Person, Wartungsintervall in Monaten, Anleitung oder Prüfprotokoll als Datei, Wartungsprotokoll mit Kosten, nächster Termin wird vorgeschlagen |
| Mitarbeiterbereich | Jede Person lädt ihre Dokumente selbst hoch (auch als Handy-Foto): Betreibungs- und Strafregisterauszug (alle 12 Monate), Führerausweis und weitere. Ältere Versionen bleiben sichtbar. Nur die Person selbst und Personalverantwortliche («bearbeiten») sehen die Dokumente. Team-Übersicht als Matrix: Fehlt / Läuft ab / Abgelaufen, Filter «Nur mit Handlungsbedarf», Hochladen für andere |
| Buchhaltung | Offerten und Rechnungen mit Positionen (Arbeitszeit, Anfahrt, Material aus dem Lager), MWST, Rundung auf 5 Rappen. Rechnungsnummer automatisch (R-2026-001 …). Status Entwurf → Versendet → Bezahlt, «Überfällig» automatisch. Entwürfe aus dem Rapport lassen sich bearbeiten; versendete Rechnungen sind gesperrt. PDF mit **Swiss QR-Zahlteil** (IBAN oder QR-IBAN aus den Einstellungen, Referenz SCOR bzw. QRR), Zahlungserinnerung als PDF, Offerte → Rechnung mit einem Klick, CSV für Treuhand/bexio. Direkte bexio-Anbindung ist vorbereitet |
| Startseite | Feld «Fällig»: MFK, Service, Wartung, eigene fehlende oder ablaufende Dokumente, überfällige Rechnungen. Jede Person sieht nur, was zu ihren Modulen und Rechten gehört |

Ein früher Klick-Prototyp liegt in `referenz/klick-prototyp-v0/`.

## Sicherheit: wo die Regeln stehen

Alle Regeln gelten **in der Datenbank**, nicht nur in der Oberfläche. Wer an der App vorbei direkt auf die Datenbank zugreift, kommt nicht weiter.

- `supabase/migrations/0001_grundgeruest.sql`: Tabellen, Row Level Security (jede Firma sieht nur sich selbst) und Trigger für Lizenzgrenze, Schutz vor Rechte-Ausweitung, Protokoll.
- `supabase/functions/trick2-admin/`: Logins anlegen und Passwörter setzen. Das braucht den geheimen Service-Schlüssel, deshalb läuft es auf dem Server von Supabase und nie im Browser.
- `supabase/migrations/0002_module.sql`: Tabellen und Regeln der Module, z. B. «nur mit Recht auf das Modul», «persönliche Dokumente sieht nur die Person selbst und wer im Mitarbeiterbereich bearbeiten darf», private Dateiablage pro Firma.
- `supabase/migrations/0003_personalplanung.sql`: Gruppen, Schichtarten, Schichten mit Pausen. Teamleiter sehen und planen nur die Mitglieder ihrer Gruppen, Mitarbeitende nur ihre eigenen Schichten; Pausen müssen in der Schicht liegen, niemand wird doppelt eingeplant. Dazu der Schutz «mindestens ein aktiver Superadmin».
- `supabase/migrations/0004_firmenlogo.sql`: Firmenlogo in den Einstellungen. Das Logo liegt im eigenen Firmenordner (`<firma>/shared/`), alle der Firma dürfen es laden (für Rapporte und Rechnungen), ändern und löschen darf es nur ein Admin.
- `supabase/migrations/0005_karte_takt.sql`: Koordinaten der Einsatzorte für die Tageskarte (werden beim ersten Anzeigen über die amtliche Adresssuche gesucht und gespeichert; ändert sich die Adresse, wird neu gesucht) 15-Minuten-Takt für Termine (bestehende Zeiten werden einmalig auf die Viertelstunde gerundet) und Tabelle `planner_prefs` für die eigene Reihenfolge der Mitarbeitenden (jede Person sieht und ändert nur ihre eigene).
- `supabase/migrations/0006_team.sql`: mehrere Mitarbeitende pro Auftrag (`team_ids`, höchstens 20 weitere). Die Datenbank räumt die Einteilung selbst auf (keine Doppelten, ohne verantwortliche Person wird die erste eingeteilte verantwortlich) und lässt nur Personen der eigenen Firma zu. Alle Eingeteilten dürfen Status und Rapport melden, ändern aber ohne Recht «bearbeiten» weder Einteilung noch Zeit. Beim Abschliessen zählt die Arbeitszeit auf dem Rechnungsentwurf pro Person. Wird ein Login im Supabase-Dashboard gelöscht, verschwindet die Person aus allen Teams; war sie verantwortlich, übernimmt die nächste eingeteilte Person (vorher verhinderte die Auftragssperre das Löschen eines Logins mit Aufträgen).
- `supabase/migrations/0007_monitoring_artikel_fotos.sql`: eigene Artikel pro Firma (`plan_articles`; jede Firma startet mit den 6 bisherigen, neue Firmen bekommen sie automatisch) und Fotos pro Falle mit Aufnahmedatum (`plan_item_photos`, Dateien privat unter `<Firma>/shared/`). Die Datenbank prüft Kürzel (1–5 Zeichen, pro Firma eindeutig), Namen, Farbe und Form, lässt keinen Artikel löschen, der in einem Plan steht, nimmt für Fallen nur Pläne und Artikel der eigenen Firma an und erlaubt bei Fotos nachträglich nur Datum und Bemerkung zu ändern. Fotos sehen alle mit Monitoring, hochladen und löschen nur mit «bearbeiten». Wird eine Falle gelöscht, verschwinden ihre Fotos mit.
- `npm run test:db` prüft 36 Regeln des Grundgerüsts, 68 der Module und 55 der Personalplanung und des Superadmins, 17 des Firmenlogos, 26 der Tageskarte, des 15-Minuten-Takts und der Reihenfolge, 20 für mehrere Mitarbeitende pro Auftrag sowie 36 für eigene Artikel und Fotos gegen eine echte Postgres-Datenbank (PGlite), z. B. «Admin kann niemanden zum Superadmin machen», «Gesperrte Firma: Admin hat keine Rechte mehr» oder «Teamleiterin sieht keine Schichten fremder Gruppen».

## Einrichten (einmalig, ca. 20 Minuten, kostenlos)

### 1. Supabase-Projekt
1. Auf [supabase.com](https://supabase.com) ein Konto und ein Projekt anlegen (Free Plan, Region *Central EU (Zürich)* oder *Frankfurt*).
2. **SQL Editor** → Inhalt von `supabase/migrations/0001_grundgeruest.sql` einfügen → *Run*. Danach gleich mit `0002_module.sql` (Tabellen der Module, Regeln, Dateiablage), `0003_personalplanung.sql` (Personalplanung, Superadmin-Schutz), `0004_firmenlogo.sql` (Firmenlogo) `0005_karte_takt.sql` (Tageskarte, 15-Minuten-Takt, Reihenfolge der Mitarbeitenden) `0006_team.sql` (mehrere Mitarbeitende pro Auftrag) und `0007_monitoring_artikel_fotos.sql` (eigene Artikel, Fotos pro Falle). Bei einer bestehenden Installation genügen die noch fehlenden Dateien, z. B. nur `0007_monitoring_artikel_fotos.sql`.
   Der private Speicher-Bucket `files` wird von `0002_module.sql` angelegt (Gebäudepläne, Dokumente).
3. **Authentication → Sign In / Providers → Email**: *Allow new users to sign up* **ausschalten**. Logins entstehen nur über Trick2.
4. **Authentication → URL Configuration**: *Site URL* auf die Adresse der App setzen (zuerst `http://localhost:5173`, später die echte Adresse) und dieselbe Adresse unter *Redirect URLs* eintragen. Dorthin führt der Link aus der E-Mail «Passwort vergessen»; Trick2 fragt dann nach einem neuen Passwort.

### 2. Edge Function hochladen
Mit der [Supabase CLI](https://supabase.com/docs/guides/cli):
```bash
npx supabase login
npx supabase link --project-ref <projekt-ref>
npx supabase functions deploy trick2-admin
```
Die Schlüssel (`SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`) stellt Supabase der Function automatisch bereit. Nichts davon gehört in den Code.
Nach einem Update von Trick2 die Function mit demselben Befehl erneut hochladen (neu z. B. «weiteren Superadmin anlegen»).

### 3. Superadmin anlegen (Ihr eigener Zugang als Softwareinhaber)
1. **Authentication → Users → Add user**: Ihre E-Mail und ein starkes Passwort, *Auto Confirm User* anhaken.
2. **SQL Editor**: Inhalt von `supabase/superadmin_anlegen.sql` einfügen, oben `v_email` und `v_name` anpassen → *Run*.
   Das Skript darf mehrmals laufen und aktiviert einen versehentlich deaktivierten Superadmin wieder.
3. In der App anmelden → *Alle Benutzer* → **+ Superadmin**: eine **Stellvertretung** anlegen (zweite Person oder eine zweite eigene E-Mail-Adresse). So bleibt der Zugang erhalten, auch wenn ein Passwort vergessen geht.

Passwort vergessen? Auf der Anmeldeseite «Passwort vergessen?» wählen, oder die Stellvertretung setzt unter *Alle Benutzer → Passwort* ein neues. Notfalls im Supabase-Dashboard unter *Authentication → Users* ein neues Passwort setzen.
Ab jetzt legen Sie in der App unter *Übersicht → + Unternehmen* Firmen samt Admin an.

### 4. App starten
```bash
cp .env.example .env      # Project URL und anon/publishable key eintragen (Settings → API)
npm install
npm run dev               # http://localhost:5173
```
Der *anon key* darf im Browser stehen; geschützt wird über die Regeln in der Datenbank.
Den *service_role key* nie in `.env` oder in den Code schreiben.

### 5. Online stellen mit GitHub und Render (gratis)
Render baut die App aus dem GitHub-Repository und stellt sie als *Static Site* online. Datenbank, Login und Dateien bleiben bei Supabase (Gratis-Stufe), Render liefert nur die App aus. Ein Server oder eine Datenbank bei Render ist nicht nötig.

1. **GitHub**: Neues Repository anlegen (z. B. `trick2`, am besten *Private*) und den Inhalt dieses Ordners hochladen. `node_modules`, `dist`, `.env` und ZIP-Dateien schliesst `.gitignore` automatisch aus.
2. **Render** ([render.com](https://render.com), mit dem GitHub-Konto anmelden): *New → Blueprint* → Repository wählen. Render liest `render.yaml` und legt die Static Site *trick2* an.
3. Render fragt nach zwei Werten aus Supabase (*Project Settings → API*):
   - `VITE_SUPABASE_URL` = Project URL
   - `VITE_SUPABASE_ANON_KEY` = anon / publishable key
   Den *service_role key* nie bei Render oder im Code eintragen.
4. *Apply*: Nach 1–2 Minuten läuft Trick2 unter `https://trick2-xxxx.onrender.com`. Eine eigene Domain lässt sich unter *Settings → Custom Domains* verbinden (gratis, mit https-Zertifikat). Beim Domain-Anbieter dazu einen A-Eintrag für die Domain auf `216.24.57.1` und einen CNAME für `www` auf die onrender-Adresse setzen, AAAA-Einträge der Domain löschen, MX- und TXT-Einträge (E-Mail) stehen lassen. Trick2 läuft so unter **https://trick2.com**; die alte Adresse `trick2-app.onrender.com` leitet in `index.html` automatisch dorthin weiter (bei einer anderen Installation diese zwei Adressen dort anpassen oder die Zeilen entfernen).
5. In Supabase unter *Authentication → URL Configuration* die Adresse der App (eigene Domain bzw. Render-Adresse) als *Site URL* und unter *Redirect URLs* eintragen, z. B. `https://trick2.com/**` (sonst funktioniert «Passwort vergessen» nicht).

Danach genügt ein Push auf GitHub: Render baut und veröffentlicht automatisch neu. In `render.yaml` stehen auch die Umleitung aller Pfade auf `index.html` (nötig für Links wie `/m/personalplanung`) und die Cache-Regeln, damit Updates sofort ankommen.

Andere Gratis-Anbieter gehen genauso (Cloudflare Pages, Netlify, Vercel): Build-Befehl `npm run build`, Ausgabeordner `dist`, die zwei Umgebungsvariablen setzen, alle Pfade auf `index.html` umleiten.

Auf dem Handy: Seite öffnen → *Zum Home-Bildschirm* → Trick2 startet wie eine App.

## Demo ohne Server
Ohne `.env` läuft die App mit erfundenen Beispieldaten im Browser (öffentliches Demo-Passwort `demo1234`, nur für die Demo-Zugänge). Demo-Daten bleiben nur in diesem Browser; für echte, geräteübergreifende Daten braucht es Supabase. Auf der Anmeldeseite stehen Schnellzugänge für Superadmin, Firmen-Admin, Disponentin (Teamleiterin Gruppe A), Techniker und Lernende. Teamleiterin der Gruppe B: `lea.brunner@muster-sb.ch` mit demselben Demo-Passwort.
```bash
npm run build:demo        # Ordner dist-demo/, öffnet auch als einzelne Datei
```

## Prüfen
```bash
npm run typecheck         # TypeScript
npm run test:db           # Datenbank-Regeln (Grundgerüst, Module, Personalplanung, Superadmin-Skript, Firmenlogo, Tageskarte/Takt, mehrere Mitarbeitende, Artikel und Fotos) gegen PGlite
npm run test:unit         # Rechnungslogik (Beträge, Rundung, IBAN, QR-Code), Schichtlogik (Pausen, Mitternacht, Kalender) und Tagesroute (Reihenfolge, Pausen, 15-Minuten-Takt)
npm run test:demo         # Klicktests im Browser (braucht: npm i -D playwright && npx playwright install chromium)
```
Klicktests: `demo-klicktest` (Grundgerüst, Rechte), `module-klicktest` (Kunden, Einsatzplanung, Monitoring), `block2-klicktest` (Zeit, Lager, Nachrichten), `rapport-klicktest` (Kundenarten, Kunde im Auftrag, Doppel-Schutz, Rapport mit Unterschrift auf dem Handy, PDF beim Kunden, Rechnungsentwurf, Einstellungen), `block3-klicktest` (Fahrzeuge, Maschinen, Mitarbeiterbereich, Buchhaltung mit QR-Rechnung, Zahlungserinnerung, Offerte → Rechnung, CSV), `planung-klicktest` (Personalplanung als Teamleiterin, Admin und Mitarbeiter auf dem Handy: Schicht mit Pausen, Überschneidung über Mitternacht, Tag/Woche/Monat, Einteilen, Vorwoche übernehmen, Gruppen, Schichtarten), `konto-klicktest` (Superadmin-Stellvertretung, deaktivieren, Passwort setzen und ändern), `handy-breite-klicktest` (jede Seite für Admin, Mitarbeiter und Superadmin passt auf den Handy-Bildschirm, ohne Herauszoomen), `logo-klicktest` (Firmenlogo hochladen, ersetzen, entfernen; Logo auf Rechnung, Offerte und Rapport des Technikers), `datei-klicktest` (Dateiauswahl öffnet sich auch in Browsern, die einen Klick per Skript blockieren, z. B. Firefox oder Samsung Internet auf Android; Tastatur, Ziehen und Ablegen, Bilder ohne Dateityp; nach der Rückkehr aus Bildauswahl oder Kamera bleibt der Dialog offen), `karte-klicktest` (Tageskarte mit Punkten, Linie und Pausen, Personen einzeln, Termin auf der Karte zeigen; Zeitleiste mit Namen links und Terminen rechts; mit der Maus auf einen anderen Tag, eine andere Person und Uhrzeit ziehen; auf dem Handy gedrückt halten und ziehen, kurz wischen blättert nur, kurz tippen öffnet; Reihenfolge der Mitarbeitenden per Ziehen am Namen, mit Maus und Finger, bleibt nach dem Neuladen; 15-Minuten-Auswahl; eigene Route des Technikers), `team-klicktest` (Auftrag zu dritt erfassen mit Überschneidungswarnung; erscheint bei allen im Wochenplan, in der Zeitleiste und auf der Tageskarte; aus der Zeile einer Person auf eine andere ziehen ersetzt nur diese Person; weitere Person abwählen; Techniker als weitere Person sieht den Auftrag auf dem Handy, schliesst den Rapport ab, Rechnung mit Stunden pro Person), `umleitung-klicktest` (alte Render-Adresse leitet mit Pfad und Link-Angaben auf trick2.com weiter, die App startet dort nie), `monitoring-klicktest` (Beschriftung bei gewähltem Artikel über und neben den Plan ziehen, Ansicht wandert am Rand mit, Punkt bleibt fest, nach dem Neuladen ist alles im Bild; eigenen Artikel mit Stern und Farbe anlegen, Kürzel-Vorschlag, doppeltes Kürzel, benutzten Artikel ausblenden statt löschen, Nummern FL001/FL002; zwei Fotos auf einmal mit Datum hochladen, Verlauf nach Datum, gross ansehen und blättern; PDF mit Plan, Liste und Fotos, Text im PDF geprüft, Ablage im Kundendossier; Falle löschen entfernt auch die Fotodateien; Mitarbeiter mit Leserecht sieht Fotos, ändert nichts; auf dem Handy mit dem Finger ziehen). Mit der Umgebungsvariable `SHOTS=<ordner>` speichern die Tests Bildschirmfotos und PDFs.

## Grenzen der Gratis-Stufen
- Supabase Free (Stand 2025, aktuell auf supabase.com/pricing prüfen): 500 MB Datenbank, 1 GB Dateien, 50'000 aktive Benutzer pro Monat. **Ein Projekt pausiert nach 7 Tagen ohne Zugriff**; im Dashboard mit einem Klick wieder starten. Für den echten Betrieb mit Kunden später auf *Pro* wechseln.
- Ein Rapport-PDF ist rund 5–10 KB gross (wird im Browser erstellt, kein Zusatzdienst nötig). 1 GB reicht damit für über 100'000 Rapporte.
- Rechnungen mit QR-Zahlteil entstehen ebenfalls im Browser (rund 12 KB, mit jsPDF und qrcode-generator, beide MIT-Lizenz). Es braucht keinen kostenpflichtigen Dienst; den QR-Code liest jede Banking-App.
- Tageskarte ohne Kosten und ohne Schlüssel: Landeskarte und amtliche Adresssuche des Bundes (swisstopo / geo.admin.ch, Quellenangabe «© swisstopo» wird angezeigt) mit der Kartenbibliothek Leaflet (BSD-Lizenz). Die Linien zeigen die Reihenfolge als Luftlinie; die genaue Fahrstrecke öffnet Google Maps (Link, kostenlos). Gefundene Koordinaten werden am Einsatzort gespeichert, jede Adresse wird also nur einmal gesucht.
- Die eingebauten E-Mails von Supabase (Passwort vergessen) sind auf wenige pro Stunde begrenzt. Für mehr einen eigenen Mail-Versand (SMTP) eintragen, z. B. ein Postfach beim Domain-Anbieter (Supabase → Authentication → SMTP: Host, Port, Benutzer und Passwort des Postfachs). Erst danach lassen sich die E-Mail-Texte ändern: die deutschen Vorlagen liegen in `supabase/email/` (Betreff jeweils in der ersten Zeile).

## Verkaufen und später auf einen eigenen Server umziehen
- **Abos und Lizenzen** sind eingebaut: Der Superadmin legt eine Firma mit Admin an, setzt Status (Test / Aktiv / Gesperrt), Abo-Ende, Anzahl Lizenzen und Preis pro Lizenz. Die Firma kann nie mehr aktive Benutzer haben als Lizenzen; braucht sie mehr, erhöht der Superadmin die Zahl. 30 Tage vor dem Abo-Ende zeigt die Übersicht «Verlängern»; gesperrt wird von Hand, eine gesperrte Firma kommt nicht mehr hinein, ihre Daten bleiben erhalten. Das Geld selbst kommt per Rechnung (z. B. mit der eingebauten QR-Rechnung); eine automatische Kartenzahlung ist nicht eingebaut, weil Zahlungsanbieter Gebühren pro Zahlung verlangen.
- **Vor dem Verkauf**: Im Gratis-Plan von Supabase gibt es **keine automatischen Sicherungen**, und ein Projekt pausiert nach einer Woche ohne Zugriff (Daten bleiben erhalten, aktuell auf supabase.com/pricing prüfen). Für echte Kundendaten deshalb regelmässig sichern oder auf *Pro* wechseln (tägliche Sicherungen, pausiert nie). Dazu gehören AGB, Datenschutzerklärung und ein Auftragsverarbeitungsvertrag nach dem Schweizer Datenschutzgesetz (nDSG); die Daten liegen in der Region Zürich.
- **Umzug ohne Datenverlust** (zu Supabase Pro, einem anderen Supabase-Projekt oder einem gemieteten Server mit selbst betriebenem Supabase): Mit der Supabase-Kommandozeile Rollen, Aufbau und Daten sichern (`supabase db dump --db-url … --role-only`, dann ohne Zusatz, dann `--data-only --use-copy`) und im neuen Projekt mit `psql` einspielen, wie in der Anleitung «Restore a Platform Project to Self-Hosted» auf supabase.com beschrieben. Die Logins (`auth.users`) sind dabei, die **Passwörter bleiben gültig**; nur einmal neu anmelden. Die Dateien im Speicher `files` (Pläne, Rapporte, Dokumente, Logos) separat herunterladen und hochladen, die Edge Function `trick2-admin` neu veröffentlichen. Die App selbst ist eine statische Webseite: neue Supabase-Adresse und Schlüssel in `VITE_SUPABASE_URL` und `VITE_SUPABASE_ANON_KEY` eintragen, neu bauen, fertig. Den Umzug zuerst mit einer Kopie testen und dann in einem kurzen Wartungsfenster (z. B. am Sonntagabend) umschalten. Mit einer eigenen Domain (z. B. app.ihrefirma.ch) merken die Kunden vom Umzug nichts.

## Ordner
```
src/
  lib/            Typen, Module, Formatierung (Fr., Datum), Backend Supabase + Demo
  auth/           Anmeldestatus
  components/     Rahmen mit Navigation, Logo, Icons, Schalter, Dialoge
  pages/          Anmelden, Start mit Kacheln, Modul-Seite, Konto (Passwort ändern / neu festlegen)
  modules/        Kunden, Einsatzplanung, Monitoring, Zeiterfassung, Lager, Nachrichten,
                  Fahrzeuge + Maschinen (flotte/), Mitarbeiterbereich (personal/), Buchhaltung,
                  Personalplanung (planung/)
  pages/admin/    Mitarbeiter & Rechte (Firmen-Admin)
  pages/superadmin/ Übersicht, Firma, Alle Benutzer, Protokoll
supabase/         Datenbank-Skripte (migrations/), Superadmin-Skript und Edge Function
public/           Favicon (passt sich hellem/dunklem Browser an) und App-Icons
brand/            Logo als SVG und PNG, transparent (Marineblau, Weiss, currentColor)
tests/            Datenbank-Regeln, Rechnungslogik und Klicktests
referenz/         Früher Klick-Prototyp (Planeditor, Dispo-Board) als Vorlage
```

## Farben
Weiss `#FFFFFF` · Hellblau `#EAF2FE` · Blau `#2563EB` · Marineblau `#12294A`
Schriften: Space Grotesk (Titel), Inter (Text).
