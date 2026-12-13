using System;
using System.Collections.Generic;
using System.Linq;

namespace CinnaFanCon
{
    // Single owner of hardware, persistence and command ordering. Both the desktop QA
    // worker and the real worker run this loop with different ports.
    public sealed class FanEngine : IDisposable
    {
        private readonly Func<IFanBackend> createBackend;
        private readonly ProfileStore store;
        private readonly string sessionId = Guid.NewGuid().ToString("N");
        private readonly string path;
        private readonly string readError;
        private readonly List<ControlSession> sessions = new List<ControlSession>();
        private IFanBackend backend;
        private string mode;
        private string saveError;
        private string recoveryNotice;
        private List<FanProfile> pendingRescan;
        private readonly Func<double> elapsed;
        private double recoveryStarted;
        private int discoveries;
        private static readonly int[] discoverySeconds = { 4, 12, 30 };
        private const int RecoveryLimit = 45;

        public FanEngine(Func<IFanBackend> factory, ProfileStore saved, string storagePath, string loadError)
            : this(factory, saved, storagePath, loadError, null) { }

        internal FanEngine(Func<IFanBackend> factory, ProfileStore saved, string storagePath, string loadError, Func<double> seconds)
        {
            var clock = System.Diagnostics.Stopwatch.StartNew();
            elapsed = seconds ?? (() => clock.Elapsed.TotalSeconds);
            createBackend = factory;
            store = saved;
            path = storagePath;
            readError = loadError;
        }

        public void Open()
        {
            backend = createBackend();
            backend.Open();
            var found = backend.Ports.ToList();
            if(found.Any(p => String.IsNullOrWhiteSpace(p.Id)) || found.Select(p => p.Id).Distinct().Count() != found.Count)
                throw new InvalidOperationException("风扇通道标识缺失或重复，已暂停接管。");
            sessions.AddRange(found.Select(p => new ControlSession(p)));
        }

        private List<FanProfile> Active()
        {
            return sessions.Where(s => s.Owned && s.Profile != null && s.Error == null)
                .Select(s => s.Profile.Clone()).ToList();
        }

        private void Describe(AppSnapshot frame)
        {
            frame.Channels = sessions.Select(s => s.View()).ToList();
            frame.CoolingMode = frame.Channels.Any(c => c.Owned && c.ActiveProfile != null) ? mode : null;
            frame.HasLastPlan = store.LastActive == null ? (bool?)null : store.LastActive.Count > 0;
            frame.LastMode = store.LastMode;
            frame.SessionId = sessionId;
            frame.PlanToken = saveError == null && !sessions.Any(s => s.Error != null) ? store.PlanToken : null;
        }

        private void Commit(IEnumerable<FanProfile> edits, WireMessage reply)
        {
            try
            {
                if(readError != null) throw new InvalidOperationException(readError);
                store.Commit(edits, Active(), mode, path);
                saveError = null;
            }
            catch(Exception error)
            {
                saveError = "更改已生效，但未能保存：" + error.Message;
                reply.PersistenceError = saveError;
                reply.Message += " " + saveError;
            }
        }

        private static void Tick(ControlSession session, AppSnapshot frame)
        {
            try { session.Tick(frame.Sensors, DateTime.UtcNow); }
            catch(Exception error)
            {
                string message = error.Message;
                try
                {
                    session.Release();
                    session.Status = "调节已暂停";
                }
                catch(Exception restore)
                {
                    message += " 恢复失败：" + restore.Message;
                    session.Profile = null;
                    session.Status = "恢复失败 · 请重试";
                }
                session.Error = message;
            }
        }

        // The original settings stay attached to a failed port. Never dispose it
        // or restart its monitor while restoration is incomplete.
        public bool ReleaseAll()
        {
            foreach(var session in sessions)
            {
                try { session.Release(); }
                catch(Exception error)
                {
                    session.Profile = null;
                    session.Error = error.Message;
                    session.Status = "恢复失败 · 请重试";
                }
            }
            return sessions.All(s => !s.Owned);
        }

