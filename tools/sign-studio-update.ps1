#requires -Version 7.2
# Release maintainer only. The Windows account key is never part of the checkout.
[CmdletBinding(DefaultParameterSetName='Sign')]
param(
  [Parameter(Mandatory,ParameterSetName='Init')][switch]$Initialize,
  [Parameter(Mandatory,ParameterSetName='Sign')][string]$Installer,
  [Parameter(Mandatory,ParameterSetName='Sign')][ValidatePattern('^[0-9a-fA-F]{64}$')][string]$ExpectedSha256
)
$ErrorActionPreference = 'Stop'
if (!$IsWindows) { throw 'Windows CurrentUser protection is required' }
$folder = Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'NAI-Window-Studio-Signing'
$keyFile = Join-Path $folder 'release-v1.dpapi'
$publicFile = Join-Path $PSScriptRoot '../src/main/updatePublicKey.json'
$scope = [Security.Cryptography.DataProtectionScope]::CurrentUser
$key = [Security.Cryptography.ECDsa]::Create([Security.Cryptography.ECCurve+NamedCurves]::nistP256)
$private = $null
try {
  if ($Initialize) {
    if ((Test-Path -LiteralPath $keyFile) -or (Test-Path -LiteralPath $publicFile)) {
      throw 'A signing key or trusted public key already exists. Do not overwrite it.'
    }
    $null = [IO.Directory]::CreateDirectory($folder)
    if ((Get-Item -LiteralPath $folder).Attributes.HasFlag([IO.FileAttributes]::ReparsePoint)) { throw 'Unexpected key directory' }
    $private = $key.ExportPkcs8PrivateKey()
    $sealed = [Security.Cryptography.ProtectedData]::Protect($private,$null,$scope)
    [Array]::Clear($private,0,$private.Length)
    $file = [IO.File]::Open($keyFile,'CreateNew','Write','None')
    try { $file.Write($sealed,0,$sealed.Length) } finally { $file.Dispose() }
    $public = [Convert]::ToBase64String($key.ExportSubjectPublicKeyInfo())
    @{ spki = $public } | ConvertTo-Json | Set-Content -LiteralPath $publicFile -Encoding utf8NoBOM
  }

  $trusted = (Get-Content -Raw -LiteralPath $publicFile | ConvertFrom-Json).spki
  $private = [Security.Cryptography.ProtectedData]::Unprotect([IO.File]::ReadAllBytes($keyFile),$null,$scope)
  $used = 0
  $key.ImportPkcs8PrivateKey($private,[ref]$used)
  if ($used -ne $private.Length -or [Convert]::ToBase64String($key.ExportSubjectPublicKeyInfo()) -cne $trusted) { throw 'Unexpected release key' }
  if ($Initialize) {
    Write-Output 'Protected key created and matched to its public key.'
    return
  }

  $version = (Get-Content -LiteralPath (Join-Path $PSScriptRoot '../release/app/package.json') -Raw | ConvertFrom-Json).version
  if ($version -notmatch '^\d+\.\d+\.\d+$') { throw 'Expected a stable version' }
  $item = Get-Item -LiteralPath $Installer
  $name = "NAI-Window-Studio-Setup-$version-win-x64.exe"
  if ($item.Name -cne $name -or $item.VersionInfo.ProductName -cne 'NAI Window Studio' -or $item.VersionInfo.ProductVersion -cne $version) { throw 'Wrong Windows release installer' }
  $hash = (Get-FileHash -LiteralPath $item.FullName -Algorithm SHA256).Hash.ToLowerInvariant()
  if ($hash -ne $ExpectedSha256) { throw 'Installer differs from the verified candidate' }
  $payload = "NAI-Window-Studio/win-x64/v1|$version|$name|$($item.Length)|$hash"
  $data = [Text.Encoding]::ASCII.GetBytes($payload)
  $format = [Security.Cryptography.DSASignatureFormat]::IeeeP1363FixedFieldConcatenation
  $signature = $key.SignData($data,[Security.Cryptography.HashAlgorithmName]::SHA256,$format)
  if (!$key.VerifyData($data,$signature,[Security.Cryptography.HashAlgorithmName]::SHA256,$format)) { throw 'Signature check failed' }
  $output = Join-Path $item.DirectoryName 'studio-update-win-x64.json'
  [ordered]@{version=$version; name=$name; size=$item.Length; sha256=$hash; signature=[Convert]::ToBase64String($signature)} |
    ConvertTo-Json | Set-Content -LiteralPath $output -Encoding utf8NoBOM
  Write-Output $output
} finally {
  if ($null -ne $private) { [Array]::Clear($private,0,$private.Length) }
  $key.Dispose()
}
