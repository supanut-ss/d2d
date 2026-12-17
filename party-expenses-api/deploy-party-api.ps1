# Deploys the party-expenses API to the IIS application https://drivetodev.online/party-expenses (FTP folder drivetodev.online/party-expenses).
# The remote folder must already exist and be an IIS application (Plesk). Credentials: deploy.credentials.ps1 (git-ignored).
# Dry run (read-only): $env:PARTY_API_DEPLOY_DRY_RUN = "1"
$ErrorActionPreference = "Stop"
. "$PSScriptRoot\deploy.credentials.ps1"
foreach ($v in @($D2D_DEPLOY_FTP_SERVER, $D2D_DEPLOY_FTP_USERNAME, $D2D_DEPLOY_FTP_PASSWORD)) {
    if ([string]::IsNullOrWhiteSpace([string]$v)) { throw "FTP credentials are incomplete in deploy.credentials.ps1." }
}
$Server = $D2D_DEPLOY_FTP_SERVER; $Username = $D2D_DEPLOY_FTP_USERNAME; $Password = $D2D_DEPLOY_FTP_PASSWORD
$target = "drivetodev.online/party-expenses"
$publicUrl = "https://drivetodev.online/party-expenses"
$dryRun = $env:PARTY_API_DEPLOY_DRY_RUN -eq "1"
$appRoot = $PSScriptRoot
$pwsh = if (Get-Command powershell -ErrorAction SilentlyContinue) { "powershell" } else { "pwsh" }
$uploader = Join-Path (Split-Path -Parent (Split-Path -Parent $appRoot)) "P2S\upload-ftp.ps1"
if (-not (Test-Path -LiteralPath $uploader -PathType Leaf)) { throw "Shared FTP uploader is missing: $uploader" }
$dryArgs = @(); if ($dryRun) { $dryArgs = @("-DryRun") }

# The remote folder must exist (and be an IIS application) before anything is taken offline.
$req = [System.Net.FtpWebRequest]::Create("ftp://$Server/drivetodev.online/")
$req.Method = [System.Net.WebRequestMethods+Ftp]::ListDirectory
$req.Credentials = New-Object System.Net.NetworkCredential($Username, $Password)
$req.UsePassive = $true
$resp = $req.GetResponse(); $reader = New-Object System.IO.StreamReader($resp.GetResponseStream())
$names = $reader.ReadToEnd() -split "`r?`n" | ForEach-Object { ($_.Trim().Replace('\', '/').TrimEnd('/') -split '/')[-1] }
$reader.Close(); $resp.Close()
if ($names -notcontains "party-expenses") { throw "Remote folder '$target' does not exist. Create it in Plesk and make it an IIS application first." }

$stage = Join-Path $appRoot "deploy"; $appDir = Join-Path $stage "app"; $offlineDir = Join-Path $stage "offline"
foreach ($d in @($appDir, $offlineDir)) {
    if (Test-Path -LiteralPath $d) { Remove-Item -LiteralPath $d -Recurse -Force }
    New-Item -ItemType Directory -Path $d | Out-Null
}
# The app serves the page itself: copy the built page into wwwroot (run `npm run build` in the repo root first).
$builtPage = Join-Path (Split-Path -Parent $appRoot) "dist\party-expenses\index.html"
if (-not (Test-Path -LiteralPath $builtPage -PathType Leaf)) { throw "Built page missing: $builtPage (run npm run build)." }
New-Item -ItemType Directory -Path (Join-Path $appRoot "wwwroot") -Force | Out-Null
Copy-Item -LiteralPath $builtPage -Destination (Join-Path $appRoot "wwwroot\index.html") -Force
Write-Host "1. Publishing (win-x86 self-contained)..." -ForegroundColor Yellow
& dotnet publish "$appRoot\PartyExpenses.Api.csproj" -c Release -o $appDir -r win-x86 --self-contained true --nologo -v q
if ($LASTEXITCODE -ne 0) { throw "dotnet publish failed." }

$webConfigPath = Join-Path $appDir "web.config"
[xml]$webConfig = Get-Content -LiteralPath $webConfigPath
$webConfig.SelectSingleNode("//aspNetCore").SetAttribute("hostingModel", "outofprocess")
# Plesk replaces 4xx/5xx with its own HTML; the page needs the real status codes (404, 409).
$webServer = $webConfig.SelectSingleNode("//system.webServer")
$httpErrors = $webServer.SelectSingleNode("httpErrors")
if (-not $httpErrors) { $httpErrors = $webConfig.CreateElement("httpErrors"); [void]$webServer.AppendChild($httpErrors) }
$httpErrors.SetAttribute("existingResponse", "PassThrough")
$webConfig.Save($webConfigPath)
# Runtime data stays on the server: never upload App_Data.
$stagedData = Join-Path $appDir "App_Data"
if (Test-Path -LiteralPath $stagedData) { Remove-Item -LiteralPath $stagedData -Recurse -Force }

$offlinePath = Join-Path $offlineDir "app_offline.htm"
Set-Content -LiteralPath $offlinePath -Encoding UTF8 -Value "<!doctype html><html><body>Updating, back in a minute.</body></html>"
$manifestPath = Join-Path $appRoot ".deploy-cache\party-api-manifest.json"
function Send-Offline {
    & $pwsh -NoProfile -ExecutionPolicy Bypass -File $uploader -Server $Server -Username $Username -Password $Password -LocalPath $offlineDir -RemotePath $target @dryArgs
}

Write-Host "2. Taking the app offline..." -ForegroundColor Yellow
Send-Offline
if ($LASTEXITCODE -ne 0) { throw "Taking the application offline failed." }
if (-not $dryRun) { Start-Sleep -Seconds 15 }

Write-Host "3. Uploading to ftp://$Server/$target ..." -ForegroundColor Yellow
& $pwsh -NoProfile -ExecutionPolicy Bypass -File $uploader -Server $Server -Username $Username -Password $Password -LocalPath $appDir -RemotePath $target -ManifestPath $manifestPath -PruneRemoteRootFiles @dryArgs
if ($LASTEXITCODE -ne 0) { throw "Upload failed. The app stays in maintenance mode; fix and rerun." }
if ($dryRun) { Write-Host "Dry run complete. Nothing remote changed." -ForegroundColor Cyan; return }

Write-Host "4. Bringing the app back online..." -ForegroundColor Yellow
$del = [System.Net.FtpWebRequest]::Create("ftp://$Server/$target/app_offline.htm")
$del.Method = [System.Net.WebRequestMethods+Ftp]::DeleteFile
$del.Credentials = New-Object System.Net.NetworkCredential($Username, $Password)
$del.UsePassive = $true; $del.GetResponse().Close()

$ok = $false
for ($i = 1; $i -le 12; $i++) {
    try {
        $r = Invoke-WebRequest -Uri "$publicUrl/status" -UseBasicParsing -TimeoutSec 30
        if ([int]$r.StatusCode -eq 200 -and $r.Content -match '"party-expenses"') { $ok = $true; break }
    } catch { }
    Start-Sleep -Seconds 5
}
if (-not $ok) { Send-Offline; throw "$publicUrl/status did not answer; restored maintenance mode." }
Write-Host "Deployment verified: $publicUrl" -ForegroundColor Green
