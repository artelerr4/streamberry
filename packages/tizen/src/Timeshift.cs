using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;

/// Records a live channel on the TV and serves a seekable HLS EVENT playlist on the loopback.
static class Timeshift
{
    const int ReadySegments = 2;
    const int ReadyMs = 12000;
    const int PollMs = 1000;
    const long MaxBytes = 1024L * 1024 * 1024;
    const long MinFree = 512L * 1024 * 1024;
    const int TargetMs = 45 * 60_000;

    static readonly object held = new object();
    static TcpListener listener;
    static string origin;
    static string playUrl;
    static string folder;
    static volatile bool running;
    static readonly List<Segment> segments = new List<Segment>();
    static readonly HashSet<int> seen = new HashSet<int>();
    static string token = "";
    static int session;
    static readonly object starting = new object();
    static int wanted;
    static bool handedOff;
    static int sequenceHint;
    static readonly List<string> lastUris = new List<string>();

    public static void Want(int load) { wanted = load; }
    static string mapFile;
    static int targetDuration = 6;
    static int nextSeq;

    public static bool Holds(string url)
    {
        lock (held) return running && origin == url && playUrl != null;
    }

    public static string Start(string url, Dictionary<string, string> headers, int load)
    {
        lock (starting)
        {
            if (load != wanted) return null;
            if (Holds(url)) return playUrl;
            StopCore();
            try
            {
                if (!Begin(url, headers)) return null;
            }
            catch (Exception error)
            {
                Log.Write("timeshift: " + error.Message);
                StopCore();
                return null;
            }
        }
        if (!WaitReady())
        {
            Log.Write("timeshift: did not fill; playing the live link");
            if (load == wanted) Stop();
            return null;
        }
        if (load != wanted) return null;
        handedOff = true;
        Log.Write("timeshift: " + playUrl);
        return playUrl;
    }

    static bool Begin(string url, Dictionary<string, string> headers)
    {
        folder = Path.Combine(Application.Current.DirectoryInfo.Cache, "live-timeshift", DateTime.UtcNow.Ticks.ToString());
        Directory.CreateDirectory(folder);
        origin = url;
        running = true;
        handedOff = false;
        sequenceHint = 0;
        lastUris.Clear();
        int mine = ++session;
        token = Guid.NewGuid().ToString("N");
        listener = new TcpListener(IPAddress.Loopback, 0);
        listener.Start();
        playUrl = "http://127.0.0.1:" + ((IPEndPoint)listener.LocalEndpoint).Port + "/" + token + "/live.m3u8";
        Task.Run(() => Serve(mine, token));
        Task.Run(() => Record(url, headers ?? new Dictionary<string, string>(), mine));
        return true;
    }

    public static void Stop()
    {
        lock (starting) StopCore();
    }

    static void StopCore()
    {
        running = false;
        session++;
        lock (held)
        {
            origin = null;
            playUrl = null;
            segments.Clear();
            seen.Clear();
            mapFile = null;
            nextSeq = 0;
            Monitor.PulseAll(held);
        }
        try { listener?.Stop(); } catch { }
        listener = null;
        try
        {
            string root = Path.Combine(Application.Current.DirectoryInfo.Cache, "live-timeshift");
            if (Directory.Exists(root)) Directory.Delete(root, true);
        }
        catch (Exception error) { Log.Write("timeshift: clean: " + error.Message); }
        folder = null;
    }

    static bool WaitReady()
    {
        DateTime until = DateTime.UtcNow.AddMilliseconds(ReadyMs);
        lock (held)
        {
            while (running && segments.Count < ReadySegments && DateTime.UtcNow < until)
                Monitor.Wait(held, 200);
            return segments.Count >= ReadySegments;
        }
    }

    static bool Alive(int mine) => running && session == mine;

    static void Fail(int mine)
    {
        if (!Alive(mine)) return;
        running = false;
        lock (held)
        {
            origin = null;
            if (!handedOff) playUrl = null;
            Monitor.PulseAll(held);
        }
    }

