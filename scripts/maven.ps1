param([Parameter(ValueFromRemainingArguments=$true)][string[]]$MavenArgs)
$ErrorActionPreference='Stop'
$taskRoot=Split-Path $PSScriptRoot -Parent
$taskVersion=Get-Content -LiteralPath (Join-Path $taskRoot '.tools\maven-version.txt') -Raw
$taskMaven=Join-Path $taskRoot ".tools\apache-maven-$($taskVersion.Trim())\bin\mvn.cmd"
& $taskMaven "-Dmaven.repo.local=$taskRoot\.cache\m2" '-f' "$taskRoot\backend\pom.xml" @MavenArgs
exit $LASTEXITCODE
