// ตัวเปิดโปรแกรม: เปิดหน้าจอเป็นหน้าต่างโปรแกรม ไม่มี command prompt
using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Net;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Win32;

static class Launcher {
  const string Url = "http://localhost:3511/";

  static bool Ready() {
    try {
      var q = (HttpWebRequest)WebRequest.Create(Url);
      q.Proxy = null; q.Timeout = 2000;
      using (var r = (HttpWebResponse)q.GetResponse()) return r.StatusCode == HttpStatusCode.OK;
    } catch (WebException) { return false; }
  }

  static string Browser(string exe) {
    var p = Registry.GetValue(@"HKEY_LOCAL_MACHINE\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\" + exe, "", null) as string;
    return p != null && File.Exists(p.Trim('"')) ? p.Trim('"') : null;
  }

  static void Open() {
    var b = Browser("msedge.exe") ?? Browser("chrome.exe");
    if (b != null) Process.Start(b, "--app=" + Url);
    else Process.Start(Url);
  }

  [STAThread]
  static void Main() {
    if (Ready()) { Open(); return; }
    Application.EnableVisualStyles();
    var f = new Form {
      Text = "Happy-Newyear", ClientSize = new Size(360, 110), FormBorderStyle = FormBorderStyle.FixedDialog, MaximizeBox = false, MinimizeBox = false,
      StartPosition = FormStartPosition.CenterScreen, BackColor = Color.FromArgb(255, 240, 245), Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath)
    };
    f.Controls.Add(new Label { Text = "กำลังเปิดโปรแกรม กรุณารอสักครู่…", Dock = DockStyle.Fill, TextAlign = ContentAlignment.MiddleCenter, Font = new Font("Tahoma", 11) });
    bool ok = false, waited = false;
    f.Shown += delegate {
      new Thread(delegate() {
        // ถ้าโปรแกรมเบื้องหลังหยุดอยู่ Windows จะเปิดให้เองภายใน 1 นาที
        var end = DateTime.Now.AddSeconds(80);
        while (!ok && DateTime.Now < end) { ok = Ready(); if (!ok) Thread.Sleep(1000); }
        waited = true;
        try { f.BeginInvoke((Action)f.Close); } catch (InvalidOperationException) { /* ผู้ใช้ปิดหน้าต่างไปแล้ว */ }
      }) { IsBackground = true }.Start();
    };
    Application.Run(f);
    if (ok) Open();
    else if (waited) MessageBox.Show("เปิดโปรแกรมไม่ได้ กรุณาเปิดเครื่องใหม่ หรือติดตั้งโปรแกรมอีกครั้ง\nรายละเอียดอยู่ที่ C:\\ProgramData\\Happy-Newyear\\service.log", "Happy-Newyear", MessageBoxButtons.OK, MessageBoxIcon.Warning);
  }
}
