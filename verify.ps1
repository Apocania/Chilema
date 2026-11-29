param([ValidateSet('quick','backend','browser','admin-browser','cases','load','full')][string]$Mode='quick')
& node (Join-Path $PSScriptRoot 'control\verify-cli.mjs') $Mode
exit $LASTEXITCODE
