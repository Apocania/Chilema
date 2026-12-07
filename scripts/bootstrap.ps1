$ErrorActionPreference='Stop'
$taskRoot=Split-Path $PSScriptRoot -Parent
$taskVersion='3.9.16'
$taskTools=Join-Path $taskRoot '.tools'
$taskArchive=Join-Path $taskTools "apache-maven-$taskVersion-bin.zip"
$taskMaven=Join-Path $taskTools "apache-maven-$taskVersion\bin\mvn.cmd"
if (-not (Test-Path -LiteralPath $taskMaven)) {
    New-Item -ItemType Directory -Path $taskTools -Force | Out-Null
    $taskUrl="https://repo.maven.apache.org/maven2/org/apache/maven/apache-maven/$taskVersion/apache-maven-$taskVersion-bin.zip"
    Invoke-WebRequest -Uri $taskUrl -OutFile $taskArchive
    $taskExpected=((Invoke-WebRequest -Uri "$taskUrl.sha512").Content.Trim() -split '\s+')[0]
    $taskActual=(Get-FileHash -LiteralPath $taskArchive -Algorithm SHA512).Hash
    if($taskActual -ne $taskExpected){throw 'Maven SHA-512 verification failed'}
    Expand-Archive -LiteralPath $taskArchive -DestinationPath $taskTools -Force
}
Set-Content -LiteralPath (Join-Path $taskTools 'maven-version.txt') -Value $taskVersion -NoNewline
& $taskMaven '-version'
if($LASTEXITCODE -ne 0){throw 'Maven/Java environment check failed'}
Push-Location (Join-Path $taskRoot 'frontend')
try { & pnpm.cmd install --frozen-lockfile --store-dir (Join-Path $taskRoot '.cache\pnpm'); if($LASTEXITCODE -ne 0){throw 'Frontend dependencies failed'} } finally {Pop-Location}
& (Join-Path $PSScriptRoot 'bootstrap-agent.ps1')
