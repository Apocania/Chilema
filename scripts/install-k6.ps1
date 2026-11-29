$ErrorActionPreference='Stop'
$taskRoot=Split-Path $PSScriptRoot -Parent
$taskVersion='2.4.0'
$taskName="k6-v$taskVersion-windows-amd64.zip"
$taskArchive=Join-Path $taskRoot ".tools\$taskName"
$taskChecksums=Join-Path $taskRoot ".tools\k6-v$taskVersion-checksums.txt"
$taskDestination=Join-Path $taskRoot ".tools\k6-v$taskVersion-windows-amd64"
if(Test-Path (Join-Path $taskDestination 'k6.exe')){& (Join-Path $taskDestination 'k6.exe') version;exit $LASTEXITCODE}
Invoke-WebRequest "https://github.com/grafana/k6/releases/download/v$taskVersion/k6-v$taskVersion-checksums.txt" -OutFile $taskChecksums
Invoke-WebRequest "https://github.com/grafana/k6/releases/download/v$taskVersion/$taskName" -OutFile $taskArchive
$taskLine=Get-Content $taskChecksums | Where-Object {$_ -match "\s+\*?$([regex]::Escape($taskName))$"} | Select-Object -First 1
if(-not $taskLine){throw 'Official checksum entry is missing'}
$taskExpected=($taskLine -split '\s+')[0].ToLowerInvariant()
if((Get-FileHash $taskArchive -Algorithm SHA256).Hash.ToLowerInvariant() -ne $taskExpected){throw 'k6 checksum mismatch'}
Expand-Archive -LiteralPath $taskArchive -DestinationPath (Join-Path $taskRoot '.tools') -Force
& (Join-Path $taskDestination 'k6.exe') version
exit $LASTEXITCODE
