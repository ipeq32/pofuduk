# Tests only: where the panda's window is in the z-order relative to the taskbar (Shell_TrayWnd),
# then again after the taskbar has been brought to the front. EnumWindows lists top-level windows
# from the top down. Prints "above" or "below" for both moments.
param([string]$Label)
Add-Type @"
using System; using System.Text; using System.Collections.Generic; using System.Runtime.InteropServices;
public static class ZOrder {
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc f, IntPtr l);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern IntPtr FindWindow(string c, string t);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  // index of the first visible window with this class (and title, if given)
  public static int Find(string cls, string title) {
    int i = 0, found = -1;
    EnumWindows((h, l) => {
      if (IsWindowVisible(h)) {
        var c = new StringBuilder(256); var t = new StringBuilder(256);
        GetClassName(h, c, 256); GetWindowText(h, t, 256);
        if (c.ToString() == cls && (title == null || t.ToString() == title)) { found = i; return false; }
      }
      i++; return true;
    }, IntPtr.Zero);
    return found;
  }
}
"@
function Order {
  $pet = [ZOrder]::Find('Chrome_WidgetWin_1', 'Pofuduk'); $bar = [ZOrder]::Find('Shell_TrayWnd', $null)
  if ($pet -lt 0 -or $bar -lt 0) { return "pet $pet, taskbar $bar: not found" }
  return $(if ($pet -lt $bar) { 'above' } else { 'below' }) + " (pet $pet, taskbar $bar)"
}
$first = Order
$bar = [ZOrder]::FindWindow('Shell_TrayWnd', $null)
[void][ZOrder]::SetForegroundWindow($bar); Start-Sleep 2
$second = Order
"$Label | at start: $first | after the taskbar came to the front: $second"
