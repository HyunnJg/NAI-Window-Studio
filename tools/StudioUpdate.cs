using System;
using System.Diagnostics;
using System.IO;
using System.Security.Cryptography;
using System.Windows.Forms;
using Microsoft.Win32;

// This process must outlive Electron and run outside the directory NSIS replaces.
internal static class StudioUpdate
{
    // electron-builder UUID v5 for io.github.hyunnjg.sdstudio.
    private const string Key = @"Software\9311f5a4-67d3-520d-98ca-33d52f03f51b";

    private static string Scope(string directory)
    {
        var user = Registry.GetValue(@"HKEY_CURRENT_USER\" + Key, "InstallLocation", null) as string;
        var machine = Registry.GetValue(@"HKEY_LOCAL_MACHINE\" + Key, "InstallLocation", null) as string;
        var perUser = String.Equals(directory, user, StringComparison.OrdinalIgnoreCase);
        var perMachine = String.Equals(directory, machine, StringComparison.OrdinalIgnoreCase);
        if (perUser == perMachine) throw new InvalidOperationException();
        return perUser ? "/currentuser" : "/allusers";
    }

    private static int Main(string[] args)
    {
        if (args.Length != 4) return 1;
        string exe = args[1], setup = args[2], digest = args[3];
        try
        {
            string directory = Path.GetDirectoryName(exe);
            if (Path.GetFileName(exe) != "NAI Window Studio.exe" || !File.Exists(exe)) return 2;
            string target = Scope(directory);
            using (var parent = Process.GetProcessById(Int32.Parse(args[0])))
            using (var file = File.Open(setup, FileMode.Open, FileAccess.Read, FileShare.Read))
            using (var sha = SHA256.Create())
            {
                if (parent.HasExited) return 2;
                string hash = BitConverter.ToString(sha.ComputeHash(file)).Replace("-", "");
                if (!String.Equals(hash, digest, StringComparison.OrdinalIgnoreCase)) return 3;
                Console.WriteLine("READY");
                if (Console.ReadLine() != "INSTALL" || !parent.WaitForExit(60000)) return 4;
                try
                {
                    if (Scope(directory) != target) return 5;
                    var start = new ProcessStartInfo(setup, "/S --updated " + target);
                    start.WorkingDirectory = Path.GetDirectoryName(setup);
                    using (var installer = Process.Start(start))
                    {
                        installer.WaitForExit();
                        return installer.ExitCode;
                    }
                }
                finally
                {
                    // Let the reopened app remove the cached installer immediately.
                    file.Dispose();
                    // If setup failed or UAC was cancelled, reopen the previous version.
                    try
                    {
                        Process.Start(new ProcessStartInfo(exe) { WorkingDirectory = directory });
                    }
                    catch
                    {
                        // The app may be unavailable. Keep recovery instructions independent of its profile.
                        MessageBox.Show(
                            "설치를 마치지 못했습니다. 정식판을 다시 설치하세요.\n" +
                            "The update failed. Please reinstall the latest stable release.\n" +
                            "更新に失敗しました。最新の安定版を再インストールしてください。\n\n" +
                            "https://github.com/HyunnJg/NAI-Window-Studio/releases/latest",
                            "NAI Window Studio");
                    }
                }
            }
        }
        catch { return 6; }
    }
}
