[CmdletBinding()]
param(
    [Parameter(Mandatory=$true)][string]$SgaRoot,
    [string]$ReportDirectory,
    [ValidateSet('Todos','Matricula','Citas','Becas','Degradacion','Migracion')][string]$Escenario = 'Todos',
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
$migrationProject = $project + '-migracion'
$migrationCompose = Join-Path $resultDir 'compose-e5-migracion.json'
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
if ($Escenario -in 'Todos','Migracion') {
    # El corte necesita una semilla propia, sin escrituras de las pruebas de carga.
    $config.name = $migrationProject
    $labService.environment.LAB_ENVIRONMENT = $migrationProject
    foreach ($resources in @($config.networks,$config.volumes)) {
        foreach ($key in $resources.Keys) {
            if ($resources[$key].external) { throw 'El laboratorio de migración requiere recursos propios de Docker.' }
            $resources[$key].name = $migrationProject + '_' + $key
        }
    }
    [System.IO.File]::WriteAllText($migrationCompose, ($config | ConvertTo-Json -Depth 80), $encoding)
    $migrationArgs = @('compose','--project-name',$migrationProject,'-f',$migrationCompose)
    Invoke-Docker -Arguments ($migrationArgs + @('config','--quiet'))
}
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
    if ($Escenario -eq 'Migracion') { $composeArgs = $migrationArgs }
    Invoke-Docker -Arguments ($composeArgs + @('up','--build','--wait','--wait-timeout','300'))
    foreach ($round in 1..3) {
        $architectures = if ($round % 2) { @('monolith','microservices') } else { @('microservices','monolith') }
        if ($Escenario -in 'Todos','Matricula') {
            foreach ($vus in 500,1000) {
                foreach ($architecture in $architectures) { Run-Scenario 'matricula' $architecture $round $vus }
            }
        }
        if ($Escenario -in 'Todos','Citas') {
            foreach ($architecture in $architectures) { Run-Scenario 'citas' $architecture $round }
        }
        $conditions = if ($round % 2) { @('disponible','degradado') } else { @('degradado','disponible') }
        if ($Escenario -in 'Todos','Becas') {
            foreach ($condition in $conditions) {
                Run-Scenario 'preparar-becas' $condition $round
                try {
                    if ($condition -eq 'degradado') {
                        Invoke-Docker -Arguments ($composeArgs + @('stop','grades'))
                        try { Run-Scenario 'becas' $condition $round }
                        finally { Invoke-Docker -Arguments ($composeArgs + @('up','-d','--no-deps','--wait','--wait-timeout','90','grades')) }
                    } else { Run-Scenario 'becas' $condition $round }
                } finally { Run-Scenario 'cerrar-becas' $condition $round }
            }
        }
        if ($Escenario -in 'Todos','Degradacion') {
            Run-Scenario 'preparar-degradacion' 'rutas' $round
            try {
                foreach ($condition in $conditions) {
                    if ($condition -eq 'degradado') {
                        Invoke-Docker -Arguments ($composeArgs + @('stop','legacy'))
                        try { Run-Scenario 'degradacion' $condition $round }
                        finally { Invoke-Docker -Arguments ($composeArgs + @('up','-d','--no-deps','--wait','--wait-timeout','90','legacy')) }
                    } else { Run-Scenario 'degradacion' $condition $round }
                }
            } finally { Run-Scenario 'cerrar-degradacion' 'rutas' $round }
        }
    }
    if ($Escenario -eq 'Todos') {
        Invoke-Docker -Arguments ($composeArgs + @('stop'))
        $composeArgs = $migrationArgs
        Invoke-Docker -Arguments ($composeArgs + @('up','--no-build','--wait','--wait-timeout','300'))
    }
    if ($Escenario -in 'Todos','Migracion') {
        foreach ($round in 1..3) {
            foreach ($domain in 'gym','welfare') { Run-Scenario 'migracion' $domain $round }
        }
    }
    Write-Host "Resultados en $resultDir"
} finally {
    try { Invoke-Docker -Arguments ($composeArgs + @('stop')) }
    finally { [Environment]::SetEnvironmentVariable('SGA_E5_SEED_PASSWORD', $previousSeedPassword, 'Process') }
}

