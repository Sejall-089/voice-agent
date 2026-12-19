// M45e: the small program between the Voice Agent extension in a browser and the app (docs/M45-plan.md, "The extension").
// A browser can only talk to a program IT starts (native messaging), and the app is already running, so this one exe has
// two ends:
//
//   chrome-extension://<our id>/ ...   the RELAY. The browser starts it when the extension connects. It waits for the app,
//                                      passes whole messages between the two, and ends when the browser closes it.
//   --serve                            the app starts this one. It owns the named pipe the relays connect to, and passes
//                                      their messages to the app over its own stdin and stdout.
//
// It runs from a copy in the app's data folder, so that an update of the app never finds it in the way. A file named
// "leave" beside it tells a waiting relay to end: the app writes one before it puts a newer copy there, and the
// uninstaller before it removes the folder.
//
// It never looks inside a message, keeps nothing, and opens no network connection.
//
// WHO MAY CONNECT. The pipe is for this Windows user only and never over the network. Each end asks Windows which program
// is at the other end and goes on only if it is THIS SAME exe, so a program that takes the pipe's name first gets nothing.
// The pipe's name carries the user and this exe's own path, so an installed copy and one run from source never mix. What
// this does not stop is said in SECURITY.md: a program already running as her can start this exe itself.
//
// WHICH BROWSER is Windows' answer too, never the extension's: the relay's parent process.
//
// Built by scripts/build-bridge.mjs with the C# compiler that is part of Windows (C# 5), for .NET Framework 4, which is
// part of Windows 10 and 11.
using System;
using System.Collections.Generic;
using System.IO;
using System.IO.Pipes;
using System.Runtime.InteropServices;
using System.Security.AccessControl;
using System.Security.Cryptography;
using System.Security.Principal;
using System.Text;
using System.Threading;

static class Bridge
{
    const string ExtensionOrigin = "chrome-extension://@EXTENSION_ID@/";
    // A browser takes at most 1 MB from a relay, and sends at most 64 MB.
    const int MaxToBrowser = 1024 * 1024;
    const int MaxToApp = 64 * 1024 * 1024;
    const int MaxBrowsers = 16;

    static int Main(string[] args)
    {
        if (args.Length > 0 && args[0] == "--serve") return Serve();
        if (args.Length > 0 && args[0] == ExtensionOrigin) return Relay();
        return 2;
    }

    static string PipeName()
    {
        using (WindowsIdentity me = WindowsIdentity.GetCurrent())
        using (SHA256 sha = SHA256.Create())
        {
            byte[] hash = sha.ComputeHash(Encoding.UTF8.GetBytes(me.User.Value + "|" + OwnPath().ToLowerInvariant()));
            return "voice-agent-browser-" + BitConverter.ToString(hash, 0, 12).Replace("-", "").ToLowerInvariant();
        }
    }

    // ---- The relay ------------------------------------------------------------------------------------------------

    static int Relay()
    {
        Stream fromBrowser = Console.OpenStandardInput();
        Stream toBrowser = Console.OpenStandardOutput();
        object pipeLock = new object();
        NamedPipeClientStream pipe = null;

        // The browser's messages. With no app there, they are dropped: the extension is told when one comes.
        Thread up = new Thread(delegate()
        {
            try
            {
                for (;;)
                {
                    byte[] message = ReadMessage(fromBrowser, MaxToApp);
                    if (message == null) break;
                    NamedPipeClientStream now;
                    lock (pipeLock) now = pipe;
                    if (now == null) continue;
                    try { WriteMessage(now, message); } catch (IOException) { } catch (ObjectDisposedException) { } catch (InvalidOperationException) { }
                    int size = message.Length;
                    message = null;
                    Tidy(size);
                }
            }
            catch (IOException) { }
            // The extension let go, or the browser closed.
            Environment.Exit(0);
        });
        up.IsBackground = true;
        up.Start();

        string name = PipeName();
        try
        {
            for (;;)
            {
                NamedPipeClientStream app = WaitForApp(name);
                lock (pipeLock) pipe = app;
                WriteMessage(toBrowser, Text("{\"app\":\"here\"}"));
                try
                {
                    for (;;)
                    {
                        byte[] message = ReadMessage(app, MaxToBrowser);
                        if (message == null) break;
                        WriteMessage(toBrowser, message);
                    }
                }
                catch (IOException) { if (!StillOpen(toBrowser)) return 0; }
                lock (pipeLock) pipe = null;
                app.Dispose();
                WriteMessage(toBrowser, Text("{\"app\":\"gone\"}"));
            }
        }
        catch (IOException)
        {
            return 0; // the browser is gone
        }
    }

