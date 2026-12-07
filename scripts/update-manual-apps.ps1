#Requires -Version 7
<#
.SYNOPSIS
  Opdaterer de apps, der ikke opdateres automatisk af GitHub Actions
  (markeret Manual i scripts/update-apps.ps1, i dag kun Codeg).

.DESCRIPTION
  Køres lokalt. Bruger samme logik som update-apps.ps1: finder nyeste version,
  slår multi-arch-digest op, retter compose, manifest og README, og committer
  og pusher på main.

.EXAMPLE
  pwsh scripts/update-manual-apps.ps1 -DryRun
  pwsh scripts/update-manual-apps.ps1 -NoPush
  pwsh scripts/update-manual-apps.ps1
#>
[CmdletBinding()]
param(
    [switch]$DryRun,
    [switch]$NoPush
)

& (Join-Path $PSScriptRoot 'update-apps.ps1') -Manual -DryRun:$DryRun -NoPush:$NoPush