    static void Record(string url, Dictionary<string, string> headers, int mine)
    {
        try
        {
            HttpWebResponse response = Open(url, headers);
            if (response == null) { Fail(mine); return; }
            Stream stream = response.GetResponseStream();
            byte[] peek = ReadAtMost(stream, 2048);
            string text = Encoding.UTF8.GetString(peek);
            string type = response.ContentType ?? "";
            string final = response.ResponseUri.ToString();
            if (text.TrimStart().StartsWith("#EXTM3U") || type.IndexOf("mpegurl", StringComparison.OrdinalIgnoreCase) >= 0 || url.IndexOf(".m3u8", StringComparison.OrdinalIgnoreCase) >= 0)
            {
                byte[] rest = ReadAll(stream, peek);
                response.Close();
                RecordHls(Encoding.UTF8.GetString(rest), final, headers, mine);
            }
            else RecordTs(url, headers, stream, response, peek, mine);
        }
        catch (Exception error)
        {
            if (!Alive(mine)) return;
            Log.Write("timeshift: " + error.Message);
            Fail(mine);
        }
    }

    static void RecordHls(string first, string mediaUrl, Dictionary<string, string> headers, int mine)
    {
        string text = first;
        if (first.Contains("#EXT-X-STREAM-INF:"))
        {
            if (first.Contains("TYPE=AUDIO")) { Fail(mine); return; }
            string variant = BestVariant(first, mediaUrl);
            if (variant == null) { Fail(mine); return; }
            HttpWebResponse response = Open(variant, headers);
            if (response == null) { Fail(mine); return; }
            text = new StreamReader(response.GetResponseStream()).ReadToEnd();
            mediaUrl = response.ResponseUri.ToString();
            response.Close();
        }
        if (text.Contains("#EXT-X-KEY:") && !text.Contains("METHOD=NONE"))
        {
            Fail(mine);
            return;
        }
        while (Alive(mine))
        {
            Ingest(text, mediaUrl, headers, mine);
            Thread.Sleep(PollMs);
            if (!Alive(mine)) return;
            HttpWebResponse response = Open(mediaUrl, headers);
            if (response == null) continue;
            text = new StreamReader(response.GetResponseStream()).ReadToEnd();
            mediaUrl = response.ResponseUri.ToString();
            response.Close();
            if (text.Contains("#EXT-X-KEY:") && !text.Contains("METHOD=NONE"))
            {
                Fail(mine);
                return;
            }
        }
    }

    static void Ingest(string text, string baseUrl, Dictionary<string, string> headers, int mine)
    {
        Parsed parsed = ParseMedia(text, baseUrl);
        targetDuration = parsed.Target;
        if (parsed.Map != null && mapFile == null)
        {
            byte[] bytes = Download(parsed.Map, headers);
            if (bytes != null)
            {
                mapFile = Path.Combine(folder, "map.mp4");
                File.WriteAllBytes(mapFile, bytes);
            }
        }
        int sequence = SequenceOf(parsed);
        for (int i = 0; i < parsed.Segments.Count; i++)
        {
            if (!Alive(mine)) return;
            MediaSeg segment = parsed.Segments[i];
            int id = sequence + i;
            lock (held) { if (seen.Contains(id)) continue; }
            byte[] bytes = Download(segment.Uri, headers);
            if (bytes == null) continue;
            lock (held) seen.Add(id);
            AddSegment(bytes, segment.DurationMs, segment.Discontinuity);
        }
    }

    static void RecordTs(string url, Dictionary<string, string> headers, Stream stream, HttpWebResponse response, byte[] first, int mine)
    {
        bool reconnect = false;
        while (Alive(mine))
        {
            if (stream == null)
            {
                Thread.Sleep(PollMs);
                response = Open(url, headers);
                if (response == null) continue;
                stream = response.GetResponseStream();
                first = new byte[0];
            }
            var segmenter = new TsSegmenter();
            bool gap = reconnect;
            foreach (var cut in segmenter.Push(first))
            {
                AddSegment(cut.Bytes, cut.DurationMs, gap);
                gap = false;
            }
            byte[] buf = new byte[64 * 1024];
            try
            {
                while (Alive(mine))
                {
                    int n = stream.Read(buf, 0, buf.Length);
                    if (n <= 0) break;
                    byte[] chunk = new byte[n];
                    Buffer.BlockCopy(buf, 0, chunk, 0, n);
                    foreach (var cut in segmenter.Push(chunk))
                    {
                        AddSegment(cut.Bytes, cut.DurationMs, gap);
                        gap = false;
                    }
                }
            }
            finally
            {
                response.Close();
                var last = segmenter.Flush();
                if (last != null) AddSegment(last.Bytes, last.DurationMs, gap);
            }
            reconnect = true;
            if (!Alive(mine)) return;
            Thread.Sleep(PollMs);
            response = Open(url, headers);
            stream = response == null ? null : response.GetResponseStream();
            first = new byte[0];
            if (stream == null) continue;
        }
    }