    static bool StillOpen(Stream toBrowser)
    {
        try { toBrowser.Flush(); return true; } catch (IOException) { return false; }
    }

    static NamedPipeClientStream WaitForApp(string name)
    {
        string leave = Path.Combine(Path.GetDirectoryName(OwnPath()), "leave");
        for (;;)
        {
            if (File.Exists(leave)) Environment.Exit(0);
            if (WaitNamedPipe("\\\\.\\pipe\\" + name, 50))
            {
                NamedPipeClientStream pipe = new NamedPipeClientStream(".", name, PipeDirection.InOut, PipeOptions.Asynchronous, TokenImpersonationLevel.Identification);
                try
                {
                    pipe.Connect(200);
                    uint server;
                    if (GetNamedPipeServerProcessId(pipe.SafePipeHandle.DangerousGetHandle(), out server) && IsThisProgram(server)) return pipe;
                }
                catch (TimeoutException) { }
                catch (IOException) { }
                catch (UnauthorizedAccessException) { }
                pipe.Dispose();
            }
            Thread.Sleep(500);
        }
    }

    // ---- The app's end --------------------------------------------------------------------------------------------
    //
    // Each thing said to the app, and by it: a 4-byte length, then a 4-byte connection number, a 1-byte kind and the body.
    // The length counts all that follows it.
    const byte Opened = 1;   // to the app: {"pid":..,"program":"..."}, the browser's process
    const byte Closed = 2;   // both ways, no body
    const byte Message = 3;  // both ways
    const byte Ready = 4;    // to the app: the pipe is open
    const byte Busy = 5;     // to the app: another copy of the app has it (asked again every 2 seconds)

    static readonly object appLock = new object();
    static readonly Dictionary<int, NamedPipeServerStream> browsers = new Dictionary<int, NamedPipeServerStream>();
    static Stream toApp;

    static int Serve()
    {
        toApp = Console.OpenStandardOutput();
        Thread down = new Thread(FromApp);
        down.IsBackground = true;
        down.Start();

        string name = PipeName();
        using (Mutex one = new Mutex(false, "Local\\" + name))
        {
            bool said = false;
            for (;;)
            {
                bool mine;
                try { mine = one.WaitOne(2000); } catch (AbandonedMutexException) { mine = true; }
                if (mine) break;
                if (!said) Say(0, Busy, new byte[0]);
                said = true;
            }
            Say(0, Ready, new byte[0]);
            PipeSecurity only = new PipeSecurity();
            using (WindowsIdentity me = WindowsIdentity.GetCurrent())
            {
                only.AddAccessRule(new PipeAccessRule(new SecurityIdentifier(WellKnownSidType.NetworkSid, null), PipeAccessRights.FullControl, AccessControlType.Deny));
                only.AddAccessRule(new PipeAccessRule(me.User, PipeAccessRights.FullControl, AccessControlType.Allow));
            }
            int next = 1;
            for (;;)
            {
                NamedPipeServerStream pipe;
                try
                {
                    pipe = new NamedPipeServerStream(name, PipeDirection.InOut, MaxBrowsers, PipeTransmissionMode.Byte, PipeOptions.Asynchronous, 65536, 65536, only);
                }
                catch (IOException) { Thread.Sleep(1000); continue; } // every one is taken
                catch (UnauthorizedAccessException) { Thread.Sleep(1000); continue; } // another program took the name
                try { pipe.WaitForConnection(); } catch (IOException) { pipe.Dispose(); continue; }
                int id = next++;
                Thread each = new Thread(delegate() { Browser(id, pipe); });
                each.IsBackground = true;
                each.Start();
            }
        }
    }

