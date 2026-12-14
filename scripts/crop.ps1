param(
  [Parameter(Mandatory = $true)][string]$In,
  [Parameter(Mandatory = $true)][string]$Out,
  [int]$X = 0, [int]$Y = 0, [int]$W = 100, [int]$H = 100, [double]$Scale = 2.0
)
Add-Type -AssemblyName System.Drawing
$img = [System.Drawing.Image]::FromFile($In)
try {
  $w = [Math]::Min($W, $img.Width - $X)
  $h = [Math]::Min($H, $img.Height - $Y)
  if ($w -lt 8 -or $h -lt 8) { Write-Output 'ERR region'; exit 1 }
  $nw = [int]($w * $Scale); $nh = [int]($h * $Scale)
  $bmp = New-Object System.Drawing.Bitmap $nw, $nh
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
  $g.DrawImage($img, (New-Object System.Drawing.Rectangle 0, 0, $nw, $nh), (New-Object System.Drawing.Rectangle $X, $Y, $w, $h), [System.Drawing.GraphicsUnit]::Pixel)
  $g.Dispose()
  $bmp.Save($Out, [System.Drawing.Imaging.ImageFormat]::Png)
  $bmp.Dispose()
  Write-Output "OK $Out"
} finally {
  $img.Dispose()
}