    static void AddSegment(byte[] bytes, int durationMs, bool discontinuity)
    {
        if (folder == null) return;
        int seq;
        lock (held) seq = nextSeq++;
        string path = Path.Combine(folder, "seg-" + seq + ".ts");
        File.WriteAllBytes(path, bytes);
        lock (held)
        {
            segments.Add(new Segment { Seq = seq, DurationMs = Math.Max(500, durationMs), Path = path, Discontinuity = discontinuity });
            Evict();
            Monitor.PulseAll(held);
        }
    }

    static void Evict()
    {
        int maxMs = WindowMs();
        while (segments.Count > 2 && (Duration() > maxMs || Bytes() > MaxBytes))
        {
            try { File.Delete(segments[0].Path); } catch { }
            segments.RemoveAt(0);
        }
    }

    static int Duration()
    {
        int sum = 0;
        foreach (var s in segments) sum += s.DurationMs;
        return sum;
    }

    static long Bytes()
    {
        long sum = 0;
        foreach (var s in segments) try { sum += new FileInfo(s.Path).Length; } catch { }
        return sum;
    }

    static int WindowMs()
    {
        try
        {
            long free = new DriveInfo(Path.GetPathRoot(folder) ?? "/").AvailableFreeSpace;
            long spare = Math.Max(0, free - MinFree);
            if (spare < 64L * 1024 * 1024) return 10 * 60_000;
            if (spare < 256L * 1024 * 1024) return 20 * 60_000;
            if (spare < 512L * 1024 * 1024) return 30 * 60_000;
        }
        catch { }
        return TargetMs;
    }

    static string Playlist()
    {
        lock (held)
        {
            int target = targetDuration;
            foreach (var s in segments) target = Math.Max(target, (s.DurationMs + 999) / 1000);
            var lines = new List<string>
            {
                "#EXTM3U",
                "#EXT-X-VERSION:6",
                "#EXT-X-TARGETDURATION:" + target,
                "#EXT-X-MEDIA-SEQUENCE:" + (segments.Count > 0 ? segments[0].Seq : 0),
                "#EXT-X-PLAYLIST-TYPE:EVENT",
                "#EXT-X-INDEPENDENT-SEGMENTS",
            };
            if (mapFile != null) lines.Add("#EXT-X-MAP:URI=\"map.mp4\"");
            foreach (var segment in segments)
            {
                if (segment.Discontinuity) lines.Add("#EXT-X-DISCONTINUITY");
                lines.Add("#EXTINF:" + (segment.DurationMs / 1000.0).ToString("0.000", CultureInfo.InvariantCulture) + ",");
                lines.Add(Path.GetFileName(segment.Path));
            }
            return string.Join("\n", lines) + "\n";
        }
    }

    static void Serve(int mine, string key)
    {
        while (Alive(mine))
        {
            TcpClient client;
            try { client = listener.AcceptTcpClient(); }
            catch { return; }
            Task.Run(() =>
            {
                using (client)
                using (var stream = client.GetStream())
                using (var reader = new StreamReader(stream, Encoding.ASCII))
                {
                    string[] asked = (reader.ReadLine() ?? "").Split(' ');
                    while (!string.IsNullOrEmpty(reader.ReadLine())) { }
                    string path = asked.Length > 1 ? asked[1] : "";
                    if (!path.StartsWith("/" + key + "/")) { Write(stream, 404, "text/plain", new byte[0]); return; }
                    if (path.EndsWith(".m3u8")) Write(stream, 200, "application/vnd.apple.mpegurl", Encoding.UTF8.GetBytes(Playlist()));
                    else if (path.EndsWith("map.mp4")) WriteFile(stream, mapFile, "video/mp4");
                    else if (Path.GetFileName(path).StartsWith("seg-")) WriteFile(stream, Path.Combine(folder ?? "", Path.GetFileName(path)), "video/mp2t");
                    else Write(stream, 404, "text/plain", new byte[0]);
                }
            });
        }
    }

    static void WriteFile(Stream stream, string path, string type)
    {
        if (path == null || !File.Exists(path)) { Write(stream, 404, "text/plain", new byte[0]); return; }
        Write(stream, 200, type, File.ReadAllBytes(path));
    }

