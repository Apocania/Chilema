param(
 [ValidateSet('start','stop','status','logs')][string]$Action='start',
 [switch]$Background,
 [switch]$NoOpen,
 [switch]$WithInfrastructure
)
$ErrorActionPreference='Stop'
$taskArgs=@((Join-Path $PSScriptRoot 'control\cli.mjs'),$Action)
if($Background){$taskArgs+='--background'}
if($NoOpen){$taskArgs+='--no-open'}
if($WithInfrastructure){$taskArgs+='--with-infrastructure'}
& node @taskArgs
exit $LASTEXITCODE
