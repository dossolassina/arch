export const WINDOWS_SCANNER_BRIDGE_FILENAME = 'Passerelle-Scanner-GED.bat';
export const UNIX_SCANNER_BRIDGE_FILENAME = 'passerelle-scanner-ged.py';

function sanitizeBridgeAppOrigin(rawOrigin?: string): string {
  const candidate =
    typeof rawOrigin === 'string' && rawOrigin.trim()
      ? rawOrigin.trim()
      : typeof window !== 'undefined' && window.location?.origin
        ? window.location.origin
        : '';
  if (!candidate) return '';
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
    return parsed.origin;
  } catch {
    return '';
  }
}

export function buildWindowsScannerBridgeScript(appOrigin?: string): string {
  const pinnedOrigin = sanitizeBridgeAppOrigin(appOrigin);
  return [
    '@echo off',
    'chcp 65001 >nul',
    'title Passerelle Scanner GED (127.0.0.1:8787)',
    'echo ============================================================',
    'echo   Passerelle Scanner Locale GED (Windows WIA + HP Reseau)',
    'echo   Ecoute locale uniquement : http://127.0.0.1:8787',
    'echo   Gardez cette fenetre ouverte pendant vos numerisations.',
    'echo ============================================================',
    'set "__GED_BAT=%~f0"',
    'powershell -NoProfile -ExecutionPolicy Bypass -Command "$t=[IO.File]::ReadAllText($env:__GED_BAT,[Text.Encoding]::UTF8);$k=\'###PS_START###\';$i=$t.IndexOf($k)+$k.Length;Invoke-Expression $t.Substring($i)"',
    'pause',
    'exit /b',
    '###PS_START###',
    'Add-Type -AssemblyName System.Drawing',
    '[System.Net.ServicePointManager]::SecurityProtocol = [System.Net.SecurityProtocolType]::Tls12',
    '[System.Net.ServicePointManager]::ServerCertificateValidationCallback = { $true }',
    '',
    '$MAX_BODY_BYTES = 65536',
    '$MAX_XML_BYTES = 524288',
    '$MAX_SCAN_BYTES = 26214400',
    `$PINNED_APP_ORIGIN = "${pinnedOrigin}"`,
    '',
    'function Test-AllowedOrigin {',
    '  param([string]$Origin)',
    '  if ([string]::IsNullOrWhiteSpace($Origin)) { return $false }',
    '  if (-not [string]::IsNullOrWhiteSpace($PINNED_APP_ORIGIN) -and $Origin.Equals($PINNED_APP_ORIGIN, [System.StringComparison]::OrdinalIgnoreCase)) { return $true }',
    '  if ($Origin -match "^http://(localhost|127\\.0\\.0\\.1)(:\\d{1,5})?$") { return $true }',
    '  if ($Origin -match "^chrome-extension://[a-p]{32}$") { return $true }',
    '  return $false',
    '}',
    '',
    'function Test-AllowedHostHeader {',
    '  param([string]$HostHeader)',
    '  if ([string]::IsNullOrWhiteSpace($HostHeader)) { return $false }',
    '  return ($HostHeader.ToLower() -match "^(127\\.0\\.0\\.1|localhost):8787$")',
    '}',
    '',
    'function Test-AllowedLanHost {',
    '  param([string]$HostName)',
    '  $h = $HostName.Trim().ToLower().Trim("[", "]")',
    '  if ([string]::IsNullOrWhiteSpace($h)) { return $false }',
    '  if ($h -eq "0.0.0.0" -or $h -eq "metadata.google.internal" -or $h -eq "metadata" -or $h.StartsWith("169.254.") -or $h.StartsWith("0.")) { return $false }',
    '  if ($h -eq "localhost" -or $h -eq "127.0.0.1") { return $true }',
    '  if ($h.EndsWith(".local") -and $h -match "^[a-z0-9.-]+$") { return $true }',
    '  $ip = $null',
    '  if ([System.Net.IPAddress]::TryParse($h, [ref]$ip)) {',
    '    if ($ip.AddressFamily -ne [System.Net.Sockets.AddressFamily]::InterNetwork) { return $false }',
    '    $b = $ip.GetAddressBytes()',
    '    if ($b[0] -eq 192 -and $b[1] -eq 168) { return $true }',
    '    if ($b[0] -eq 10) { return $true }',
    '    if ($b[0] -eq 172 -and $b[1] -ge 16 -and $b[1] -le 31) { return $true }',
    '    return $false',
    '  }',
    '  return ($h -match "^[a-z0-9][a-z0-9-]{0,62}$" -and $h -notmatch "^\\d+$")',
    '}',
    '',
    'function Test-AllowedLanUrl {',
    '  param([string]$RawUrl)',
    '  try {',
    '    $u = [Uri]$RawUrl',
    '    if ($u.Scheme -ne "http" -and $u.Scheme -ne "https") { return $false }',
    '    return (Test-AllowedLanHost -HostName $u.Host)',
    '  } catch { return $false }',
    '}',
    '',
    'function Send-HttpBytes {',
    '  param($Stream, [int]$StatusCode, [string]$StatusText, [string]$ContentType, [byte[]]$BodyBytes, [string]$AllowOrigin = "")',
    '  $corsLine = if (-not [string]::IsNullOrWhiteSpace($AllowOrigin)) { "Access-Control-Allow-Origin: $AllowOrigin`r`nVary: Origin`r`n" } else { "" }',
    '  $header = "HTTP/1.1 $StatusCode $StatusText`r`n" +',
    '    $corsLine +',
    '    "Access-Control-Allow-Methods: GET, POST, OPTIONS`r`n" +',
    '    "Access-Control-Allow-Headers: Content-Type`r`n" +',
    '    "Access-Control-Allow-Private-Network: true`r`n" +',
    '    "X-Content-Type-Options: nosniff`r`n" +',
    '    "Content-Type: $ContentType`r`n" +',
    '    "Content-Length: $($BodyBytes.Length)`r`n" +',
    '    "Connection: close`r`n`r`n"',
    '  $headerBytes = [System.Text.Encoding]::ASCII.GetBytes($header)',
    '  $Stream.Write($headerBytes, 0, $headerBytes.Length)',
    '  if ($BodyBytes.Length -gt 0) {',
    '    $Stream.Write($BodyBytes, 0, $BodyBytes.Length)',
    '  }',
    '  $Stream.Flush()',
    '}',
    '',
    'function Send-Json {',
    '  param($Stream, [int]$StatusCode, [string]$StatusText, $Data, [string]$AllowOrigin = "")',
    '  $json = ($Data | ConvertTo-Json -Depth 6 -Compress)',
    '  $bytes = [System.Text.Encoding]::UTF8.GetBytes($json)',
    '  Send-HttpBytes -Stream $Stream -StatusCode $StatusCode -StatusText $StatusText -ContentType "application/json; charset=utf-8" -BodyBytes $bytes -AllowOrigin $AllowOrigin',
    '}',
    '',
    'function Read-HttpRequest {',
    '  param($Stream)',
    '  $ms = New-Object System.IO.MemoryStream',
    '  $buf = New-Object byte[] 8192',
    '  $headerEnd = -1',
    '  while ($true) {',
    '    $read = $Stream.Read($buf, 0, $buf.Length)',
    '    if ($read -le 0) { break }',
    '    $ms.Write($buf, 0, $read)',
    '    $arr = $ms.ToArray()',
    '    for ($i = 0; $i -le $arr.Length - 4; $i++) {',
    '      if ($arr[$i] -eq 13 -and $arr[$i+1] -eq 10 -and $arr[$i+2] -eq 13 -and $arr[$i+3] -eq 10) {',
    '        $headerEnd = $i',
    '        break',
    '      }',
    '    }',
    '    if ($headerEnd -ge 0) { break }',
    '    if ($ms.Length -gt 65536) { break }',
    '  }',
    '  if ($headerEnd -lt 0) { return $null }',
    '  $allBytes = $ms.ToArray()',
    '  $headerText = [System.Text.Encoding]::ASCII.GetString($allBytes, 0, $headerEnd)',
    '  $lines = $headerText -split "`r`n"',
    '  $parts = $lines[0] -split " "',
    '  $method = if ($parts.Length -ge 1) { $parts[0].ToUpper() } else { "GET" }',
    '  $rawTarget = if ($parts.Length -ge 2) { $parts[1] } else { "/" }',
    '  $contentLength = 0',
    '  $hostHeader = ""',
    '  $originHeader = ""',
    '  foreach ($line in $lines) {',
    '    if ($line -match "^Content-Length:\\s*(\\d+)") { $contentLength = [long]$matches[1] }',
    '    elseif ($line -match "^Host:\\s*(.+)$") { $hostHeader = $matches[1].Trim() }',
    '    elseif ($line -match "^Origin:\\s*(.+)$") { $originHeader = $matches[1].Trim() }',
    '  }',
    '  if ($contentLength -lt 0 -or $contentLength -gt $MAX_BODY_BYTES) { throw "Charge utile trop volumineuse." }',
    '  $bodyStart = $headerEnd + 4',
    '  while (($ms.Length - $bodyStart) -lt $contentLength) {',
    '    $read = $Stream.Read($buf, 0, $buf.Length)',
    '    if ($read -le 0) { break }',
    '    $ms.Write($buf, 0, $read)',
    '  }',
    '  $finalBytes = $ms.ToArray()',
    '  $bodyText = ""',
    '  if ($contentLength -gt 0 -and ($finalBytes.Length - $bodyStart) -ge $contentLength) {',
    '    $bodyText = [System.Text.Encoding]::UTF8.GetString($finalBytes, $bodyStart, [int]$contentLength)',
    '  }',
    '  return @{ Method = $method; Target = $rawTarget; Body = $bodyText; Host = $hostHeader; Origin = $originHeader }',
    '}',
    '',
    'function Get-WiaDevices {',
    '  $list = @()',
    '  try {',
    '    $dm = New-Object -ComObject WIA.DeviceManager',
    '    foreach ($info in $dm.DeviceInfos) {',
    '      if ($info.Type -eq 1) {',
    '        $name = $info.DeviceID',
    '        try { $name = [string]$info.Properties.Item("Name").Value } catch {}',
    '        $list += @{ id = [string]$info.DeviceID; label = "$name (Windows WIA)"; source = "wia" }',
    '      }',
    '    }',
    '  } catch {}',
    '  return ,$list',
    '}',
    '',
    'function Invoke-WiaScan {',
    '  param([string]$DeviceId, [int]$Resolution, [string]$ColorMode)',
    '  $dm = New-Object -ComObject WIA.DeviceManager',
    '  $targetInfo = $null',
    '  foreach ($info in $dm.DeviceInfos) {',
    '    if ($info.Type -eq 1 -and ([string]$info.DeviceID -eq $DeviceId)) {',
    '      $targetInfo = $info',
    '      break',
    '    }',
    '  }',
    '  if ($null -eq $targetInfo) { throw "Scanner Windows introuvable." }',
    '  $device = $targetInfo.Connect()',
    '  $item = $device.Items.Item(1)',
    '  $intent = 1',
    '  if ($ColorMode -eq "Gray") { $intent = 2 } elseif ($ColorMode -eq "Lineart") { $intent = 4 }',
    '  try { $item.Properties.Item("6146").Value = $intent } catch {}',
    '  try { $item.Properties.Item("6147").Value = $Resolution } catch {}',
    '  try { $item.Properties.Item("6148").Value = $Resolution } catch {}',
    '  $wiaPng = "{B96B3CAF-0728-11D3-9D7B-0000F81EF32E}"',
    '  $img = $null',
    '  try {',
    '    $img = $item.Transfer($wiaPng)',
    '  } catch {',
    '    try {',
    '      $img = $item.Transfer()',
    '    } catch {',
    '      $cd = New-Object -ComObject WIA.CommonDialog',
    '      $img = $cd.ShowTransfer($item, $wiaPng, $false)',
    '    }',
    '  }',
    '  $rawBytes = [byte[]]$img.FileData.BinaryData',
    '  $inStream = New-Object System.IO.MemoryStream(,$rawBytes)',
    '  $drawingImg = [System.Drawing.Image]::FromStream($inStream)',
    '  $outStream = New-Object System.IO.MemoryStream',
    '  $drawingImg.Save($outStream, [System.Drawing.Imaging.ImageFormat]::Png)',
    '  $pngBytes = $outStream.ToArray()',
    '  $drawingImg.Dispose()',
    '  $inStream.Dispose()',
    '  $outStream.Dispose()',
    '  return @{ mimeType = "image/png"; dataBase64 = [Convert]::ToBase64String($pngBytes) }',
    '}',
    '',
    'function Probe-EsclHost {',
    '  param([string]$HostInput)',
    '  $clean = $HostInput.Trim()',
    '  $candidates = @()',
    '  if ($clean -match "^https?://") {',
    '    $u = [Uri]$clean',
    '    $candidates += $u.GetLeftPart([System.UriPartial]::Authority)',
    '  } else {',
    '    $candidates += "http://${clean}"',
    '    $candidates += "https://${clean}"',
    '    $candidates += "http://${clean}:8080"',
    '  }',
    '  foreach ($base in $candidates) {',
    '    if (-not (Test-AllowedLanUrl -RawUrl $base)) { continue }',
    '    try {',
    '      $req = [System.Net.HttpWebRequest]::Create("$base/eSCL/ScannerCapabilities")',
    '      $req.Method = "GET"',
    '      $req.AllowAutoRedirect = $false',
    '      $req.Timeout = 2000',
    '      $resp = $req.GetResponse()',
    '      $ms = New-Object System.IO.MemoryStream',
    '      $buf = New-Object byte[] 8192',
    '      $rs = $resp.GetResponseStream()',
    '      while (($n = $rs.Read($buf, 0, $buf.Length)) -gt 0) {',
    '        if (($ms.Length + $n) -gt $MAX_XML_BYTES) { throw "Reponse XML trop volumineuse." }',
    '        $ms.Write($buf, 0, $n)',
    '      }',
    '      $resp.Close()',
    '      $xmlText = [System.Text.Encoding]::UTF8.GetString($ms.ToArray())',
    '      $label = "Scanner reseau ($base)"',
    '      if ($xmlText -match "<(?:pwg:)?MakeAndModel>([^<]+)</(?:pwg:)?MakeAndModel>") {',
    '        $label = "$($matches[1].Trim()) (HP / eSCL reseau)"',
    '      }',
    '      return @{ found = $true; endpoint = $base; label = $label }',
    '    } catch {}',
    '  }',
    '  return @{ found = $false }',
    '}',
    '',
    'function Invoke-EsclScan {',
    '  param([string]$Endpoint, [int]$Resolution, [string]$ColorMode, [string]$InputSource = "Platen")',
    '  if (-not (Test-AllowedLanUrl -RawUrl $Endpoint)) { throw "Adresse scanner non autorisee." }',
    '  if ($Resolution -ne 150 -and $Resolution -ne 300 -and $Resolution -ne 600) { $Resolution = 300 }',
    '  $sourceVal = if ($InputSource -eq "Feeder") { "Feeder" } else { "Platen" }',
    '  $esclColor = "RGB24"',
    '  if ($ColorMode -eq "Gray" -or $ColorMode -eq "Lineart") { $esclColor = "Grayscale8" }',
    '  $endpointUri = New-Object System.Uri($Endpoint)',
    '  $cleanEndpoint = $endpointUri.GetLeftPart([System.UriPartial]::Authority)',
    '  $capVersion = "2.0"',
    '  $scanWidth = if ($sourceVal -eq "Feeder") { 2480 } else { 2550 }',
    '  $scanHeight = 3507',
    '  $effectiveRes = $Resolution',
    '  try {',
    '    $capReq = [System.Net.HttpWebRequest]::Create("$cleanEndpoint/eSCL/ScannerCapabilities")',
    '    $capReq.Method = "GET"',
    '    $capReq.AllowAutoRedirect = $false',
    '    $capReq.Timeout = 4000',
    '    $capResp = $capReq.GetResponse()',
    '    $capReader = New-Object System.IO.StreamReader($capResp.GetResponseStream(), [System.Text.Encoding]::UTF8)',
    '    $capXml = $capReader.ReadToEnd()',
    '    $capReader.Close(); $capResp.Close()',
    '    if ($capXml -match "<(?:[a-zA-Z0-9_-]+:)?Version>([^<]+)</(?:[a-zA-Z0-9_-]+:)?Version>") { $capVersion = $matches[1].Trim() }',
    '    $secTag = if ($sourceVal -eq "Feeder") { "AdfSimplexInputCaps" } else { "PlatenInputCaps" }',
    '    $secXml = $capXml',
    '    if ($capXml -match "(?s)<(?:[a-zA-Z0-9_-]+:)?$secTag[^>]*>(.*?)</(?:[a-zA-Z0-9_-]+:)?$secTag>") { $secXml = $matches[1] }',
    '    if ($secXml -match "<(?:[a-zA-Z0-9_-]+:)?MaxWidth>(\\d+)</") { $mw = [int]$matches[1]; if ($mw -gt 0 -and $mw -lt $scanWidth) { $scanWidth = $mw } }',
    '    if ($secXml -match "<(?:[a-zA-Z0-9_-]+:)?MaxHeight>(\\d+)</") { $mh = [int]$matches[1]; if ($mh -gt 0 -and $mh -lt $scanHeight) { $scanHeight = $mh } }',
    '    if ($sourceVal -eq "Feeder" -and $effectiveRes -gt 300 -and $secXml -notmatch "<(?:[a-zA-Z0-9_-]+:)?XResolution>600</") { $effectiveRes = 300 }',
    '  } catch {}',
    '  $xmlAttempts = @(',
    '    "<?xml version=`"1.0`" encoding=`"UTF-8`"?><scan:ScanSettings xmlns:pwg=`"http://www.pwg.org/schemas/2010/12/sm`" xmlns:scan=`"http://schemas.hp.com/imaging/escl/2011/05/03`"><pwg:Version>$capVersion</pwg:Version><pwg:ScanRegions><pwg:ScanRegion><pwg:Height>$scanHeight</pwg:Height><pwg:ContentRegionUnits>escl:ThreeHundredthsOfInches</pwg:ContentRegionUnits><pwg:Width>$scanWidth</pwg:Width><pwg:XOffset>0</pwg:XOffset><pwg:YOffset>0</pwg:YOffset></pwg:ScanRegion></pwg:ScanRegions><pwg:InputSource>$sourceVal</pwg:InputSource><pwg:DocumentFormat>image/jpeg</pwg:DocumentFormat><scan:ColorMode>$esclColor</scan:ColorMode><scan:XResolution>$effectiveRes</scan:XResolution><scan:YResolution>$effectiveRes</scan:YResolution></scan:ScanSettings>",',
    '    "<?xml version=`"1.0`" encoding=`"UTF-8`"?><scan:ScanSettings xmlns:pwg=`"http://www.pwg.org/schemas/2010/12/sm`" xmlns:scan=`"http://schemas.hp.com/imaging/escl/2011/05/03`"><pwg:Version>2.0</pwg:Version><pwg:ScanRegions><pwg:ScanRegion><pwg:Height>$scanHeight</pwg:Height><pwg:ContentRegionUnits>escl:ThreeHundredthsOfInches</pwg:ContentRegionUnits><pwg:Width>$scanWidth</pwg:Width><pwg:XOffset>0</pwg:XOffset><pwg:YOffset>0</pwg:YOffset></pwg:ScanRegion></pwg:ScanRegions><pwg:InputSource>$sourceVal</pwg:InputSource><pwg:DocumentFormat>image/jpeg</pwg:DocumentFormat><scan:DocumentFormatExt>image/jpeg</scan:DocumentFormatExt><scan:ColorMode>$esclColor</scan:ColorMode><scan:XResolution>$effectiveRes</scan:XResolution><scan:YResolution>$effectiveRes</scan:YResolution></scan:ScanSettings>",',
    '    "<?xml version=`"1.0`" encoding=`"UTF-8`"?><scan:ScanSettings xmlns:pwg=`"http://www.pwg.org/schemas/2010/12/sm`" xmlns:scan=`"http://schemas.hp.com/imaging/escl/2011/05/03`"><pwg:Version>2.0</pwg:Version><pwg:InputSource>$sourceVal</pwg:InputSource><pwg:DocumentFormat>image/jpeg</pwg:DocumentFormat><scan:ColorMode>RGB24</scan:ColorMode><scan:XResolution>300</scan:XResolution><scan:YResolution>300</scan:YResolution></scan:ScanSettings>"',
    '  )',
    '  $location = ""',
    '  $lastJobErr = $null',
    '  foreach ($xmlBody in $xmlAttempts) {',
    '    try {',
    '      $jobReq = [System.Net.HttpWebRequest]::Create("$cleanEndpoint/eSCL/ScanJobs")',
    '      $jobReq.Method = "POST"',
    '      $jobReq.AllowAutoRedirect = $false',
    '      $jobReq.ContentType = "text/xml"',
    '      $jobReq.Timeout = 15000',
    '      $postBytes = [System.Text.Encoding]::UTF8.GetBytes($xmlBody)',
    '      $jobReq.ContentLength = $postBytes.Length',
    '      $reqStream = $jobReq.GetRequestStream()',
    '      $reqStream.Write($postBytes, 0, $postBytes.Length)',
    '      $reqStream.Close()',
    '      $jobResp = $jobReq.GetResponse()',
    '      $location = $jobResp.Headers["Location"]',
    '      $jobResp.Close()',
    '      if (-not [string]::IsNullOrWhiteSpace($location)) { $lastJobErr = $null; break }',
    '    } catch {',
    '      $lastJobErr = $_.Exception.Message',
    '    }',
    '  }',
    '  if ([string]::IsNullOrWhiteSpace($location)) { throw $(if ($lastJobErr) { $lastJobErr } else { "En-tete Location eSCL absent." }) }',
    '  $jobUri = New-Object System.Uri($endpointUri, $location)',
    '  if ($jobUri.Authority -ne $endpointUri.Authority) { throw "Origine de tache eSCL invalide." }',
    '  $cleanJobUrl = $jobUri.AbsoluteUri.TrimEnd("/")',
    '  $docUrl = $cleanJobUrl + "/NextDocument"',
    '  try {',
    '    $docReq = [System.Net.HttpWebRequest]::Create($docUrl)',
    '    $docReq.Method = "GET"',
    '    $docReq.AllowAutoRedirect = $false',
    '    $docReq.Timeout = 45000',
    '    $docResp = $docReq.GetResponse()',
    '    $mime = if ($docResp.ContentType) { ($docResp.ContentType -split ";")[0].Trim().ToLower() } else { "image/jpeg" }',
    '    if (-not ($mime.StartsWith("image/") -or $mime -eq "application/pdf")) { $docResp.Close(); throw "Type de fichier inattendu." }',
    '    $docMs = New-Object System.IO.MemoryStream',
    '    $buf = New-Object byte[] 16384',
    '    $ds = $docResp.GetResponseStream()',
    '    while (($n = $ds.Read($buf, 0, $buf.Length)) -gt 0) {',
    '      if (($docMs.Length + $n) -gt $MAX_SCAN_BYTES) { $docResp.Close(); throw "Document scanne trop volumineux." }',
    '      $docMs.Write($buf, 0, $n)',
    '    }',
    '    $docResp.Close()',
    '    return @{ mimeType = $mime; dataBase64 = [Convert]::ToBase64String($docMs.ToArray()) }',
    '  } finally {',
    '    try { $delReq = [System.Net.HttpWebRequest]::Create($cleanJobUrl); $delReq.Method = "DELETE"; $delReq.Timeout = 3000; $delResp = $delReq.GetResponse(); $delResp.Close() } catch {}',
    '  }',
    '}',
    '',
    '$listener = New-Object System.Net.Sockets.TcpListener([System.Net.IPAddress]::Loopback, 8787)',
    '$listener.Start()',
    'Write-Host "Passerelle prete sur http://127.0.0.1:8787" -ForegroundColor Green',
    '',
    'while ($true) {',
    '  $client = $listener.AcceptTcpClient()',
    '  try {',
    '    $stream = $client.GetStream()',
    '    $stream.ReadTimeout = 5000',
    '    $req = Read-HttpRequest -Stream $stream',
    '    if ($null -eq $req) { continue }',
    '    if (-not (Test-AllowedHostHeader -HostHeader $req.Host)) {',
    '      Send-Json -Stream $stream -StatusCode 403 -StatusText "Forbidden" -Data @{ error = "Hote non autorise." }',
    '      continue',
    '    }',
    '    $allowOrigin = ""',
    '    if (-not [string]::IsNullOrWhiteSpace($req.Origin)) {',
    '      if (-not (Test-AllowedOrigin -Origin $req.Origin)) {',
    '        Send-Json -Stream $stream -StatusCode 403 -StatusText "Forbidden" -Data @{ error = "Origine non autorisee." }',
    '        continue',
    '      }',
    '      $allowOrigin = $req.Origin',
    '    }',
    '    if ($req.Method -eq "OPTIONS") {',
    '      Send-HttpBytes -Stream $stream -StatusCode 204 -StatusText "No Content" -ContentType "text/plain" -BodyBytes ([byte[]]@()) -AllowOrigin $allowOrigin',
    '      continue',
    '    }',
    '    $targetParts = $req.Target -split "\\?", 2',
    '    $path = $targetParts[0]',
    '    $query = if ($targetParts.Length -gt 1) { $targetParts[1] } else { "" }',
    '    if ($req.Method -eq "GET" -and $path -eq "/health") {',
    '      Send-Json -Stream $stream -StatusCode 200 -StatusText "OK" -Data @{ ok = $true; platform = "windows" } -AllowOrigin $allowOrigin',
    '    } elseif ($req.Method -eq "GET" -and $path -eq "/devices") {',
    '      $devs = Get-WiaDevices',
    '      Send-Json -Stream $stream -StatusCode 200 -StatusText "OK" -Data @{ devices = @($devs) } -AllowOrigin $allowOrigin',
    '    } elseif ($req.Method -eq "GET" -and $path -eq "/escl-probe") {',
    '      $hostVal = ""',
    '      if ($query -match "(?:^|&)host=([^&]+)") { $hostVal = [Uri]::UnescapeDataString($matches[1]) }',
    '      if ($hostVal -notmatch "^[a-zA-Z0-9.:/\\-]+$") {',
    '        Send-Json -Stream $stream -StatusCode 400 -StatusText "Bad Request" -Data @{ error = "Adresse scanner invalide." } -AllowOrigin $allowOrigin',
    '      } else {',
    '        $res = Probe-EsclHost -HostInput $hostVal',
    '        Send-Json -Stream $stream -StatusCode 200 -StatusText "OK" -Data $res -AllowOrigin $allowOrigin',
    '      }',
    '    } elseif ($req.Method -eq "POST" -and $path -eq "/scan") {',
    '      $payload = $req.Body | ConvertFrom-Json',
    '      $resNum = [int]$payload.resolution',
    '      if ($resNum -ne 150 -and $resNum -ne 300 -and $resNum -ne 600) { $resNum = 300 }',
    '      $modeVal = [string]$payload.colorMode',
    '      if ($modeVal -ne "Color" -and $modeVal -ne "Gray" -and $modeVal -ne "Lineart") { $modeVal = "Color" }',
    '      $res = Invoke-WiaScan -DeviceId ([string]$payload.deviceId) -Resolution $resNum -ColorMode $modeVal',
    '      Send-Json -Stream $stream -StatusCode 200 -StatusText "OK" -Data $res -AllowOrigin $allowOrigin',
    '    } elseif ($req.Method -eq "POST" -and $path -eq "/escl-scan") {',
    '      $payload = $req.Body | ConvertFrom-Json',
    '      $srcVal = if ($payload.inputSource -eq "Feeder") { "Feeder" } else { "Platen" }',
    '      $res = Invoke-EsclScan -Endpoint ([string]$payload.endpoint) -Resolution ([int]$payload.resolution) -ColorMode ([string]$payload.colorMode) -InputSource $srcVal',
    '      Send-Json -Stream $stream -StatusCode 200 -StatusText "OK" -Data $res -AllowOrigin $allowOrigin',
    '    } else {',
    '      Send-Json -Stream $stream -StatusCode 404 -StatusText "Not Found" -Data @{ error = "Route introuvable." } -AllowOrigin $allowOrigin',
    '    }',
    '  } catch {',
    '    try {',
    '      Send-Json -Stream $stream -StatusCode 502 -StatusText "Bad Gateway" -Data @{ error = $_.Exception.Message }',
    '    } catch {}',
    '  } finally {',
    '    $client.Close()',
    '  }',
    '}',
  ].join('\r\n');
}

