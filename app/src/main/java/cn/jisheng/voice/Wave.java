package cn.jisheng.voice;

import java.io.File;
import java.io.IOException;
import java.io.RandomAccessFile;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.file.Files;
import java.nio.file.StandardCopyOption;
import java.util.ArrayList;
import java.util.List;

/** Streaming little-endian PCM16 WAV reader and writer. All offsets are in frames or bytes. */
public final class Wave {
    private static final int BUFFER = 32768;
    private static final long MAX_DATA = 0xffff_ffffL - 36;
    private static final long MAX_REFERENCE_SAMPLES = 8_000_000;  // 32 MB of floats

    private Wave() {}

    private static int u16(RandomAccessFile in) throws IOException {
        return Short.reverseBytes(in.readShort()) & 0xffff;
    }

    private static long u32(RandomAccessFile in) throws IOException {
        return Integer.reverseBytes(in.readInt()) & 0xffff_ffffL;
    }

    private static void checkRate(long rate) throws IOException {
        if (rate < 1000 || rate > 384000) throw new IOException("无效的音频采样率");
    }

    private static final class Header {
        final int channels, rate, stride;
        final long start, frames;

        Header(RandomAccessFile in) throws IOException {
            if (in.length() < 44 || in.readInt() != 0x52494646) throw new IOException("请选择 WAV 文件");
            long end = u32(in) + 8;
            if (in.readInt() != 0x57415645 || end > in.length()) throw new IOException("WAV 文件不完整");
            int ch = 0, hz = 0;
            long offset = 0, size = 0;
            int chunks = 0;
            while (in.getFilePointer() + 8 <= end && (ch == 0 || offset == 0)) {
                if (++chunks > 4096) throw new IOException("WAV 数据块过多");
                int tag = in.readInt();
                long n = u32(in), pos = in.getFilePointer();
                if (pos + n > end) throw new IOException("WAV 数据块不完整");
                if (tag == 0x666d7420) { // fmt
                    if (n < 16) throw new IOException("WAV 格式块损坏");
                    int format = u16(in);
                    ch = u16(in);
                    hz = (int) u32(in);
                    checkRate(hz);
                    long bytesPerSecond = u32(in);
                    int alignment = u16(in), bits = u16(in);
                    // WAVE_FORMAT_EXTENSIBLE, PCM subformat.
                    if (format == 0xfffe && n >= 40) {
                        in.seek(pos + 24);
                        if (u32(in) == 1 && in.readInt() == 0x00001000
                                && in.readLong() == 0x800000aa00389b71L) format = 1;
                    }
                    if (format != 1 || bits != 16 || (ch != 1 && ch != 2))
                        throw new IOException("请使用 16 位 PCM 单声道或双声道 WAV");
                    if (alignment != ch * 2 || bytesPerSecond != hz * alignment)
                        throw new IOException("WAV 采样格式损坏");
                } else if (tag == 0x64617461) { // data
                    offset = pos;
                    size = n;
                }
                in.seek(pos + n + (n & 1));
            }
            if (ch == 0 || size == 0 || size % (2 * ch) != 0) throw new IOException("WAV 音频为空或损坏");
            channels = ch;
            rate = hz;
            stride = ch * 2;
            start = offset;
            frames = size / stride;
            in.seek(start);
        }

        long millis() { return (frames * 1000 + rate - 1) / rate; }

        long frameAt(long ms) { return ms >= millis() ? frames : ms * rate / 1000; }
    }

    public static long duration(File wav) throws IOException {
        try (RandomAccessFile in = new RandomAccessFile(wav, "r")) {
            return new Header(in).millis();
        }
    }

    private interface Writer { void run(RandomAccessFile dest) throws IOException; }

    static void writeHeader(RandomAccessFile out,int channels,int rate) throws IOException {
        checkRate(rate);
        long bytes = out.length() - 44;
        if (bytes <= 0 || bytes > MAX_DATA) throw new IOException("WAV 输出长度无效");
        ByteBuffer hdr = ByteBuffer.allocate(44).order(ByteOrder.LITTLE_ENDIAN);
        hdr.putInt(0x46464952).putInt((int) (36 + bytes)).putInt(0x45564157); // RIFF ... WAVE
        hdr.putInt(0x20746d66).putInt(16).putShort((short) 1).putShort((short) channels);
        hdr.putInt(rate).putInt(rate * channels * 2).putShort((short) (channels * 2)).putShort((short) 16);
        hdr.putInt(0x61746164).putInt((int) bytes);
        out.seek(0);
        out.write(hdr.array());
    }

