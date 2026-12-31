# Bosund – Umbrel Community App Store

En privat community-app-store til umbrelOS med de apps, der kører i Dockhand på Synology'en. Appene kan installeres én ad gangen fra umbrelOS' brugerflade.

| App | ID | Version | Port i umbrelOS | Bemærkning |
|---|---|---|---|---|
| Dockhand | `bosund-dockhand` | 1.0.62 | 3866 | Isoleret Docker-in-Docker, som Umbrels Portainer/Dockge |
| RustFS | `bosund-rustfs` | 1.1.0 | 9540 (konsol), 9541 (S3) | Root-bruger `umbrel`. Adgangskoden vises i umbrelOS |
| Noodle Gallery | `bosund-noodle-gallery` | 6.0.1 | 2285 | Immich-fork. Kan køre ved siden af den officielle Immich og kan vælges i stedet for den af apps, der kræver Immich |
| Immich Power Tools | `bosund-immich-power-tools` | 0.26.0-1 | 2286 | Værktøjer til Immich eller Noodle Gallery: personer, mulige albummer, manglende steder, statistik, dubletter. Login med Immich-kontoen. Læser Immichs database direkte |
| Immich Kiosk | `bosund-immich-kiosk` | 0.48.1 | 2287 | Lysbilledshow fra Immich eller Noodle Gallery til tv, tablet eller billedramme. API-nøgle og valg sættes under appens indstillinger |
| Codeg | `bosund-codeg` | 0.62.0 | 3086 | Web-workspace til AI-kodningsagenter. Token = adgangskoden i umbrelOS |
| Stash (stashapp) | `bosund-stash` | 0.32.1-1 | 9999 | Medieorganiser. Ikke den officielle Umbrel-app "Stash". Peg Samling på en mappe i Files |
| Face Helper (Stash) | `bosund-face-helper` | 1.2.0 | 11535 | Face helper til Stash-plugin'et Better Organizing AI. Stash kalder den internt |
| Duplicati (alle brugere) | `bosund-duplicati` | 2.4.2.2-beta | 38477 | Som den officielle Duplicati, men kan også tage backup af andre brugeres filer og apps' data, samlet under `/kilder` (`Ejer`, `Brugere`, `Apps` og `Umbrel`, de to sidste kun læsning) |
| Backrest (alle brugere) | `bosund-backrest` | 1.15.1 | 9898 | Web-brugerflade til restic med samme mapper som Duplicati under `/kilder`. rclone er indbygget (fx Elgiganten Cloud): `rclone.conf` i `data/config/rclone/` |
| Zerobyte (alle brugere) | `bosund-zerobyte` | 0.47.1 | 4098 | Web-brugerflade til restic med mappevælger, overblik og gendannelse i browseren. Samme mapper under `/kilder`. rclone er indbygget: `rclone.conf` i `data/zerobyte/rclone/`. Andre adresser end umbrel.local i `TRUSTED_ORIGINS` |
| Cloud Commander (alle brugere) | `bosund-cloudcmd` | 20.0.3 | 8030 | Filhåndtering med to ruder. Ser ejerens og alle brugeres filer. Umbrels login |
| NAS Task Manager | `bosund-nas-taskmanager` | 1.5.3 | 7460 | Task manager: processer og apps, ZFS ARC/L2ARC, disk-I/O, sensorer, SMART-tests med planlægning, diskhelbred og varsler. Kører privilegeret |
| Cloudflare Tunnel | `bosund-cloudflared` | 2026.12.2 | 4499 | Cloudflares officielle cloudflared + lille side til token og status. Samme port som den officielle app, kan ikke installeres samtidig |
| Frigate (bosund) | `bosund-frigate` | 0.18.4 | 5014 | Frigate med 512 MB shm og `/tmp/cache` i RAM, klar til YOLOv9 med OpenVINO på processoren og VAAPI-afkodning. Ingen udstillet RTSP/WebRTC, så den kan køre ved siden af den officielle app |

