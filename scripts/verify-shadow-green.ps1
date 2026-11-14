param([string]$ImagePath, [switch]$Garment)
Add-Type -AssemblyName System.Drawing
$source = [System.Drawing.Bitmap]::new($ImagePath)
$rect = [System.Drawing.Rectangle]::new(0, 0, $source.Width, $source.Height)
$bits = $source.LockBits($rect, [System.Drawing.Imaging.ImageLockMode]::ReadOnly, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
try {
  $bytes = [byte[]]::new($source.Width * $source.Height * 4)
  [System.Runtime.InteropServices.Marshal]::Copy($bits.Scan0, $bytes, 0, $bytes.Length)
} finally { $source.UnlockBits($bits) }
$payload = @{ width=$source.Width; height=$source.Height; bgra=[Convert]::ToBase64String($bytes); garment=[bool]$Garment } | ConvertTo-Json -Compress
$prefix = if ($Garment) { 'garment-key' } else { 'artwork-key' }
$results = ($payload | node scripts/verify-shadow-green.mjs) | ConvertFrom-Json
$comparison = [System.Drawing.Bitmap]::new(1000, 500)
$graphics = [System.Drawing.Graphics]::FromImage($comparison)
$graphics.Clear([System.Drawing.Color]::FromArgb(70,70,70))
$column = 0
foreach ($variant in @('before', 'after')) {
  $pixels = [Convert]::FromBase64String($results.$variant)
  $output = [System.Drawing.Bitmap]::new($source.Width, $source.Height)
  $locked = $output.LockBits($rect, [System.Drawing.Imaging.ImageLockMode]::WriteOnly, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
  try { [System.Runtime.InteropServices.Marshal]::Copy($pixels, 0, $locked.Scan0, $pixels.Length) }
  finally { $output.UnlockBits($locked) }
  $output.Save((Join-Path $PWD "$prefix-$variant.png"), [System.Drawing.Imaging.ImageFormat]::Png)
  $graphics.DrawImage($output, [System.Drawing.Rectangle]::new($column * 500, 0, 500, 500))
  $column += 1
  $output.Dispose()
}
$comparison.Save((Join-Path $PWD "$prefix-comparison.png"), [System.Drawing.Imaging.ImageFormat]::Png)
$graphics.Dispose()
$comparison.Dispose()
$source.Dispose()
Write-Output $results.measurements
