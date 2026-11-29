$ErrorActionPreference='Stop'
$taskRows=[System.Collections.Generic.List[object]]::new()
foreach($taskCommand in @('java','javac','node','pnpm.cmd','git','docker')){
    $taskFound=Get-Command $taskCommand -ErrorAction SilentlyContinue
    $taskRows.Add([pscustomobject]@{Command=$taskCommand;Available=[bool]$taskFound;Path=if($taskFound){$taskFound.Source}else{'Not found'}})
}
$taskRows | Format-Table -AutoSize
if(Get-Command docker -ErrorAction SilentlyContinue){
    docker version
    if($LASTEXITCODE -ne 0){throw 'Docker engine is not running. Start Docker Desktop first.'}
    docker compose version
    if($LASTEXITCODE -ne 0){throw 'Docker Compose plugin is missing.'}
}else{Write-Warning 'Docker is missing: source/build checks are possible; real infrastructure and checkout verification remain pending.'}