    // Only publish complete WAVs. Cancellation and errors leave an existing result intact.
    private static void save(File output, int channels, int rate, Writer writer) throws IOException {
        checkRate(rate);
        File tmp = File.createTempFile("wav-", ".part", output.getAbsoluteFile().getParentFile());
        try {
            try (RandomAccessFile out = new RandomAccessFile(tmp, "rw")) {
                out.seek(44);
                writer.run(out);
                writeHeader(out,channels,rate);
            }
            Files.move(tmp.toPath(), output.toPath(), StandardCopyOption.REPLACE_EXISTING);
        } finally {
            tmp.delete();
        }
    }

    private static void copy(RandomAccessFile in, RandomAccessFile out, byte[] buf, long bytes)
            throws IOException {
        if (bytes > MAX_DATA - (out.getFilePointer() - 44)) throw new IOException("合并音频过长");
        while (bytes > 0) {
            if (Thread.currentThread().isInterrupted()) throw new IOException("音频处理已取消");
            int n = (int) Math.min(bytes, buf.length);
            if (in != null) in.readFully(buf, 0, n);
            out.write(buf, 0, n);
            bytes -= n;
        }
    }

    private static long pauseFrames(int pauseMs, int rate) {
        return (pauseMs * (long) rate + 500) / 1000;
    }

    /** Return the length of each segment in frames, excluding inserted silence. */
    public static List<Long> join(List<File> parts, File output, int pauseMs) throws IOException {
        if (parts.isEmpty() || pauseMs < 0 || pauseMs > 60000) throw new IOException("片段或停顿设置无效");
        List<Long> lengths = new ArrayList<>(parts.size());
        Header first;
        try (RandomAccessFile in = new RandomAccessFile(parts.get(0), "r")) { first = new Header(in); }
        save(output, first.channels, first.rate, out -> {
            long pause = pauseFrames(pauseMs, first.rate) * first.stride;
            byte[] buf = new byte[BUFFER], silence = new byte[BUFFER];
            for (File part : parts) {
                try (RandomAccessFile in = new RandomAccessFile(part, "r")) {
                    Header h = new Header(in);
                    if (h.rate != first.rate || h.channels != first.channels)
                        throw new IOException("片段采样率或声道数不同");
                    if (!lengths.isEmpty()) copy(null, out, silence, pause);
                    copy(in, out, buf, h.frames * h.stride);
                    lengths.add(h.frames);
                }
            }
        });
        return lengths;
    }

    /** Restore exact segment boundaries from a joined WAV, without millisecond rounding. */
    static boolean splitForEdit(File input, List<File> parts, long[] lengths) throws IOException {
        if (lengths.length!=parts.size() || lengths.length==0 || lengths.length>100) return false;
        try (RandomAccessFile in = new RandomAccessFile(input, "r")) {
            Header h = new Header(in);
            long total = 0;
            for (long n : lengths) {
                if (n<=0 || n>60L*h.rate) return false;
                total+=n;
            }
            if (total!=h.frames) return false;
            byte[] buf = new byte[BUFFER];
            for (int i=0;i<lengths.length;i++) {
                long bytes = lengths[i]*h.stride;
                save(parts.get(i), h.channels, h.rate, out -> copy(in, out, buf, bytes));
            }
            return true;
        }
    }

    public static void trim(File input, File output, long startMs, long endMs) throws IOException {
        try (RandomAccessFile in = new RandomAccessFile(input, "r")) {
            Header h = new Header(in);
            if (startMs < 0 || startMs >= endMs || startMs >= h.millis())
                throw new IOException("裁剪范围无效");
            long start = h.frameAt(startMs), stop = h.frameAt(endMs);
            in.seek(h.start + start * h.stride);
            save(output, h.channels, h.rate, out -> copy(in, out, new byte[BUFFER], (stop - start) * h.stride));
        }
    }

    public static void write(File output, float[] mono, int sampleRate) throws IOException {
        if (mono == null || mono.length == 0) throw new IOException("没有生成音频");
        save(output, 1, sampleRate, out -> {
            ByteBuffer buf = ByteBuffer.allocate(BUFFER).order(ByteOrder.LITTLE_ENDIAN);
            for (float value : mono) {
                if (!Float.isFinite(value)) throw new IOException("采样数据异常");
                int pcm = Math.max(-32768, Math.min(32767, Math.round(value * 32768f)));
                buf.putShort((short) pcm);
                if (!buf.hasRemaining()) {
                    if (Thread.currentThread().isInterrupted()) throw new IOException("音频处理已取消");
                    out.write(buf.array());
                    buf.clear();
                }
            }
            out.write(buf.array(), 0, buf.position());
        });
    }

