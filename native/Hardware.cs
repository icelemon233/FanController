using System;
using System.Collections.Generic;
using System.Linq;
using System.Management;
using System.Security.Principal;
using LibreHardwareMonitor.Hardware;
using Microsoft.Win32;

namespace CinnaFanCon
{
    public sealed class LhmFanPort : IControlPort
    {
        private readonly ISensor sensor;
        private readonly string group;
        public LhmFanPort(ISensor s,string g) { sensor=s; group=g; }
        public string Id { get { return sensor.Identifier.ToString(); } }
        public string Name { get { return sensor.Name; } }
        public string Device { get { return sensor.Hardware.Name; } }
        public string Group { get { return group; } }
        public string DefaultRpmId
        {
            get
            {
                var matching=sensor.Hardware.Sensors.FirstOrDefault(s=>s.SensorType==SensorType.Fan && s.Name==sensor.Name);
                return matching==null ? null : matching.Identifier.ToString();
            }
        }
        public double Minimum { get { return Math.Max(0,sensor.Control.MinSoftwareValue); } }
        public double Maximum { get { return Math.Min(100,sensor.Control.MaxSoftwareValue); } }
        public void Write(double value) { sensor.Control.SetSoftware((float)Numbers.Clamp(value,Minimum,Maximum)); }
        public void Restore() { sensor.Control.SetDefault(); }
    }

    public interface IFanBackend : IDisposable
    {
        IList<IControlPort> Ports { get; }
        void Open();
        AppSnapshot Poll();
    }

    public sealed class HardwareBackend : IFanBackend
    {
        private Computer computer;
        private AdlxBackend adlx;
        private readonly List<IControlPort> ports=new List<IControlPort>();
        private readonly List<string> initialNotices=new List<string>();
        public bool Administrator { get; private set; }
        public bool PawnIoInstalled { get; private set; }
        public string Board,Cpu,Gpu;
        public IList<IControlPort> Ports { get { return ports.AsReadOnly(); } }

        public static bool IsAdministrator()
        {
            using(var identity=WindowsIdentity.GetCurrent())
                return new WindowsPrincipal(identity).IsInRole(WindowsBuiltInRole.Administrator);
        }

        private static string MachineName(string className,string property)
        {
            try
            {
                using(var query=new ManagementObjectSearcher("SELECT "+property+" FROM "+className))
                {
                    query.Options.Timeout=TimeSpan.FromSeconds(5);
                    using(var objects=query.Get())
                    {
                        var names=new List<string>();
                        foreach(ManagementObject obj in objects)
                            using(obj) { string s=Convert.ToString(obj[property]); if(!String.IsNullOrWhiteSpace(s)) names.Add(s.Trim()); }
                        return String.Join(" / ",names);
                    }
                }
            }
            catch { return "未识别"; }
        }
        private static List<string> DisplayAdapterIds()
        {
            try
            {
                using(var query=new ManagementObjectSearcher("SELECT PNPDeviceID FROM Win32_VideoController"))
                {
                    query.Options.Timeout=TimeSpan.FromSeconds(5);
                    using(var objects=query.Get())
                    {
                        var ids=new List<string>();
                        foreach(ManagementObject adapter in objects)using(adapter)ids.Add(Convert.ToString(adapter["PNPDeviceID"]));
                        return ids;
                    }
                }
            }
            catch{return null;}
        }
        internal static Computer CreateMonitor(IEnumerable<string> adapterIds,bool hasAdlxGpu)
        {
            var ids=adapterIds==null?null:adapterIds.ToList();
            // LHM 0.9.6 enables all GPU vendors together. Its AMD ADL frame-metric
            // poll can terminate the process; never construct that path on AMD
            // or when adapter identity is unknown, even if ADLX is unavailable.
            bool legacyGpu=!hasAdlxGpu&&ids!=null&&ids.Count>0&&ids.All(id=>!String.IsNullOrEmpty(id)&&
                (id.IndexOf("VEN_10DE",StringComparison.OrdinalIgnoreCase)>=0||id.IndexOf("VEN_8086",StringComparison.OrdinalIgnoreCase)>=0)&&
                id.IndexOf("VEN_1002",StringComparison.OrdinalIgnoreCase)<0);
            return new Computer {IsMotherboardEnabled=true,IsCpuEnabled=true,IsGpuEnabled=legacyGpu,
                IsMemoryEnabled=false,IsStorageEnabled=false,IsNetworkEnabled=false,IsControllerEnabled=false};
        }

