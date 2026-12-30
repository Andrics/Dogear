# Clicks a Dogear notification the way Windows does it: by asking for the program that the Start
# menu shortcut and the registry name for this, which starts it when it isn't running.
param([Parameter(Mandatory)][string]$Kind)
$ErrorActionPreference = 'Stop'

Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;

[ComImport, Guid("53E31837-6600-4A81-9395-75CFFE746F94"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface INotificationActivationCallback
{
    void Activate(
        [MarshalAs(UnmanagedType.LPWStr)] string app,
        [MarshalAs(UnmanagedType.LPWStr)] string arguments,
        IntPtr data,
        uint count);
}

public static class Notifications
{
    [DllImport("ole32.dll", PreserveSig = false)]
    static extern void CoCreateInstance(
        [MarshalAs(UnmanagedType.LPStruct)] Guid program,
        IntPtr outer,
        uint context,
        [MarshalAs(UnmanagedType.LPStruct)] Guid wanted,
        [MarshalAs(UnmanagedType.Interface)] out INotificationActivationCallback callback);

    public static void Click(string program, string app, string arguments)
    {
        INotificationActivationCallback callback;
        const uint LocalServer = 4;
        CoCreateInstance(new Guid(program), IntPtr.Zero, LocalServer, typeof(INotificationActivationCallback).GUID, out callback);
        callback.Activate(app, arguments, IntPtr.Zero, 0);
    }
}
'@

[Notifications]::Click('{6B3E0F0C-6A53-4F0B-9D0C-3C1E5B7A42D9}', 'io.github.andrics.dogear', "tag=$Kind")