    static void Browser(int id, NamedPipeServerStream pipe)
    {
        bool told = false;
        try
        {
            uint relay;
            if (!GetNamedPipeClientProcessId(pipe.SafePipeHandle.DangerousGetHandle(), out relay) || !IsThisProgram(relay)) return;
            uint pid;
            string program;
            if (!StartedBy(relay, out pid, out program)) return;
            lock (browsers) browsers[id] = pipe;
            Say(id, Opened, Text("{\"pid\":" + pid + ",\"program\":" + Quote(program) + "}"));
            told = true;
            for (;;)
            {
                byte[] message = ReadMessage(pipe, MaxToApp);
                if (message == null) break;
                Say(id, Message, message);
                int size = message.Length;
                message = null;
                Tidy(size);
            }
        }
        catch (IOException) { }
        catch (ObjectDisposedException) { }
        finally
        {
            lock (browsers) browsers.Remove(id);
            pipe.Dispose();
            if (told) Say(id, Closed, new byte[0]);
        }
    }

    static void FromApp()
    {
        Stream app = Console.OpenStandardInput();
        try
        {
            for (;;)
            {
                byte[] said = ReadMessage(app, MaxToApp);
                if (said == null || said.Length < 5) break;
                int id = BitConverter.ToInt32(said, 0);
                NamedPipeServerStream pipe;
                lock (browsers) browsers.TryGetValue(id, out pipe);
                if (pipe == null) continue;
                try
                {
                    if (said[4] == Closed) { pipe.Dispose(); continue; }
                    byte[] body = new byte[said.Length - 5];
                    Buffer.BlockCopy(said, 5, body, 0, body.Length);
                    if (said[4] == Message && body.Length <= MaxToBrowser) WriteMessage(pipe, body);
                }
                catch (IOException) { }
                catch (ObjectDisposedException) { }
                catch (InvalidOperationException) { }
            }
        }
        catch (IOException) { }
        // The app is gone, however it went.
        Environment.Exit(0);
    }

    static void Say(int id, byte kind, byte[] body)
    {
        byte[] whole = new byte[9 + body.Length];
        BitConverter.GetBytes(5 + body.Length).CopyTo(whole, 0);
        BitConverter.GetBytes(id).CopyTo(whole, 4);
        whole[8] = kind;
        Buffer.BlockCopy(body, 0, whole, 9, body.Length);
        try
        {
            lock (appLock)
            {
                toApp.Write(whole, 0, whole.Length);
                toApp.Flush();
            }
        }
        catch (IOException) { Environment.Exit(0); }
    }

    // ---- Messages: a 4-byte length, lowest byte first, then that many bytes. The browsers' own format. ---------------

    // Null at the end, or when the length is one no one should send.
    static byte[] ReadMessage(Stream from, int most)
    {
        byte[] head = new byte[4];
        if (!Fill(from, head)) return null;
        uint length = BitConverter.ToUInt32(head, 0);
        if (length > most) return null;
        byte[] body = new byte[length];
        return Fill(from, body) ? body : null;
    }

    static bool Fill(Stream from, byte[] into)
    {
        int at = 0;
        while (at < into.Length)
        {
            int read = from.Read(into, at, into.Length - at);
            if (read <= 0) return false;
            at += read;
        }
        return true;
    }

    static void WriteMessage(Stream to, byte[] body)
    {
        byte[] whole = new byte[4 + body.Length];
        BitConverter.GetBytes(body.Length).CopyTo(whole, 0);
        Buffer.BlockCopy(body, 0, whole, 4, body.Length);
        to.Write(whole, 0, whole.Length);
        to.Flush();
    }

    // This program sits idle for days. A big page's message (tens of MB) is not kept after it.
    static void Tidy(int size)
    {
        if (size > 1024 * 1024) GC.Collect();
    }

    static byte[] Text(string text) { return Encoding.UTF8.GetBytes(text); }

    static string Quote(string text)
    {
        StringBuilder quoted = new StringBuilder("\"");
        foreach (char c in text)
        {
            if (c == '"' || c == '\\') quoted.Append('\\').Append(c);
            else if (c < ' ') quoted.Append("\\u").Append(((int)c).ToString("x4"));
            else quoted.Append(c);
        }
        return quoted.Append('"').ToString();
    }

    // ---- Which program is that? ----------------------------------------------------------------------------------

