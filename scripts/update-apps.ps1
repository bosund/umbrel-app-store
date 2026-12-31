#Requires -Version 7
<#
.SYNOPSIS
  Finder nyeste versioner af appenes Docker-images, retter compose-filer og
  manifester, og committer + pusher ændringerne.

.DESCRIPTION
  For hvert image i $Apps herunder:
    1. Henter tags fra registret (Docker Hub eller GHCR) og vælger den nyeste
       version, der matcher TagPattern. Images med samme Group skal have samme
       tag (fx Noodle Gallerys server og ML).
    2. Slår digest op for multi-arch-indekset og kræver linux/amd64 + linux/arm64
       (eller de platforme, der står i Platforms).
    3. Retter image:tag@sha256 i docker-compose.yml.
    4. Retter version og releaseNotes i umbrel-app.yml og versionen i README.md.
       Ændres kun et hjælpe-image (fx Dockhands docker:dind), får appen en
       pakkerevision: 1.0.60 -> 1.0.60-1, så umbrelOS viser en opdatering.
  Til sidst committes og pushes alt på main.

  umbrelOS installerer aldrig opdateringer selv. Læs release notes, før du
  klikker Opdatér i umbrelOS (især Noodle Gallery: databasemigreringer).

.PARAMETER DryRun
  Vis hvad der ville blive opdateret, uden at ændre filer.

.PARAMETER NoPush
  Commit lokalt, men push ikke.

.PARAMETER App
  Opdatér kun disse app-ID'er, fx -App bosund-rustfs. En manuel app (Manual)
  opdateres, når den nævnes her.

.PARAMETER Manual
  Opdatér kun de apps, der er markeret Manual (i dag ingen). Uden -Manual og -App
  springes de over; det er sådan GitHub Actions kører scriptet hver nat.
  Brug scripts/update-manual-apps.ps1.

.EXAMPLE
  pwsh scripts/update-apps.ps1 -DryRun
