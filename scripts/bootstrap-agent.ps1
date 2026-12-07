$ErrorActionPreference = 'Stop'
$taskRoot = Split-Path $PSScriptRoot -Parent
$taskVenv = Join-Path $taskRoot '.tools\agent-venv'
$taskPython = Join-Path $taskVenv 'Scripts\python.exe'
if (-not (Test-Path -LiteralPath $taskPython)) {
    & python -m venv $taskVenv
    if ($LASTEXITCODE -ne 0) { throw 'Agent 需要 Python 3.12 或更新版本' }
}
& $taskPython -m pip install -r (Join-Path $taskRoot 'agent\requirements.lock')
if ($LASTEXITCODE -ne 0) { throw 'Agent 依赖安装失败' }
& $taskPython -c 'import fastapi, pydantic, httpx, uvicorn; from langgraph.graph import StateGraph; print("Agent dependencies ready")'
if ($LASTEXITCODE -ne 0) { throw 'Agent 依赖校验失败' }
& node (Join-Path $taskRoot 'scripts\prepare-agent-env.mjs')
if ($LASTEXITCODE -ne 0) { throw 'Agent 运行密钥初始化失败' }
