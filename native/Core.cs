using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Runtime.Serialization;
using System.Runtime.Serialization.Json;

namespace CinnaFanCon
{
    public enum FanMode { Hardware, Manual, Curve }

    [DataContract]
    public sealed class CurvePoint
    {
        [DataMember] public double Temperature;
        [DataMember] public double Duty;
        public CurvePoint() { }
        public CurvePoint(double t, double d) { Temperature = t; Duty = d; }
    }

    [DataContract]
    public sealed class FanProfile
    {
        [DataMember] public string Id;
        [DataMember] public string Name;
        [DataMember] public FanMode Mode = FanMode.Hardware;
        [DataMember] public string Source = "group/mix";
        [DataMember] public string RpmId;
        [DataMember] public double Manual = 50;
        [DataMember] public double Minimum = 30;
        [DataMember(EmitDefaultValue=false)] public bool? Excluded;
        [DataMember(EmitDefaultValue=false)] public string Role;
        [DataMember(EmitDefaultValue=false)] public double? RiseSeconds;
        [DataMember(EmitDefaultValue=false)] public double? FallSeconds;
        [DataMember] public List<CurvePoint> Points = Preset("均衡");

        public static List<CurvePoint> Preset(string name)
        {
            if (name == "静音") return new List<CurvePoint> { new CurvePoint(30,30), new CurvePoint(45,30), new CurvePoint(60,45), new CurvePoint(75,70), new CurvePoint(85,100) };
            if (name == "强冷") return new List<CurvePoint> { new CurvePoint(30,45), new CurvePoint(45,55), new CurvePoint(60,70), new CurvePoint(75,90), new CurvePoint(85,100) };
            return new List<CurvePoint> { new CurvePoint(30,30), new CurvePoint(45,40), new CurvePoint(60,55), new CurvePoint(75,75), new CurvePoint(85,100) };
        }

        public FanProfile Clone()
        {
            return new FanProfile { Id = Id, Name = Name, Mode = Mode, Source = Source, RpmId = RpmId,
                Manual = Manual, Minimum = Minimum, Excluded = Excluded, Role = Role, RiseSeconds = RiseSeconds, FallSeconds = FallSeconds,
                Points = Points == null ? null : Points.Select(p => new CurvePoint(p.Temperature,p.Duty)).ToList() };
        }

        public string Validate()
        {
            if (String.IsNullOrWhiteSpace(Id)) return "请先选择一组风扇。";
            if (Role != null && Role != "CPU" && Role != "GPU" && Role != "Case" && Role != "Pump" && Role != "Unknown") return "风扇用途无效，请重新选择。";
            if (RiseSeconds.HasValue && (!Numbers.Finite(RiseSeconds.Value) || RiseSeconds < 0 || RiseSeconds > 30)) return "请将升温平滑设为 0–30 秒。";
            if (FallSeconds.HasValue && (!Numbers.Finite(FallSeconds.Value) || FallSeconds < 0 || FallSeconds > 120)) return "请将降温平滑设为 0–120 秒。";
            if (!Numbers.Finite(Minimum) || Minimum < 20 || Minimum > 100) return "请将最低输出设为 20–100%。";
            if (!Numbers.Finite(Manual) || Manual < 0 || Manual > 100) return "请将固定输出设为 0–100%。";
            if (Mode != FanMode.Hardware && Mode != FanMode.Manual && Mode != FanMode.Curve) return "控制方式无效，请重新选择。";
            if (Points != null && (Points.Count > 12 || Points.Any(p => p == null || !Numbers.Finite(p.Temperature) || !Numbers.Finite(p.Duty))))
                return "曲线含有无效节点。";
            if (Mode != FanMode.Curve) return null;
            if (Points == null || Points.Count < 2 || Points.Count > 12) return "曲线需包含 2–12 个节点。";
            for (int i=0; i<Points.Count; i++)
            {
                CurvePoint p = Points[i];
                if (p == null || !Numbers.Finite(p.Temperature) || !Numbers.Finite(p.Duty) || p.Temperature < 20 || p.Temperature > 110 || p.Duty < 0 || p.Duty > 100)
                    return "请将节点温度设为 20–110°C，输出设为 0–100%。";
                if (i > 0 && (p.Temperature <= Points[i-1].Temperature || p.Duty < Points[i-1].Duty))
                    return "后一节点的温度须更高，输出不能低于前一节点。";
            }
            if (Mode == FanMode.Curve && String.IsNullOrWhiteSpace(Source)) return "请选择温度来源。";
            return null;
        }