export function buildUnixScannerBridgeScript(appOrigin?: string): string {
  const pinnedOrigin = sanitizeBridgeAppOrigin(appOrigin);
  return `#!/usr/bin/env python3
"""
Passerelle Scanner Locale GED (127.0.0.1:8787)
Relie l'application web aux scanners reseau HP (eSCL / AirScan) et aux pilotes SANE locaux.
"""
from http.server import BaseHTTPRequestHandler, HTTPServer
import base64
import ipaddress
import json
import re
import ssl
import subprocess
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET

HOST = "127.0.0.1"
PORT = 8787
MAX_BODY_BYTES = 64 * 1024
MAX_XML_BYTES = 512 * 1024
MAX_SCAN_BYTES = 25 * 1024 * 1024
PINNED_APP_ORIGIN = "${pinnedOrigin}"
SSL_CTX = ssl._create_unverified_context()


class NoRedirectHandler(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        raise urllib.error.HTTPError(req.full_url, code, "Redirection interdite", headers, fp)


URL_OPENER = urllib.request.build_opener(
    urllib.request.HTTPSHandler(context=SSL_CTX),
    NoRedirectHandler(),
)


def is_allowed_origin(origin: str) -> bool:
    if not origin:
        return False
    if PINNED_APP_ORIGIN and origin.lower() == PINNED_APP_ORIGIN.lower():
        return True
    return bool(
        re.match(r"^http://(?:localhost|127\\.0\\.0\\.1)(?::\\d{1,5})?$", origin)
        or re.match(r"^chrome-extension://[a-p]{32}$", origin)
    )


def is_allowed_host_header(host_header: str) -> bool:
    return bool(re.match(r"^(?:127\\.0\\.0\\.1|localhost):8787$", (host_header or "").strip().lower()))


def is_allowed_lan_host(hostname: str) -> bool:
    h = (hostname or "").strip().lower().strip("[]")
    if not h or h in ("0.0.0.0", "metadata.google.internal", "metadata", "169.254.169.254"):
        return False
    if h.startswith("169.254.") or h.startswith("0."):
        return False
    if h in ("localhost", "127.0.0.1"):
        return True
    if h.endswith(".local") and re.match(r"^[a-z0-9.-]+$", h):
        return True
    try:
        ip = ipaddress.ip_address(h)
        if ip.version != 4 or ip.is_link_local or ip.is_multicast or ip.is_unspecified:
            return False
        return ip.is_private
    except ValueError:
        return bool(re.match(r"^[a-z0-9][a-z0-9-]{0,62}$", h) and not h.isdigit())


def is_allowed_lan_url(raw_url: str) -> bool:
    try:
        parsed = urllib.parse.urlparse(raw_url)
        if parsed.scheme not in ("http", "https"):
            return False
        return is_allowed_lan_host(parsed.hostname or "")
    except Exception:
        return False


def read_limited(resp, max_bytes: int) -> bytes:
    chunks = []
    total = 0
    while True:
        chunk = resp.read(65536)
        if not chunk:
            break
        total += len(chunk)
        if total > max_bytes:
            raise RuntimeError("Reponse trop volumineuse.")
        chunks.append(chunk)
    return b"".join(chunks)


def list_sane_devices():
    devices = []
    try:
        out = subprocess.check_output(
            ["scanimage", "-f", "%d\\t%v %m (%t)\\n"],
            timeout=6,
            stderr=subprocess.DEVNULL,
        ).decode("utf-8", errors="ignore")
        for line in out.splitlines():
            if "\\t" in line:
                dev_id, label = line.split("\\t", 1)
                devices.append({"id": dev_id.strip(), "label": f"{label.strip()} (SANE)", "source": "sane"})
    except Exception:
        pass
    return devices


def probe_escl_host(host_input: str):
    clean = host_input.strip()
    candidates = []
    if clean.startswith(("http://", "https://")):
        parsed = urllib.parse.urlparse(clean)
        candidates.append(f"{parsed.scheme}://{parsed.netloc}")
    else:
        candidates.extend([f"http://{clean}", f"https://{clean}", f"http://{clean}:8080"])

    for base in candidates:
        if not is_allowed_lan_url(base):
            continue
        try:
            req = urllib.request.Request(f"{base}/eSCL/ScannerCapabilities", method="GET")
            with URL_OPENER.open(req, timeout=2.5) as resp:
                xml_bytes = read_limited(resp, MAX_XML_BYTES)
            root = ET.fromstring(xml_bytes)
            label = f"Scanner reseau ({base})"
            for elem in root.iter():
                if elem.tag.endswith("MakeAndModel") and elem.text:
                    label = f"{elem.text.strip()} (HP / eSCL reseau)"
                    break
            return {"found": True, "endpoint": base, "label": label}
        except Exception:
            continue
    return {"found": False}


def run_escl_scan(endpoint: str, resolution: int, color_mode: str, input_source: str = "Platen"):
    if not is_allowed_lan_url(endpoint):
        raise RuntimeError("Adresse scanner non autorisee.")
    parsed_ep = urllib.parse.urlparse(endpoint)
    clean_ep = f"{parsed_ep.scheme}://{parsed_ep.netloc}"
    res_val = resolution if resolution in (150, 300, 600) else 300
    source_val = "Feeder" if input_source == "Feeder" else "Platen"
    escl_color = "Grayscale8" if color_mode in ("Gray", "Lineart") else "RGB24"

    cap_version = "2.0"
    scan_width = 2480 if source_val == "Feeder" else 2550
    scan_height = 3507
    try:
        cap_req = urllib.request.Request(f"{clean_ep}/eSCL/ScannerCapabilities", method="GET")
        with URL_OPENER.open(cap_req, timeout=4) as cap_resp:
            cap_text = read_limited(cap_resp, MAX_XML_BYTES).decode("utf-8", errors="ignore")
        ver_m = re.search(r"<(?:[a-zA-Z0-9_-]+:)?Version>([^<]+)</", cap_text, re.I)
        if ver_m:
            cap_version = ver_m.group(1).strip()
        sec_tag = "AdfSimplexInputCaps" if source_val == "Feeder" else "PlatenInputCaps"
        sec_m = re.search(rf"<(?:[a-zA-Z0-9_-]+:)?{sec_tag}[^>]*>(.*?)</(?:[a-zA-Z0-9_-]+:)?{sec_tag}>", cap_text, re.I | re.S)
        sec_xml = sec_m.group(1) if sec_m else cap_text
        mw_m = re.search(r"<(?:[a-zA-Z0-9_-]+:)?MaxWidth>(\\d+)</", sec_xml, re.I)
        mh_m = re.search(r"<(?:[a-zA-Z0-9_-]+:)?MaxHeight>(\\d+)</", sec_xml, re.I)
        if mw_m and int(mw_m.group(1)) > 0:
            scan_width = min(scan_width, int(mw_m.group(1)))
        if mh_m and int(mh_m.group(1)) > 0:
            scan_height = min(scan_height, int(mh_m.group(1)))
        if source_val == "Feeder" and res_val > 300 and not re.search(r"<(?:[a-zA-Z0-9_-]+:)?XResolution>600</", sec_xml, re.I):
            res_val = 300
    except Exception:
        pass

    xml_attempts = [
        f"""<?xml version="1.0" encoding="UTF-8"?>
<scan:ScanSettings xmlns:pwg="http://www.pwg.org/schemas/2010/12/sm" xmlns:scan="http://schemas.hp.com/imaging/escl/2011/05/03">
  <pwg:Version>{cap_version}</pwg:Version>
  <pwg:ScanRegions>
    <pwg:ScanRegion>
      <pwg:Height>{scan_height}</pwg:Height>
      <pwg:ContentRegionUnits>escl:ThreeHundredthsOfInches</pwg:ContentRegionUnits>
      <pwg:Width>{scan_width}</pwg:Width>
      <pwg:XOffset>0</pwg:XOffset>
      <pwg:YOffset>0</pwg:YOffset>
    </pwg:ScanRegion>
  </pwg:ScanRegions>
  <pwg:InputSource>{source_val}</pwg:InputSource>
  <pwg:DocumentFormat>image/jpeg</pwg:DocumentFormat>
  <scan:ColorMode>{escl_color}</scan:ColorMode>
  <scan:XResolution>{int(res_val)}</scan:XResolution>
  <scan:YResolution>{int(res_val)}</scan:YResolution>
</scan:ScanSettings>""".encode("utf-8"),
        f"""<?xml version="1.0" encoding="UTF-8"?>
<scan:ScanSettings xmlns:pwg="http://www.pwg.org/schemas/2010/12/sm" xmlns:scan="http://schemas.hp.com/imaging/escl/2011/05/03">
  <pwg:Version>2.0</pwg:Version>
  <pwg:ScanRegions>
    <pwg:ScanRegion>
      <pwg:Height>{scan_height}</pwg:Height>
      <pwg:ContentRegionUnits>escl:ThreeHundredthsOfInches</pwg:ContentRegionUnits>
      <pwg:Width>{scan_width}</pwg:Width>
      <pwg:XOffset>0</pwg:XOffset>
      <pwg:YOffset>0</pwg:YOffset>
    </pwg:ScanRegion>
  </pwg:ScanRegions>
  <pwg:InputSource>{source_val}</pwg:InputSource>
  <pwg:DocumentFormat>image/jpeg</pwg:DocumentFormat>
  <scan:DocumentFormatExt>image/jpeg</scan:DocumentFormatExt>
  <scan:ColorMode>{escl_color}</scan:ColorMode>
  <scan:XResolution>{int(res_val)}</scan:XResolution>
  <scan:YResolution>{int(res_val)}</scan:YResolution>
</scan:ScanSettings>""".encode("utf-8"),
        f"""<?xml version="1.0" encoding="UTF-8"?>
<scan:ScanSettings xmlns:pwg="http://www.pwg.org/schemas/2010/12/sm" xmlns:scan="http://schemas.hp.com/imaging/escl/2011/05/03">
  <pwg:Version>2.0</pwg:Version>
  <pwg:InputSource>{source_val}</pwg:InputSource>
  <pwg:DocumentFormat>image/jpeg</pwg:DocumentFormat>
  <scan:ColorMode>RGB24</scan:ColorMode>
  <scan:XResolution>300</scan:XResolution>
  <scan:YResolution>300</scan:YResolution>
</scan:ScanSettings>""".encode("utf-8"),
    ]

    location = None
    last_err = None
    for xml_body in xml_attempts:
        try:
            req = urllib.request.Request(
                f"{clean_ep}/eSCL/ScanJobs",
                data=xml_body,
                headers={"Content-Type": "text/xml"},
                method="POST",
            )
            with URL_OPENER.open(req, timeout=15) as resp:
                location = resp.headers.get("Location")
            if location:
                last_err = None
                break
        except Exception as exc:
            last_err = exc
    if not location:
        raise RuntimeError(str(last_err) if last_err else "En-tete Location eSCL absent.")

    base_job_url = urllib.parse.urljoin(clean_ep + "/", location).rstrip("/")
    job_url = base_job_url + "/NextDocument"
    parsed_job = urllib.parse.urlparse(job_url)
    if (parsed_job.scheme, parsed_job.netloc) != (parsed_ep.scheme, parsed_ep.netloc):
        raise RuntimeError("Origine de tache eSCL invalide.")

    try:
        with URL_OPENER.open(urllib.request.Request(job_url, method="GET"), timeout=45) as doc:
            mime = (doc.headers.get("Content-Type") or "image/jpeg").split(";")[0].strip().lower()
            if not (mime.startswith("image/") or mime == "application/pdf"):
                raise RuntimeError("Type de fichier inattendu.")
            data = read_limited(doc, MAX_SCAN_BYTES)
        return {"mimeType": mime, "dataBase64": base64.b64encode(data).decode("ascii")}
    finally:
        try:
            URL_OPENER.open(urllib.request.Request(base_job_url, method="DELETE"), timeout=3).close()
        except Exception:
            pass


class BridgeHandler(BaseHTTPRequestHandler):
    def check_request_origin(self):
        if not is_allowed_host_header(self.headers.get("Host", "")):
            self.send_json(403, {"error": "Hote non autorise."}, "")
            return False, ""
        origin = (self.headers.get("Origin") or "").strip()
        if origin and not is_allowed_origin(origin):
            self.send_json(403, {"error": "Origine non autorisee."}, "")
            return False, ""
        return True, origin

    def send_cors_headers(self, allow_origin=""):
        if allow_origin:
            self.send_header("Access-Control-Allow-Origin", allow_origin)
            self.send_header("Vary", "Origin")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.send_header("Access-Control-Allow-Private-Network", "true")
        self.send_header("X-Content-Type-Options", "nosniff")

    def send_json(self, code, payload, allow_origin=""):
        body = json.dumps(payload).encode("utf-8")
        self.send_response(code)
        self.send_cors_headers(allow_origin)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_OPTIONS(self):
        ok, allow_origin = self.check_request_origin()
        if not ok:
            return
        self.send_response(204)
        self.send_cors_headers(allow_origin)
        self.send_header("Content-Length", "0")
        self.end_headers()

    def do_GET(self):
        ok, allow_origin = self.check_request_origin()
        if not ok:
            return
        parsed = urllib.parse.urlparse(self.path)
        if parsed.path == "/health":
            self.send_json(200, {"ok": True, "platform": "unix"}, allow_origin)
        elif parsed.path == "/devices":
            self.send_json(200, {"devices": list_sane_devices()}, allow_origin)
        elif parsed.path == "/escl-probe":
            qs = urllib.parse.parse_qs(parsed.query)
            host_val = (qs.get("host") or [""])[0]
            if not re.match(r"^[a-zA-Z0-9.:/\\-]+$", host_val):
                self.send_json(400, {"error": "Adresse scanner invalide."}, allow_origin)
                return
            self.send_json(200, probe_escl_host(host_val), allow_origin)
        else:
            self.send_json(404, {"error": "Route introuvable."}, allow_origin)

    def do_POST(self):
        ok, allow_origin = self.check_request_origin()
        if not ok:
            return
        try:
            length = int(self.headers.get("Content-Length", "0") or "0")
        except ValueError:
            self.send_json(400, {"error": "En-tete Content-Length invalide."}, allow_origin)
            return
        if length < 0 or length > MAX_BODY_BYTES:
            self.send_json(413, {"error": "Charge utile trop volumineuse."}, allow_origin)
            return
        raw = self.rfile.read(length) if length > 0 else b"{}"
        try:
            payload = json.loads(raw.decode("utf-8"))
        except Exception:
            self.send_json(400, {"error": "JSON invalide."}, allow_origin)
            return

        try:
            if self.path == "/scan":
                dev_id = str(payload.get("deviceId") or "").strip()
                res = int(payload.get("resolution") or 300)
                mode = str(payload.get("colorMode") or "Color")
                if not dev_id or dev_id.startswith("-") or not re.match(r"^[a-zA-Z0-9_.:/+@\\- ]+$", dev_id):
                    self.send_json(400, {"error": "Identifiant scanner invalide."}, allow_origin)
                    return
                if res not in (150, 300, 600):
                    res = 300
                if mode not in ("Color", "Gray", "Lineart"):
                    mode = "Color"
                img = subprocess.check_output(
                    ["scanimage", "--device-name", dev_id, "--resolution", str(res), "--mode", mode, "--format=png"],
                    timeout=45,
                )
                self.send_json(200, {"mimeType": "image/png", "dataBase64": base64.b64encode(img).decode("ascii")}, allow_origin)
            elif self.path == "/escl-scan":
                endpoint = str(payload.get("endpoint") or "").strip()
                res = int(payload.get("resolution") or 300)
                mode = str(payload.get("colorMode") or "Color")
                src = "Feeder" if str(payload.get("inputSource") or "") == "Feeder" else "Platen"
                if not is_allowed_lan_url(endpoint):
                    self.send_json(400, {"error": "Adresse eSCL invalide ou non autorisee."}, allow_origin)
                    return
                self.send_json(200, run_escl_scan(endpoint, res, mode, src), allow_origin)
            else:
                self.send_json(404, {"error": "Route introuvable."}, allow_origin)
        except Exception as exc:
            self.send_json(502, {"error": str(exc)}, allow_origin)


if __name__ == "__main__":
    print(f"Passerelle scanner GED active sur http://{HOST}:{PORT}")
    HTTPServer((HOST, PORT), BridgeHandler).serve_forever()
`;
}
