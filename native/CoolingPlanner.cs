using System;
using System.Collections.Generic;
using System.Linq;
using System.Runtime.Serialization;

namespace CinnaFanCon
{
    [DataContract]
    public sealed class ChannelRecommendation
    {
        [DataMember] public string Id;
        [DataMember] public string Role;
        [DataMember] public string Source;
        [DataMember] public string SourceLabel;
        [DataMember] public bool Eligible;
        [DataMember] public string Reason;
    }
    [DataContract]
    public sealed class ChannelIssue
    {
        [DataMember] public string Id;
        [DataMember] public string Name;
        [DataMember] public string Reason;
    }
    public sealed class CoolingPlan
    {
        public List<FanProfile> Profiles=new List<FanProfile>();
        public List<ChannelIssue> Skipped=new List<ChannelIssue>();
    }
    public static class CoolingPlanner
    {
        public static bool ValidMode(string mode) { return mode=="静音" || mode=="均衡" || mode=="强冷"; }
        public static string Role(ChannelView channel)
        {
            if(channel.Group=="GPU") return "GPU";
            string name=(channel.Name??"").ToLowerInvariant();
            if(name.Contains("pump") || name.Contains("水泵")) return "Pump";
            if(name.Contains("cpu") || name.Contains("processor") || name.Contains("处理器")) return "CPU";
            if(name.Contains("case") || name.Contains("chassis") || name.Contains("sys_fan") || name.Contains("system fan") || name.Contains("机箱") || name.Contains("进风") || name.Contains("排风")) return "Case";
            return "Unknown";
        }
        public static string Role(ChannelView channel,FanProfile stored)
        {
            string detected=Role(channel);
            if(detected=="GPU" || detected=="Pump")return detected;
            return stored!=null && (stored.Role=="CPU" || stored.Role=="Case" || stored.Role=="Pump")?stored.Role:detected;
        }
        public static ChannelRecommendation Recommend(AppSnapshot frame,ChannelView channel,FanProfile stored,DateTime now)
        {
            string role=Role(channel,stored);
            var readings=TemperatureSources.ForPort(channel.Id,frame.Sensors);
            double? cpu=TemperatureSources.Resolve("group/cpu",readings,now);
            double? gpu=TemperatureSources.Resolve("group/gpu",readings,now);
            string source=role=="GPU"?"group/gpu":role=="CPU"?"group/cpu":cpu.HasValue && gpu.HasValue?"group/mix":"group/cpu";
            var result=new ChannelRecommendation { Id=channel.Id,Role=role,Source=source,
                SourceLabel=source=="group/gpu"?"GPU 温度（优先核心）":source=="group/mix"?"CPU 与 GPU 的较高温度":"CPU 最高温度" };
            if(stored!=null && stored.Excluded==true) result.Reason="已排除出调节方案";
            else if(role=="Pump") result.Reason="已识别为水泵，保留原设置";
            else if(role=="Unknown") result.Reason="请先确认通道连接的是 CPU 风扇、机箱风扇还是水泵";
            else if(!String.IsNullOrEmpty(channel.Error)) result.Reason="控制异常，请先恢复原设置";
            else if(!(channel.Group=="GPU"?gpu:cpu).HasValue) result.Reason=channel.Group=="GPU"?"等待有效 GPU 温度":"等待有效 CPU 温度";
            else if(!TemperatureSources.Resolve(source,readings,now).HasValue) result.Reason="等待有效温度读数";
            else result.Eligible=true;
            return result;
        }
        // Apply the exact reviewed profiles rather than generating a new preset at submission time.
        public static string ValidateExplicit(AppSnapshot frame,IList<FanProfile> profiles,DateTime now,bool fromSaved=false)
        {
            if(frame==null || (now-frame.Time).TotalSeconds>3 || (now-frame.Time).TotalSeconds < -1)return "硬件读数已过期，请等待更新后重新预览。";
            if(fromSaved && frame.Channels.Any(c=>c.Owned))return "已有风扇正在调节。要修改当前设置，请打开配置方案。";
            if(profiles==null || profiles.Count==0 || profiles.Count>64)return "请至少选择一组风扇，或恢复正在调节的风扇。";
            var ids=new HashSet<string>();
            foreach(var profile in profiles)
            {
                if(profile==null)return "方案中包含空设置，请重新配置。";
                string error=profile.Validate();if(error!=null)return error;
                if(!ids.Add(profile.Id))return "方案中存在重复的风扇通道。";
                var channel=frame.Channels.FirstOrDefault(c=>c.Id==profile.Id);
                if(channel==null)return fromSaved?"未检测到已保存的风扇「"+(profile.Name??profile.Id)+"」，请检查主板访问和设备连接。":"风扇通道已变化，请重新检测并配置方案。";
                if(profile.Mode==FanMode.Hardware)continue;
                if(profile.Excluded==true)return "已排除的风扇不能接管，请重新预览方案。";
                string role=Role(channel,profile);
                if(role=="Pump" || role=="Unknown")return "请先确认风扇用途；水泵需保留原设置。";
                if(!String.IsNullOrEmpty(channel.Error))return "风扇存在控制异常，请先恢复原设置。";
                var readings=TemperatureSources.ForPort(channel.Id,frame.Sensors);
                if(!TemperatureSources.Resolve(channel.Group=="GPU"?"group/gpu":"group/cpu",readings,now).HasValue ||
                    (profile.Mode==FanMode.Curve && !TemperatureSources.Resolve(profile.Source,readings,now).HasValue))return "缺少必要温度，方案尚未应用。";
            }
            return null;
        }
        public static void SetPreset(FanProfile profile,string role,string mode)
        {
            bool quiet=mode=="静音", cool=mode=="强冷";
            bool gpu=role=="GPU", cpu=role=="CPU";
            // Keep a flat low-load request around 50 C. From 60 C on,
            // all preset temperatures, duties and ramp timings are unchanged.
            var temperatures=gpu?new[]{30,quiet?52:50,60,72,85}:cpu?new[]{30,50,65,75,85}:new[]{30,55,65,75,85};
            int[] duties;
            if(gpu) duties=quiet?new[]{25,25,36,53,100}:cool?new[]{40,48,60,80,100}:new[]{30,35,46,65,100};
            else if(cpu) duties=quiet?new[]{40,40,55,75,100}:cool?new[]{50,60,75,90,100}:new[]{40,47,62,82,100};
            else duties=quiet?new[]{30,30,45,65,100}:cool?new[]{45,55,70,90,100}:new[]{30,40,55,75,100};
            profile.Mode=FanMode.Curve;
            profile.Role=role;
            profile.RiseSeconds=cool?1:quiet?(gpu?2:cpu?3:5):(gpu?1:2);
            profile.FallSeconds=cool?8:quiet?(gpu?15:cpu?20:30):12;
            profile.Minimum=Math.Max(duties[0],profile.Minimum);
            profile.Points=temperatures.Select((t,i)=>new CurvePoint(t,duties[i])).ToList();
        }

