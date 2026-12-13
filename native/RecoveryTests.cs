using System;
using System.IO;
using System.Collections.Generic;
using System.Linq;
using System.Runtime.Serialization.Json;

namespace CinnaFanCon
{
    // Exercise the exact worker loop and driver ownership policy without opening hardware.
    internal static class RecoveryTests
    {
        private sealed class Port : IControlPort, ICheckedPort
        {
            public string ChannelId = "demo/3";
            public string Id { get { return ChannelId; } }
            public string Name { get { return "GPU"; } }
            public string Device { get { return "Demo GPU"; } }
            public string Group { get { return "GPU"; } }
            public string DefaultRpmId { get { return Id+"/rpm"; } }
            public double Minimum { get { return 23; } }
            public double Maximum { get { return 100; } }
            public readonly List<double> Writes = new List<double>();
            public bool FailRestore;
            public int Restores;
            public DriverCurve Driver;
            public bool NeedsRefresh(DateTime now, bool changingTarget) { return Driver!=null && Driver.NeedsRefresh(now,changingTarget); }
            public void Write(double duty) { if(Driver!=null) Driver.Write(duty); Writes.Add(duty); }
            public void Restore()
            {
                if(Driver!=null) Driver.Restore();
                Restores++;
                if(FailRestore) throw new InvalidOperationException("retry");
            }
        }

        private sealed class Monitor : IFanBackend
        {
            public readonly Port Gpu = new Port();
            public bool Missing, Disposed, NoPort;
            public double CPU = 48, GPU = 54, Hotspot = 68;
            public IList<IControlPort> Ports { get { return NoPort ? new IControlPort[0] : new IControlPort[] { Gpu }; } }
            public void Open() { }
            public void Dispose() { Disposed = true; }
            public AppSnapshot Poll()
            {
                var frame = DemoData.Create();
                frame.Sensors[0].Value = CPU;
                frame.Sensors[1].Value = GPU;
                frame.Sensors[2].Value = Hotspot;
                if(Missing || NoPort) frame.Sensors.RemoveAll(r => r.Group=="GPU");
                return frame;
            }
        }

        private static void Check(bool ok, string reason)
        {
            if(!ok) throw new Exception("FAIL: " + reason);
        }
        private static WireMessage Run(FanEngine engine, string action, bool ok, string mode = null, FanProfile profile = null)
        {
            WireMessage result;
            var message = engine.Poll(action == null ? null : new WireMessage {Id="request",Action=action,Mode=mode,Profile=profile},out result);
            if(action != null) Check(result != null && result.Success == ok, action+" unexpected result: "+(result==null?"none":result.Message));
            return message;
        }