        public void Open()
        {
            Administrator=IsAdministrator();
            PawnIoInstalled=LibreHardwareMonitor.PawnIo.PawnIo.IsInstalled;
            Board=MachineName("Win32_BaseBoard","Product");
            Cpu=MachineName("Win32_Processor","Name");
            Gpu=MachineName("Win32_VideoController","Name");
            try
            {
                adlx=new AdlxBackend(); adlx.Open();
                initialNotices.AddRange(adlx.Notices);
                foreach(var port in adlx.Ports.Where(p=>p.Controllable)) ports.Add(port);
            }
            catch(Exception e)
            {
                initialNotices.Add("无法启用 AMD 显卡接口："+e.Message);
                if(adlx!=null) { try { adlx.Dispose(); } catch { } adlx=null; }
            }
            try
            {
                var adapterIds=DisplayAdapterIds();
                computer=CreateMonitor(adapterIds,adlx!=null&&adlx.Ports.Count>0);
                computer.IsMotherboardEnabled=Administrator && PawnIoInstalled;
                if(!computer.IsGpuEnabled&&adapterIds!=null&&adapterIds.Any(id=>id!=null&&id.IndexOf("VEN_10DE",StringComparison.OrdinalIgnoreCase)>=0))
                    initialNotices.Add("为避开旧版 AMD 监测接口，当前仅通过 ADLX 读取 AMD 显卡；同机的其他显卡暂不监测。");
                if(!computer.IsGpuEnabled&&(adlx==null||adlx.Ports.Count==0))
                    initialNotices.Add("显卡监测未就绪。AMD 显卡仅使用 ADLX 接口，请检查是否已安装完整驱动；CPU 与主板监测不受影响。");
                computer.Open();
            }
            catch(Exception e) { initialNotices.Add("无法启用硬件监测接口："+e.Message); }
            if(!Administrator) initialNotices.Add("主板未授权。需要读取主板风扇或 CPU 温度时，可启用本次主板访问。");
            else if(!PawnIoInstalled) initialNotices.Add("访问主板风扇需要安装 PawnIO。");
            Poll(); // Activate sensors before discovering control channels.
            if(computer!=null)
                foreach(var hardware in computer.Hardware) Discover(hardware);
        }

        private static string Group(IHardware hardware)
        {
            if(hardware.HardwareType==HardwareType.Cpu) return "CPU";
            if(hardware.HardwareType==HardwareType.GpuAmd || hardware.HardwareType==HardwareType.GpuNvidia || hardware.HardwareType==HardwareType.GpuIntel) return "GPU";
            return "主板";
        }

        private void Discover(IHardware hardware)
        {
            // AMD legacy ADL setters can ignore native failure codes. Use the checked ADLX path only.
            if(hardware.HardwareType!=HardwareType.GpuAmd)
                foreach(var sensor in hardware.Sensors)
                    if(sensor.SensorType==SensorType.Control && sensor.Control!=null)
                    {
                        var port=new LhmFanPort(sensor,Group(hardware));
                        if(Numbers.Finite(port.Minimum) && Numbers.Finite(port.Maximum) && port.Minimum>=0 && port.Maximum<=100 && port.Maximum>port.Minimum)
                            ports.Add(port);
                        else initialNotices.Add(hardware.Name+" / "+sensor.Name+"：硬件返回的输出范围无效，已跳过这组风扇。");
                    }
            foreach(var sub in hardware.SubHardware) Discover(sub);
        }

        private void Read(IHardware hardware,List<SensorReading> readings,List<string> notices)
        {
            if(hardware.HardwareType==HardwareType.GpuAmd)return;
            bool success=true;
            try { hardware.Update(); }
            catch(Exception e) { notices.Add(hardware.Name+"："+e.Message); success=false; }
            if(success)
            {
                foreach(var sensor in hardware.Sensors)
                    if(sensor.SensorType==SensorType.Temperature || sensor.SensorType==SensorType.Fan || sensor.SensorType==SensorType.Control)
                    {
                        double? value=sensor.Value;
                        if(value.HasValue && (!Numbers.Finite(value.Value) || (sensor.SensorType==SensorType.Fan && value < 0)))value=null;
                        if(sensor.SensorType==SensorType.Temperature && (Group(hardware)=="CPU" || Group(hardware)=="GPU") && value<=0) value=null;
                        readings.Add(new SensorReading { Id=sensor.Identifier.ToString(),Name=sensor.Name,Device=hardware.Name,
                            Group=Group(hardware),Kind=sensor.SensorType.ToString(),Value=value,Time=DateTime.UtcNow });
                    }
            }
            foreach(var sub in hardware.SubHardware) Read(sub,readings,notices);
        }

        public AppSnapshot Poll()
        {
            var frame=new AppSnapshot { Administrator=Administrator,PawnIoInstalled=PawnIoInstalled,Board=Board,Cpu=Cpu,Gpu=Gpu };
            frame.Notices.AddRange(initialNotices);
            if(computer!=null)
            {
                try { foreach(var hardware in computer.Hardware) Read(hardware,frame.Sensors,frame.Notices); }
                catch(Exception e) { frame.Notices.Add("硬件读数获取失败："+e.Message); }
            }
            if(adlx!=null)
            {
                foreach(var port in adlx.Ports)
                    try { port.Poll(frame.Sensors,DateTime.UtcNow); }
                    catch(Exception e) { frame.Notices.Add(port.Device+"："+e.Message); }
            }
            frame.Time=DateTime.UtcNow;
            return frame;
        }

        public void Dispose()
        {
            Exception failure=null;
            if(computer!=null) { try { computer.Close(); } catch(Exception e) { failure=e; } finally { computer=null; } }
            if(adlx!=null) { try { adlx.Dispose(); } catch(Exception e) { failure=e; } finally { adlx=null; } }
            ports.Clear();
            if(failure!=null) throw failure;
        }
    }
}