#>
[CmdletBinding()]
param(
    [switch]$DryRun,
    [switch]$NoPush,
    [string[]]$App,
    [switch]$Manual
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

# --- Konfiguration -----------------------------------------------------------
# Image:       navnet som det står i docker-compose.yml (uden tag)
# TagPattern:  regex for tags der må bruges; gruppe 1 = versionsnummer
# Main:        appens hovedimage; dets version bliver appens version
# Group:       images i samme gruppe opdateres kun til et tag de alle har
# Platforms:   platforme imaget skal have (standard: $RequiredPlatforms). Kun for
#              images, der ikke findes til arm64.
# Manual:      appen opdateres ikke automatisk (GitHub Actions), kun lokalt med
#              scripts/update-manual-apps.ps1 eller -App <id>
# Databaser (Postgres, Valkey) er bevidst ikke med: de opdateres manuelt.
$Apps = @(
    @{
        Id           = 'bosund-cloudcmd'
        Name         = 'Cloud Commander'
        ReleaseNotes = 'https://github.com/coderaiser/cloudcmd/releases'
        Images       = @(
            # Kun hovedvarianten (Debian): ingen -alpine/-slim/-io.
            @{ Image = 'coderaiser/cloudcmd'; TagPattern = '^(\d+\.\d+\.\d+)$'; Main = $true }
        )
    }
    @{
        Id           = 'bosund-cloudflared'
        Name         = 'Cloudflare Tunnel'
        ReleaseNotes = 'https://github.com/cloudflare/cloudflared/releases'
        Images       = @(
            @{ Image = 'cloudflare/cloudflared'; TagPattern = '^(\d+\.\d+\.\d+)$'; Main = $true }
            # Siden (server.py) bruger kun standardbiblioteket; kun patch-opdateringer af Python 3.15.
            @{ Image = 'python'; TagPattern = '^(3\.15\.\d+)-alpine$' }
        )
    }
    @{
        Id           = 'bosund-codeg'
        Name         = 'Codeg'
        ReleaseNotes = 'https://github.com/spacering-net/codeg/releases'
        Images       = @(
            @{ Image = 'ghcr.io/spacering-net/codeg'; TagPattern = '^(\d+\.\d+\.\d+)$'; Main = $true }
        )
    }
    @{
        Id           = 'bosund-dockhand'
        Name         = 'Dockhand'
        ReleaseNotes = 'https://github.com/Finsys/dockhand/releases'
        Images       = @(
            @{ Image = 'fnsys/dockhand'; TagPattern = '^v(\d+\.\d+\.\d+)$'; Main = $true }
            @{ Image = 'docker'; TagPattern = '^(\d+\.\d+\.\d+)-dind$' }
        )
    }
    @{
        Id           = 'bosund-backrest'
        Name         = 'Backrest'
        ReleaseNotes = 'https://github.com/garethgeorge/backrest/releases'
        Images       = @(
            # Kun stabile udgivelser (ingen -beta) og ikke :scratch-varianten uden rclone.
            @{ Image = 'ghcr.io/garethgeorge/backrest'; TagPattern = '^v(\d+\.\d+\.\d+)$'; Main = $true }
        )
    }
    @{
        Id           = 'bosund-zerobyte'
        Name         = 'Zerobyte'
        ReleaseNotes = 'https://github.com/nicotsx/zerobyte/releases'
        Images       = @(
            # Kun stabile udgivelser (ingen -alpha/-beta).
            @{ Image = 'ghcr.io/nicotsx/zerobyte'; TagPattern = '^v(\d+\.\d+\.\d+)$'; Main = $true }
        )
    }
    @{
        Id           = 'bosund-duplicati'
        Name         = 'Duplicati'
        ReleaseNotes = 'https://github.com/duplicati/duplicati/releases'
        Images       = @(
            # Kun stabile udgivelser: rene numre uden -beta/-canary. Undtagelse: netop 2.4.2.2-beta,
            # som har rettelsen af hukommelsesforbruget. Fjern den, når en nyere stabil er taget i brug.
            @{ Image = 'duplicati/duplicati'; TagPattern = '^(\d+\.\d+\.\d+\.\d+(?=$)|2\.4\.2\.2(?=-beta$))(?:-beta)?$'; Main = $true }
        )
    }
    @{
        Id           = 'bosund-frigate'
        Name         = 'Frigate (bosund)'
        ReleaseNotes = 'https://github.com/blakeblackshear/frigate/releases'
        Images       = @(
            # Kun stabile udgaver (ingen -beta/-rc eller varianter som -rocm/-tensorrt).
            @{ Image = 'ghcr.io/blakeblackshear/frigate'; TagPattern = '^(\d+\.\d+\.\d+)$'; Main = $true }
        )
    }
    @{
        Id           = 'bosund-nas-taskmanager'
        Name         = 'NAS Task Manager'
        ReleaseNotes = 'https://github.com/bosund/umbrel-app-store/tree/main/bosund-nas-taskmanager'
        Images       = @(
            # Koden (hooks/app) bruger kun standardbiblioteket; kun patch-opdateringer af Python 3.15.
            @{ Image = 'python'; TagPattern = '^(3\.15\.\d+)-alpine$' }
        )
    }
    @{
        Id           = 'bosund-face-helper'
        Name         = 'Face Helper (Stash)'
        ReleaseNotes = 'https://github.com/OpenSourceLuffy/stash-plugins/blob/main/plugins/BetterTaggingAI/CHANGELOG.md'
        Images       = @(
            # Kun patch-opdateringer af Python 3.12; pakkerne i bootstrap.py er bygget til den.
            @{ Image = 'python'; TagPattern = '^(3\.12\.\d+)-slim$' }
        )
    }
    @{
        Id           = 'bosund-immich-kiosk'
        Name         = 'Immich Kiosk'
        ReleaseNotes = 'https://github.com/damongolding/immich-kiosk/releases'
        Images       = @(
            # Tags uden v (v-tags findes ikke i GHCR).
            @{ Image = 'ghcr.io/damongolding/immich-kiosk'; TagPattern = '^(\d+\.\d+\.\d+)$'; Main = $true }
        )
    }
    @{
        Id           = 'bosund-immich-power-tools'
        Name         = 'Immich Power Tools'
        ReleaseNotes = 'https://github.com/immich-power-tools/immich-power-tools/releases'
        Images       = @(
            @{ Image = 'ghcr.io/immich-power-tools/immich-power-tools'; TagPattern = '^v(\d+\.\d+\.\d+)$'; Main = $true }
        )
    }
    @{
        Id           = 'bosund-noodle-gallery'
        Name         = 'Noodle Gallery'
        ReleaseNotes = 'https://github.com/open-noodle/gallery/releases'
        Images       = @(
            @{ Image = 'ghcr.io/open-noodle/gallery-server'; TagPattern = '^v(\d+\.\d+\.\d+)$'; Main = $true; Group = 'noodle' }
            @{ Image = 'ghcr.io/open-noodle/gallery-ml'; TagPattern = '^v(\d+\.\d+\.\d+)$'; Group = 'noodle' }
        )
    }
    @{
        Id           = 'bosund-stash'
        Name         = 'Stash'
        ReleaseNotes = 'https://github.com/stashapp/stash/releases'
        Images       = @(
            @{ Image = 'stashapp/stash'; TagPattern = '^v(\d+\.\d+\.\d+)$'; Main = $true }
        )
    }
    @{
        Id           = 'bosund-rustfs'
        Name         = 'RustFS'
        ReleaseNotes = 'https://github.com/rustfs/rustfs/releases'
        Images       = @(
            @{ Image = 'rustfs/rustfs'; TagPattern = '^(\d+\.\d+\.\d+)$'; Main = $true }
        )
    }
)
$RequiredPlatforms = @('linux/amd64', 'linux/arm64')

# --- Registry ----------------------------------------------------------------
function Get-RegistryInfo([string]$Image) {
    $first = $Image.Split('/')[0]
    if ($Image.Contains('/') -and ($first.Contains('.') -or $first.Contains(':'))) {
        $repo = $Image.Substring($first.Length + 1)
        if ($first -ne 'ghcr.io') { throw "Ukendt registry: $first" }
        return @{ Host = 'ghcr.io'; Repo = $repo; TokenUrl = "https://ghcr.io/token?scope=repository:${repo}:pull" }
    }
    $repo = if ($Image.Contains('/')) { $Image } else { "library/$Image" }
    return @{
        Host     = 'registry-1.docker.io'
        Repo     = $repo
        TokenUrl = "https://auth.docker.io/token?service=registry.docker.io&scope=repository:${repo}:pull"
    }
}

$TokenCache = @{}
function Get-RegistryHeaders($Reg) {
    if (-not $TokenCache.ContainsKey($Reg.Repo)) {
        $response = Invoke-RestMethod -Uri $Reg.TokenUrl
        $TokenCache[$Reg.Repo] = if ($response.PSObject.Properties['token']) { $response.token } else { $response.access_token }
    }
    return @{ Authorization = "Bearer $($TokenCache[$Reg.Repo])" }
}

function Get-Tags([string]$Image) {
    $reg = Get-RegistryInfo $Image
    $headers = Get-RegistryHeaders $reg
    $tags = [System.Collections.Generic.List[string]]::new()
    $url = "https://$($reg.Host)/v2/$($reg.Repo)/tags/list?n=1000"
    while ($url) {
        $response = Invoke-WebRequest -Uri $url -Headers $headers
        $body = $response.Content | ConvertFrom-Json
        if ($body.tags) { $tags.AddRange([string[]]$body.tags) }
        $url = $null
        $link = $response.Headers['Link']
        if ($link -and "$link" -match '<([^>]+)>;\s*rel="next"') {
            $next = $Matches[1]
            $url = if ($next.StartsWith('http')) { $next } else { "https://$($reg.Host)$next" }
        }
    }
    return $tags
}

function Get-IndexDigest([string]$Image, [string]$Tag, [string[]]$Platforms = $RequiredPlatforms) {
    $reg = Get-RegistryInfo $Image
    $headers = Get-RegistryHeaders $reg
    $headers.Accept = 'application/vnd.oci.image.index.v1+json, application/vnd.docker.distribution.manifest.list.v2+json'
    $response = Invoke-WebRequest -Uri "https://$($reg.Host)/v2/$($reg.Repo)/manifests/$Tag" -Headers $headers
    $digest = "$($response.Headers['Docker-Content-Digest'])"
    # OCI-content-types opfattes ikke som tekst af PowerShell; dekod selv.
    $body = [System.Text.Encoding]::UTF8.GetString($response.RawContentStream.ToArray()) | ConvertFrom-Json
    if (-not $body.PSObject.Properties['manifests']) {
        throw "${Image}:$Tag er ikke et multi-arch-indeks"
    }
    $platforms = $body.manifests | Where-Object { $_.PSObject.Properties['platform'] } |
        ForEach-Object { "$($_.platform.os)/$($_.platform.architecture)" }
    foreach ($p in $Platforms) {
        if ($platforms -notcontains $p) { throw "${Image}:$Tag mangler $p" }
    }
    if ($digest -notmatch '^sha256:[0-9a-f]{64}$') { throw "Ugyldigt digest for ${Image}:${Tag}: '$digest'" }
    return $digest
}

# Returnerer @{ tag = version } for de tags der matcher mønstret.
function Get-MatchingVersions([string]$Image, [string]$Pattern) {
    $result = @{}
    foreach ($tag in Get-Tags $Image) {
        if ($tag -match $Pattern) { $result[$tag] = [version]$Matches[1] }
    }
    return $result
}

# --- Filer -------------------------------------------------------------------
$Utf8 = [System.Text.UTF8Encoding]::new($false)
function Read-Text([string]$Path) { [System.IO.File]::ReadAllText($Path, $Utf8) }
function Write-Text([string]$Path, [string]$Text) { [System.IO.File]::WriteAllText($Path, $Text, $Utf8) }

function Invoke-Git {
    $ErrorActionPreference = 'Continue'  # git skriver statusbeskeder til stderr
    $output = & git @args 2>&1 | ForEach-Object { "$_" }
    if ($LASTEXITCODE -ne 0) { throw "git $($args -join ' ') fejlede:`n$output" }
    return $output
}

# --- Start -------------------------------------------------------------------
$RepoRoot = Split-Path -Parent $PSScriptRoot
Set-Location $RepoRoot

if (-not $DryRun) {
    $branch = (Invoke-Git rev-parse --abbrev-ref HEAD).Trim()
    if ($branch -ne 'main') { throw "Står på branch '$branch'. Skift til main først." }
    if (Invoke-Git status --porcelain) { throw 'Arbejdsmappen har ucommittede ændringer. Commit eller fjern dem først.' }
    Write-Host 'Henter seneste fra GitHub...'
    Invoke-Git pull --ff-only | Out-Null
}

$changedApps = @()
foreach ($appCfg in $Apps) {
    $isManual = $appCfg.ContainsKey('Manual') -and $appCfg.Manual
    if ($App) {
        if ($App -notcontains $appCfg.Id) { continue }
    }
    elseif ([bool]$Manual -ne $isManual) {
        continue  # natlig kørsel: kun automatiske apps; -Manual: kun manuelle
    }
    Write-Host "`n== $($appCfg.Name) ($($appCfg.Id))" -ForegroundColor Cyan

    $composePath = Join-Path $RepoRoot "$($appCfg.Id)/docker-compose.yml"
    $manifestPath = Join-Path $RepoRoot "$($appCfg.Id)/umbrel-app.yml"
    $compose = Read-Text $composePath

    # Nuværende tag for hvert image og kandidat-versioner fra registret.
    $state = foreach ($img in $appCfg.Images) {
        $rx = '(?m)^(\s*image:\s*)' + [regex]::Escape($img.Image) + ':([^@\s]+)@(sha256:[0-9a-f]{64})'
        $m = [regex]::Match($compose, $rx)
        if (-not $m.Success) { throw "Fandt ikke $($img.Image) med digest i $composePath" }
        $currentTag = $m.Groups[2].Value
        if ($currentTag -notmatch $img.TagPattern) { throw "Nuværende tag $currentTag matcher ikke $($img.TagPattern)" }
        [pscustomobject]@{
            Cfg        = $img
            CurrentTag = $currentTag
            CurrentVer = [version]$Matches[1]
            Versions   = Get-MatchingVersions $img.Image $img.TagPattern
            NewTag     = $null
        }
    }

    # Vælg nyeste tag; i en gruppe kun versioner som alle images har.
    foreach ($group in ($state | Group-Object { if ($_.Cfg.ContainsKey('Group')) { $_.Cfg.Group } else { $_.Cfg.Image } })) {
        $members = @($group.Group)
        $common = $null
        foreach ($s in $members) {
            $byVersion = @{}
            foreach ($kv in $s.Versions.GetEnumerator()) { $byVersion["$($kv.Value)"] = $kv.Key }
            $common = if ($null -eq $common) { @($byVersion.Keys) } else { @($common | Where-Object { $byVersion.ContainsKey($_) }) }
        }
        $best = $common | Sort-Object { [version]$_ } | Select-Object -Last 1
        if (-not $best) { continue }
        foreach ($s in $members) {
            if ([version]$best -gt $s.CurrentVer) {
                $s.NewTag = ($s.Versions.GetEnumerator() | Where-Object { "$($_.Value)" -eq $best } | Select-Object -First 1).Key
            }
        }
    }

    $updates = @($state | Where-Object NewTag)
    if (-not $updates) { Write-Host '  Alt er opdateret.'; continue }

    foreach ($u in $updates) {
        $required = if ($u.Cfg.ContainsKey('Platforms')) { $u.Cfg.Platforms } else { $RequiredPlatforms }
        $digest = Get-IndexDigest $u.Cfg.Image $u.NewTag $required
        Write-Host "  $($u.Cfg.Image): $($u.CurrentTag) -> $($u.NewTag)" -ForegroundColor Yellow
        $rx = '(?m)^(\s*image:\s*)' + [regex]::Escape($u.Cfg.Image) + ':' + [regex]::Escape($u.CurrentTag) + '@sha256:[0-9a-f]{64}'
        $compose = [regex]::Replace($compose, $rx, { param($m) "$($m.Groups[1].Value)$($u.Cfg.Image):$($u.NewTag)@$digest" })
    }

    # Appens nye version.
    $manifest = Read-Text $manifestPath
    $oldVersion = [regex]::Match($manifest, '(?m)^version:\s*"?([^"\r\n]+)"?').Groups[1].Value
    $main = $state | Where-Object { $_.Cfg.ContainsKey('Main') -and $_.Cfg.Main } | Select-Object -First 1
    if ($main -and $main.NewTag) {
        $newVersion = "$($main.Versions[$main.NewTag])"
    }
    else {
        # Kun hjælpe-images ændret: tilføj/forøg pakkerevision.
        $base, $rev = $oldVersion -split '-', 2
        $newVersion = "$base-$([int]($rev ?? 0) + 1)"
    }
    Write-Host "  Appversion: $oldVersion -> $newVersion"

    $lines = @(foreach ($u in $updates) { "  - $($u.Cfg.Image): $($u.CurrentTag) → $($u.NewTag)" })
    # Release notes vises i umbrelOS og skal derfor også være på engelsk.
    $isMain = [bool]($main -and $main.NewTag)
    $notes = @(
        'releaseNotes: >-'
        "  Opdateret til $($appCfg.Name) $(if ($isMain) { $newVersion } else { "$oldVersion (opdaterede afhængigheder)" })."
        ''
        ''
        '  Ændrede images:'
        ''
        ($lines -join "`n`n")
        ''
        ''
        "  Fulde release notes: $($appCfg.ReleaseNotes)"
        ''
        ''
        '  ———'
        ''
        ''
        "  Updated to $($appCfg.Name) $(if ($isMain) { $newVersion } else { "$oldVersion (updated dependencies)" })."
        ''
        ''
        '  Changed images:'
        ''
        ($lines -join "`n`n")
        ''
        ''
        "  Full release notes: $($appCfg.ReleaseNotes)"
    ) -join "`n"
    $manifest = [regex]::Replace($manifest, '(?m)^version:.*$', "version: `"$newVersion`"")
    $manifest = [regex]::Replace($manifest, '(?ms)^releaseNotes:.*?(?=^\S)', "$notes`n")

    $readmePath = Join-Path $RepoRoot 'README.md'
    $readme = Read-Text $readmePath
    $readme = [regex]::Replace($readme, '(?m)^(\|[^|\r\n]*\|\s*`' + [regex]::Escape($appCfg.Id) + '`\s*\|\s*)[^|\r\n]*?(\s*\|)', "`${1}$newVersion`${2}")

    if ($DryRun) { Write-Host '  (DryRun: ingen filer ændret)'; continue }
    Write-Text $composePath $compose
    Write-Text $manifestPath $manifest
    Write-Text $readmePath $readme
    $changedApps += "$($appCfg.Name) $newVersion"
}

if ($DryRun -or -not $changedApps) {
    Write-Host "`nIngen ændringer at committe."
    return
}

Write-Host "`nCommitter: $($changedApps -join ', ')"
Invoke-Git add -A -- '*/docker-compose.yml' '*/umbrel-app.yml' README.md | Out-Null
$msgFile = New-TemporaryFile
Write-Text $msgFile.FullName "Opdatér $($changedApps -join ', ')`n`nAutomatisk opdatering med scripts/update-apps.ps1.`n"
Invoke-Git commit -q -F $msgFile.FullName | Out-Null
Remove-Item $msgFile
if ($NoPush) {
    Write-Host 'Committet lokalt (NoPush). Kør git push, når du er klar.'
}
else {
    Invoke-Git push origin main | Out-Null
    Write-Host 'Pushet. umbrelOS viser opdateringerne, næste gang den henter app-storen.' -ForegroundColor Green
}
