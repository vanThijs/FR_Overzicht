# Ritten-overzicht – Frenskes

Static year-overview site for the club's group rides, built from the Routes app backup.
Everything a visitor can see is encrypted with one club password; the repo and GitHub Pages
site can be public.

```
FietsJaaroverzicht\
├─ Routes_Backup\          ← unzipped Routes backup (stays local, never in git)
├─ Extra_GPX\              ← GPX files added via the management page (local, never in git)
└─ repo\                   ← this folder = the git repository
   ├─ site\                ← the website (GitHub Pages serves this folder)
   │  └─ data\*.enc.js     ← encrypted data, generated
   ├─ tools\build_data.py  ← Routes_Backup → site\data (filter, dedupe, stats, encrypt)
   ├─ config\club.json     ← which rides count, overrides
   ├─ setup\site.yml       ← GitHub workflow, move to .github\workflows\ (step 4)
   ├─ build.bat            ← rebuild data, optionally publish
   ├─ beheer.bat           ← management page on your PC (tools\manage\)
   └─ preview.bat          ← open the site locally
```

## What the build does
- Takes every recording in `Routes_Backup\recordings` whose route name starts with **FR** or **Frenskes**
  (pattern in `config\club.json`).
- **Duplicates**: a recording's folder name is its start time, so the same ride in a newer backup is
  counted once. Two recordings of the same route on the same day with < 3 h between them are merged.
  Rides under 5 km are skipped.
- Computes distance, climbing (from smoothed GPS elevation, with glitches removed), moving time vs.
  pauses, top speed (GPS spikes filtered), steepest 500 m, longest stop, furthest point.
- Simplifies each track to ~8 m precision (500 MB → ~1.5 MB) and writes one encrypted file per year.

## First-time setup

**1. Password** – copy `secrets.local.example.json` to `secrets.local.json` and fill in a strong
club password (at least 12 characters: the encryption is only as strong as the password) and the
`report_email` that receives "this ride doesn't belong here" e-mails.
This file is git-ignored.