        private void Apply(AppSnapshot frame, IList<FanProfile> profiles, string requestedMode,
            bool requireIdle, bool updateCustom, bool remember, WireMessage result)
        {
            Describe(frame);
            string error = CoolingPlanner.ValidateExplicit(frame, profiles, DateTime.UtcNow, requireIdle);
            if(error != null) throw new InvalidOperationException(error);
            var applied = new List<FanProfile>();
            var errors = new List<string>();
            foreach(var profile in profiles)
            {
                var session = sessions.First(s => s.Port.Id == profile.Id);
                try
                {
                    session.Apply(profile);
                    Tick(session, frame);
                    if(session.Error == null) applied.Add(profile);
                    else errors.Add(session.Port.Name + "：" + session.Error);
                }
                catch(Exception failure)
                {
                    if(session.Owned && profile.Mode == FanMode.Hardware)
                    {
                        session.Profile = null;
                        session.Error = failure.Message;
                        session.Status = "恢复失败 · 请重试";
                    }
                    errors.Add(session.Port.Name + "：" + failure.Message);
                }
            }
            result.Applied = applied.Count;
            result.Success = applied.Count > 0 && errors.Count == 0;
            int controlled = applied.Count(p => p.Mode != FanMode.Hardware);
            result.Message = controlled > 0 ? "已调节 " + controlled + " 组风扇。" : "";
            if(applied.Count > controlled) result.Message += (applied.Count - controlled) + " 组使用原设置。";
            if(errors.Count != 0) result.Message += "未能完成：" + String.Join("；", errors);
            if(applied.Count == 0) return;
            bool mixed = sessions.Any(s => s.Owned && !profiles.Any(p => p.Id == s.Port.Id));
            mode = result.Success && !mixed ? requestedMode : "自定义";
            recoveryNotice = null;
            pendingRescan = null;
            if(remember) Commit(updateCustom ? applied : new List<FanProfile>(), result);
        }

        private void WaitForDevices(List<FanProfile> profiles)
        {
            pendingRescan = profiles.Count == 0 ? null : profiles;
            recoveryStarted = elapsed();
            discoveries = 0;
        }

        private void ReopenIdleBackend()
        {
            if(sessions.Any(s => s.Owned)) throw new InvalidOperationException("请先恢复风扇原设置。");
            sessions.Clear();
            backend.Dispose();
            Open();
        }

        // A driver that starts after logon may have exposed no ports in Open().
        // Poll only updates existing sensors. Rediscover an absent GPU at most three
        // times, never elevate, and never replace an owned or failed session.
        private void RefreshMissingGpu()
        {
            if(pendingRescan == null || discoveries >= discoverySeconds.Length ||
                sessions.Any(s => s.Owned || s.Error != null)) return;
            double age = elapsed() - recoveryStarted;
            if(age < discoverySeconds[discoveries] || age >= RecoveryLimit) return;
            if(!pendingRescan.Any(p => (p.Role == "GPU" || p.Id.StartsWith("adlx/", StringComparison.Ordinal)) &&
                !sessions.Any(s => s.Port.Id == p.Id))) return;
            // If the process was paused, skip missed retries instead of running a burst.
            while(discoveries < discoverySeconds.Length && age >= discoverySeconds[discoveries]) discoveries++;
            ReopenIdleBackend();
        }

        private void RestoreRescan(AppSnapshot frame, WireMessage result)
        {
            if(pendingRescan == null) return;
            Describe(frame);
            bool expired = elapsed() - recoveryStarted >= RecoveryLimit;
            string error = CoolingPlanner.ValidateExplicit(frame, pendingRescan, DateTime.UtcNow, true);
            if(error != null || expired)
            {
                if(error == null) error = "设备就绪超时，请确认后重新应用方案。";
                recoveryNotice = (expired ? "未能恢复调节：" : "正在等待设备就绪：") + error;
                if(expired) pendingRescan = null;
                result.Success = false;
                result.Message = recoveryNotice;
                return;
            }
            var profiles = pendingRescan;
            pendingRescan = null;
            Apply(frame, profiles, mode, true, false, false, result);
            if(!result.Success) recoveryNotice = result.Message;
        }

