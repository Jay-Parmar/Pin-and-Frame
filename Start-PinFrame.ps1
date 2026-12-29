[CmdletBinding()]
param(
    [ValidateRange(1024, 65535)]
    [int]$Port = 8000,
    [switch]$Rebuild,
    [switch]$Migrate
)

$ErrorActionPreference = 'Stop'
$python = Join-Path $PSScriptRoot '.venv\Scripts\python.exe'
$originalPassword = $env:POSTGRES_PASSWORD
$originalKey = $env:PINFRAME_SECRET_KEY

function Test-PinFrameBuildNeeded {
    $index = 'frontend\dist\index.html'
    if (-not (Test-Path -LiteralPath $index -PathType Leaf)) { return $true }
    $built = (Get-Item -LiteralPath $index).LastWriteTimeUtc
    $inputs = Get-Item -LiteralPath 'frontend\index.html', 'frontend\package.json',
        'frontend\package-lock.json', 'frontend\tsconfig.json', 'frontend\vite.config.ts'
    $inputs += Get-ChildItem -LiteralPath 'frontend\src' -File -Recurse
    foreach ($file in $inputs) {
        if ($file.LastWriteTimeUtc -gt $built) { return $true }
    }
    return $false
}

Push-Location -LiteralPath $PSScriptRoot
try {
    if (-not (Test-Path -LiteralPath $python)) {
        throw 'Set up the Python environment first. See docs/local-development.md.'
    }
    if ($Rebuild -or (Test-PinFrameBuildNeeded)) {
        if (-not (Test-Path -LiteralPath 'frontend\node_modules\.bin\vite.cmd')) {
            throw 'Install frontend dependencies with npm.cmd --prefix frontend ci.'
        }
        npm.cmd --prefix frontend run build
        if ($LASTEXITCODE -ne 0) { throw 'The frontend build failed.' }
    }
    if (-not $originalPassword) {
        $password = Read-Host 'Local PostgreSQL password' -AsSecureString
        $env:POSTGRES_PASSWORD = [System.Net.NetworkCredential]::new('', $password).Password
    }
    if (-not $originalKey) {
        $env:PINFRAME_SECRET_KEY = & $python -c 'import secrets; print(secrets.token_urlsafe(48))'
    }

    if ($Migrate) {
        & $python backend\manage.py migrate --noinput
    } else {
        & $python backend\manage.py migrate --check
    }
    if ($LASTEXITCODE -ne 0) {
        throw 'Check the local database connection. For pending migrations run .\Start-PinFrame.ps1 -Migrate.'
    }
    Write-Host "Open http://127.0.0.1:$Port/ after startup. Press Ctrl+C here to stop."
    & $python backend\manage.py runserver "127.0.0.1:$Port" --noreload
    if ($LASTEXITCODE -ne 0) { throw 'The local server stopped with an error.' }
}
finally {
    $env:POSTGRES_PASSWORD = $originalPassword
    $env:PINFRAME_SECRET_KEY = $originalKey
    Pop-Location
}