        private static void ExerciseEngine(string file)
        {
            var stored = new ProfileStore();
            var profile = new FanProfile {Id="demo/3",Name="显卡风扇",Mode=FanMode.Curve,Role="GPU",Source="group/gpu",
                RpmId="demo/3/rpm",Minimum=20,RiseSeconds=0,FallSeconds=0,Points=new List<CurvePoint>{new CurvePoint(30,20),new CurvePoint(90,50)}};
            var excluded = new FanProfile {Id="board/unused",Name="Fan #2",Mode=FanMode.Hardware,Excluded=true,Role="CPU"};
            stored.Profiles.Add(excluded);
            using(var stream=File.Create(file)) new DataContractJsonSerializer(typeof(ProfileStore)).WriteObject(stream, stored);
            var legacy=ProfileStore.Read(file);
            Check(legacy.LastActive == null && legacy.Profiles[0].Excluded == true,"legacy data remained readable");
            Monitor monitor=null;
            bool missing=false;
            Func<IFanBackend> factory=() => monitor = new Monitor {Missing=missing};
            using(var engine=new FanEngine(factory,legacy,file,null))
            {
                engine.Open();
                Check(Run(engine,null,true).Snapshot.HasLastPlan==null && monitor.Gpu.Writes.Count==0,"startup is passive");
                var custom=Run(engine,"apply",true,null,profile);
                Check(custom.Snapshot.Channels.Single().Owned && custom.Snapshot.HasLastPlan==true,"custom curve persisted");
                var selected=Run(engine,"smart",true,"静音");
                Check(selected.Snapshot.Channels.Single().ActiveProfile.Points.Count==5,"actual quiet curve applied");
                Check(selected.Profiles.Single(p=>p.Id==profile.Id).Points.Count==2,"preset did not overwrite edits");
                Check(selected.Profiles.Single(p=>p.Id==excluded.Id).Excluded==true,"offline excluded motherboard profile remains saved");
                Check(selected.Snapshot.PlanToken!=custom.Snapshot.PlanToken,"control generation changed");
                monitor.CPU=97;
                Run(engine,null,true);
                Check(monitor.Gpu.Writes.Last()<50,"an unrelated CPU spike did not pin the GPU to full speed");
                monitor.Hotspot=106;
                var hot=Run(engine,null,true).Snapshot.Channels.Single();
                Check(monitor.Gpu.Writes.Last()==100 && hot.Status.Contains("热点"),"thermal alarm uses raw GPU hotspot");
                monitor.Hotspot=65;
                monitor.Missing=true;
                Check(Run(engine,null,true).Snapshot.Channels.Single().Status.Contains("不可用"),"loss of required readings is protected");
                monitor.Missing=false;
                var old=monitor;
                missing=true;
                var waiting=Run(engine,"rescan",false);
                Check(old.Disposed && old.Gpu.Restores==1 && monitor.Gpu.Writes.Count==0 && waiting.Snapshot.Notices.Count>0,"rescan waits without blind writes");
                monitor.Missing=false;
                var restored=Run(engine,null,true);
                Check(restored.Snapshot.CoolingMode=="静音" && restored.Snapshot.Channels.Single().Owned,"recovered after delayed sensors");
                var writes=monitor.Gpu.Writes.Count;
                Run(engine,"resumeLast",false);
                Check(monitor.Gpu.Writes.Count==writes,"live session cannot be double-applied");
                monitor.Gpu.FailRestore=true;
                old=monitor;
                Run(engine,"rescan",false);
                Check(!old.Disposed && old==monitor && !engine.ReleaseAll(),"failed restoration retains ownership and backend");
                monitor.Gpu.FailRestore=false;
                Check(engine.ReleaseAll(),"restoration succeeds on retry");
            }
            missing=false;
            var reloaded = ProfileStore.Read(file);
            Check(reloaded.Profiles.Count==2 && reloaded.LastActive.Count==1 && reloaded.LastMode=="静音","separate preset and custom state survived restart");
            using(var engine=new FanEngine(factory,reloaded,file,null))
            {
                engine.Open();
                Check(Run(engine,"resumeLast",true).Snapshot.CoolingMode=="静音","cold restart recovered exact preset");
                Check(Run(engine,"release",true).Snapshot.HasLastPlan==false,"manual release clears autostart");
                Run(engine,"resumeLast",false);
                Check(Run(engine,"resumeSaved",true).Snapshot.Channels.Single().ActiveProfile.Points.Count==2,"custom remains available after release");
                Run(engine,"release",true);
            }
            Check(ProfileStore.Read(file).LastActive.Count==0 && File.Exists(file+".bak"),"empty release and atomic backup persisted");
            File.WriteAllText(file,"{\"Profiles\":[null]}");
            bool rejected=false;
            try { ProfileStore.Read(file); } catch(InvalidDataException) { rejected=true; }
            Check(rejected,"corrupt records rejected");
            using(var engine = new FanEngine(factory,new ProfileStore(),file,"损坏"))
            {
                engine.Open();
                Run(engine,"smart",false,"强冷");
                Run(engine,"release",true);
                Check(monitor.Gpu.Writes.Count==0 && File.ReadAllText(file)=="{\"Profiles\":[null]}","corrupt profile never overwritten");
            }
        }