    static string OwnPath() { return PathOf((uint)System.Diagnostics.Process.GetCurrentProcess().Id); }

    static bool IsThisProgram(uint pid)
    {
        string path = PathOf(pid);
        return path != null && string.Equals(path, OwnPath(), StringComparison.OrdinalIgnoreCase);
    }

    static string PathOf(uint pid)
    {
        IntPtr process = OpenProcess(0x1000, false, pid); // PROCESS_QUERY_LIMITED_INFORMATION
        if (process == IntPtr.Zero) return null;
        try
        {
            StringBuilder path = new StringBuilder(1024);
            int size = path.Capacity;
            return QueryFullProcessImageName(process, 0, path, ref size) ? path.ToString() : null;
        }
        finally { CloseHandle(process); }
    }

    static long StartOf(uint pid)
    {
        IntPtr process = OpenProcess(0x1000, false, pid);
        if (process == IntPtr.Zero) return 0;
        try
        {
            long start, exit, kernel, user;
            return GetProcessTimes(process, out start, out exit, out kernel, out user) ? start : 0;
        }
        finally { CloseHandle(process); }
    }

    // The browser that started the relay. Browsers start it through cmd.exe, so that one is stepped over. A parent that
    // started after its child is another program that was given the number since.
    static bool StartedBy(uint relay, out uint pid, out string program)
    {
        pid = 0;
        program = null;
        Dictionary<uint, uint> parents = Parents();
        uint child = relay;
        for (int up = 0; up < 3; up++)
        {
            uint parent;
            if (!parents.TryGetValue(child, out parent) || parent == 0) return false;
            long born = StartOf(parent);
            if (born == 0 || born > StartOf(child)) return false;
            string path = PathOf(parent);
            if (path == null) return false;
            if (!string.Equals(Path.GetFileName(path), "cmd.exe", StringComparison.OrdinalIgnoreCase))
            {
                pid = parent;
                program = path;
                return true;
            }
            child = parent;
        }
        return false;
    }

    static Dictionary<uint, uint> Parents()
    {
        Dictionary<uint, uint> parents = new Dictionary<uint, uint>();
        IntPtr all = CreateToolhelp32Snapshot(2, 0); // TH32CS_SNAPPROCESS
        if (all == new IntPtr(-1)) return parents;
        try
        {
            ProcessEntry entry = new ProcessEntry();
            entry.Size = (uint)Marshal.SizeOf(typeof(ProcessEntry));
            for (bool more = Process32First(all, ref entry); more; more = Process32Next(all, ref entry)) parents[entry.Pid] = entry.Parent;
        }
        finally { CloseHandle(all); }
        return parents;
    }

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    struct ProcessEntry
    {
        public uint Size;
        public uint Usage;
        public uint Pid;
        public IntPtr Heap;
        public uint Module;
        public uint Threads;
        public uint Parent;
        public int Priority;
        public uint Flags;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 260)] public string File;
    }

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern bool WaitNamedPipe(string name, uint timeout);
    [DllImport("kernel32.dll", SetLastError = true)] static extern bool GetNamedPipeServerProcessId(IntPtr pipe, out uint pid);
    [DllImport("kernel32.dll", SetLastError = true)] static extern bool GetNamedPipeClientProcessId(IntPtr pipe, out uint pid);
    [DllImport("kernel32.dll", SetLastError = true)] static extern IntPtr OpenProcess(uint access, bool inherit, uint pid);
    [DllImport("kernel32.dll", SetLastError = true)] static extern bool CloseHandle(IntPtr handle);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern bool QueryFullProcessImageName(IntPtr process, uint flags, StringBuilder path, ref int size);
    [DllImport("kernel32.dll", SetLastError = true)] static extern bool GetProcessTimes(IntPtr process, out long start, out long exit, out long kernel, out long user);
    [DllImport("kernel32.dll", SetLastError = true)] static extern IntPtr CreateToolhelp32Snapshot(uint flags, uint pid);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, EntryPoint = "Process32FirstW")] static extern bool Process32First(IntPtr snapshot, ref ProcessEntry entry);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, EntryPoint = "Process32NextW")] static extern bool Process32Next(IntPtr snapshot, ref ProcessEntry entry);
}
