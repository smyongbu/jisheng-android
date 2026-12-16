package cn.jisheng.voice;

import android.content.Context;
import com.k2fsa.sherpa.onnx.OnlineModelConfig;
import com.k2fsa.sherpa.onnx.OnlineRecognizer;
import com.k2fsa.sherpa.onnx.OnlineRecognizerConfig;
import com.k2fsa.sherpa.onnx.OnlineStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;

/**
 * Offline Mandarin recognition with Zipformer Small CTC INT8 (26.34 MB).
 * Input: PCM16 mono/stereo WAV, up to 120 seconds. Run on a worker thread.
 * One local streaming decoder, no network connection or punctuation model.
 */
public final class Transcriber {
    private static final int RATE = 16000;
    private static final int MAX_SECONDS = 120;

    private Transcriber() {}

    public static String transcribe(Context context, File wav) throws Exception {
        if (!Models.installed(context,Models.ASR)) throw new IOException("请先导入中文识别模型");
        if (Wave.duration(wav) > MAX_SECONDS * 1000L)
            throw new IOException("中文转录最长支持 2 分钟，请先裁剪音频");
        // Wave reads the source in blocks. At 16 kHz this buffer is capped at 7.68 MB.
        float[] samples = Wave.readMono(wav, RATE, MAX_SECONDS);
        OnlineRecognizerConfig config = new OnlineRecognizerConfig();
        config.getFeatConfig().setSampleRate(RATE);
        config.getFeatConfig().setFeatureDim(80);
        config.getFeatConfig().setDither(0f);
        config.setDecodingMethod("greedy_search");
        config.setEnableEndpoint(false);
        OnlineModelConfig model = config.getModelConfig();
        model.getZipformer2Ctc().setModel(Models.path(context,Models.ASR).getAbsolutePath());
        model.setProvider("cpu");
        model.setNumThreads(2);
        model.setDebug(false);

        File tokens = File.createTempFile("asr-tokens-", ".txt", context.getCacheDir());
        try {
            Library.copy(context.getAssets().open("asr/tokens.txt"), new FileOutputStream(tokens), 65536);
            model.setTokens(tokens.getAbsolutePath());
            return recognize(new OnlineRecognizer(null, config),samples);
        } finally {
            tokens.delete();
        }
    }

    private static String recognize(OnlineRecognizer recognizer, float[] samples) throws Exception {
        try {
            OnlineStream stream = recognizer.createStream("");
            try {
                if (stream.getPtr() == 0) throw new IOException("无法启动中文识别模型");
                float[] block = new float[RATE / 2];
                for (int offset = 0; offset < samples.length; offset += RATE / 2) {
                    if (samples.length - offset < block.length) block = new float[samples.length - offset];
                    System.arraycopy(samples, offset, block, 0, block.length);
                    stream.acceptWaveform(block, RATE);
                    decode(recognizer, stream);
                }
                // Flush the final syllable through the streaming model's right context.
                stream.acceptWaveform(new float[RATE * 8 / 10], RATE);
                stream.inputFinished();
                decode(recognizer, stream);
                String text = recognizer.getResult(stream).getText().trim();
                if (text.isEmpty()) throw new IOException("没有识别到中文语音，请确认录音内容和音量");
                return text;
            } finally {
                stream.release();
            }
        } finally {
            recognizer.release();
        }
    }

    private static void decode(OnlineRecognizer recognizer, OnlineStream stream) throws InterruptedException {
        while (recognizer.isReady(stream)) {
            if (Thread.currentThread().isInterrupted()) throw new InterruptedException("转录已取消");
            recognizer.decode(stream);
        }
    }
}
