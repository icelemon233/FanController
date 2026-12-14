using System;
using System.Collections.Generic;
using System.Collections.Concurrent;
using System.Diagnostics;
using System.IO;
using System.IO.Pipes;
using System.Linq;
using System.Text;
using System.Threading;

[assembly:System.Reflection.AssemblyTitle("FanController - 主板风扇控制")]
[assembly:System.Reflection.AssemblyDescription("读取温度和转速，按已确认的设置调节风扇")]
[assembly:System.Reflection.AssemblyProduct("FanController")]
[assembly:System.Reflection.AssemblyCompany("Cinna")]

namespace CinnaFanCon
{
    public sealed class DemoPort : IControlPort
    {
        private readonly ChannelView channel;
        public DemoPort(ChannelView c) { channel=c; }
        public string Id {get{return channel.Id;}}
        public string Name {get{return channel.Name;}}
        public string Device {get{return channel.Device;}}
        public string Group {get{return channel.Group;}}
        public string DefaultRpmId {get{return channel.DefaultRpmId;}}
        public double Minimum {get{return Group=="GPU"?23:0;}}
        public double Maximum {get{return 100;}}
        public int Writes,Restores;
        public void Write(double value) {Writes++;}
        public void Restore() {Restores++;}
    }

    internal sealed class DemoBackend : IFanBackend
    {
        private static int opened;
        private bool delayedGpu;
        public IList<IControlPort> Ports { get; private set; }
        public void Open()
        {
            delayedGpu = Environment.GetEnvironmentVariable("FANCONTROLLER_QA_LATE_GPU") == "1" &&
                Interlocked.Increment(ref opened) == 1;
            Ports = Poll().Channels.Select(c => (IControlPort)new DemoPort(c)).ToList();
        }
        public AppSnapshot Poll()
        {
            var frame = DemoData.Create();
            if(Environment.GetEnvironmentVariable("FANCONTROLLER_QA_GPU_ONLY") == "1")
            {
                frame.Administrator = false;
                frame.Channels.RemoveAll(c => c.Group != "GPU");
                frame.Sensors.RemoveAll(s => s.Group != "GPU");
                frame.Notices.Add("主板未授权。");
            }
            if(delayedGpu)
            {
                frame.Channels.RemoveAll(c => c.Group == "GPU");
                frame.Sensors.RemoveAll(s => s.Group == "GPU");
            }
            return frame;
        }
        public void Dispose() { }
    }

    public sealed class WorkerService
    {
        private readonly StreamWriter writer;
        private readonly StreamReader reader;
        private readonly bool demo;
        private readonly ManualResetEvent stopping = new ManualResetEvent(false);
        private readonly BlockingCollection<WireMessage> requests = new BlockingCollection<WireMessage>(16);
        private readonly BlockingCollection<WireMessage> output = new BlockingCollection<WireMessage>(16);

        public WorkerService(NamedPipeClientStream client, bool demonstration)
        {
            demo = demonstration;
            writer = new StreamWriter(client, new UTF8Encoding(false), 65536, true) {AutoFlush=true};
            reader = new StreamReader(client, Encoding.UTF8, false, 65536, true);
        }

        private void Send(WireMessage message)
        {
            // Never block the hardware loop on a hung desktop. A lost owner triggers restoration.
            if(!output.TryAdd(message)) stopping.Set();
        }

        private void WriteFrames()
        {
            try
            {
                foreach(var message in output.GetConsumingEnumerable())
                    writer.WriteLine(Wire.Encode(message));
            }
            catch { stopping.Set(); }
        }

        private void ReadCommands()
        {
            try
            {
                string line;
                while((line = reader.ReadLine()) != null)
                {
                    var command = Wire.Decode(line);
                    if(command == null || command.Type != "command") continue;
                    if(command.Action == "stop") break;
                    if(String.IsNullOrEmpty(command.Id) || command.Id.Length > 160 || !requests.TryAdd(command))
                        Send(new WireMessage {Type="reply", Id=command.Id, Success=false, Message="请求无效或服务繁忙。"});
                }
            }
            catch { }
            finally { stopping.Set(); }
        }