        public double Evaluate(double temperature)
        {
            if (!Numbers.Finite(temperature)) throw new ArgumentOutOfRangeException("temperature");
            if (temperature <= Points[0].Temperature) return Math.Max(Minimum, Points[0].Duty);
            for(int i=1; i<Points.Count; i++)
            {
                if (temperature <= Points[i].Temperature)
                {
                    CurvePoint a = Points[i-1], b=Points[i];
                    return Math.Max(Minimum, a.Duty+(b.Duty-a.Duty)*(temperature-a.Temperature)/(b.Temperature-a.Temperature));
                }
            }
            return Math.Max(Minimum,Points[Points.Count-1].Duty);
        }
    }

    public static class Numbers
    {
        public static bool Finite(double v) { return !Double.IsNaN(v) && !Double.IsInfinity(v); }
        public static double Clamp(double v, double a, double b) { return Math.Max(a,Math.Min(b,v)); }
    }

    [DataContract]
    public sealed class SensorReading
    {
        [DataMember] public string Id;
        [DataMember] public string Name;
        [DataMember] public string Device;
        [DataMember] public string Group;
        [DataMember] public string Kind;
        [DataMember] public double? Value;
        [DataMember] public DateTime Time;
        public string Label { get { return Device+" · "+Name; } }
        public string Display { get { return !Value.HasValue ? "—" : Value.Value.ToString(Kind=="Fan" ? "0" : "0.0")+(Kind=="Fan" ? " RPM" : Kind=="Temperature" ? " °C" : Kind=="Power" ? " W" : Kind=="Voltage" ? " V" : " %"); } }
        public bool IsFresh(DateTime now) { return Value.HasValue && Numbers.Finite(Value.Value) && (now-Time).TotalSeconds <= 3 && (now-Time).TotalSeconds >= -1; }
    }

    public static class TemperatureSources
    {
        public static IList<SensorReading> ForPort(string portId, IList<SensorReading> readings)
        {
            // The ADLX device id is part of each reading. A second GPU cannot mask
            // loss of this card's sensors or force this card into thermal protection.
            if(String.IsNullOrEmpty(portId) || !portId.StartsWith("adlx/",StringComparison.Ordinal))return readings;
            string prefix=portId+"/";
            return readings.Where(r=>r.Group!="GPU" || (r.Id??"").StartsWith(prefix,StringComparison.Ordinal)).ToList();
        }

        public static double? Resolve(string source, IList<SensorReading> readings, DateTime now)
        {
            if (source == "group/mix")
            {
                double? cpu = Resolve("group/cpu",readings,now), gpu=Resolve("group/gpu",readings,now);
                return cpu.HasValue && gpu.HasValue ? (double?)Math.Max(cpu.Value,gpu.Value) : null;
            }
            IEnumerable<SensorReading> list = readings.Where(r => r.Kind=="Temperature" && r.IsFresh(now) && r.Value > 0 && r.Value <= 150);
            if (source=="group/cpu") list=list.Where(r=>r.Group=="CPU");
            else if (source=="group/gpu")
            {
                var gpu=list.Where(r=>r.Group=="GPU").ToList();
                var core=gpu.Where(r=>!IsHotspot(r.Name) && !(r.Name??"").ToLowerInvariant().Contains("memory") && !(r.Name??"").ToLowerInvariant().Contains("vram")).ToList();
                list=core.Count>0 ? core : gpu;
            }
            else list=list.Where(r=>r.Id==source);
            var values=list.Select(r=>r.Value.Value).ToList();
            return values.Count==0 ? (double?)null : values.Max();
        }

        public static bool IsHotspot(string name) { string s=(name??"").ToLowerInvariant(); return s.Contains("hotspot") || s.Contains("hot spot") || s.Contains("junction") || s.Contains("热点"); }

