# Tests only: where the panda's window is in the z-order relative to the taskbar (Shell_TrayWnd).
# EnumWindows lists top-level windows from the top down. Measured twice: at start, and after the
# taskbar was made the foreground window. (With the Start menu open the taskbar is not listed as
# visible, so that moment measures nothing.)
param([string]$Label)
Add-Type @"
using System; using System.Text; using System.Collections.Generic; using System.Runtime.InteropServices;
public static class ZOrder {
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L, T, R, B; }
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc f, IntPtr l);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern IntPtr FindWindow(string c, string t);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  // visible top-level windows, top first: index, class, title, rect
  public static List<string> List() {
    var rows = new List<string>(); int i = 0;
    EnumWindows((h, l) => {
      if (IsWindowVisible(h)) {
        var c = new StringBuilder(256); var t = new StringBuilder(256); RECT r;
        GetClassName(h, c, 256); GetWindowText(h, t, 256); GetWindowRect(h, out r);
        rows.Add(i + "|" + c + "|" + t + "|" + r.L + "," + r.T + "," + (r.R - r.L) + "x" + (r.B - r.T));
      }
      i++; return true;
    }, IntPtr.Zero);
    return rows;
  }
}
"@
function Order([string]$Moment) {
  $rows = [ZOrder]::List() | ForEach-Object { $f = $_ -split '\|', 4; [pscustomobject]@{ I = [int]$f[0]; Class = $f[1]; Title = $f[2]; Rect = $f[3] } }
  $bar = $rows | Where-Object Class -eq 'Shell_TrayWnd' | Select-Object -First 1
  $ours = @($rows | Where-Object { $_.Class -eq 'Chrome_WidgetWin_1' -and $_.Title -like 'Pofuduk*' })
  foreach ($w in $ours) { "    window $($w.I) '$($w.Title)' $($w.Rect)" | Write-Host }
  # the pet: the biggest window titled exactly "Pofuduk" (it spans the work area)
  $pet = $ours | Where-Object Title -eq 'Pofuduk' | Sort-Object { $a = ($_.Rect -split ',')[2] -split 'x'; [int]$a[0] * [int]$a[1] } -Descending | Select-Object -First 1
  if (-not $bar -or -not $pet) { return "${Moment}: not found (taskbar: $([bool]$bar), pet: $([bool]$pet))" }
  $where = if ($pet.I -lt $bar.I) { 'above' } else { 'below' }
  return "${Moment}: $where (pet $($pet.I), taskbar $($bar.I) $($bar.Rect))"
}
$lines = @(Order 'at start')
$tray = [ZOrder]::FindWindow('Shell_TrayWnd', $null)
$ok = [ZOrder]::SetForegroundWindow($tray); Start-Sleep 2
$lines += Order "after SetForegroundWindow(taskbar) = $ok"
"$Label | " + ($lines -join ' | ')
