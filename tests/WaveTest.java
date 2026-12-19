package cn.jisheng.voice;

import java.io.File;
import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.file.Files;
import java.util.Arrays;

public final class WaveTest {
    private static int checks;
    private static void check(boolean ok) {
        if (!ok) throw new AssertionError("check " + (checks + 1));
        checks++;
    }

    private interface Action { void run() throws IOException; }
    private static void rejected(Action action) {
        try { action.run(); }
        catch (IOException expected) { checks++; return; }
        throw new AssertionError("Expected IOException");
    }

    public static void main(String[] args) throws Exception {
        File dir = Files.createTempDirectory(new File(".").toPath(), "wave-test-").toFile();
        File a = new File(dir, "a.wav"), b = new File(dir, "b.wav");
        File c = new File(dir, "c.wav"), d = new File(dir, "d.wav");
        try {
            float[] samples = new float[44100];
            Arrays.fill(samples, 0, 22050, 0.5f);
            Arrays.fill(samples, 22050, 44100, -1.5f);
            Wave.write(a, samples, 44100);
            check(Wave.analyze(a).contains("44100 Hz") && Wave.analyze(a).contains("22050"));
            check(Script.split("你好！\n今天试试配音。",42).equals(Arrays.asList("你好！","今天试试配音。")));
            check(Script.split("一二三🚲四五六",4).equals(Arrays.asList("一二三","🚲四五","六")));
            check(Script.tone("你好&再见", "开箱").equals("<emo desc=\"开箱\">你好&amp;再见</emo>"));
            check(Script.rate("你好",145).equals("<rate, factor=1.45>你好</rate>"));
            check(Wave.duration(a) == 1000 && a.length() == 88244);
            check(Arrays.equals(Wave.peaks(a, 2), new float[]{0.5f, 1f}));
            float[] down = Wave.readMono(a, 16000, 1);
            check(down.length == 16000 && down[7999] == 0.5 && down[8000] == -1);
            float[] up = Wave.readMono(a, 48000, 1);
            check(up.length == 48000 && up[0] == 0.5 && up[47999] == -1);
            check(up[23999] > -1 && up[23999] < 0.5);
            Wave.trim(a, b, 500, Long.MAX_VALUE);
            check(Wave.duration(b) == 500 && Wave.peaks(b, 1)[0] == 1f);
            Wave.join(Arrays.asList(a, b), c, 100);
            check(Wave.duration(c) == 1600);
            float[] joined = Wave.readMono(c, 44100, 2);
            check(joined[44099] == -1 && joined[44100] == 0 && joined[48509] == 0 && joined[48510] == -1);
            check(Wave.readMono(c, 44100, 1).length == 44100);
            Wave.write(d, new float[]{0.5f}, 48000);
            check(Wave.readMono(d, 16000, 1)[0] == 0.5f);
            rejected(() -> Wave.join(Arrays.asList(a, d), c, 0));
            rejected(() -> Wave.write(c, new float[]{Float.NaN}, 44100));
            check(Wave.duration(c) == 1600);
            rejected(() -> Wave.trim(a, c, 500, 500));
            rejected(() -> Wave.trim(a, c, -1, 2));
            rejected(() -> Wave.peaks(a, Integer.MAX_VALUE));
            rejected(() -> Wave.readMono(a, 0, 1));
            // Stereo, with an odd-sized ancillary chunk and its padding byte.
            ByteBuffer data = ByteBuffer.allocate(62).order(ByteOrder.LITTLE_ENDIAN);
            data.put("RIFF".getBytes("US-ASCII")).putInt(54).put("WAVEJUNK".getBytes("US-ASCII"));
            data.putInt(1).putShort((short)0).put("fmt ".getBytes("US-ASCII")).putInt(16);
            data.putShort((short)1).putShort((short)2).putInt(16000).putInt(64000);
            data.putShort((short)4).putShort((short)16).put("data".getBytes("US-ASCII")).putInt(8);
            data.putShort((short)16384).putShort((short)-16384).putShort((short)-32768).putShort((short)0);
            Files.write(d.toPath(), data.array());
            check(Arrays.equals(Wave.readMono(d, 16000, 1), new float[]{0f, -0.5f}));
            check(Arrays.equals(Wave.peaks(d, 2), new float[]{0.5f, 1f}));
            data.putInt(50, -1);
            Files.write(d.toPath(), data.array());
            rejected(() -> Wave.duration(d));
            Files.write(d.toPath(), new byte[20]);
            rejected(() -> Wave.duration(d));
            check(dir.list().length == 4);
            System.out.println("Wave OK, " + checks + " checks");
        } finally {
            for (File f : new File[]{a,b,c,d}) Files.deleteIfExists(f.toPath());
            Files.delete(dir.toPath());
        }
    }
}
