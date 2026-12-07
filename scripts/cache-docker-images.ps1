param([ValidateSet('docker.io','docker.m.daocloud.io')][string]$Registry='docker.io')
$ErrorActionPreference='Stop'
# Optional download path only. Does not change Docker Desktop, DNS or system proxy settings.
$taskImages=@(
    'library/mysql:8.4.7',
    'library/redis:8.2.3-alpine',
    'library/rabbitmq:4.2.1-management-alpine',
    'library/rabbitmq:4.2.1-alpine',
    'library/maven:3.9.11-eclipse-temurin-21',
    'library/eclipse-temurin:21.0.9_10-jre-jammy',
    'library/node:24.14.0-alpine',
    'library/python:3.13-slim',
    'library/nginx:1.28.0-alpine',
    'testcontainers/ryuk:0.12.0'
)
foreach($taskImage in $taskImages){
    $taskLocal=$taskImage -replace '^library/',''
    docker image inspect $taskLocal *> $null
    if($LASTEXITCODE -eq 0){Write-Host "Cached: $taskLocal"; continue}
    $taskSource="$Registry/$taskImage"
    docker pull $taskSource
    if($LASTEXITCODE -ne 0){throw "Cannot download $taskSource"}
    docker tag $taskSource $taskLocal
    if($LASTEXITCODE -ne 0){throw "Cannot tag $taskLocal"}
}
