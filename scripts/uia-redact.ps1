# Shared by the M44a recons that can print control names (-Names): uia-patterns-recon.ps1, uia-refind-recon.ps1.
#
# Even in Windows' own apps a control's name can be personal. Found on her first R1 run (2026-12-17):
#   - Notepad's tabs are named after the OTHER files open in it (and their text items repeat the name);
#   - Settings' Home page shows the account's name and email, the PC's name and model, and the Wi-Fi network's name.
# Every such string is collected from the read itself and replaced, wherever it appears in any name, with
# "<private N>", in the printout AND in an -Out fixture. A fixture is committed to the repo: it must hold no name of
# hers.
#
# Rows may use either field set: name/controlType/automationId (patterns) or name/type/id (refind).

function Get-PrivateStrings([object[]]$items) {
  $found = New-Object System.Collections.Generic.List[string]
  # Settings' Home page: its hero block names the PC, and its "Description" line the laptop's model.
  $hasHero = @($items | Where-Object { "$($_.automationId)$($_.id)" -eq "SystemHeroContentStack" }).Count -gt 0
  foreach ($i in $items) {
    $n = "$($i.name)".Trim()
    if ($n.Length -eq 0) { continue }
    $type = if ($i.controlType) { "$($i.controlType)" } else { "$($i.type)" }
    $id = if ($i.automationId) { "$($i.automationId)" } else { "$($i.id)" }
    if ($type -eq "TabItem") {
      $title = ($n -replace '\. (Modified|Unmodified)\.$', '').Trim()
      if ($title.Length -gt 0 -and $title -ne "Untitled") { $found.Add($title) }
    }
    if (($hasHero -and $id -eq "Description") -or $id -eq "UserName" -or $id -eq "UserAccount" -or $id -eq "SystemHeroContentStack" -or $id -like "*NetworkCharmConnectionName") {
      $found.Add($n)
    }
    foreach ($m in [regex]::Matches($n, '[^\s@,;]+@[^\s@,;]+')) { $found.Add($m.Value) }
  }
  foreach ($e in @($env:COMPUTERNAME, $env:USERNAME)) { if ("$e".Length -ge 3) { $found.Add("$e") } }
  # Longest first, so a name that contains another is replaced whole.
  return @($found | Select-Object -Unique | Sort-Object -Property @{ Expression = { $_.Length }; Descending = $true })
}

function Redact-Name([string]$name, [string[]]$private) {
  $out = $name
  for ($k = 0; $k -lt $private.Count; $k++) {
    $out = [regex]::Replace($out, [regex]::Escape($private[$k]), "<private $($k + 1)>", [Text.RegularExpressions.RegexOptions]::IgnoreCase)
  }
  return $out
}