        // A CPU-only spike cannot be cooled by running an unrelated video card at full speed.
        // A case fan still protects both components, even when its selected source is unavailable.
        public static string Alarm(IList<SensorReading> readings, DateTime now, string group, string role, string source)
        {
            foreach(var r in readings)
            {
                if(r.Kind!="Temperature" || !r.IsFresh(now))continue;
                if(r.Group=="CPU" && r.Value>=90 && (group!="GPU" || source=="group/mix" || source=="group/cpu" || source==r.Id))
                    return "CPU 高温保护";
                if(r.Group=="GPU" && r.Value>=(IsHotspot(r.Name)?105:90) &&
                    (group=="GPU" || role!="CPU" || source=="group/mix" || source=="group/gpu" || source==r.Id))
                    return IsHotspot(r.Name)?"显卡热点保护":"显卡高温保护";
            }
            return null;
        }
    }

    public interface IControlPort
    {
        string Id { get; }
        string Name { get; }
        string Device { get; }
        string Group { get; }
        string DefaultRpmId { get; }
        double Minimum { get; }
        double Maximum { get; }
        void Write(double value);
        void Restore();
    }

    // A checked port can detect a driver reset even while the requested value is unchanged.
    public interface ICheckedPort
    {
        bool NeedsRefresh(DateTime now, bool changingTarget);
    }

    [DataContract]
    public sealed class ChannelView
    {
        [DataMember] public string Id;
        [DataMember] public string Name;
        [DataMember] public string Device;
        [DataMember] public string Group;
        [DataMember] public string DefaultRpmId;
        [DataMember] public string Status;
        [DataMember] public FanMode Mode;
        [DataMember] public double? Target;
        [DataMember] public double Minimum;
        [DataMember] public double Maximum;
        [DataMember] public bool Owned;
        [DataMember] public string Error;
        [DataMember(EmitDefaultValue=false)] public FanProfile ActiveProfile;
    }

    public sealed class ControlSession
    {
        public readonly IControlPort Port;
        public FanProfile Profile;
        public bool Owned;
        public double? LastTarget;
        public string Status = "未接管";
        public string Error;
        private double? heldTemperature;
        private double? descendingTarget;
        private DateTime lastSample = DateTime.MinValue;

        public ControlSession(IControlPort port) { Port=port; }

        public void Apply(FanProfile profile)
        {
            string error=profile.Validate();
            if(error!=null) throw new ArgumentException(error);
            if(profile.Excluded==true && profile.Mode!=FanMode.Hardware) throw new ArgumentException("已排除的风扇不能接管。");
            if(profile.Id!=Port.Id) throw new ArgumentException("设置与风扇不匹配，请重新打开这组风扇的设置。");
            if(profile.Mode==FanMode.Hardware) { Release(); return; }
            Profile=profile.Clone(); heldTemperature=null; lastSample=DateTime.MinValue; LastTarget=null; descendingTarget=null; Error=null;
        }