    static void Write(Stream stream, int code, string type, byte[] body)
    {
        string head = "HTTP/1.1 " + code + (code == 200 ? " OK" : " Not Found") + "\r\nContent-Type: " + type + "\r\nContent-Length: " + body.Length + "\r\nConnection: close\r\n\r\n";
        byte[] bytes = Encoding.ASCII.GetBytes(head);
        stream.Write(bytes, 0, bytes.Length);
        if (body.Length > 0) stream.Write(body, 0, body.Length);
    }

    static byte[] Download(string url, Dictionary<string, string> headers)
    {
        HttpWebResponse response = Open(url, headers);
        if (response == null) return null;
        try { return ReadAll(response.GetResponseStream(), new byte[0]); }
        finally { response.Close(); }
    }

    static HttpWebResponse Open(string url, Dictionary<string, string> headers)
    {
        try
        {
            var request = (HttpWebRequest)WebRequest.Create(url);
            request.AllowAutoRedirect = true;
            request.Timeout = 15000;
            request.ReadWriteTimeout = 15000;
            foreach (var pair in headers)
            {
                if (pair.Key.Equals("User-Agent", StringComparison.OrdinalIgnoreCase)) request.UserAgent = pair.Value;
                else request.Headers[pair.Key] = pair.Value;
            }
            return (HttpWebResponse)request.GetResponse();
        }
        catch { return null; }
    }

    static byte[] ReadAtMost(Stream stream, int n)
    {
        byte[] buf = new byte[n];
        int read = 0;
        while (read < n)
        {
            int got = stream.Read(buf, read, n - read);
            if (got <= 0) break;
            read += got;
        }
        if (read == n) return buf;
        byte[] cut = new byte[read];
        Buffer.BlockCopy(buf, 0, cut, 0, read);
        return cut;
    }

    static byte[] ReadAll(Stream stream, byte[] first)
    {
        var memory = new MemoryStream();
        memory.Write(first, 0, first.Length);
        stream.CopyTo(memory);
        return memory.ToArray();
    }

    static string BestVariant(string master, string baseUrl)
    {
        string[] lines = master.Replace("\r", "").Split('\n');
        int best = -1;
        string uri = null;
        for (int i = 0; i < lines.Length; i++)
        {
            if (!lines[i].StartsWith("#EXT-X-STREAM-INF:")) continue;
            Match height = Regex.Match(lines[i], "RESOLUTION=\\d+x(\\d+)");
            Match bandwidth = Regex.Match(lines[i], "BANDWIDTH=(\\d+)");
            int score = (height.Success ? int.Parse(height.Groups[1].Value) : 0) * 1000000
                + (bandwidth.Success ? int.Parse(bandwidth.Groups[1].Value) : 0);
            string next = i + 1 < lines.Length ? lines[i + 1].Trim() : "";
            if (next.Length == 0 || next.StartsWith("#")) continue;
            if (score > best) { best = score; uri = new Uri(new Uri(baseUrl), next).ToString(); }
        }
        return uri;
    }

    static int SequenceOf(Parsed parsed)
    {
        if (parsed.HasSequence) sequenceHint = parsed.Sequence;
        else if (lastUris.Count > 0 && parsed.Segments.Count > 0)
        {
            string first = parsed.Segments[0].Uri.Split('?')[0];
            int at = lastUris.IndexOf(first);
            if (at > 0) sequenceHint += at;
            else if (at < 0) sequenceHint += lastUris.Count;
        }
        lastUris.Clear();
        foreach (MediaSeg segment in parsed.Segments) lastUris.Add(segment.Uri.Split('?')[0]);
        return parsed.HasSequence ? parsed.Sequence : sequenceHint;
    }