        private IFanBackend CreateBackend()
        {
            if(demo) return new DemoBackend();
            return new HardwareBackend();
        }

        private static string DemoPath()
        {
            string directory = Environment.GetEnvironmentVariable("FANCONTROLLER_QA_DIRECTORY");
            if(String.IsNullOrWhiteSpace(directory) || HardwareBackend.IsAdministrator()) return null;
            var root = new DirectoryInfo(Path.GetFullPath(directory));
            if(root.FullName.IndexOf(@"\.runtime\",StringComparison.OrdinalIgnoreCase) < 0) return null;
            for(var current = root; current != null; current = current.Parent)
                if(current.Exists && (current.Attributes & FileAttributes.ReparsePoint) != 0) return null;
            return Path.Combine(root.FullName,"qa-profiles.json");
        }

        public void Run(string token, Process parent)
        {
            string path = demo ? DemoPath() : ProfileStore.PathName;
            ProfileStore store;
            string loadError = null;
            try { store = !demo ? ProfileStore.Load() : File.Exists(path) ? ProfileStore.Read(path) : new ProfileStore(); }
            catch(Exception error)
            {
                store = new ProfileStore();
                loadError = "无法读取已保存的风扇设置，原文件已保留：" + error.Message;
            }
            var sender = new Thread(WriteFrames) {IsBackground=true, Name="FanController telemetry"};
            sender.Start();
            Send(new WireMessage {Type="hello", Token=token, Success=true});
            new Thread(ReadCommands) {IsBackground=true, Name="FanController commands"}.Start();
            var engine = new FanEngine(CreateBackend, store, path, loadError);
            try
            {
                engine.Open();
                WireMessage command = null;
                while(!stopping.WaitOne(0) && !parent.HasExited)
                {
                    WireMessage reply;
                    var frame = engine.Poll(command, out reply);
                    Send(frame);
                    if(reply != null) Send(reply);
                    requests.TryTake(out command, 1000);
                }
            }
            catch(Exception error)
            {
                Send(new WireMessage {Type="service-error", Message="硬件服务中断：" + error.Message});
                throw;
            }
            finally
            {
                // A stop timeout must leave the original hardware snapshots live.
                stopping.Set();
                while(!engine.ReleaseAll()) Thread.Sleep(1000);
                engine.Dispose();
                output.CompleteAdding();
                sender.Join(1000);
            }
        }
    }
    public static class WorkerProgram
    {
        public static int Main(string[] args)
        {
            try
            {
                if(args.Length>1 && args[0]=="--self-test"){File.WriteAllText(args[1],CoreTests.Run()+PlannerTests.Run());return 0;}
                var values=new Dictionary<string,string>();bool demo=args.Contains("--demo");
                for(int i=0;i<args.Length-1;i++)if(args[i].StartsWith("--") && args[i]!="--demo")values[args[i]]=args[++i];
                string name=values["--pipe"],token=values["--token"];
                if(!name.StartsWith("cinna-fanCon-") || name.Length>80 || token.Length!=64)return 1;
                int parentId=Int32.Parse(values["--parent"]);long ticks=Int64.Parse(values["--parentticks"]);
                using(var installerGuard=new Mutex(false,demo?@"Local\FanController.Demo."+Process.GetCurrentProcess().Id+".Running":@"Local\cinna-fanCon.Running"))
                using(var parent=Process.GetProcessById(parentId))
                {
                    if(parent.StartTime.ToUniversalTime().Ticks!=ticks)return 1;
                    using(var pipe=new NamedPipeClientStream(".",name,PipeDirection.InOut,PipeOptions.Asynchronous))
                    {
                        pipe.Connect(15000);new WorkerService(pipe,demo).Run(token,parent);
                    }
                }
                return 0;
            }
            catch {return 1;}
        }
    }
}