        public void Tick(IList<SensorReading> readings, DateTime now)
        {
            if(Profile==null || Profile.Mode==FanMode.Hardware) return;
            readings=TemperatureSources.ForPort(Port.Id,readings);
            double? safety=TemperatureSources.Resolve(Port.Group=="GPU"?"group/gpu":"group/cpu",readings,now);
            double? source=TemperatureSources.Resolve(Profile.Source,readings,now);
            var lastPoint=Profile.Mode==FanMode.Curve?Profile.Points[Profile.Points.Count-1]:null;
            string alarm=TemperatureSources.Alarm(readings,now,Port.Group,Profile.Role,Profile.Mode==FanMode.Curve?Profile.Source:null);
            if(alarm==null && lastPoint!=null && lastPoint.Duty>=100 && source.HasValue && source.Value>=lastPoint.Temperature)
                alarm="已达曲线满速温度";
            bool overheat=alarm!=null;
            bool missing=!safety.HasValue || (Profile.Mode==FanMode.Curve && !source.HasValue);
            bool emergency=overheat || missing;
            double target;
            if(emergency) { heldTemperature=source; target=Port.Maximum; Status=overheat ? alarm+" · 最高输出" : "温度不可用 · 最高输出保护"; }
            else if(Profile.Mode==FanMode.Manual) { target=Profile.Manual; Status="固定输出"; }
            else
            {
                double t=source.Value;
                if(!heldTemperature.HasValue) heldTemperature=t;
                else if(Profile.RiseSeconds.HasValue || Profile.FallSeconds.HasValue)
                {
                    double seconds=(t>=heldTemperature.Value?Profile.RiseSeconds:Profile.FallSeconds).GetValueOrDefault();
                    double elapsed=lastSample==DateTime.MinValue?1:Numbers.Clamp((now-lastSample).TotalSeconds,0,3);
                    heldTemperature=seconds<=0?t:heldTemperature.Value+(t-heldTemperature.Value)*(1-Math.Exp(-elapsed/seconds));
                }
                else if(t>=heldTemperature.Value || heldTemperature.Value-t>=3) heldTemperature=t;
                target=Profile.Evaluate(heldTemperature.Value); Status="随温度调节";
            }
            target=Numbers.Clamp(Math.Max(Profile.Minimum,target),Port.Minimum,Port.Maximum);
            bool descending=!emergency && LastTarget.HasValue && target<LastTarget.Value;
            if(descending)
            {
                // Limit each fresh sample, not the time since the last hardware write.
                // Carry the fraction only while falling so subsecond polls still make progress.
                double elapsed=Numbers.Clamp((now-lastSample).TotalSeconds,0,1);
                double from=descendingTarget.GetValueOrDefault(LastTarget.Value);
                target=Math.Max(target,from-3*elapsed);
                descendingTarget=target;
            }
            else descendingTarget=null;
            lastSample=now;
            target=Numbers.Clamp(descending?Math.Ceiling(target):Math.Round(target),Port.Minimum,Port.Maximum);
            var verified=Port as ICheckedPort;
            bool changed=!LastTarget.HasValue || Math.Abs(target-LastTarget.Value)>=1;
            // Catch a game profile reset between scheduled checks before replacing its
            // output. An emergency rise bypasses the extra read and still verifies the write.
            bool refresh=Owned && verified!=null && !(changed && emergency) && verified.NeedsRefresh(now,changed);
            if(changed || refresh)
            {
                // Mark ownership before any write: a failed call may have partially modified hardware.
                Owned=true;
                Port.Write(target);
                LastTarget=target;
                if(refresh && !emergency)Status="驱动曲线已恢复";
            }
            Error=null;
        }

        public void Release()
        {
            if(Owned) Port.Restore();
            Owned=false; Profile=null; LastTarget=null; heldTemperature=null; descendingTarget=null; Error=null; Status="未接管";
        }

        public ChannelView View()
        {
            return new ChannelView { Id=Port.Id,Name=Port.Name,Device=Port.Device,Group=Port.Group,DefaultRpmId=Port.DefaultRpmId,
                Minimum=Port.Minimum,Maximum=Port.Maximum,Status=Status,Mode=Profile==null?FanMode.Hardware:Profile.Mode,Target=LastTarget,Owned=Owned,Error=Error,ActiveProfile=Profile==null?null:Profile.Clone() };
        }
    }

    [DataContract]
    public sealed class AppSnapshot
    {
        [DataMember] public List<ChannelView> Channels = new List<ChannelView>();
        [DataMember] public List<SensorReading> Sensors = new List<SensorReading>();
        [DataMember] public List<string> Notices = new List<string>();
        [DataMember] public bool Administrator;
        [DataMember] public bool PawnIoInstalled;
        [DataMember] public bool Demo;
        [DataMember] public DateTime Time;
        [DataMember] public string Board;
        [DataMember] public string Cpu;
        [DataMember] public string Gpu;
        [DataMember(EmitDefaultValue=false)] public string CoolingMode;
        [DataMember(EmitDefaultValue=false)] public bool? HasLastPlan;
        [DataMember(EmitDefaultValue=false)] public string SessionId;
        [DataMember(EmitDefaultValue=false)] public string PlanToken;
        [DataMember(EmitDefaultValue=false)] public string LastMode;
        [DataMember(EmitDefaultValue=false)] public Dictionary<string,List<CurvePoint>> NativeFanCurves;
    }

