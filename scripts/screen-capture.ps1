param(
  [string]$Out = "D:\1\screen.jpg",
  [int]$X = 0,
  [int]$Y = 0,
  [int]$W = 0,
  [int]$H = 0,
  [int]$MaxWidth = 640,
  [int]$Quality = 80
)
Add-Type -AssemblyName System.Windows.Forms,System.Drawing
$b = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
if ($W -le 0 -or $H -le 0) { $X = 0; $Y = 0; $W = $b.Width; $H = $b.Height }
if ($X -lt 0) { $X = 0 }
if ($Y -lt 0) { $Y = 0 }
if (($X + $W) -gt $b.Width) { $W = $b.Width - $X }
if (($Y + $H) -gt $b.Height) { $H = $b.Height - $Y }
if ($W -lt 8 -or $H -lt 8) { Write-Output "ERR invalid region"; exit 1 }
$bmp = New-Object System.Drawing.Bitmap $W, $H
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.CopyFromScreen((New-Object System.Drawing.Point $X, $Y), [System.Drawing.Point]::Empty, (New-Object System.Drawing.Size $W, $H))
$g.Dispose()
$scale = [Math]::Min(1.0, $MaxWidth / $W)
$nw = [int]($W * $scale); $nh = [int]($H * $scale)
$small = New-Object System.Drawing.Bitmap $nw, $nh
$g2 = [System.Drawing.Graphics]::FromImage($small)
$g2.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
$g2.DrawImage($bmp, 0, 0, $nw, $nh)
$g2.Dispose(); $bmp.Dispose()
$codec = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object { $_.MimeType -eq 'image/jpeg' }
$ep = New-Object System.Drawing.Imaging.EncoderParameters(1)
$ep.Param[0] = New-Object System.Drawing.Imaging.EncoderParameter([System.Drawing.Imaging.Encoder]::Quality, [long]$Quality)
$small.Save($Out, $codec, $ep)
$small.Dispose()
Write-Output ("OK " + $Out + " " + $nw + "x" + $nh)