## Tilføj storen i umbrelOS

1. Åbn **App Store** i umbrelOS.
2. Klik på **⋯** (øverst til højre) → **Community App Stores**.
3. Indsæt repoets Git-URL, fx `https://github.com/bosund/umbrel-app-store`, og klik **Add**.
4. Åbn **Bosund App Store**, og installér de apps, du vil have.

umbrelOS henter storen med `git`. Repoet skal derfor være offentligt, eller tilgængeligt for Umbrel uden login.

## Struktur

```
umbrel-app-store.yml          id "bosund" = præfiks for alle app-ID'er
bosund-<app>/
  umbrel-app.yml              manifest: navn, beskrivelse, ikon, port, version
  docker-compose.yml          services + app_proxy (APP_HOST = <app-id>_<service>_1)
  data/<mappe>/.gitkeep       datamapper, der oprettes ved installation
  hooks/pre-start             (valgfri) script, der kører før appen starter
gallery/<app-id>/N.jpg        screenshots til app-storens galleri (2160×1350)
```

## Konventioner

- **Images fastlåses** med tag og digest (`image:tag@sha256:…`). Digest skal være multi-arch-indekset (amd64 + arm64).
- **Hemmeligheder** skrives aldrig i repoet. Brug umbrelOS' variabler: `$APP_PASSWORD` (vises for brugeren, kræver `deterministicPassword: true`) og `${APP_SEED}` (intern og stabil).
- **Data** ligger altid under `${APP_DATA_DIR}/data/…`, så det følger med Umbrels backup og afinstallation.
- **Porte** må ikke kollidere med Umbrels officielle apps. Tjek mod `getumbrel/umbrel-apps` før du vælger en ny.
- Shell-scripts skal have LF-linjeskift og være eksekverbare (`git update-index --chmod=+x`).

## Opdatér en app

GitHub Actions (`.github/workflows/update-apps.yml`) kører `scripts/update-apps.ps1` hver nat og pusher nye versioner til main. Workflowen kan også startes manuelt under **Actions → Opdatér apps → Run workflow**. Codeg er med i den natlige kørsel; en ny version kræver stadig, at du trykker Opdatér i umbrelOS. Apps markeret `Manual` (i dag ingen) opdateres kun lokalt med `scripts/update-manual-apps.ps1` (eller dobbeltklik på `update-manual-apps.cmd`). Images, som scriptet ikke følger (databaser), opdateres i hånden:

1. Find den nye version upstream, og slå multi-arch-digestet op.
2. Ret `image:` i `docker-compose.yml` og `version:` + `releaseNotes:` i `umbrel-app.yml`.
3. Commit og push. umbrelOS viser opdateringen, når storen er hentet igen.

Noodle Gallery: Server og machine learning skal altid have samme version. Læs upstream release notes før en opdatering, der kræver databasemigrering.

## Forskelle fra opsætningen på Synology

Compose-filerne er tilpasset umbrelOS og er ikke 1:1-kopier af Dockhand-stacks:

- Bind mounts til `/volume2/...`, Synology-specifikke `user`, `cpuset`, `mem_limit` og `/dev/dri` er fjernet.
- Hardcodede nøgler (fx RustFS' root-nøgle) er erstattet af `$APP_PASSWORD`.
- Noodle Gallery er sat op som Umbrels officielle Immich-app (Valkey 8, samme miljøvariabler og databaselogin). Kun server- og machine-learning-imaget og databasen (Postgres 19 + VectorChord 1.5.0, hvor den officielle har Postgres 14) er anderledes, plus et ekstra valgfrit mappevalg til `/data/library`. Synology'en bruger Postgres 18, så databasen skal flyttes med `pg_dump` og ikke som rå filer.
- Dockhand styrer en isoleret Docker-daemon, ikke værtens `docker.sock`.
