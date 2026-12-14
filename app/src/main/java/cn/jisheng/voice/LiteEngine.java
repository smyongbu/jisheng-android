package cn.jisheng.voice;

import android.content.Context;

import com.k2fsa.sherpa.onnx.GeneratedAudio;
import com.k2fsa.sherpa.onnx.OfflineTts;
import com.k2fsa.sherpa.onnx.OfflineTtsConfig;
import com.k2fsa.sherpa.onnx.OfflineTtsKokoroModelConfig;

import java.io.File;
import java.io.IOException;

/** One offline Kokoro instance per render job. The caller supplies short text segments. */
public final class LiteEngine implements AutoCloseable {
    // Compact voices.bin contains original speaker IDs 3, 4, 58 and 59 in that order.
    public static final String[] VOICES = {"女声 1", "女声 2", "男声 1", "男声 2"};
    private OfflineTts tts;

    public LiteEngine(Context context) throws IOException {
        OfflineTtsConfig config = new OfflineTtsConfig();
        config.getModel().setNumThreads(Math.min(3, Runtime.getRuntime().availableProcessors()));
        OfflineTtsKokoroModelConfig model = config.getModel().getKokoro();
        model.setModel("lite/model.int8.onnx");
        model.setVoices("lite/voices.bin");
        model.setTokens("lite/tokens.txt");
        model.setLexicon("lite/lexicon-zh.txt,lite/lexicon-us-en.txt");
        config.setRuleFsts("lite/phone-zh.fst,lite/date-zh.fst,lite/number-zh.fst");
        config.setMaxNumSentences(1);
        config.setSilenceScale(1.0f);
        tts = new OfflineTts(context.getAssets(), config);
        if (tts.numSpeakers() != VOICES.length || tts.sampleRate() != 24000) {
            close();
            throw new IOException("内置音色与模型不匹配，请重新安装完整安装包");
        }
    }

    public synchronized void generate(String text, int voiceIndex, float speed, File wav) throws IOException {
        if (tts == null) throw new IOException("轻量模型已关闭");
        if (voiceIndex < 0 || voiceIndex >= VOICES.length) throw new IOException("请选择内置音色");
        if (!Float.isFinite(speed) || speed < 0.8f || speed > 1.3f)
            throw new IOException("请将轻量配音语速设为 80% 到 130%");
        String line = text.trim();
        if (line.isEmpty()) throw new IOException("请输入台词");
        if (line.codePointCount(0, line.length()) > 48) throw new IOException("单句过长，请分段生成");
        // Pass speed directly into Kokoro. Playback and output sampling rate stay unchanged.
        GeneratedAudio result = tts.generate(line, voiceIndex, speed);
        if (result.getSamples().length == 0 || result.getSampleRate() != 24000)
            throw new IOException("没有生成可用音频，请检查台词是否包含可朗读的文字");
        Wave.write(wav, result.getSamples(), result.getSampleRate());
    }

    @Override public synchronized void close() {
        if (tts != null) {
            tts.release();
            tts = null;
        }
    }
}
