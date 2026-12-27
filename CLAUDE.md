# CLAUDE.md – Bosund Umbrel Community App Store

Offentligt repo (`bosund/umbrel-app-store`) med en community-app-store til umbrelOS. Appene er afledt af Dockhand-stacks på Synology og tilpasset umbrelOS. Læs `README.md` for app-oversigt, struktur og konventioner. Denne fil samler det, der ikke står dér.

Skriv dansk i kommentarer, commit-beskeder og README. Alt i manifesterne, som brugeren ser i umbrelOS (`name`, `tagline`, `description`, `releaseNotes` og noter og navne under `folderAccess` og `environment`), skal være på engelsk eller på både dansk og engelsk (brugerens ønske 2026-12-09). `description` og `releaseNotes` har dansk først, så `———` og derefter engelsk. Taglines er på engelsk. Noter er "dansk / engelsk" på én linje. Tjek manifesterne med en YAML-parser før commit: `: ` i en tekst uden anførselstegn er ugyldig YAML, og umbrelOS springer så appen over uden at sige det.

## Regler

- **Ingen hemmeligheder, IP'er eller personlige oplysninger i repoet.** Det er offentligt. Brug `$APP_PASSWORD` (kræver `deterministicPassword: true`) og `${APP_SEED}`.
- **App-ID'er** har præfikset `bosund-` (fra `umbrel-app-store.yml`), og mappenavnet er lig med ID'et.
- **Images** fastlåses som `image:tag@sha256:…` med digestet for multi-arch-indekset (amd64 + arm64), ikke en enkelt platform.
- **`APP_HOST`** i `app_proxy` er `<app-id>_<service>_1`.
- **Data** ligger under `${APP_DATA_DIR}/data/…`. Hver datamappe har en `.gitkeep` i repoet.
- **Opdateringer kopierer kun** `docker-compose.yml`, `*.template`, `exports.sh`, `torrc`, `hooks/` og `umbrel-app.yml` til installerede apps. En ny datamappe (`data/…/.gitkeep`) når kun nye installationer. Eksisterende installationer skal have den oprettet (og evt. `chown`'et) i en idempotent `hooks/pre-start`, ellers opretter Docker den som root.
- **Porte** må ikke kollidere med `getumbrel/umbrel-apps` eller med de andre apps i denne store (se tabellen i README).
- **Linjeskift:** `.gitattributes` tvinger LF (undtagen `*.cmd`). Scripts og hooks skal være eksekverbare: `git update-index --chmod=+x <fil>`.
- **Versioner:** umbrelOS viser en opdatering, når `version` i `umbrel-app.yml` ændres. Ændres kun et hjælpe-image, får versionen en revision (`1.0.60` → `1.0.60-1`).
- **Screenshots** i `gallery/` må ikke vise personlige oplysninger (filnavne, brugere, IP'er, serienumre, logins i kommandolinjer). Tag dem med demodata eller gennem en rensende proxy. Opskriften ligger uden for repoet i arbejdsmappens `screenshots/`. Stash vises ikke.
- Commit og push kun, når brugeren beder om det.

## Ny app

1. Opret `bosund-<app>/` med `umbrel-app.yml`, `docker-compose.yml` og `data/<mappe>/.gitkeep`. Brug en eksisterende app som skabelon (fx `bosund-rustfs`).
2. Tilføj appen i `$Apps` øverst i `scripts/update-apps.ps1` (Image, TagPattern, Main, evt. Group). Databaser (Postgres, Valkey) holdes bevidst uden for scriptet.
3. Tilføj en række i README-tabellen.
4. Smoke-test lokalt (se herunder), før du committer.

## Opdatér apps

```powershell
pwsh scripts/update-apps.ps1 -DryRun          # vis hvad der ville ændres
pwsh scripts/update-apps.ps1 -App bosund-rustfs -NoPush
pwsh scripts/update-apps.ps1                  # opdatér alle automatiske apps, commit og push
pwsh scripts/update-manual-apps.ps1 -DryRun   # kun manuelle apps (i dag ingen)
```

GitHub Actions (`.github/workflows/update-apps.yml`) kører scriptet hver nat kl. 03:17 UTC og pusher direkte til main som `github-actions[bot]`. Kør `git pull` før lokale ændringer. Apps med `Manual = $true` i `$Apps` (i dag ingen; Codeg er med i den natlige kørsel siden 18-12-2026) springes over af den natlige kørsel og opdateres kun lokalt med `update-manual-apps.ps1` (eller `update-apps.ps1 -App <id>`). Scriptet henter tags fra Docker Hub/GHCR, slår multi-arch-digest op og retter compose, manifest og README. Noodle Gallery: server og machine learning skal have samme version (Group), og release notes skal læses for databasemigreringer.

**Noodle Gallery skal være en kopi af Umbrels officielle Immich-app.** Den eneste forskel må være server- og ML-imaget (plus app-ID i værtsnavne, port og manifestets tekster) og det ekstra `folderAccess`-felt `library` (skrivbart, `server:/data/library`), som brugeren har bedt om (2026-12-08), så originalerne kan ligge i en valgt mappe i Filer. Databasen er desuden Postgres 19 (`ghcr.io/immich-app/postgres:19-vectorchord1.5.0-upgrade`), mens den officielle app bruger 14 (brugerens ønske 2026-12-25). Behold `-upgrade`-varianten, så den opgraderer installationer med Postgres 14 ved start, og skift aldrig tilbage til 14: den kan ikke læse databasen. Desuden har den `implements: [immich]` og en `exports.sh` med `APP_IMMICH_SERVER_HOST`, `APP_IMMICH_DB_HOST` og `APP_IMMICH_PORT` (brugerens ønske 2026-12-09), så apps, der afhænger af `immich` (`bosund-immich-power-tools`, `bosund-immich-kiosk`), også kan bruge Noodle Gallery. Den officielle Immich har ingen `exports.sh`, så de apps skal bruge Immichs navne som standard: `${APP_IMMICH_SERVER_HOST:-immich_server_1}` osv. Når den officielle app ændres (Postgres-/Valkey-image, miljøvariabler, `folderAccess`), skal ændringen også laves her. Den officielle app kan læses på Umbrel i `~/umbrel/app-stores/getumbrel-umbrel-apps-github-*/immich/`. Dens `hooks/pre-start` er bevidst ikke kopieret: migreringen til v1.136 kører `app start immich` og ville sætte Immich-images ind i Noodle Gallerys compose.

## Lokal smoke-test (Docker Desktop på Windows)

1. Kopiér app-mappen til scratchpad.
2. Slet alle `.gitkeep` i kopien. umbrelOS gør det samme, og ellers fejler fx Postgres' initdb ("directory not empty").
3. Fjern `app_proxy`, og publicér tjenestens `APP_PORT` på localhost.
4. Kør med Umbrel-agtige containernavne:
   ```bash
   APP_DATA_DIR=$PWD APP_PASSWORD=test APP_SEED=test \
     docker compose --compatibility -p <app-id> up -d
   ```

## Faldgruber

- Filer fra en Windows-checkout kan have CRLF. Tjek scripts med `file`.
- Docker-in-Docker (Dockhand) kan ikke bruge et Windows-bind-mount på Docker Desktop (overlayfs/9p chmod-fejl). Test med et navngivet volume.
- Docker 29 dind flyttede `xtables-nft-multi` til `/usr/sbin`. Dockhands `entrypoint.sh` slår stien op.
- Umbrels datamapper ejes af `1000:1000`. Images, der kører som en anden bruger, skal have `user: "1000:1000"`.
- RustFS' konsol ligger på `/rustfs/console/` (roden giver S3 403), derfor `path` i manifestet.
- `bosund-duplicati` findes, fordi den officielle Duplicati kun mounter ejerens home. umbrelOS 2.1 har andre brugeres filer under `members/<bruger>/home`. Apps, der skal se alle brugere (`bosund-duplicati`, `bosund-cloudcmd`), mounter `${UMBREL_ROOT}/data/storage` (ejerens home) og `${UMBREL_ROOT}/members`. Duplicati samler sine mounts under `/kilder` (`Ejer`, `Brugere`, `Apps:ro` og `Umbrel:ro`, som er hele `${UMBREL_ROOT}` af hensyn til `umbrel.yaml`, der gemmes ved at blive erstattet). `HOME=/kilder` får mappevælgeren til at vise `/kilder` som "Home" øverst. Containerens Linux-mapper kan ikke skjules: Duplicatis filesystem-API lister altid `/`. Kilder valgt via genvejen gemmes som `%HOME%/…`, så `HOME` skal blive stående.
- Codeg: `security_opt` og `hooks/seccomp-codeg.json` findes, for at Antigravitys sandbox (og dermed Auto) kan køre. Profilen er Dockers standard (moby/profiles seccomp v0.2.4, Docker 29.9.3) plus sidste regel. Hent en ny standard, når umbrelOS skifter Docker-hovedversion, og behold reglen.
- Stash: imaget mangler AMD's VAAPI-driver, så `command` henter `mesa-va-gallium` fra Alpine, når containeren oprettes. Stash foretrækker en `ffmpeg` i konfigurationsmappen (`data/config/`) frem for imagets, og den, Stash selv henter (6.1, statisk), har ingen VAAPI. Står der `Supported HW codecs [0]` i loggen ved opstart, skal stierne i Stash sættes til `/usr/bin/ffmpeg` og `/usr/bin/ffprobe`. Grafikchippen bruges kun til live-transkodning. CPU-grænsen er `cpu_quota` og ikke `cpus`, som Docker afviser på maskiner med færre tråde.
- Cloud Commander: indstillinger sættes med `CLOUDCMD_*`-miljøvariabler. Konsol, terminal og indstillingsdialog skal forblive slået fra, da appen kan ændre alle brugeres filer. Den kan ikke udpakke 7z (kun zip og tar.gz).
- Git Bash på Windows omskriver stier som `/filer` i `docker -e`. Brug `MSYS_NO_PATHCONV=1`.

## Efter push

umbrelOS henter storen med `git`. Når en ændring er pushet, kan installation og status kontrolleres via Umbrel-MCP'en (`list_apps`, `get_app_status`, `get_app_logs`), hvis den er sat op.
