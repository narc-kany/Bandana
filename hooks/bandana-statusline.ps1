# Prints the bandana badge for Claude Code's status line, from the files the hooks leave in its folder.
$Root = $env:CLAUDE_CONFIG_DIR
if (-not $Root) { $Root = Join-Path $HOME ".claude" }
function Get-StateFile($Name) { Join-Path $Root ".bandana-$Name" }

# "hideStatus": BANDANA_HIDE_STATUS wins; else the file the session-start hook leaves.
if (Test-Path Env:BANDANA_HIDE_STATUS) {
    if (@("", "0", "false", "no") -notcontains ([string]$env:BANDANA_HIDE_STATUS).Trim()) { exit 0 }
} elseif (Test-Path (Get-StateFile "hide-status")) {
    exit 0
}

# First line of a file, outer whitespace trimmed; empty when there is no file.
function Read-FirstLine($File) {
    try { return ([string](Get-Content -LiteralPath $File -ErrorAction Stop | Select-Object -First 1)).Trim() } catch { return "" }
}

# Session persona ("barbarian" or "barbarian:berserker"); "off" or anything
# outside the id charset shows nothing.
$Persona = Read-FirstLine (Get-StateFile "persona")
if ($Persona -ceq "off" -or $Persona -cnotmatch '^[a-z0-9:-]+$') { $Persona = "" }
$Persona = $Persona.ToUpperInvariant()

# Memory: "mem:off", or "recap:dN" for the session named on stdin.
$Status = ""
$Line = Read-FirstLine (Get-StateFile "mem-status")
if ($Line -ceq "mem:off") {
    $Status = $Line
} elseif ($Line -cmatch '^([A-Za-z0-9_.-]+) (recap:d[0-9]{1,2})$' -and [Console]::IsInputRedirected) {
    $Session = $Matches[1]
    $Depth = $Matches[2]
    $Payload = [Console]::In.ReadToEnd()
    if ($Payload -cmatch '"session_id"\s*:\s*"([^"]*)"' -and $Matches[1] -ceq $Session) { $Status = $Depth }
}

$On = Test-Path (Get-StateFile "active")
$Mode = ""
if ($On) {
    $Mode = Read-FirstLine (Get-StateFile "active")
    # Anything unknown reads as the plain badge: a damaged file never reaches the terminal.
    if (@("off", "lite", "full", "ultra") -cnotcontains $Mode) { $Mode = "" }
}

if (-not $On -and -not $Persona -and -not $Status) { exit 0 }

$Names = @()
if ($On) { $Names += if (@("off", "lite", "ultra") -ccontains $Mode) { "BANDANA:" + $Mode.ToUpperInvariant() } else { "BANDANA" } }
if ($Persona) { $Names += $Persona }
$Badge = (@(($Names -join " + "), $Status) | Where-Object { $_ }) -join " "
# Sage green, and terracotta for ultra. The level is also in the text, for anyone who cannot tell them apart.
$Tint = if ($Mode -ceq "ultra") { 173 } else { 108 }
[Console]::Write(("{0}[38;5;{1}m[{2}]{0}[0m" -f [char]27, $Tint, $Badge))
