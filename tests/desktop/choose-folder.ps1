# Clicks through the installer's window like a person: tries a folder it must refuse, then
# installs in another one. The smoke test calls it on Windows.
param(
  [Parameter(Mandatory)] [string] $Installer,
  [Parameter(Mandatory)] [string] $Refused,
  [Parameter(Mandatory)] [string] $Folder,
  [Parameter(Mandatory)] [string] $Shots
)
$ErrorActionPreference = 'Stop'

Add-Type -AssemblyName System.Drawing, System.Windows.Forms
Add-Type @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;

public static class Win {
  delegate bool Each(IntPtr window, IntPtr data);
  [DllImport("user32.dll")] static extern bool EnumWindows(Each each, IntPtr data);
  [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr parent, Each each, IntPtr data);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr window);
  [DllImport("user32.dll")] static extern int GetDlgCtrlID(IntPtr window);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window, out uint process);
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr window, uint message, IntPtr a, IntPtr b);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr window);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)]
  static extern IntPtr SendMessage(IntPtr window, uint message, IntPtr a, StringBuilder b);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)]
  public static extern IntPtr SendMessage(IntPtr window, uint message, IntPtr a, string b);

  public static string Text(IntPtr window) {
    var text = new StringBuilder(1024);
    SendMessage(window, 0x000D, (IntPtr)text.Capacity, text);
    return text.ToString();
  }

  public static IntPtr[] Windows(uint process) {
    var found = new List<IntPtr>();
    EnumWindows((window, data) => {
      uint owner;
      GetWindowThreadProcessId(window, out owner);
      if (owner == process && IsWindowVisible(window) && Text(window) != "") found.Add(window);
      return true;
    }, IntPtr.Zero);
    return found.ToArray();
  }

  public static IntPtr Control(IntPtr parent, int id) {
    var found = IntPtr.Zero;
    EnumChildWindows(parent, (window, data) => {
      if ((GetDlgCtrlID(window) & 0xFFFF) != id || !IsWindowVisible(window)) return true;
      found = window;
      return false;
    }, IntPtr.Zero);
    return found;
  }
}
'@

$nextButton = 1
$folderBox = 1019
$openAfterwards = 1203
$messageText = 0xFFFF
$setText = 0x000C
$close = 0x0010
$setCheck = 0x00F1
$click = 0x00F5

function Save-Screen([string] $name) {
  $size = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
  $image = New-Object System.Drawing.Bitmap $size.Width, $size.Height
  [System.Drawing.Graphics]::FromImage($image).CopyFromScreen($size.Location, [System.Drawing.Point]::Empty, $size.Size)
  $image.Save((Join-Path $Shots "$name.png"))
  $image.Dispose()
}

function Wait-For([string] $what, [scriptblock] $find, [int] $seconds = 30) {
  $until = (Get-Date).AddSeconds($seconds)
  while ((Get-Date) -lt $until) {
    $found = & $find
    if ($found -is [IntPtr]) { if ($found -ne [IntPtr]::Zero) { return $found } }
    elseif ($found) { return $found }
    Start-Sleep -Milliseconds 200
  }
  Save-Screen 'installer-failure'
  throw "Waited $seconds seconds for $what"
}

$setup = Start-Process $Installer -PassThru
try {
  $main = Wait-For 'the installer window' {
    [Win]::Windows($setup.Id) | Where-Object { [Win]::Control($_, $folderBox) -ne [IntPtr]::Zero } | Select-Object -First 1
  }
  $box = [Win]::Control($main, $folderBox)
  $next = [Win]::Control($main, $nextButton)
  [void][Win]::SetForegroundWindow($main)
  "Suggested folder: $([Win]::Text($box))"

  [void][Win]::SendMessage($box, $setText, [IntPtr]::Zero, $Refused)
  [void][Win]::PostMessage($next, $click, [IntPtr]::Zero, [IntPtr]::Zero)
  $message = Wait-For 'the refusal' {
    [Win]::Windows($setup.Id) | Where-Object { $_ -ne $main -and [Win]::Control($_, $messageText) -ne [IntPtr]::Zero } | Select-Object -First 1
  }
  $said = [Win]::Text([Win]::Control($message, $messageText))
  "Refused: $said"
  if ($said -notlike '*already other files*') { throw 'Refused for another reason' }
  Save-Screen 'installer-refused'
  [void][Win]::PostMessage($message, $close, [IntPtr]::Zero, [IntPtr]::Zero)
  [void](Wait-For 'the refusal to close' { @([Win]::Windows($setup.Id)).Count -eq 1 })

  [void][Win]::SendMessage($box, $setText, [IntPtr]::Zero, $Folder)
  Start-Sleep -Milliseconds 500
  Save-Screen 'installer-folder'
  [void][Win]::PostMessage($next, $click, [IntPtr]::Zero, [IntPtr]::Zero)
  $open = Wait-For 'the last page' { [Win]::Control($main, $openAfterwards) } 180
  Save-Screen 'installer-done'
  [void][Win]::SendMessage($open, $setCheck, [IntPtr]::Zero, $null)
  [void][Win]::PostMessage($next, $click, [IntPtr]::Zero, [IntPtr]::Zero)
  if (-not $setup.WaitForExit(30000)) { throw 'The installer did not close' }
} finally {
  if (-not $setup.HasExited) { $setup.Kill() }
}
