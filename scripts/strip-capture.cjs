// The screen-strip capturer the notch recons share (notch-show-recon.cjs, jobs-notch-show-recon.cjs):
// a PowerShell child that copies a strip of the composed screen as fast as it can and says where the
// notch's black, its teal and its light text are in each frame that changed. It reads only.
//
// "INIT x y w h" (physical pixels) once, then "GO <ms> <png prefix or ->": captures the strip as
// fast as it can for that long, then prints one line per CHANGED frame:
//   F <ms> <black left> <black right> <teal left> <teal right> <light left> <light right> <gap>
// (-1 where there is none), and "DONE <frames>". <gap>: how many rows of the grey behind it show
// between the top edge and the notch, just left of the middle; -1 when no notch is there.
const CAPTURER = String.raw`
Add-Type -ReferencedAssemblies System.Drawing @"
using System; using System.Collections.Generic; using System.Diagnostics; using System.Drawing; using System.Drawing.Imaging; using System.Runtime.InteropServices;
public class Cap {
  [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
  [StructLayout(LayoutKind.Sequential)] public struct P { public int X; public int Y; }
  [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(P p);
  [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr h, uint flags);
  public static string Hit(int x, int y) { P p; p.X = x; p.Y = y; return "HIT " + GetAncestor(WindowFromPoint(p), 2).ToInt64(); }
  static int X, Y, W, H;
  public static void Init(int x, int y, int w, int h) { SetProcessDPIAware(); X = x; Y = y; W = w; H = h; }
  public static void Go(int ms, string png) {
    var frames = new List<Bitmap>(); var times = new List<long>(); var sw = Stopwatch.StartNew();
    Console.WriteLine("GOING"); Console.Out.Flush();
    while (sw.ElapsedMilliseconds < ms) {
      var b = new Bitmap(W, H, PixelFormat.Format32bppRgb); long t = sw.ElapsedMilliseconds;
      using (var g = Graphics.FromImage(b)) g.CopyFromScreen(X, Y, 0, 0, new Size(W, H), CopyPixelOperation.SourceCopy);
      frames.Add(b); times.Add(t); System.Threading.Thread.Sleep(4);
    }
    string last = "";
    for (int i = 0; i < frames.Count; i++) {
      var d = frames[i].LockBits(new Rectangle(0, 0, W, H), ImageLockMode.ReadOnly, PixelFormat.Format32bppRgb);
      var p = new byte[d.Stride * H]; Marshal.Copy(d.Scan0, p, 0, p.Length); frames[i].UnlockBits(d);
      int bl = -1, br = -1, tl = -1, tr = -1, ll = -1, lr = -1;
      for (int x = 0; x < W; x++) {
        int black = 0, teal = 0, light = 0;
        for (int y = 2; y < H; y += 1) { int o = y * d.Stride + x * 4; int B = p[o], G = p[o + 1], R = p[o + 2];
          if (R < 30 && G < 30 && B < 30) black++;
          else if (G > 120 && G > R + 50) teal++;
          else if (Math.Abs(R - 128) > 25 && R > 90 && Math.Abs(R - G) < 30) light++; }
        if (black > H / 3) { if (bl < 0) bl = x; br = x; }
        if (teal > 0) { if (tl < 0) tl = x; tr = x; }
        if (light > 0) { if (ll < 0) ll = x; lr = x; }
      }
      int gap = 0; while (gap < H - 4) { int o = (gap + 2) * d.Stride + (W / 2 - 60) * 4; if (Math.Abs(p[o + 2] - 128) > 4) break; gap++; }
      if (gap >= H - 4) gap = -1;
      string line = bl + " " + br + " " + tl + " " + tr + " " + ll + " " + lr + " " + gap;
      if (line != last) { Console.WriteLine("F " + times[i] + " " + line); last = line;
        if (png != "-") frames[i].Save(png + "-" + times[i].ToString("0000") + ".png", ImageFormat.Png); }
    }
    foreach (var b in frames) b.Dispose();
    Console.WriteLine("DONE " + frames.Count); Console.Out.Flush();
  }
}
"@
while ($null -ne ($line = [Console]::In.ReadLine())) {
  $p = $line.Split(" ")
  if ($p[0] -eq "INIT") { [Cap]::Init([int]$p[1], [int]$p[2], [int]$p[3], [int]$p[4]); Write-Output "READY" }
  elseif ($p[0] -eq "HIT") { Write-Output ([Cap]::Hit([int]$p[1], [int]$p[2])) }
  elseif ($p[0] -eq "GO") { [Cap]::Go([int]$p[1], $line.Substring($p[0].Length + $p[1].Length + 2)) }
  elseif ($p[0] -eq "QUIT") { break }
}
`;

module.exports = { CAPTURER };
