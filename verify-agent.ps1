param([ValidateSet('offline','integration','engine','m2b','live','faults','delivery','auth','specifications')][string]$Mode='offline')
$ErrorActionPreference='Stop'
Set-Location $PSScriptRoot
function Invoke-AgentCheck([string]$Name,[scriptblock]$Action) {
    Write-Host $Name
    & $Action
    if ($LASTEXITCODE -ne 0) { throw "$Name failed" }
}
if ($Mode -eq 'offline') {
    Invoke-AgentCheck 'Credential routing and child process isolation' { & node --test control/model-settings.test.mjs }
    Invoke-AgentCheck 'Java HTTP authentication, shared tool contract, CSRF and pricing' { & .\scripts\maven.ps1 -B -ntp '-Dtest=AgentHttpSecurityTest,AgentToolContractTest,ModelSettingsTest,PricingTest,QuoteFingerprintTest' test }
    $taskPreviousPythonPath=$env:PYTHONPATH
    try {
        $env:PYTHONPATH=Join-Path $PSScriptRoot 'agent'
        Invoke-AgentCheck 'Python model protocols, tool boundaries and recovery' { & .\.tools\agent-venv\Scripts\python.exe -m unittest discover -s agent\tests -v }
    } finally { $env:PYTHONPATH=$taskPreviousPythonPath }
    Invoke-AgentCheck 'Frontend recovery' { & pnpm.cmd --dir frontend test:api }
    Invoke-AgentCheck 'Frontend production build' { & pnpm.cmd --dir frontend build }
    Invoke-AgentCheck 'Desktop/mobile UI contracts (fixtures, no real transactions)' { & pnpm.cmd --dir frontend test:agent-ui }
} elseif ($Mode -eq 'integration') {
    Invoke-AgentCheck 'Real business and Agent integration' { & .\scripts\maven.ps1 -B -ntp '-Dtest=BusinessIntegrationTest' test }
    Invoke-AgentCheck 'Reject skipped container tests' { & node scripts\assert-integration-tests.mjs }
} elseif ($Mode -eq 'engine') {
    Invoke-AgentCheck 'Actual Agent/Java loop with a controlled local model (no real key)' { & node scripts\verify-agent-engine.mjs }
} elseif ($Mode -eq 'm2b') {
    Invoke-AgentCheck 'M2B actual graph/engine, restart, memory controls and wallet' { & node scripts\verify-m2b-engine.mjs }
} elseif ($Mode -eq 'specifications') {
    Invoke-AgentCheck 'Merchant configurable specifications, user combinations and existing Agent tools' { & node scripts\verify-specifications.mjs }
} elseif ($Mode -eq 'auth') {
    Invoke-AgentCheck 'Public signup, merchant onboarding, identity switching and real response-loss recovery' { & node scripts\verify-auth.mjs }
} elseif ($Mode -eq 'delivery') {
    Invoke-AgentCheck 'Real merchant/user/Agent delivery loops and boundaries' { & node scripts\verify-delivery.mjs }
} elseif ($Mode -eq 'faults') {
    Invoke-AgentCheck 'Real isolated browser/process/MQ faults and recovery' { & node scripts\verify-agent-faults.mjs }
} else {
    Invoke-AgentCheck 'Real model and isolated lab transaction' { & node scripts\verify-agent-live.mjs }
}
