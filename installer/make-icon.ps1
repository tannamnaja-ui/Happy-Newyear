# Draws icon.ico: a gold circle with the letters HNY. ASCII only.
param([string]$Out = (Join-Path $PSScriptRoot 'icon.ico'))
Add-Type -AssemblyName System.Drawing
$sizes = 256, 128, 64, 48, 32, 24, 16
$pngs = foreach ($s in $sizes) {
  $b = New-Object Drawing.Bitmap $s, $s
  $g = [Drawing.Graphics]::FromImage($b)
  $g.SmoothingMode = 'AntiAlias'; $g.TextRenderingHint = 'AntiAliasGridFit'
  $m = [single]($s * 0.02); $d = [single]($s - 2 * $m)
  $rect = New-Object Drawing.RectangleF $m, $m, $d, $d
  $gold = New-Object Drawing.Drawing2D.LinearGradientBrush $rect, ([Drawing.Color]::FromArgb(255, 228, 130)), ([Drawing.Color]::FromArgb(205, 145, 20)), 45
  $g.FillEllipse($gold, $rect)
  if ($s -ge 32) {
    $i = [single]($s * 0.07)
    $pen = New-Object Drawing.Pen ([Drawing.Color]::FromArgb(255, 246, 205)), ([single]($s * 0.025))
    $g.DrawEllipse($pen, $i, $i, [single]($s - 2 * $i), [single]($s - 2 * $i))
  }
  # Fit the letters to the circle by outline, so every size is centred the same way.
  $path = New-Object Drawing.Drawing2D.GraphicsPath
  $path.AddString('HNY', (New-Object Drawing.FontFamily 'Arial'), 1, 100, (New-Object Drawing.PointF 0, 0), [Drawing.StringFormat]::GenericTypographic)
  $r = $path.GetBounds(); $k = [single]($s * $(if ($s -lt 32) { 0.84 } else { 0.68 }) / $r.Width)
  $mx = New-Object Drawing.Drawing2D.Matrix
  $mx.Translate([single]($s / 2), [single]($s / 2)); $mx.Scale($k, $k); $mx.Translate([single](-$r.X - $r.Width / 2), [single](-$r.Y - $r.Height / 2))
  $path.Transform($mx)
  $g.FillPath((New-Object Drawing.SolidBrush ([Drawing.Color]::FromArgb(92, 52, 0))), $path)
  $g.Dispose()
  $ms = New-Object IO.MemoryStream; $b.Save($ms, 'Png'); $b.Dispose()
  , $ms.ToArray()
}
$fs = [IO.File]::Create($Out); $w = New-Object IO.BinaryWriter $fs
$w.Write([uint16]0); $w.Write([uint16]1); $w.Write([uint16]$sizes.Count)
$off = 6 + 16 * $sizes.Count
for ($n = 0; $n -lt $sizes.Count; $n++) {
  $z = [byte]($sizes[$n] % 256)
  $w.Write($z); $w.Write($z); $w.Write([uint16]0); $w.Write([uint16]1); $w.Write([uint16]32); $w.Write([uint32]$pngs[$n].Length); $w.Write([uint32]$off)
  $off += $pngs[$n].Length
}
foreach ($p in $pngs) { $w.Write([byte[]]$p) }
$w.Close()
