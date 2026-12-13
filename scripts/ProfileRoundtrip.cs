using System;
using System.Collections;
using System.IO;
using System.Reflection;
using System.Runtime.Serialization.Json;

// Test-only: actual versioned model types, synthetic files, no ProfileStore.Load/Save or hardware.
public static class ProfileRoundtrip
{
    public static int Main(string[] args)
    {
        try
        {
            string application=Path.GetFullPath(args[1]);
            string folder=Path.GetDirectoryName(application);
            string bridge=Path.Combine(folder,"native","FanController.Bridge.exe");
            if(File.Exists(bridge)){application=bridge;folder=Path.GetDirectoryName(bridge);}
            AppDomain.CurrentDomain.AssemblyResolve+=delegate(object sender,ResolveEventArgs e){string file=Path.Combine(folder,new AssemblyName(e.Name).Name+".dll");return File.Exists(file)?Assembly.LoadFrom(file):null;};
            var assembly=Assembly.LoadFrom(application);var type=assembly.GetType("CinnaFanCon.ProfileStore",true);
            var serializer=new DataContractJsonSerializer(type);object value;
            if(args[0]=="create")
            {
                value=Activator.CreateInstance(type);
                var profileType=assembly.GetType("CinnaFanCon.FanProfile",true);var profile=Activator.CreateInstance(profileType);
                profileType.GetField("Id").SetValue(profile,"qa/cpu");profileType.GetField("Name").SetValue(profile,"回退验证风扇");
                profileType.GetField("Source").SetValue(profile,"group/cpu");profileType.GetField("RpmId").SetValue(profile,"qa/rpm");
                profileType.GetField("Minimum").SetValue(profile,35.0);profileType.GetField("Manual").SetValue(profile,45.0);
                profileType.GetField("Role").SetValue(profile,"CPU");profileType.GetField("Excluded").SetValue(profile,true);
                profileType.GetField("RiseSeconds").SetValue(profile,5.0);profileType.GetField("FallSeconds").SetValue(profile,20.0);
                var mode=profileType.GetField("Mode");mode.SetValue(profile,Enum.Parse(mode.FieldType,"Curve"));
                var rows=(IList)type.GetField("Profiles").GetValue(value);
                rows.Add(profile);
                var gpu=profileType.GetMethod("Clone").Invoke(profile,null);
                profileType.GetField("Id").SetValue(gpu,"qa/gpu");
                profileType.GetField("Name").SetValue(gpu,"显卡 / 自定义");
                profileType.GetField("Source").SetValue(gpu,"group/gpu");
                profileType.GetField("RpmId").SetValue(gpu,"qa/gpu/rpm");
                profileType.GetField("Minimum").SetValue(gpu,20.0);
                profileType.GetField("Role").SetValue(gpu,"GPU");
                profileType.GetField("Excluded").SetValue(gpu,false);
                profileType.GetField("RiseSeconds").SetValue(gpu,0.0);
                profileType.GetField("FallSeconds").SetValue(gpu,0.0);
                rows.Add(gpu);
                var manual=profileType.GetMethod("Clone").Invoke(profile,null);
                profileType.GetField("Id").SetValue(manual,"qa/case");
                profileType.GetField("Role").SetValue(manual,"Case");
                profileType.GetField("Excluded").SetValue(manual,false);
                mode.SetValue(manual,Enum.Parse(mode.FieldType,"Manual"));
                rows.Add(manual);
            }
            else if(args[0]=="session")
            {
                var read=type.GetMethod("Read");
                value=read.Invoke(null,new object[]{args[2]});
                var active=(IList)type.GetMethod("ResumeProfiles").Invoke(value,new object[]{false});
                if(active.Count!=2)throw new InvalidDataException("Expected exactly two non-excluded controls.");
                var edits=Activator.CreateInstance(active.GetType());
                var planner=assembly.GetType("CinnaFanCon.CoolingPlanner",true).GetMethod("SetPreset");
                foreach(var fan in active)
                    planner.Invoke(null,new object[]{fan,fan.GetType().GetField("Role").GetValue(fan),"静音"});
                type.GetMethod("Commit").Invoke(value,new object[]{edits,active,"静音",args[3]});
                var check=read.Invoke(null,new object[]{args[3]});
                if(((IList)type.GetField("LastActive").GetValue(check)).Count!=2 ||
                   (string)type.GetField("LastMode").GetValue(check)!="静音" ||
                   String.IsNullOrEmpty((string)type.GetField("PlanToken").GetValue(check)))
                    throw new InvalidDataException("The new selection was not retained.");
                return 0;
            }
            else using(var input=File.OpenRead(args[2]))value=serializer.ReadObject(input);
            using(var output=File.Create(args[3]))serializer.WriteObject(output,value);
            return 0;
        }
        catch(Exception e){Console.Error.WriteLine(e.GetType().Name+": "+e.Message);return 1;}
    }
}