**2. Build** – needs Python 3.10+ (python.org, tick "Add to PATH"). Double-click `build.bat`,
answer `n` to publishing for now. Then `preview.bat` to look at the site (it starts a small local web server
on http://localhost:8765; map tiles don't load from a file opened straight from disk).

**3. GitHub repo** – create a new (public) repository on GitHub, then in this `repo` folder:
```
git init -b main
git add .
git commit -m "Ritten-overzicht"
git remote add origin https://github.com/vanThijs/FR_Overzicht.git
git push -u origin main
```
(Tip: OneDrive and `.git` folders mostly get along, but pause syncing if git ever complains about locked files.)

**4. Workflow** – create the folder `.github\workflows\` and move `setup\site.yml` into it
(or on GitHub: *Add file → Create new file*, name `.github/workflows/site.yml`, paste the contents). Commit and push.

**5. GitHub settings** – *Settings → Pages → Build and deployment → Source*: **GitHub Actions**.
The next push (or *Actions → Run workflow*) publishes the site at `https://<you>.github.io/<repo>/`.
GitHub never needs the password: the data is encrypted on your PC before it is pushed.
https://<you>.github.io/<repo>/
https://vanThijs.github.io/FR_Overzicht/


## Routine: new rides
1. Unzip the new Routes backup over `FietsJaaroverzicht\Routes_Backup` (duplicates are handled).
2. Double-click `build.bat`, answer `j` → data is rebuilt, committed and pushed; the site updates within ~2 minutes.

## Management page (beheer)
Double-click **`beheer.bat`**: it opens http://localhost:8765/beheer/ on your PC only (the page lives in
`tools\manage\`, which is never published). There you can:
- see every recording from the backup, filtered by year and status, or **paste a ride ID** from a report e-mail;
- **Verwijderen / Terugzetten** a group ride;
- tab **Genegeerd (zonder FR/Frenskes)**: every Routes recording that is ignored because the tag is missing,
  with ★ on likely club rides; **Toch meenemen** adds it;
- give a route a nicer **name on the site** (applies to every ride of that route);
- **add GPX files** (drag & drop, e.g. from Garmin or Strava). They always count as group rides and are
  stored in `FietsJaaroverzicht\Extra_GPX`. If a file overlaps in time with a ride that's already there,
  you get a warning and choose: *Bestaande houden*, *Upload houden* (the existing ride is taken out of
  the overview, not deleted) or *Beide houden*. Planned routes without timestamps are refused;
- **Opslaan & herberekenen** (writes `config\club.json` and rebuilds, ~20 s), check the result via *Site bekijken*;
- **Publiceren** (git commit + push of `site` and `config`).

Members see **"Hoort deze rit hier niet? Meld het"** in each ride panel. It opens an e-mail to
`report_email` (from `secrets.local.json`, stored only inside the encrypted data) with the ride's name,
date, distance and ID filled in; they only add a reason.

`preview.bat` starts the same local server but opens the site itself.

## Maintainer page (onderhoud)
Logging in on the site with **the club password + `_m`** (e.g. `geheim` → `geheim_m`) opens the
maintainer page *✎ Onderhoud* (plus the normal site). It lists every recording, also the ignored and
removed ones. The maintainer ticks rides on/off and can give routes a nicer name; nothing changes on
the site itself. *✉ Mailen naar Thijs* sends only the changes, as a block:
```
--- FR-OVERZICHT WIJZIGINGEN v1 ---
+ 1790060402530 | Kanne 87 | 2026-09-16
- 1796720166773 | FR Borlo 65 | 2026-12-06
~ Fr Alt Hoeselt => Alt Hoeselt
--- EINDE ---
```
Paste the whole mail into **Wijzigingen plakken** on the management page, check the preview,
*Toepassen*, then *Opslaan & herberekenen* and *Publiceren*. The list lives in `site\data\maint.enc.js`
(encrypted with password + `_m`) and is refreshed by every build.

## Android app "Frenskes GPX"
`android\` holds a small Android app (plain Java, no libraries) that sits in the **Share** menu:
a member shares a GPX from Routes (or Strava, Garmin, the Files app…), picks *Rit naar Thijs mailen*,
and the mail app opens with the address, a subject like *Ontbrekende rit: FR Borlo (26 nov 2026)*,
a short text and the GPX attached. Several files at once go in one mail.

It is built by GitHub (`.github\workflows\android.yml`, from `setup\android.yml`) on every change
in `android\`, and published as a release. Download link for members:
https://github.com/vanThijs/FR_Overzicht/releases/latest/download/frenskes-gpx.apk

One-time setup:
1. Move `setup\android.yml` to `.github\workflows\android.yml`.
2. GitHub → *Settings → Secrets and variables → Actions*, three secrets:
   - `REPORT_EMAIL`: the address the app mails to;
   - `ANDROID_KEYSTORE_B64`: contents of `FietsJaaroverzicht\android-signing\keystore.b64.txt`;
   - `ANDROID_KEYSTORE_PASSWORD`: contents of `FietsJaaroverzicht\android-signing\password.txt`.
   Keep the `android-signing` folder safe and out of git: with another key, updates won't install
   over the old app (members would have to uninstall first).
3. Push, or *Actions → Android-app bouwen → Run workflow*.

Installing (members): open the link on the phone, allow the browser to *install unknown apps* when
Android asks, install. iPhone users keep mailing the GPX by hand.

## Adjusting
- **Which rides count**: `config\club.json` → `group_ride_pattern`, or add recording IDs (folder names)
  to `include_ride_ids` / `exclude_ride_ids`. Example: the 3 rides named *W Waanrode Frenskes* are not
  included now because they don't *start* with FR/Frenskes.
- **Rename a route** for display: `"rename": {"FR_59_260_Schalkhoven-1": "FR 59 Schalkhoven"}`.
- **Change the password**: change it in `secrets.local.json`, run `build.bat` and publish.
  Members enter the new one once.

## Map background
By default the maps use OpenStreetMap tiles (no key needed; shown in muted grey so the routes stand out).
For the CARTO *Voyager* style instead, request a free key at https://carto.com/basemaps/apikey and put it in
`site\config.js` (`cartoKey`). That key is visible to anyone, so restrict it to your site's address in
the CARTO dashboard.

## Privacy and security notes
- Only code and encrypted data are public. Ride names and tracks are inside the encrypted files
  (AES-256-GCM, key from the password via PBKDF2 with 250 000 rounds).
- It is one shared password: whoever has it can read everything, and can pass it on. Change it if needed.
- Climbing metres are calculated from phone GPS elevation; on flat routes they can be somewhat higher
  than the planned value in the route name.
