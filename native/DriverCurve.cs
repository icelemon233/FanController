using System;
using System.Collections.Generic;
using System.Linq;

namespace CinnaFanCon
{
    // The software command is a floor. Leave a rising segment in the driver's own
    // curve so a paused, suspended or crashed process cannot pin the GPU at idle.
    internal sealed class DriverCurve
    {
        private readonly AdlxBackend.IntRange speed, temperature;
        private readonly Func<List<CurvePoint>> read;
        private readonly Action<List<CurvePoint>> write;
        private readonly Func<byte?> readZero;
        private readonly Action<byte> setZero;
        private List<CurvePoint> original, expected;
        private byte? originalZero;
        private DateTime nextCheck;
        private readonly Queue<DateTime> corrections = new Queue<DateTime>();
        private bool restorePending;

        internal DriverCurve(AdlxBackend.IntRange speeds, AdlxBackend.IntRange temperatures,
            Func<List<CurvePoint>> getStates, Action<List<CurvePoint>> setStates,
            Func<byte?> getZero, Action<byte> changeZero)
        {
            speed = speeds;
            temperature = temperatures;
            read = getStates;
            write = setStates;
            readZero = getZero;
            setZero = changeZero;
        }

        private int Duty(double value)
        {
            int step = Math.Max(1,speed.Step);
            return (int)Numbers.Clamp(speed.Min + Math.Ceiling((value-speed.Min)/step)*step, speed.Min, speed.Max);
        }

        internal List<CurvePoint> Guarded(double floor, int count)
        {
            int step = Math.Max(1, temperature.Step);
            int end = Math.Min(95,temperature.Max);
            int slots = (end-temperature.Min)/step;
            if(count < 2 || count > 16 || !Numbers.Finite(floor) || temperature.Min < 0 ||
                temperature.Max > 150 || temperature.Min >= end || slots < count-1)
                throw new InvalidOperationException("无法在显卡支持的温度范围内设置保护曲线。");
            // Reserve two high-temperature points even when the original fan curve was flat.
            var points = new List<CurvePoint>();
            int previous = -1;
            for(int i=0;i<count;i++)
            {
                double ratio = (double)i/(count-1);
                double wanted = ratio <= 0.5 ? 30 + 80*ratio : 70 + 2*(end-70)*(ratio-0.5);
                int slot = (int)Numbers.Clamp(Math.Round((wanted-temperature.Min)/step),previous+1,slots-(count-1-i));
                if(i == count-1) slot = slots;
                int t = temperature.Min + slot*step;
                double protection = i == count-1 ? speed.Max :
                    t <= 60 ? 0 : t <= 70 ? 3.5*(t-60) : t <= 83 ? 35+(t-70)*20.0/13 : 55+(t-83)*45.0/12;
                points.Add(new CurvePoint(t, Duty(Math.Max(floor,protection))));
                previous = slot;
            }
            return points;
        }

        private static bool Equal(List<CurvePoint> left, List<CurvePoint> right)
        {
            return left.Count == right.Count && left.Zip(right, (a,b) =>
                a.Temperature == b.Temperature && a.Duty == b.Duty).All(same => same);
        }

        public void Write(double floor)
        {
            if(restorePending) throw new InvalidOperationException("上一次显卡恢复尚未完成。");
            if(original == null)
            {
                var saved = read();
                var zero = readZero();
                Guarded(floor, saved.Count);
                original = saved;
                originalZero = zero;
            }
            var next = Guarded(floor, original.Count);
            if(expected != null && Equal(expected,next)) return;
            // Record ownership before the first setter. Even a failed native call can have side effects.
            restorePending = true;
            // The driver may have re-enabled idle-stop between samples. This must also
            // work on a temperature alarm when we intentionally skip the periodic check.
            if(originalZero.HasValue && readZero() != 0) setZero(0);
            write(next);
            if(!Equal(read(),next) || (originalZero.HasValue && readZero() != 0))
                throw new InvalidOperationException("显卡未确认新的风扇曲线。");
            expected = next;
            restorePending = false;
        }

        public bool NeedsRefresh(DateTime now, bool changingTarget = false)
        {
            if(original == null || expected == null || restorePending || (!changingTarget && now < nextCheck)) return false;
            nextCheck = now.AddSeconds(5);
            if(Equal(read(),expected) && (!originalZero.HasValue || readZero() == 0)) return false;
            while(corrections.Count > 0 && (now-corrections.Peek()).TotalSeconds >= 60) corrections.Dequeue();
            if(corrections.Count >= 2)
            {
                // Another utility is writing repeatedly. Leave its current configuration alone.
                Clear();
                throw new InvalidOperationException("显卡驱动或其他软件反复改写曲线，已停止接管。请检查游戏调优设置。");
            }
            corrections.Enqueue(now);
            expected = null;
            return true;
        }

        private void Clear()
        {
            original = expected = null;
            originalZero = null;
            restorePending = false;
            nextCheck = DateTime.MinValue;
            corrections.Clear();
        }

        public void Restore()
        {
            if(original == null) return;
            if(!restorePending && expected != null && !Equal(read(),expected))
            {
                // An external owner has already replaced our curve since the last sample.
                Clear();
                return;
            }
            restorePending = true;
            write(original);
            if(originalZero.HasValue) setZero(originalZero.Value);
            if(!Equal(read(),original) || (originalZero.HasValue && readZero()!=originalZero))
                throw new InvalidOperationException("显卡未确认恢复，请重试。");
            Clear();
        }
    }
}
