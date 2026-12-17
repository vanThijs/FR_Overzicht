# How to update the ritten-overzicht

A guide for future me. The general setup is in `README.md`; this file covers the routine jobs.

Site: https://vanthijs.github.io/FR_Overzicht/

---

## 0. What's where

```
FietsJaaroverzicht\                 (OneDrive, so it is backed up)
├─ Routes_Backup\    raw recordings from the Routes app     – local only, never on GitHub
├─ Extra_GPX\        GPX files added via the management page – local only, never on GitHub
└─ repo\             the git repository = what ends up on GitHub
   ├─ beheer.bat         ← START HERE for almost everything
   ├─ build.bat          rebuild + publish without the management page
   ├─ preview.bat        view the site locally
   ├─ secrets.local.json club password + report e-mail (NOT on GitHub, keep it safe)
   ├─ config\club.json   removed/added rides, renamed routes (written by the management page)
   └─ site\              the website; site\data\ holds the encrypted ride data
```

The flow is always: **change something → Opslaan & herberekenen → check → Publiceren.**
Nothing reaches the public site until you publish.

### Needed on the PC
- **Python** (python.org, "Add to PATH" ticked). Test: `python --version` in a command prompt.
- **git** with access to github.com/vanThijs/FR_Overzicht (the first push asks you to log in).
- **`repo\secrets.local.json`** with the club password. If it's gone (new PC), copy
  `secrets.local.example.json` to `secrets.local.json` and fill in **the same password the members
  already use** plus the report e-mail address. A different password means members can't open the
  site until you give them the new one.

---

## 1. New backup from the Routes app

1. In the Routes app on the phone, make a backup, as before. It produces a zip, usually on Google Drive.
2. Download the zip and unzip it.
3. Copy the contents of its `Routes_Backup` folder **over** `FietsJaaroverzicht\Routes_Backup`
   (merge, overwrite when asked).
   - Rides that were already there are recognised and counted only once.
   - Don't empty the old folder first: if the app ever lost old recordings, they stay safe here.
4. Double-click **`beheer.bat`**. Your browser opens the management page.
5. Click **Opslaan & herberekenen** (even with nothing changed) to take the new rides in. That takes about 20 seconds.
6. Open the tab **Genegeerd (zonder FR/Frenskes)** and choose the current year. These are recordings
   that don't count because the route name doesn't start with FR or Frenskes.
   - **★ mogelijk groepsrit** marks the ones that look like club rides (Sunday morning, known route name, …).
   - Was it a group ride? Click **Toch meenemen**.
7. **Opslaan & herberekenen**, then **Site bekijken ↗** to check.
8. **Publiceren**. The site is updated within a few minutes (see section 5 to check).

A new year (e.g. 2027) appears on the site by itself as soon as it has group rides.

---

## 2. A member e-mails a missing ride (GPX attachment)

Members use the link *"Mis je een groepsrit? ✉ Stuur het GPX-bestand"* on the site.

1. Save the attached `.gpx` file somewhere (Downloads is fine).
2. Start **`beheer.bat`**, drag the file onto **GPX-bestanden toevoegen** (or click to choose it).
3. One of these happens:
   - **No duplicate** → click **Toevoegen**.
   - **"⚠ Deze rit lijkt al aanwezig"** → the ride is already there (from the Routes app or an earlier
     upload). Choose:
     - **Bestaande houden**: ignore the upload (usual choice if the ride is already fine);
     - **Upload houden**: use the uploaded file instead; the existing ride is taken out of the overview, not deleted;
     - **Beide houden**: only if they really are two different rides.
   - **"Geen opgenomen rit gevonden"** → the file is a planned route without timestamps, not a recorded
     ride. Ask the member for the recorded activity instead.
4. **Opslaan & herberekenen** → check → **Publiceren**.

Uploaded files are kept in `FietsJaaroverzicht\Extra_GPX` and always count as group rides.

---

## 3. A member reports a ride that doesn't belong

Members use *"✉ Hoort deze rit hier niet? Meld het"* in a ride's detail panel. The e-mail contains a
**Rit-ID** (a long number, or `gpx…` for uploaded rides).