        private static void ExerciseDiscovery()
        {
            var gpu = new FanProfile {Id="demo/3",Name="GPU",Mode=FanMode.Curve,Role="GPU",Source="group/gpu",
                RpmId="demo/3/rpm",Minimum=25,Points=new List<CurvePoint>{new CurvePoint(30,26),new CurvePoint(85,95)}};
            Func<ProfileStore> stored=() => new ProfileStore {LastActive=new List<FanProfile>{gpu},LastMode="自定义",PlanToken="test"};
            double now=0;
            int opens=0;
            bool absent=true;
            string id="demo/3";
            Monitor device=null;
            Func<IFanBackend> factory=() => {
                if(device!=null) Check(device.Disposed,"old monitor closed before device discovery");
                opens++;
                device = new Monitor {NoPort=absent};
                device.Gpu.ChannelId=id;
                return device;
            };
            using(var engine=new FanEngine(factory,stored(),null,null,()=>now))
            {
                engine.Open();
                now=5;
                Check(!Run(engine,null,true).RecoveryPending && opens==1,"no device search without a confirmed plan");
                var pending=Run(engine,"resumeLast",false);
                Check(pending.RecoveryPending && Wire.Decode(Wire.Encode(pending)).RecoveryPending,"pending state passes through the bridge");
                now=8;
                absent=false;
                Check(Run(engine,null,true).RecoveryPending && opens==1,"no tight discovery loop");
                id="demo/other";
                now=10;
                Check(Run(engine,null,true).RecoveryPending && opens==2 && device.Gpu.Writes.Count==0,"a different GPU is not selected");
                id="demo/3";
                now=17;
                var recovered=Run(engine,null,true);
                Check(!recovered.RecoveryPending && opens==3 && recovered.Snapshot.Channels.Single().Owned &&
                    device.Gpu.Writes.Count==1 && recovered.Snapshot.PlanToken=="test","exact port returning after login restores one confirmed curve");
                absent=true;
                Check(Run(engine,"rescan",false).RecoveryPending && opens==4,"rescan also defers unavailable ports");
                now=22;
                absent=false;
                var release=Run(engine,"release",true);
                now=70;
                Check(!release.RecoveryPending && release.Snapshot.HasLastPlan==false && !Run(engine,null,true).RecoveryPending &&
                    opens==4 && device.Gpu.Writes.Count==0,"cancel beats a due retry and clears autostart");
            }
            absent=true;
            using(var engine=new FanEngine(factory,stored(),null,null,()=>now))
            {
                engine.Open();
                int start=opens;
                Run(engine,"resumeLast",false);
                foreach(var elapsed in new[]{4,5,8,12,13,20,30,31,44}){
                    now=70+elapsed;
                    Check(Run(engine,null,true).RecoveryPending,"absent port remains pending for bounded retries");
                }
                now=115;
                var expired=Run(engine,null,true);
                Check(!expired.RecoveryPending && opens==start+3 && expired.Snapshot.Notices.Any(n => n.Contains("未能恢复")),
                    "three searches maximum, then stop with a visible reason");
                now=300;
                absent=false;
                Run(engine,null,true);
                Check(opens==start+3 && device.Gpu.Writes.Count==0,"expired plan does not trigger late control");
            }
            using(var engine=new FanEngine(factory,stored(),null,null,()=>now))
            {
                engine.Open();
                int start=opens;
                device.Missing=true;
                Run(engine,"resumeLast",false);
                now+=15;
                Check(Run(engine,null,true).RecoveryPending && opens==start,"temperature-only delays never close an existing port");
                now+=40;
                device.Missing=false;
                Check(!Run(engine,null,true).RecoveryPending && device.Gpu.Writes.Count==0,"a wake after the deadline does not issue a late write");
            }
        }