        public static CoolingPlan Create(AppSnapshot frame,string mode,IEnumerable<FanProfile> stored,DateTime now)
        {
            if(!ValidMode(mode)) throw new ArgumentException("风扇模式无效，请重新选择。");
            if((now-frame.Time).TotalSeconds>3 || (now-frame.Time).TotalSeconds < -1)return new CoolingPlan();
            var configurations=stored==null?new List<FanProfile>():stored.ToList();
            var plan=new CoolingPlan();
            foreach(var channel in frame.Channels)
            {
                var saved=configurations.FirstOrDefault(p=>p.Id==channel.Id);
                var recommendation=Recommend(frame,channel,saved,now);
                if(!recommendation.Eligible) { plan.Skipped.Add(new ChannelIssue { Id=channel.Id,Name=saved==null?channel.Name:saved.Name,Reason=recommendation.Reason });continue; }
                var profile=saved==null?new FanProfile { Id=channel.Id,Name=channel.Name,RpmId=channel.DefaultRpmId,Minimum=channel.Group=="GPU"?25:30 }:saved.Clone();
                profile.Source=recommendation.Source;
                SetPreset(profile,recommendation.Role,mode);
                string error=profile.Validate();
                if(error!=null) { plan.Skipped.Add(new ChannelIssue { Id=channel.Id,Name=channel.Name,Reason="已保存的设置无效，请在“风扇设置”中修改" });continue; }
                plan.Profiles.Add(profile);
            }
            return plan;
        }
    }
}