1. Start **`beheer.bat`**, paste the Rit-ID in the search box.
2. Click **Verwijderen**.
3. **Opslaan & herberekenen** → check → **Publiceren**.

Changed your mind? Tab **Verwijderd** → **Terugzetten** → save → publish.
Nothing is ever deleted from `Routes_Backup` or `Extra_GPX`; removing only hides a ride.

---

## 3b. The maintainer mails a list of changes

The group's maintainer logs in on the site with **club password + `_m`** and gets the page
*✎ Onderhoud*: all rides with checkboxes and a name field. Their mail contains a block starting with
`--- FR-OVERZICHT WIJZIGINGEN v1 ---`.

1. Start **`beheer.bat`**, open **Wijzigingen plakken (mail van de onderhouder)**.
2. Paste the **whole mail** (quotes like `>` are fine) → **Controleren**.
3. The preview shows every line: *Toevoegen*, *Verwijderen*, *Hernoemen*, or why a line is skipped
   (unknown ride ID, already done). Untick what you don't want → **Toepassen**.
4. **Opslaan & herberekenen** → check → **Publiceren**.

After publishing, the maintainer's page drops the changes that are now on the site by itself.
If the list was too long for a mail link, the maintainer pastes it into the mail by hand; it works the same.
When you change the club password, the maintainer password changes with it (new password + `_m`).

---

## 4. Other changes on the management page

- **Nicer route name on the site**: type it in the column *Naam op de site*. It applies to every ride with
  that route name. Empty = original name.
- **Rides I can't find**: tab **Alle** and pick the year, or search by (part of the) name.
- Status labels: *In overzicht* (counts), *Geüpload* (added GPX, counts), *Handmatig toegevoegd*
  (tagless ride you included), *Verwijderd* (hidden), *Genegeerd* (no FR/Frenskes tag, doesn't count).
- Rides shorter than 5 km don't count; two recordings of the same route on the same day are merged.
  Both rules are in `config\club.json` (`min_distance_km`, `merge_gap_hours`).

---

## 5. Did publishing work?

1. github.com/vanThijs/FR_Overzicht → tab **Actions**: the newest run of *Site publiceren* should get a
   green tick (1–2 minutes).
2. Open the site and press **Ctrl+F5** (hard refresh). The footer shows *"Bijgewerkt …"* with the build time.

---

## 6. Changing the club password

1. Put the new password in `repo\secrets.local.json`.
2. `beheer.bat` → **Opslaan & herberekenen** → **Publiceren**. (Restart `beheer.bat` first if it was open.)
3. Tell the members. Their browser asks for the new password once.

Use at least 12 characters: the encryption is only as strong as the password.

---

## 7. When something goes wrong

| Problem | Fix |
|---|---|
| `beheer.bat` window closes immediately / "python not found" | Install Python with "Add to PATH", or reopen the command prompt after installing. |
| Page doesn't load, or an error about port 8765 | A `beheer.bat` or `preview.bat` window is already open. Close all of them and start one again. |
| **Publiceren** fails at `git push` | Read the log at the bottom of the page. Usually a login: run `git push` once in a command prompt in `repo` and log in. If it says "rejected / fetch first": run `git pull`, then publish again. |
| GitHub Actions run is red | Click the run, open the red step, read the error. Often a temporary GitHub problem: **Re-run jobs**. |
| Site shows old data | Ctrl+F5. Still old? Check the Actions run (section 5). |
| Members get "Dat wachtwoord klopt niet" | The site was built with a different password than they know: check `secrets.local.json`, rebuild and publish. |
| Map background is empty | OpenStreetMap is having trouble, or you opened `site\index.html` directly instead of via `preview.bat`. |
| git complains about locked files / `.lock` files | OneDrive is syncing at the same moment. Pause OneDrive syncing, try again. |
| A ride shows strange numbers (huge climb, crazy speed) | GPS glitch. The build filters the usual ones; if one slips through, remove that ride or ask for a better GPX. |

Never put `secrets.local.json`, `Routes_Backup` or `Extra_GPX` on GitHub. `.gitignore` and the folder
layout take care of that as long as you use `beheer.bat` / `build.bat`, or `git add -A` inside `repo`.