        private static void ExerciseLowLoadCurve()
        {
            var speeds = new AdlxBackend.IntRange {Min=23,Max=100,Step=1};
            var temperatures = new AdlxBackend.IntRange {Min=25,Max=100,Step=1};
            var saved = new List<CurvePoint>{
                new CurvePoint(30,23),new CurvePoint(50,23),new CurvePoint(62,23),
                new CurvePoint(70,35),new CurvePoint(80,50)
            };
            var current = saved;
            int writes=0;
            bool rejectDraft=false, failCommit=false;
            byte zero=1;
            var guard = new DriverCurve(speeds,temperatures,()=>current, states=>{
                writes++;
                if(rejectDraft)AdlxFanPort.CheckDraft(0,states[1].Temperature==62?1:-1);
                if(failCommit) throw new InvalidOperationException("commit failed");
                current=states;
            },()=>zero,b=>zero=b);
            var plain = new DriverCurve(speeds,temperatures,()=>saved,p=>{},()=>null,b=>{});
            var prior = new FanProfile {Minimum=23,Points=saved};
            for(int request=23;request<=100;request++)
            {
                guard.Write(request);
                Check(current[0].Duty==request && current[1].Duty==request &&
                    current[1].Temperature==(request<35 ? 62 : 50),"flat point follows board headroom, never a high floor");
                Check(current[2].Temperature==70 && current[2].Duty==Math.Max(35,request) &&
                    current[3].Temperature==83 && current[3].Duty==Math.Max(55,request) &&
                    current[4].Temperature==95 && current[4].Duty==100,"independent hot end preserved exactly");
                var legacy = new FanProfile {Minimum=23,Points=plain.Guarded(request,5)};
                var adjusted = new FanProfile {Minimum=23,Points=current};
                for(int q=100; q<=420; q++)
                {
                    double t=q/4.0, before=legacy.Evaluate(t), now=adjusted.Evaluate(t);
                    Check(now>=request && now<=before+0.000001,"requested floor and bounded low-load change");
                    if(t<=70) Check(now>=prior.Evaluate(t)-0.000001,"low plateau respects the original response");
                    if(t<=50 || t>=70 || request>=35)
                        Check(now==before,"no change outside the intended range");
                }
                if(request==25)
                    Check(adjusted.Evaluate(62)==25 && adjusted.Evaluate(63)==26.25 && legacy.Evaluate(63)==31.5,
                        "early GPU acceleration at 63 C corrected");
            }
            guard.Restore();
            Check(current==saved && zero==1 && saved[1].Temperature==50,"calibration and idle stop survive release");

            // Reject an earlier rise, non-monotonic settings, unknown ramps
            // and a curve that would ask for more cooling before 70 C.
            foreach(var mutation in new Action<List<CurvePoint>>[]{
                c=>c[2].Duty=30, c=>c[3].Duty=45, c=>c[3].Temperature=67,
                c=>c[4].Temperature=69, c=>c[2].Temperature=49, c=>c[4].Duty=24,
                c=>c[3].Duty=Double.NaN, c=>c[1].Duty=21, c=>c[4].Temperature=120,
                c=>{c[3].Duty=23;c[4].Duty=23;}
            })
            {
                var other=saved.Select(p=>new CurvePoint(p.Temperature,p.Duty)).ToList();
                mutation(other); current=other;
                guard.Write(25);
                Check(current[1].Temperature==50,"unsupported board profile retains previous response");
                if(other.All(p=>Numbers.Finite(p.Duty)))guard.Restore();
                else
                {
                    // Keep the simulated unrepresentable duty out of readback.
                    other[3].Duty=35;
                    guard.Restore();
                }
            }
            current=saved;
            var coarse=temperatures;
            coarse.Step=5;
            var irregular=new DriverCurve(speeds,coarse,()=>current,p=>current=p,()=>null,b=>{});
            irregular.Write(25);
            Check(current[1].Temperature==50,"coarse driver steps do not move protected nodes");
            irregular.Restore();
            current=saved;
            int changes=0;
            var cannotRestore=new DriverCurve(speeds,temperatures,()=>saved,p=>changes++,()=>1,b=>changes++,
                p=>AdlxFanPort.CheckDraft(0,1));
            bool rejectedOriginal=false;
            try{cannotRestore.Write(25);}catch(InvalidFanState){rejectedOriginal=true;}
            cannotRestore.Restore();
            Check(rejectedOriginal && changes==0,"an unverified starting curve never changes fan mode or idle-stop");
            bool invalid=false;
            try{AdlxFanPort.CheckDraft(0,0);}catch(InvalidFanState){invalid=true;}
            Check(invalid,"validating successfully does not mean the draft is valid");
            AdlxFanPort.CheckDraft(0,-1);

            rejectDraft=true;
            writes=0;
            guard.Write(25);
            Check(writes==2 && current[1].Temperature==50,"rejected optional knee uses validated legacy layout");
            guard.Write(26);
            Check(writes==3 && current[1].Temperature==50,"rejection remembered for this session");
            guard.Restore();
            rejectDraft=false;
            failCommit=true;
            writes=0;
            bool failed=false;
            try{guard.Write(25);}catch(InvalidOperationException){failed=true;}
            Check(failed && writes==1,"actual write errors never trigger a second commit");
            failCommit=false;
            guard.Restore();
            Check(current==saved && zero==1,"failed write can be restored");

            var port=new Port {Driver=guard};
            var session=new ControlSession(port);
            var demo=DemoData.Create();
            var plan=CoolingPlanner.Create(demo,"静音",new List<FanProfile>(),demo.Time);
            var gpu=plan.Profiles.First(p=>p.Role=="GPU");
            session.Apply(gpu);
            var hot=demo.Sensors.First(s=>TemperatureSources.IsHotspot(s.Name));
            var core=demo.Sensors.First(s=>s.Group=="GPU" && s.Kind=="Temperature" && !TemperatureSources.IsHotspot(s.Name));
            core.Value=51;hot.Value=63;
            session.Tick(demo.Sensors,demo.Time);
            Check(session.LastTarget==25 && current[1].Temperature==62,"quiet at low load");
            hot.Value=105;
            session.Tick(demo.Sensors,demo.Time.AddSeconds(1));
            Check(session.LastTarget==100 && current.All(p=>p.Duty==100),"hotspot alarm overrides quiet immediately");
            session.Release();
            session.Apply(gpu);
            session.Tick(demo.Sensors,demo.Time.AddSeconds(10));
            Check(session.LastTarget==100 && current.All(p=>p.Duty==100),"stale sensors still demand full output");
            session.Release();
        }

