[CmdletBinding()]
param(
    [Parameter(Mandatory=$true)][string]$SgaRoot,
    [string]$ReportDirectory,
    [switch]$SoloPreparar
)

$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $false
$source = (Resolve-Path -LiteralPath $SgaRoot).Path
$runner = Join-Path $PSScriptRoot 'pruebas-e5-http.mjs'
if (-not (Test-Path -LiteralPath $runner)) { throw "Falta $runner" }
$sourceCompose = Join-Path $source 'docker-compose.yml'
$sourceEnv = Join-Path $source '.env.example'
$project = 'sga-e5-' + [guid]::NewGuid().ToString('N').Substring(0,10)
if (-not $ReportDirectory) { $ReportDirectory = Join-Path $PWD $project }
$resultDir = (New-Item -ItemType Directory -Path $ReportDirectory -Force).FullName
$isolatedCompose = Join-Path $resultDir 'compose-e5.json'
$encoding = [System.Text.UTF8Encoding]::new($false)

function Invoke-Docker([string[]]$Arguments) {
    & docker @Arguments
    if ($LASTEXITCODE -ne 0) { throw ('Docker terminó con código ' + $LASTEXITCODE + ' al ejecutar ' + ($Arguments[0..1] -join ' ')) }
}

# Docker Compose resuelve las rutas de compilación en el repositorio fuente.
$raw = Invoke-Docker -Arguments @('compose','--project-name',$project,'--env-file',$sourceEnv,'-f',$sourceCompose,
    'config','--format','json','--no-env-resolution')
$config = ($raw -join [Environment]::NewLine) | ConvertFrom-Json -AsHashtable
$labKey = [guid]::NewGuid().ToString('N')
$jwt = [guid]::NewGuid().ToString('N') + [guid]::NewGuid().ToString('N')
$postgresPassword = [guid]::NewGuid().ToString('N')
$rabbitPassword = [guid]::NewGuid().ToString('N')
$required = @('postgres','redis','rabbitmq','seed','legacy','auth','students','academic','enrollment-1','enrollment-2','enrollment-3',
    'grades','promotion','welfare','scholarships','gym','notifications','api-gateway','stress-lab')
$exclude = @($config.services.Keys | Where-Object { $_ -notin $required })
foreach ($name in $exclude) { $null = $config.services.Remove($name) }
foreach ($name in @($config.services.Keys)) {
    $svc = $config.services[$name]
    foreach ($field in 'container_name','ports','env_file','labels') { $null = $svc.Remove($field) }
    if ($svc.depends_on) {
        foreach ($dependency in $exclude) { $null = $svc.depends_on.Remove($dependency) }
    }
    if ($svc.image -like 'sga-*') {
        $svc.image = $svc.image.Split(':')[0] + ':' + $project
    }
    if ($svc.environment -and $svc.environment.PGHOST -eq 'postgres') {
        $svc.environment.PGPASSWORD = $postgresPassword
        $svc.environment.ACADEMIC_PERIOD = '2027-1'
        $svc.environment.JWT_SECRET = $jwt
        $svc.environment.LAB_MODE = 'true'
        $svc.environment.LAB_BYPASS_KEY = $labKey
        $svc.environment.RABBITMQ_URL = 'amqp://sga:' + $rabbitPassword + '@rabbitmq:5672'
    }
}
$config.services.postgres.environment.POSTGRES_PASSWORD = $postgresPassword
$config.services.rabbitmq.environment.RABBITMQ_DEFAULT_USER = 'sga'
$config.services.rabbitmq.environment.RABBITMQ_DEFAULT_PASS = $rabbitPassword
$labService = $config.services['stress-lab']
$null = $labService.Remove('volumes')
$labService.environment.LAB_TARGET_URL = 'http://api-gateway:8080'
$labService.environment.LAB_AUTH_URL = 'http://api-gateway:8080'
$labService.environment.LAB_GATEWAY_URL = 'http://api-gateway:8080'
$labService.environment.LAB_ENVIRONMENT = $project
$labService.environment.LAB_PASSWORD = '${SGA_E5_SEED_PASSWORD:-}'
$config.name = $project
$usedVolumes = @($config.services.Values | ForEach-Object { $_.volumes } | Where-Object { $_.type -eq 'volume' } | ForEach-Object { $_.source })
foreach ($volume in @($config.volumes.Keys)) {
    if ($volume -notin $usedVolumes) { $null = $config.volumes.Remove($volume) }
}
[System.IO.File]::WriteAllText($isolatedCompose, ($config | ConvertTo-Json -Depth 80), $encoding)
$composeArgs = @('compose','--project-name',$project,'-f',$isolatedCompose)
Invoke-Docker -Arguments ($composeArgs + @('config','--quiet'))
Write-Host "Configuración aislada validada. Proyecto $project."
if ($SoloPreparar) { return }

Invoke-Docker -Arguments @('info','--format','{{.ServerVersion}}')
$previousSeedPassword = [Environment]::GetEnvironmentVariable('SGA_E5_SEED_PASSWORD', 'Process')
if (-not $env:SGA_E5_SEED_PASSWORD) {
    $env:SGA_E5_SEED_PASSWORD = Read-Host -MaskInput 'Contraseña de la semilla de datos sintéticos del SGA'
}
if (-not $env:SGA_E5_SEED_PASSWORD) { throw 'Se requiere la contraseña de la semilla del laboratorio' }
$OutputEncoding = $encoding
$scriptText = [System.IO.File]::ReadAllText($runner)

function Run-Scenario([string]$Case, [string]$Variant, [int]$Round, [int]$Vus = 0) {
    $file = Join-Path $resultDir "$Case-$Vus-$Variant-r$Round.json"
    Write-Host "Ejecutando $Case, $Variant, repetición $Round, usuarios de matrícula $Vus"
    $arguments = $composeArgs + @('exec','-T','stress-lab','node','--input-type=module','-',$Case,$Variant,[string]$Round,[string]$Vus)
    $output = $scriptText | & docker @arguments
    if ($LASTEXITCODE -ne 0) { throw "Falló $Case $Variant $Round con código $LASTEXITCODE" }
    $value = $output -join [Environment]::NewLine
    $null = $value | ConvertFrom-Json
    [System.IO.File]::WriteAllText($file, $value, $encoding)
}

try {
    Invoke-Docker -Arguments ($composeArgs + @('up','--build','--wait','--wait-timeout','300'))
    foreach ($round in 1..3) {
        $architectures = if ($round % 2) { @('monolith','microservices') } else { @('microservices','monolith') }
        foreach ($vus in 500,1000) {
            foreach ($architecture in $architectures) { Run-Scenario 'matricula' $architecture $round $vus }
        }
        foreach ($architecture in $architectures) { Run-Scenario 'citas' $architecture $round }
        $conditions = if ($round % 2) { @('disponible','degradado') } else { @('degradado','disponible') }
        foreach ($condition in $conditions) {
            if ($condition -eq 'degradado') {
                Invoke-Docker -Arguments ($composeArgs + @('stop','grades'))
                try { Run-Scenario 'becas' $condition $round }
                finally { Invoke-Docker -Arguments ($composeArgs + @('up','-d','--no-deps','--wait','--wait-timeout','90','grades')) }
            } else { Run-Scenario 'becas' $condition $round }
        }
    }
    Write-Host "Resultados en $resultDir"
} finally {
    try { Invoke-Docker -Arguments ($composeArgs + @('stop')) }
    finally { [Environment]::SetEnvironmentVariable('SGA_E5_SEED_PASSWORD', $previousSeedPassword, 'Process') }
}
