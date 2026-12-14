package cn.jisheng.voice;

import java.io.File;
import java.io.IOException;
import java.nio.charset.StandardCharsets;

final class DotEngine implements AutoCloseable {
    static { System.loadLibrary("jisheng"); }
    static final int DOTS = 0, DESIGN = 1, CLONE = 2;
    private static native long open(byte[] path, int threads, int mode) throws IOException;
    private static native float[] run(long ctx, byte[] text, float[] pcm, byte[] transcript,
                                      byte[] instruction, int[] rate) throws IOException;
    private static native void free(long ctx);
    private long ctx;

    private static byte[] utf(String s) { return s.getBytes(StandardCharsets.UTF_8); }
    DotEngine(File model) throws IOException { this(model,DOTS); }
    DotEngine(File model, int mode) throws IOException {
        ctx = open(utf(model.getAbsolutePath()), Math.max(1, Math.min(4, Runtime.getRuntime().availableProcessors())),mode);
        if (ctx == 0) throw new IOException("无法创建本地合成会话");
    }
    void render(String text, float[] pcm, String transcript, String instruction, File wav) throws IOException {
        int[] rate = new int[1];
        float[] result = run(ctx, utf(text), pcm, utf(transcript), utf(instruction), rate);
        if (result == null || result.length == 0) throw new IOException("模型未返回音频");
        Wave.write(wav, result, rate[0]);
    }
    @Override public void close() {
        if (ctx != 0) { free(ctx); ctx = 0; }
    }
}
