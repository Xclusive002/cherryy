param(
  [Parameter(Mandatory = $true)]
  [uri] $BaseUrl,

  [Parameter(Mandatory = $true)]
  [uri] $SupabaseUrl,

  [Parameter(Mandatory = $true)]
  [string] $SupabaseAnonKey,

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

$redirectTo = [uri]::EscapeDataString("$base/auth/callback")
$oauthUrl = "$supabase/auth/v1/authorize?provider=google&redirect_to=$redirectTo"
$oauthResult = & curl.exe --silent --show-error --output NUL --write-out '%{http_code} %{redirect_url}' `
  --header "apikey: $SupabaseAnonKey" $oauthUrl
if ($LASTEXITCODE -ne 0) {
  throw 'Could not reach the Supabase OAuth authorization endpoint.'
}
$oauthParts = "$oauthResult" -split '\s+', 2
if ($oauthParts.Count -ne 2 -or $oauthParts[0] -notmatch '^3\d\d$' -or
    $oauthParts[1] -notmatch '^https://accounts\.google\.com/') {
  throw "Google OAuth did not redirect to Google (HTTP $($oauthParts[0]))."
}
Write-Output 'PASS Google OAuth redirect'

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