    private static final class Samples {
        final RandomAccessFile in;
        final Header h;
        final ByteBuffer buf = ByteBuffer.allocate(BUFFER).order(ByteOrder.LITTLE_ENDIAN);
        long remaining;

        Samples(RandomAccessFile in) throws IOException {
            this.in = in;
            h = new Header(in);
            remaining = h.frames * h.stride;
            buf.limit(0);
        }

        float next(boolean peak) throws IOException {
            if (!buf.hasRemaining()) {
                if (Thread.currentThread().isInterrupted()) throw new IOException("音频处理已取消");
                int n = (int) Math.min(remaining, BUFFER);
                if (n == 0) throw new IOException("读取音频超出范围");
                in.readFully(buf.array(), 0, n);
                remaining -= n;
                buf.clear().limit(n);
            }
            float left = buf.getShort() / 32768f;
            if (h.channels == 1) return peak ? Math.abs(left) : left;
            float right = buf.getShort() / 32768f;
            return peak ? Math.max(Math.abs(left), Math.abs(right)) : (left + right) / 2;
        }
    }

    /** Downmix at most the first maxSeconds. Downsample by area averaging, upsample by interpolation. */
    public static float[] readMono(File input, int targetRate, int maxSeconds) throws IOException {
        checkRate(targetRate);
        if (maxSeconds <= 0) throw new IOException("参考音频时长无效");
        try (RandomAccessFile in = new RandomAccessFile(input, "r")) {
            Samples s = new Samples(in);
            int rate = s.h.rate;
            long frames = Math.min(s.h.frames, (long) maxSeconds * rate);
            long count = Math.max(1, frames * targetRate / rate);
            if (count > MAX_REFERENCE_SAMPLES) throw new IOException("参考音频过长");
            float[] output = new float[(int) count];
            float current = s.next(false);
            long index = 0;
            if (targetRate >= rate) {
                float next = frames > 1 ? s.next(false) : current;
                for (int i = 0; i < output.length; i++) {
                    long pos = (long) i * rate;
                    if (pos / targetRate > index) {
                        index++;
                        current = next;
                        next = index + 1 < frames ? s.next(false) : current;
                    }
                    output[i] = current + (next - current) * (pos % targetRate) / targetRate;
                }
            } else {
                int available = targetRate;
                for (int i = 0; i < output.length; i++) {
                    int total = 0;
                    double sum = 0;
                    while (total < rate) {
                        if (available == 0) {
                            if (++index >= frames) break;
                            current = s.next(false);
                            available = targetRate;
                        }
                        int n = Math.min(available, rate - total);
                        sum += current * n;
                        total += n;
                        available -= n;
                    }
                    output[i] = (float) (sum / total);
                }
            }
            return output;
        }
    }

    private static String level(double amp) {
        return amp==0?"静音":String.format(java.util.Locale.ROOT,"%.1f dBFS",20*Math.log10(amp));
    }

    /** Absolute sample peak and RMS across all channels, without re-encoding or downmix. */
    public static String analyze(File input) throws IOException {
        try (RandomAccessFile in=new RandomAccessFile(input,"r")) {
            Header h=new Header(in);
            ByteBuffer block=ByteBuffer.allocate(BUFFER).order(ByteOrder.LITTLE_ENDIAN);
            double sum=0;
            int peak=0;
            long edges=0;
            for(long left=h.frames*h.stride;left>0;) {
                int n=(int)Math.min(left,BUFFER);
                in.readFully(block.array(),0,n);left-=n;
                block.clear().limit(n);
                while(block.hasRemaining()){
                    int sample=block.getShort();
                    if(sample==32767||sample==-32768)edges++;
                    sum+=(double)sample*sample;
                    peak=Math.max(peak,Math.abs(sample));
                }
            }
            return String.format(java.util.Locale.ROOT,
                    "时长    %.2f 秒\n采样率    %d Hz\n声道    %s\n格式    WAV · PCM 16 位\n\n峰值    %s\n均方根电平    %s\n触及满刻度的采样点    %d",
                    h.frames/(double)h.rate,h.rate,h.channels==1?"单声道":"双声道",
                    level(peak/32768.0),level(Math.sqrt(sum/(h.frames*h.channels))/32768),edges);
        }
    }

    public static float[] peaks(File input, int count) throws IOException {
        if (count < 1 || count > 65536) throw new IOException("波形精度无效");
        try (RandomAccessFile in = new RandomAccessFile(input, "r")) {
            Samples s = new Samples(in);
            float[] result = new float[count];
            for (long i = 0; i < s.h.frames; i++) {
                int slot = (int) (i * count / s.h.frames);
                result[slot] = Math.max(result[slot], s.next(true));
            }
            return result;
        }
    }
}
