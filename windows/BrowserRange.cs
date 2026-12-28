// Windows-only read-only fallback for a browser that doesn't expose a range
// on the focused control. The parent sends the drag's two physical points,
// max length and allowed process names. Never fetch page contents or clipboard.
using System;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;
using System.Windows;
using System.Windows.Automation;
using System.Windows.Automation.Text;

internal static class BrowserRange {
    [StructLayout(LayoutKind.Sequential)]
    struct Pixel {
        public int X,Y;
        public Pixel(int x,int y){ X=x; Y=y; }
        public Point Point { get { return new Point(X,Y); } }
    }
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(Pixel point);
    [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr hwnd,uint flags);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hwnd,out int processId);
    [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr context);
    [DllImport("user32.dll")] static extern bool SetProcessDPIAware();

    static bool ContainsDrag(TextPatternRange range,Point start,Point end){
        Rect[] boxes;
        try { boxes=range.GetBoundingRectangles(); }
        catch(InvalidOperationException){ return true; }
        catch(NotSupportedException){ return true; }
        if(boxes==null||boxes.Length==0)return true;
        foreach(Rect rect in boxes){
            var box=rect;
            if(box.IsEmpty)continue;
            box.Inflate(24,24);
            if(box.Contains(start)||box.Contains(end))return true;
        }
        return false;
    }

    static string AtPoint(Point start,Point end,int pid,int limit){
        var element=AutomationElement.FromPoint(start);
        for(int level=0;level<16&&element!=null;level++){
            var current=element.Current;
            if(current.IsPassword)throw new InvalidOperationException();
            if(current.ProcessId!=pid||current.ControlType==ControlType.Window)return null;
            object pattern;
            if(element.TryGetCurrentPattern(TextPattern.Pattern,out pattern)){
                foreach(var range in ((TextPattern)pattern).GetSelection()){
                    if(range.CompareEndpoints(TextPatternRangeEndpoint.Start,range,TextPatternRangeEndpoint.End)==0)continue;
                    string text=range.GetText(limit+1);
                    if(String.IsNullOrWhiteSpace(text)||text.Length>limit)continue;
                    if(ContainsDrag(range,start,end))return text.Replace("\uFFFC","").Trim();
                }
            }
            if(current.ControlType==ControlType.Document)break;
            element=TreeWalker.RawViewWalker.GetParent(element);
        }
        return null;
    }

    [MTAThread]
    public static void Main(string[] args){
        try {
            if(args.Length!=6)return;
            try { SetProcessDpiAwarenessContext(new IntPtr(-4)); }
            catch(EntryPointNotFoundException){ SetProcessDPIAware(); }
            var from=new Pixel(Int32.Parse(args[0]),Int32.Parse(args[1]));
            var to=new Pixel(Int32.Parse(args[2]),Int32.Parse(args[3]));
            int limit=Int32.Parse(args[4]),pid;
            IntPtr window=GetForegroundWindow();
            if(limit<1||limit>24000||window==IntPtr.Zero||
               GetAncestor(WindowFromPoint(from),2)!=window||GetAncestor(WindowFromPoint(to),2)!=window)return;
            GetWindowThreadProcessId(window,out pid);
            string program;
            using(var process=Process.GetProcessById(pid))program=process.ProcessName+".exe";
            if(!Array.Exists(args[5].Split('|'),v=>String.Equals(v,program,StringComparison.OrdinalIgnoreCase)))return;
            // On a busy web page the floating translate icon may be over the
            // release point. Prefer the element at the start of the gesture.
            string text=AtPoint(from.Point,to.Point,pid,limit);
            if(String.IsNullOrWhiteSpace(text)&&GetForegroundWindow()==window)
                text=AtPoint(to.Point,from.Point,pid,limit);
            if(GetForegroundWindow()!=window||GetAncestor(WindowFromPoint(to),2)!=window)return;
            Console.OutputEncoding=new UTF8Encoding(false);
            Console.Write(program+"\n"+text);
        } catch(Exception){ /* Window closed or accessibility provider vanished. */ }
    }
}