    [DataContract]
    public sealed class ProfileStore
    {
        // Profiles are the user's custom edits. Keep preset/session state separate, including
        // an explicit empty selection after release. Missing fields describe a legacy file.
        [DataMember] public List<FanProfile> Profiles = new List<FanProfile>();
        [DataMember(EmitDefaultValue=false)] public List<FanProfile> LastActive;
        [DataMember(EmitDefaultValue=false)] public string PlanToken;
        [DataMember(EmitDefaultValue=false)] public string LastMode;
        public static string PathName { get { return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"cinna-fanCon","profiles.json"); } }
        public static ProfileStore Load()
        {
            string path=PathName;
            if(!File.Exists(path))
            {
                string legacy=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"FanDesk","profiles.json");
                if(!File.Exists(legacy))return new ProfileStore();
                path=legacy;
            }
            return Read(path);
        }
        public static ProfileStore Read(string path)
        {
            using(var stream=File.OpenRead(path))
            {
                if(stream.Length>524288)throw new InvalidDataException("风扇配置文件过大。");
                var store=(ProfileStore)new DataContractJsonSerializer(typeof(ProfileStore)).ReadObject(stream);
                if(store==null) throw new InvalidDataException("风扇配置文件缺少有效设置。");
                store.Check();
                return store;
            }
        }

        private static void CheckProfiles(IList<FanProfile> profiles,bool active)
        {
            if(profiles==null || profiles.Count>64)throw new InvalidDataException("风扇配置数量无效。");
            var keys=new HashSet<string>();
            foreach(var p in profiles)
            {
                if(p==null || p.Validate()!=null || !keys.Add(p.Id) || p.Id.Length>512 || (p.Name??"").Length>256 ||
                    (p.RpmId??"").Length>512 || (p.Source??"").Length>512 ||
                    (active && (p.Excluded==true || p.Mode==FanMode.Hardware)))
                    throw new InvalidDataException("风扇配置含有无效设置或重复通道。");
            }
        }
        private void Check()
        {
            CheckProfiles(Profiles,false);
            if(LastActive==null)return;
            CheckProfiles(LastActive,true);
            if(LastActive.Count>0 && LastMode!="自定义" && !CoolingPlanner.ValidMode(LastMode))
                throw new InvalidDataException("无法识别上次的风扇模式。");
            if(LastActive.Any(p=>Profiles.Any(saved=>saved.Id==p.Id && saved.Excluded==true)))
                throw new InvalidDataException("上次的风扇模式包含已排除的通道。");
        }
        public List<FanProfile> ResumeProfiles(bool last)
        {
            var selected=last && LastActive!=null ? LastActive : Profiles;
            return selected.Where(p=>p.Mode!=FanMode.Hardware && p.Excluded!=true).Select(p=>p.Clone()).ToList();
        }
        public FanProfile Find(ChannelView channel)
        {
            var found=Profiles.FirstOrDefault(p=>p.Id==channel.Id);
            return found!=null ? found.Clone() : new FanProfile { Id=channel.Id,Name=channel.Name,RpmId=channel.DefaultRpmId,Source=channel.Group=="GPU"?"group/gpu":"group/cpu",Mode=FanMode.Curve };
        }
        public void Commit(IEnumerable<FanProfile> edits,IEnumerable<FanProfile> active,string mode,string path)
        {
            var incoming=edits.ToList();
            CheckProfiles(incoming,false);
            var ids=new HashSet<string>(incoming.Select(p=>p.Id));
            var all=Profiles.Where(p=>!ids.Contains(p.Id)).Concat(incoming).Select(p=>p.Clone()).ToList();
            var running=active.Select(p=>p.Clone()).ToList();
            var replacement=new ProfileStore { Profiles=all, LastActive=running, LastMode=running.Count==0?null:mode,
                PlanToken=running.Count==0?null:Guid.NewGuid().ToString("N") };
            replacement.Check();
            if(path!=null)
            {
                Directory.CreateDirectory(Path.GetDirectoryName(path));
                string temporary=path+"."+Guid.NewGuid().ToString("N")+".tmp";
                try
                {
                    using(var stream=new FileStream(temporary,FileMode.CreateNew,FileAccess.Write,FileShare.None))
                    {
                        new DataContractJsonSerializer(typeof(ProfileStore)).WriteObject(stream,replacement);
                        stream.Flush(true);
                    }
                    if(File.Exists(path)) File.Replace(temporary,path,path+".bak");
                    else File.Move(temporary,path);
                }
                finally { if(File.Exists(temporary))File.Delete(temporary); }
            }
            Profiles=all; LastActive=running; LastMode=replacement.LastMode; PlanToken=replacement.PlanToken;
        }
    }
}