        private void Execute(WireMessage command, ref AppSnapshot frame, WireMessage result)
        {
            if(command.Action == "release")
            {
                pendingRescan = null;
                recoveryNotice = null;
                result.Success = ReleaseAll();
                result.Message = result.Success ? "已恢复风扇原设置。" : "部分风扇未能恢复，请重试。";
                if(result.Success)
                {
                    mode = null;
                    if(readError == null && (store.LastActive != null || store.Profiles.Count != 0))
                        Commit(new FanProfile[0], result);
                }
                return;
            }
            if(command.Action == "rescan")
            {
                var active = pendingRescan ?? Active();
                if(!ReleaseAll()) throw new InvalidOperationException("部分风扇未能恢复，请先重试恢复原设置。");
                WaitForDevices(active);
                ReopenIdleBackend();
                frame = backend.Poll();
                result.Success = true;
                result.Message = "硬件检测完成。";
                recoveryNotice = null;
                RestoreRescan(frame, result);
                return;
            }
            if(readError != null) throw new InvalidOperationException(readError);
            if(command.Action == "smart")
            {
                var plan = CoolingPlanner.Create(frame, command.Mode, store.Profiles, DateTime.UtcNow);
                result.Skipped = plan.Skipped.Count;
                if(plan.Profiles.Count == 0) throw new InvalidOperationException(
                    plan.Skipped.Count == 0 ? "未检测到可调节的风扇。" : "没有可调节的风扇。" + plan.Skipped[0].Reason);
                Apply(frame, plan.Profiles, command.Mode, false, false, true, result);
                return;
            }
            if(command.Action == "resumeSaved" || command.Action == "resumeLast")
            {
                bool last = command.Action == "resumeLast";
                var selected = store.ResumeProfiles(last);
                if(selected.Count == 0) throw new InvalidOperationException("没有可应用的已保存方案。");
                if(last && !sessions.Any(s => s.Owned))
                {
                    mode = store.LastMode ?? "自定义";
                    WaitForDevices(selected);
                    RestoreRescan(frame, result);
                }
                else Apply(frame, selected, "自定义", true, false, true, result);
                return;
            }
            if(command.Action == "plan" || command.Action == "apply")
            {
                var selected = command.Action == "plan" ? command.Profiles : new List<FanProfile> { command.Profile };
                if(command.Action == "apply" && command.Profile != null && command.Profile.Excluded == true)
                    command.Profile.Mode = FanMode.Hardware;
                Apply(frame, selected, "自定义", false, true, true, result);
                return;
            }
            throw new InvalidOperationException("不支持此风扇操作。");
        }

        public WireMessage Poll(WireMessage command, out WireMessage result)
        {
            // Give cancellation and new user commands priority over a scheduled retry.
            if(command == null) RefreshMissingGpu();
            var frame = backend.Poll();
            Describe(frame);
            result = null;
            if(command != null)
            {
                result = new WireMessage { Type = "reply", Id = command.Id };
                try { Execute(command, ref frame, result); }
                catch(Exception error)
                {
                    result.Success = false;
                    result.Message = error.Message;
                }
            }
            else if(pendingRescan != null) RestoreRescan(frame, new WireMessage());
            foreach(var session in sessions) Tick(session, frame);
            Describe(frame);
            foreach(var notice in new[]{ readError, saveError, recoveryNotice })
                if(!String.IsNullOrEmpty(notice)) frame.Notices.Add(notice);
            return new WireMessage
            {
                Type = "snapshot", Snapshot = frame, RecoveryPending = pendingRescan != null,
                Profiles = store.Profiles.Select(p => p.Clone()).ToList(),
                Recommendations = frame.Channels.Select(c => CoolingPlanner.Recommend(frame, c,
                    c.ActiveProfile ?? store.Profiles.FirstOrDefault(p => p.Id == c.Id), DateTime.UtcNow)).ToList()
            };
        }

        public void Dispose()
        {
            if(sessions.Any(s => s.Owned)) throw new InvalidOperationException("风扇原设置尚未恢复。");
            if(backend != null) backend.Dispose();
        }
    }
}
