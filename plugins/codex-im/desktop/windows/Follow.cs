// Windows desktop shell notifications and process exit handles, with no timers.
// This per-session helper has no access to messages or to the manager's API.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Text;
using System.Runtime.InteropServices;
using System.Threading;
using System.Windows.Forms;

internal sealed class Follow : Form
{
    [DllImport("user32.dll")] static extern bool RegisterShellHookWindow(IntPtr window);
    [DllImport("user32.dll")] static extern bool DeregisterShellHookWindow(IntPtr window);
    [DllImport("user32.dll")] static extern int RegisterWindowMessage(string name);
    [DllImport("user32.dll")] static extern int GetWindowThreadProcessId(IntPtr window, out int pid);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr window);
    delegate bool Enumerate(IntPtr window, IntPtr data);
    [DllImport("user32.dll")] static extern bool EnumWindows(Enumerate next, IntPtr data);
    [DllImport("kernel32.dll")] static extern IntPtr OpenProcess(int access, bool inherit, int pid);
    [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);
    [DllImport("kernel32.dll", CharSet=CharSet.Unicode)]
    static extern bool QueryFullProcessImageName(IntPtr handle, int flags, StringBuilder name, ref int length);

    readonly int shell = RegisterWindowMessage("SHELLHOOK");
    readonly Dictionary<int, Process> hosts = new Dictionary<int, Process>();
    readonly string node, launcher;
    readonly StringBuilder image = new StringBuilder(1024);
    Process pending;
    bool stopping;

    Follow(string node, string launcher)
    {
        this.node = node;
        this.launcher = launcher;
        if (shell == 0 || !RegisterShellHookWindow(Handle))
            throw new InvalidOperationException();
    }

    // The shell thread must keep accepting events during a slow worker shutdown.
    // At most one launcher runs. On completion reconcile the latest host count,
    // including a desktop restart or another exit during this transition.
    void Notify()
    {
        if (pending != null || stopping) return;
        bool open = hosts.Count != 0;
        string action = open ? "--codex-open" : "--codex-exit";
        var child = new Process();
        try
        {
            child.StartInfo = new ProcessStartInfo(node, "\"" + launcher + "\" " + action) {
                CreateNoWindow = true, UseShellExecute = false
            };
            child.SynchronizingObject = this;
            child.EnableRaisingEvents = true;
            child.Exited += delegate {
                pending = null;
                child.Dispose();
                if (stopping) Application.ExitThread();
                else if (open != (hosts.Count != 0)) Notify();
            };
            pending = child;
            child.Start();
        }
        catch
        {
            pending = null;
            child.Dispose(); // The installation may have been removed.
        }
    }

    void Stop()
    {
        stopping = true;
        if (pending == null) Application.ExitThread();
    }

    // Query just the window owner with limited rights. Process.ProcessName
    // on .NET Framework would enumerate the system's entire process table.
    void Observe(IntPtr window, bool existing)
    {
        int pid;
        if (GetWindowThreadProcessId(window, out pid) == 0 || hosts.ContainsKey(pid)) return;
        var handle = OpenProcess(0x1000, false, pid);
        if (handle == IntPtr.Zero) return;
        Process p = null;
        try
        {
            int length = image.Capacity;
            if (!QueryFullProcessImageName(handle, 0, image, ref length)) return;
            var path = image.ToString();
            if (!path.EndsWith("\\ChatGPT.exe", StringComparison.OrdinalIgnoreCase) &&
                !path.EndsWith("\\Codex.exe", StringComparison.OrdinalIgnoreCase)) return;
            // Windows Store builds use ChatGPT.exe. Ignore the bundled Codex CLI,
            // ordinary ChatGPT, app-server, and windowless Electron helpers.
            if (path.EndsWith("\\resources\\codex.exe", StringComparison.OrdinalIgnoreCase) ||
                FileVersionInfo.GetVersionInfo(path).ProductName != "Codex") return;
            p = Process.GetProcessById(pid);
            p.SynchronizingObject = this;
            p.Exited += ClosedHost;
            p.EnableRaisingEvents = true;
            if (p.HasExited) return;
            hosts.Add(p.Id, p);
            p = null; // retained until process exit
            if (!existing && hosts.Count == 1) Notify();
        }
        catch { /* An unrelated, short-lived or protected process. */ }
        finally { CloseHandle(handle); if (p != null) p.Dispose(); }
    }

    void ClosedHost(object sender, EventArgs unused)
    {
        var p = (Process)sender;
        if (!hosts.ContainsValue(p)) return;
        hosts.Remove(p.Id);
        p.Dispose();
        if (hosts.Count == 0) Notify();
    }

    protected override void WndProc(ref Message m)
    {
        // HSHELL_WINDOWCREATED. Do not inspect window titles, keys or UI content.
        if (m.Msg == shell && m.WParam.ToInt32() == 1) Observe(m.LParam, false);
        base.WndProc(ref m);
    }

    [STAThread]
    static int Main(string[] args)
    {
        try
        {
            bool created;
            string key = @"Local\CodexIM.Follow." + args[0];
            using (var gate = new Mutex(true, key, out created))
            using (var stop = new EventWaitHandle(false, EventResetMode.ManualReset, key + ".stop"))
            {
                bool quit = args.Length <= 2;
                if (quit)
                {
                    if (created) return 0;
                    stop.Set();
                    if (args.Length == 2) return 0; // opt-out from the manager itself
                }
                if (!created)
                {
                    if (!stop.WaitOne(0)) return 0; // ordinary duplicate
                    try { if (!gate.WaitOne(32000)) return 1; }
                    catch (AbandonedMutexException) { }
                    if (quit || !stop.WaitOne(0)) return 0;
                    stop.Reset(); // re-enable after a pending opt-out
                }
                using (var app = new Follow(args[1], args[2]))
                {
                    var wait = ThreadPool.RegisterWaitForSingleObject(stop,
                        (state, timeout) => app.BeginInvoke((Action)app.Stop), null, -1, true);
                    EnumWindows((window, data) => {
                        if (IsWindowVisible(window)) app.Observe(window, true);
                        return true;
                    }, IntPtr.Zero);
                    Console.WriteLine("ready");
                    Console.Out.Flush();
                    if (app.hosts.Count != 0 && args[3] == "resume") app.Notify();
                    Application.Run();
                    wait.Unregister(null);
                    DeregisterShellHookWindow(app.Handle);
                    foreach (var p in app.hosts.Values) p.Dispose();
                }
                gate.ReleaseMutex();
            }
            return 0;
        }
        catch { return 1; }
    }
}
