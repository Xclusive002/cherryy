param(
  [Parameter(Mandatory = $true)]
  [uri] $BaseUrl,

  [Parameter(Mandatory = $true)]
  [string] $PhotoSignedUrl,

  [string] $VercelProtectionBypass = $env:VERCEL_PROTECTION_BYPASS
)

$base = $BaseUrl.AbsoluteUri.TrimEnd('/')
$supabase = $SupabaseUrl.AbsoluteUri.TrimEnd('/')
$headers = @{}
$curlProtectionArgs = @()
if ($VercelProtectionBypass) {
  $headers['x-vercel-protection-bypass'] = $VercelProtectionBypass
  $curlProtectionArgs = @('--header', "x-vercel-protection-bypass: $VercelProtectionBypass")
}

$health = Invoke-RestMethod -Uri "$base/api/health" -Headers $headers
if ($health.ok -ne $true) {
  throw 'Health check did not return ok: true.'
}
Write-Output 'PASS health endpoint'

$signupStatus = & curl.exe --silent --show-error --output NUL --write-out '%{http_code}' `
  --request POST `
  --header "Origin: $base" `
  --header 'Content-Type: application/json' `
  --data '{}' `
  @curlProtectionArgs "$base/api/auth/signup"
if ($LASTEXITCODE -ne 0 -or "$signupStatus" -ne '400') {
  throw "Email signup endpoint validation expected HTTP 400, received $signupStatus."
}
Write-Output 'PASS email signup endpoint validation'

$photoStatus = & curl.exe --silent --show-error --output NUL --write-out '%{http_code}' `
  --url $PhotoSignedUrl
if ($LASTEXITCODE -ne 0 -or "$photoStatus" -ne '200') {
  throw 'The supplied signed photo URL did not return HTTP 200.'
}
Write-Output 'PASS signed photo fetch'

$cronStatus = & curl.exe --silent --show-error --output NUL --write-out '%{http_code}' `
  @curlProtectionArgs "$base/api/cron/daily"
if ($LASTEXITCODE -ne 0 -or "$cronStatus" -ne '401') {
  throw "Cron authorization rejection expected HTTP 401, received $cronStatus."
}
Write-Output 'PASS cron rejects requests without a bearer secret'
