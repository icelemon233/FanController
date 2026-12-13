using System;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Net;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Security.Principal;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.Win32;

namespace CinnaFanCon
{
    // Electron owns the window. This process keeps the existing authenticated
    // worker pipe, privilege boundary and hardware-restoration lifecycle.
    public sealed class BridgeProgram
    {
        [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern int RegisterWindowMessage(string name);
        [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern IntPtr FindWindow(string className, string title);
        [DllImport("user32.dll")] private static extern IntPtr SendMessageTimeout(IntPtr window, int message, IntPtr wparam, IntPtr lparam, uint flags, uint timeout, out IntPtr result);

        private readonly object outputGate = new object();
        private readonly bool demo;
        private readonly string dataDirectory;
        private WorkerClient worker;
        private bool changingWorker;
        private bool stopping;

        private BridgeProgram(bool demonstration, string directory)
        {
            demo = demonstration;
            dataDirectory = directory;
        }

        private void Send(WireMessage message)
        {
            lock (outputGate)
            {
                try { Console.WriteLine(Wire.Encode(message)); }
                catch (IOException) { }
            }
        }

        private void Reply(string id, string message, bool success)
        {
            Send(new WireMessage { Type = "reply", Id = id, Message = message, Success = success });
        }

        private void StartWorker(bool elevated)
        {
            var client = new WorkerClient();
            worker = client;
            client.Received += message =>
            {
                if (worker != client) return;
                if (message.Type == "service-error" && changingWorker) return;
                Send(message);
            };
            client.Start(elevated && !demo, demo, demo ? dataDirectory : null);
        }

        private async Task Connect(string id, bool reconnect)
        {
            changingWorker = true;
            try
            {
                var current = worker;
                WireMessage frame = null;
                if (current != null)
                {
                    try { frame = await current.WaitForSnapshotAsync(reconnect ? 3500 : 12000, reconnect); }
                    catch { if (!reconnect) throw; }
                }
                if (frame == null)
                {
                    // Only EnableMotherboard may request elevation, including after a worker crash.
                    if (current != null)
                    {
                        if (!await current.StopAsync()) throw new InvalidOperationException("旧风扇服务尚未完成恢复和退出，请稍后重试连接。");
                        current.Dispose();
                        worker = null;
                    }
                    StartWorker(false);
                    frame = await worker.WaitForSnapshotAsync(30000, false);
                }
                Send(frame);
                Reply(id, reconnect ? "已重新连接风扇服务。" : "风扇服务已连接。", true);
            }
            finally { changingWorker = false; }
        }

        private async Task EnableMotherboard(string id)
        {
            if (demo)
            {
                Reply(id, "演示模式使用模拟风扇，无需安装硬件组件。", true);
                return;
            }
            changingWorker = true;
            try
            {
                bool installed = worker != null && worker.Latest != null && worker.Latest.Snapshot.PawnIoInstalled;
                if (!installed)
                {
                    string path = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "hardware", "PawnIO_setup.exe");
                    if (!File.Exists(path))
                    {
                        string folder = Path.Combine(dataDirectory, "installers");
                        Directory.CreateDirectory(folder);
                        path = Path.Combine(folder, "PawnIO_setup-2.2.0.exe");
                        if (!File.Exists(path))
                        {
                            string temporary = path + ".download";
                            using (var download = new WebClient())
                                await download.DownloadFileTaskAsync(new Uri("https://github.com/namazso/PawnIO.Setup/releases/download/2.2.0/PawnIO_setup.exe"), temporary);
                            File.Move(temporary, path);
                        }
                    }
                    string hash;
                    using (var stream = File.OpenRead(path))
                    using (var sha = SHA256.Create()) hash = BitConverter.ToString(sha.ComputeHash(stream)).Replace("-", "");
                    if (hash != "1F519A22E47187F70A1379A48CA604981C4FCF694F4E65B734AAA74A9FBA3032")
                    {
                        string cache = Path.Combine(dataDirectory, "installers");
                        if (String.Equals(Path.GetDirectoryName(path), cache, StringComparison.OrdinalIgnoreCase)) File.Delete(path);
                        throw new InvalidDataException("硬件组件未通过校验，请重新开始主板访问设置。");
                    }
                    using (var installer = Process.Start(new ProcessStartInfo(path) { UseShellExecute = true, Verb = "runas" }))
                        await Task.Run(() => installer.WaitForExit());
                    using (var key = Registry.LocalMachine.OpenSubKey(@"SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\PawnIO"))
                        if (key == null) throw new InvalidOperationException("未检测到 PawnIO，请完成安装后重新设置主板访问。");
                }
                if (worker != null)
                {
                    if (!await worker.StopAsync()) throw new InvalidOperationException("尚未完成风扇恢复，请稍后重试主板访问设置。");
                    worker.Dispose();
                    worker = null;
                }
                Exception failure = null;
                try { StartWorker(true); }
                catch (Exception error) { failure = error; }
                if (failure != null)
                {
                    if (worker != null) worker.Dispose();
                    StartWorker(false);
                }
                var frame = await worker.WaitForSnapshotAsync(30000, false);
                if (failure != null)
                {
                    Reply(id, "未取得主板授权，已恢复普通权限连接。", false);
                    return;
                }
                bool ready = frame.Snapshot.Administrator && frame.Snapshot.PawnIoInstalled;
                Reply(id, ready ? "已启用本次主板访问。" : "主板访问未就绪，显卡仍可单独使用。", ready);
            }
            finally { changingWorker = false; }
        }

        private async Task<bool> StopWorker()
        {
            if (worker == null) return true;
            if (!await worker.StopAsync()) return false;
            worker.Dispose();
            worker = null;
            return true;
        }

        private async Task<bool> Handle(WireMessage command)
        {
            if (command == null || command.Type != "command" || String.IsNullOrEmpty(command.Id) || command.Id.Length > 160)
                throw new InvalidDataException("无效的桌面请求。");
            if (command.Action == "ready" || command.Action == "reconnect") await Connect(command.Id, command.Action == "reconnect");
            else if (command.Action == "enableMotherboard") await EnableMotherboard(command.Id);
            else if (command.Action == "shutdown")
            {
                stopping = true;
                bool stopped = await StopWorker();
                Reply(command.Id, stopped ? "风扇已恢复，服务已退出。" : "尚未完成风扇恢复，应用将继续运行。请稍后重试退出。", stopped);
                stopping = false;
                return stopped;
            }
            else if (new[] { "smart", "plan", "resumeSaved", "resumeLast", "release", "apply", "rescan" }.Contains(command.Action))
            {
                if (stopping || changingWorker || worker == null || !worker.Send(command))
                    Reply(command.Id, "风扇服务正在连接或退出，请稍后重试。", false);
            }
            else Reply(command.Id, "不支持此风扇操作。", false);
            return false;
        }

        private async Task Run()
        {
            Send(new WireMessage { Type = "bridge-ready", Success = true });
            string line;
            while ((line = await Console.In.ReadLineAsync()) != null)
            {
                WireMessage command = null;
                try
                {
                    command = Wire.Decode(line);
                    if (await Handle(command)) return;
                }
                catch (Exception error) { Reply(command == null ? "invalid" : command.Id, error.Message, false); }
            }
            // An Electron crash closes stdin. Keep the authenticated parent alive
            // until the worker confirms restoration, even if it needs another try.
            while (!await StopWorker()) await Task.Delay(1000);
        }

        public static int Main(string[] args)
        {
            try
            {
                Console.InputEncoding = new UTF8Encoding(false, true);
                Console.OutputEncoding = new UTF8Encoding(false, true);
                if (args.Length == 2 && args[0] == "--self-test")
                {
                    File.WriteAllText(args[1], CoreTests.Run() + PlannerTests.Run());
                    return 0;
                }
                bool demo = args.Contains("--demo");
                int dataIndex = Array.IndexOf(args, "--data-dir");
                string directory = dataIndex >= 0 && dataIndex + 1 < args.Length ? Path.GetFullPath(args[dataIndex + 1]) :
                    Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "cinna-fanCon");
                var bridge = new BridgeProgram(demo, directory);
                string sid;
                using (var identity = WindowsIdentity.GetCurrent()) sid = identity.User.Value;
                string lockName = demo ? @"Local\FanController.Demo." + DirectoryHash(directory) : @"Local\FanDesk.Main." + sid;
                string runningName = demo ? lockName + ".Running" : @"Local\cinna-fanCon.Running";
                if (args.Contains("--check-running")) return IsRunning(runningName) ? 10 : 0;
                using (var singleton = new Mutex(false, lockName))
                {
                    bool entered;
                    try { entered = singleton.WaitOne(0); }
                    catch (AbandonedMutexException) { entered = true; }
                    if (!entered)
                    {
                        var window = FindWindow(null, "FanController");
                        IntPtr result;
                        if (window != IntPtr.Zero) SendMessageTimeout(window, RegisterWindowMessage("CinnaFanCon.Restore"), IntPtr.Zero, IntPtr.Zero, 2, 1500, out result);
                        bridge.Send(new WireMessage { Type = "bridge-blocked", Message = "已有 FanController 正在运行，请从托盘打开应用。" });
                        return 10;
                    }
                    try
                    {
                        if (IsRunning(runningName))
                        {
                            bridge.Send(new WireMessage { Type = "bridge-blocked", Mode = "restoration", Message = "上一风扇服务仍在恢复原设置，请等待完成后重试。" });
                            return 12;
                        }
                        if (!demo)
                        {
                            try
                            {
                                using (var installation = Mutex.OpenExisting(@"Local\cinna-fanCon.Installing"))
                                {
                                    bridge.Send(new WireMessage { Type = "bridge-blocked", Message = "安装或卸载正在进行，请完成后再打开应用。" });
                                    return 11;
                                }
                            }
                            catch (WaitHandleCannotBeOpenedException) { }
                        }
                        using (var running = new Mutex(false, runningName))
                            bridge.Run().GetAwaiter().GetResult();
                    }
                    finally { singleton.ReleaseMutex(); }
                }
                return 0;
            }
            catch (Exception error) { Console.Error.WriteLine(error); return 1; }
        }

        private static string DirectoryHash(string directory)
        {
            using (var sha = SHA256.Create())
                return BitConverter.ToString(sha.ComputeHash(System.Text.Encoding.UTF8.GetBytes(directory.ToUpperInvariant()))).Replace("-", "").Substring(0, 20);
        }

        private static bool IsRunning(string name)
        {
            try { using (var running = Mutex.OpenExisting(name)) return true; }
            catch (WaitHandleCannotBeOpenedException) { return false; }
            catch (UnauthorizedAccessException) { return true; }
        }
    }
}