    static Parsed ParseMedia(string text, string baseUrl)
    {
        var parsed = new Parsed { Target = 6, Sequence = 0, Segments = new List<MediaSeg>() };
        int duration = 0;
        bool discontinuity = false;
        foreach (string raw in text.Replace("\r", "").Split('\n'))
        {
            string line = raw.Trim();
            if (line.StartsWith("#EXT-X-TARGETDURATION:"))
                int.TryParse(line.Substring(22), out parsed.Target);
            else if (line.StartsWith("#EXT-X-MEDIA-SEQUENCE:"))
            {
                int.TryParse(line.Substring(22), out parsed.Sequence);
                parsed.HasSequence = true;
            }
            else if (line.StartsWith("#EXT-X-MAP:"))
            {
                Match uri = Regex.Match(line, "URI=\"([^\"]+)\"");
                if (uri.Success) parsed.Map = new Uri(new Uri(baseUrl), uri.Groups[1].Value).ToString();
            }
            else if (line == "#EXT-X-DISCONTINUITY") discontinuity = true;
            else if (line.StartsWith("#EXTINF:"))
            {
                double seconds;
                double.TryParse(line.Substring(8).Split(',')[0], NumberStyles.Float, CultureInfo.InvariantCulture, out seconds);
                duration = (int)Math.Round(seconds * 1000);
            }
            else if (line.Length > 0 && !line.StartsWith("#"))
            {
                parsed.Segments.Add(new MediaSeg
                {
                    DurationMs = duration,
                    Uri = new Uri(new Uri(baseUrl), line).ToString(),
                    Discontinuity = discontinuity,
                });
                duration = 0;
                discontinuity = false;
            }
        }
        return parsed;
    }

    class Segment { public int Seq; public int DurationMs; public string Path; public bool Discontinuity; }
    class MediaSeg { public int DurationMs; public string Uri; public bool Discontinuity; }
    class Parsed { public int Target; public int Sequence; public bool HasSequence; public string Map; public List<MediaSeg> Segments; }

    class Cut { public byte[] Bytes; public int DurationMs; }

    class TsSegmenter
    {
        byte[] pending = new byte[0];
        readonly MemoryStream current = new MemoryStream();
        DateTime started = DateTime.MinValue;
        bool synced;

        public List<Cut> Push(byte[] chunk)
        {
            pending = Concat(pending, chunk);
            var cuts = new List<Cut>();
            if (!synced)
            {
                int sync = Sync();
                if (sync < 0) return cuts;
                pending = Slice(pending, sync, pending.Length - sync);
                synced = true;
            }
            int offset = 0;
            while (offset + 188 <= pending.Length)
            {
                if (pending[offset] != 0x47) { synced = false; pending = Slice(pending, offset, pending.Length - offset); return cuts; }
                byte[] packet = Slice(pending, offset, 188);
                offset += 188;
                int elapsed = started == DateTime.MinValue ? 0 : (int)(DateTime.UtcNow - started).TotalMilliseconds;
                if (current.Length > 0 && RandomAccess(packet) && (elapsed >= 2000 || current.Length >= 512 * 1024))
                    cuts.Add(Take(Math.Max(2000, elapsed)));
                if (started == DateTime.MinValue) started = DateTime.UtcNow;
                current.Write(packet, 0, packet.Length);
                if (started != DateTime.MinValue && (DateTime.UtcNow - started).TotalMilliseconds >= 6000)
                    cuts.Add(Take((int)(DateTime.UtcNow - started).TotalMilliseconds));
            }
            pending = Slice(pending, offset, pending.Length - offset);
            return cuts;
        }

        public Cut Flush() => current.Length == 0 ? null : Take(2000);

        Cut Take(int durationMs)
        {
            var cut = new Cut { Bytes = current.ToArray(), DurationMs = durationMs };
            current.SetLength(0);
            started = DateTime.UtcNow;
            return cut;
        }

        int Sync()
        {
            int limit = Math.Min(pending.Length, 188 * 3);
            for (int i = 0; i < limit; i++)
            {
                if (pending[i] != 0x47) continue;
                if (i + 188 < pending.Length && pending[i + 188] != 0x47) continue;
                return i;
            }
            return -1;
        }

        static bool RandomAccess(byte[] packet)
        {
            int adaptation = (packet[3] >> 4) & 0x3;
            if (adaptation < 2 || packet[4] < 1) return false;
            return (packet[5] & 0x40) != 0;
        }

        static byte[] Concat(byte[] a, byte[] b)
        {
            byte[] c = new byte[a.Length + b.Length];
            Buffer.BlockCopy(a, 0, c, 0, a.Length);
            Buffer.BlockCopy(b, 0, c, a.Length, b.Length);
            return c;
        }

        static byte[] Slice(byte[] a, int start, int length)
        {
            byte[] c = new byte[length];
            Buffer.BlockCopy(a, start, c, 0, length);
            return c;
        }
    }
}