        private static void ExerciseDriver()
        {
            var speeds = new AdlxBackend.IntRange {Min=23,Max=100,Step=1};
            var temperatures = new AdlxBackend.IntRange {Min=25,Max=100,Step=1};
            var original = new List<CurvePoint>{new CurvePoint(30,23),new CurvePoint(50,25),new CurvePoint(58,30),new CurvePoint(67,44),new CurvePoint(75,72)};
            var current = original;
            byte zero = 1;
            bool fail = false;
            int writes = 0;
            var driver = new DriverCurve(speeds,temperatures,()=>current,points=>{
                writes++;
                if(fail)throw new InvalidOperationException("fixture");
                current=points;
            },()=>zero,b=>zero=b);
            foreach(int count in Enumerable.Range(2,15))
                foreach(double duty in new double[]{0,23,35,65,90,100})
                {
                    var points = driver.Guarded(duty,count);
                    Check(points.Count==count && points.Last().Duty==100 && points.Last().Temperature<=95,"driver-native high temperature ramp");
                    Check(points.All(p=>p.Duty>=Math.Max(23,duty) && p.Duty<=100 && p.Temperature>=25),"driver range constraints");
                    Check(points.Skip(1).Select((p,i)=>p.Temperature>points[i].Temperature && p.Duty>=points[i].Duty).All(b=>b),"strict driver temperature ordering");
                }
            var now=DateTime.UtcNow;
            driver.Write(26);
            Check(zero==0 && current[0].Duty==26 && current.Last().Duty==100,"low output retains independent driver ramp");
            driver.Write(26);
            Check(writes==1 && !driver.NeedsRefresh(now),"unchanged target suppressed");
            current=original;zero=1;
            Check(!driver.NeedsRefresh(now.AddSeconds(2)) && driver.NeedsRefresh(now.AddSeconds(6)),"detect external override at bounded rate");
            driver.Write(26);
            Check(writes==2 && zero==0,"sparse driver reset repaired");
            driver.Restore();
            Check(current==original && zero==1,"driver curve and idle-stop restored");

            var port=new Port {Driver=driver};
            var session=new ControlSession(port);
            var frame=DemoData.Create();
            var manual=new FanProfile {Id=port.Id,Role="GPU",Minimum=23,Mode=FanMode.Manual,Manual=26,Source="group/gpu"};
            session.Apply(manual);
            session.Tick(frame.Sensors,now);
            session.Tick(frame.Sensors,now.AddSeconds(1));
            current=original;zero=1;
            manual.Manual=40;
            session.Apply(manual);
            session.Tick(frame.Sensors,now.AddSeconds(2));
            Check(session.Owned && session.Status.Contains("曲线已恢复") && current[0].Duty==40 && zero==0,
                "changed output repairs idle-stop and curve drift inside the five-second window");
            current=original;zero=1;
            session.Tick(new List<SensorReading>(),now.AddSeconds(3));
            Check(current[0].Duty==100 && zero==0 && session.Status.Contains("保护"),"emergency rise after a driver reset still applies full output");
            session.Release();
            Check(current==original && zero==1,"the initial driver settings survive changing-target recovery");

            driver.Write(30);
            Check(!driver.NeedsRefresh(now),"arm the stable interval");
            for(int i=1;i<=3;i++)
            {
                current=original;
                bool stopped=false;
                try { if(driver.NeedsRefresh(now.AddSeconds(i),true)) driver.Write(30+i); }
                catch(InvalidOperationException){stopped=true;}
                Check(stopped==(i==3),"rapid changes must count repeated external corrections");
            }
            driver.Restore();
            Check(current==original,"rapid competing writes are not overwritten on release");
            zero=1;
            driver.Write(30);
            fail=true;
            bool failed=false;
            try { driver.Restore(); } catch(InvalidOperationException) { failed=true; }
            fail=false;
            driver.Restore();
            Check(failed && current==original && zero==1,"failed driver restoration is retryable");
            driver.Write(30);
            bool conflict=false;
            for(int i=1;i<=3;i++)
            {
                current=original;zero=1;
                try { if(driver.NeedsRefresh(now.AddSeconds(i*8)))driver.Write(30); }
                catch(InvalidOperationException){conflict=true;}
            }
            int before=writes;
            driver.Restore();
            Check(conflict && writes==before && current==original && zero==1,"repeated override yields to external control");
        }

        public static string Run()
        {
            string dir = Path.Combine(Path.GetTempPath(),".runtime","FanControllerTests",Guid.NewGuid().ToString("N"));
            Directory.CreateDirectory(dir);
            string file = Path.Combine(dir,"profiles.json");
            try
            {
                ExerciseEngine(file);
                ExerciseDiscovery();
                ExerciseDriver();
                ExerciseLowLoadCurve();
                return "Session restarts, rescan, delayed sensors and GPU enumeration, wrong device, cancellation and deadline, release retry, custom preservation, corrupt file protection, GPU alarm isolation, 90 driver layouts, 78 low-load through full-speed requests, invalid ADLX indices, changing target during a driver reset, drift and competing owners.\r\n";
            }
            finally
            {
                File.Delete(file);
                File.Delete(file+".bak");
                Directory.Delete(dir);
            }
        }
    }
}
