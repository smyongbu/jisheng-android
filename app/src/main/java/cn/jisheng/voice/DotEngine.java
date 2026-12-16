package cn.jisheng.voice;

import java.io.File;
import java.io.IOException;
import java.nio.charset.StandardCharsets;

final class DotEngine implements AutoCloseable {
    static { System.loadLibrary("jisheng"); }
    static final int DOTS = 0, DESIGN = 1, CLONE = 2, BASE_CLONE = 3;
    private static native long open(byte[] path, int threads, int mode) throws IOException;
    private static native float[] run(long ctx, byte[] text, float[] pcm, byte[] transcript,
                                      byte[] instruction, byte[] language, int[] rate, int parameter) throws IOException;
    private static native void free(long ctx);
    private long ctx;

    private static byte[] utf(String s) { return s.getBytes(StandardCharsets.UTF_8); }
    private final int parameter;
    private final byte[] language;
    DotEngine(File model, int mode, org.json.JSONObject meta, String key) throws IOException {
        org.json.JSONObject t=meta.optJSONObject("tuning");
        if (t==null) t=new org.json.JSONObject();
        int threads=Math.max(1,Math.min(8,t.optInt(key+"Threads",4)));
        parameter=mode!=DOTS ? Math.max(1,Math.min(16,t.optInt("steps",4))) :
            key.equals("mf") ? Math.max(0,Math.min(999999,t.optInt("seed",1234))) : 1234;
        language = utf(mode==CLONE || mode==BASE_CLONE ? meta.optString("language","Chinese") : "Chinese");
        ctx = open(utf(model.getAbsolutePath()), Math.max(1, Math.min(threads, Runtime.getRuntime().availableProcessors())),mode);
        if (ctx == 0) throw new IOException("无法创建本地合成会话");
    }
    void render(String text, float[] pcm, String transcript, String instruction, File wav) throws IOException {
        int[] rate = new int[1];
        float[] result = run(ctx, utf(text), pcm, utf(transcript), utf(instruction), language, rate, parameter);
        if (result == null || result.length == 0) throw new IOException("模型未返回音频");
        Wave.write(wav, result, rate[0]);
    }
    @Override public void close() {
        if (ctx != 0) { free(ctx); ctx = 0; }
    }
}
