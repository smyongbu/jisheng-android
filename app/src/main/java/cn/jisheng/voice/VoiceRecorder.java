package cn.jisheng.voice;

import android.Manifest;
import android.content.Context;
import android.content.pm.PackageManager;
import android.media.AudioFormat;
import android.media.AudioRecord;
import android.media.MediaRecorder;
import android.media.audiofx.NoiseSuppressor;
import android.os.SystemClock;
import org.json.JSONObject;
import java.io.File;
import java.io.IOException;
import java.nio.file.Files;
import java.util.function.Consumer;

/** One foreground microphone session. Only the capture thread owns the audio device. */
final class VoiceRecorder {
    private final int maxMillis;
    private volatile boolean stopped;
    private Thread worker;
    private IOException failure;
    private short[] pcm;
    private int rate;
    private int count;

    VoiceRecorder(int maxMillis) {
        this.maxMillis = maxMillis;
    }

    void start(Context context,Consumer<IOException> ready) {
        worker = new Thread(()->capture(context,ready),"voice-input");
        worker.start();
    }

    void stop() { stopped = true; }

    private AudioRecord open(Context context) throws IOException {
        if (context.checkSelfPermission(Manifest.permission.RECORD_AUDIO)!=PackageManager.PERMISSION_GRANTED)
            throw new IOException("请允许使用麦克风");
        for (int hz : new int[]{24000,16000,44100}) {
            int minBytes = AudioRecord.getMinBufferSize(hz,AudioFormat.CHANNEL_IN_MONO,AudioFormat.ENCODING_PCM_16BIT);
            if (minBytes<=0) continue;
            try {
                AudioRecord mic = new AudioRecord.Builder()
                        .setAudioSource(MediaRecorder.AudioSource.MIC)
                        .setAudioFormat(new AudioFormat.Builder().setSampleRate(hz)
                                .setChannelMask(AudioFormat.CHANNEL_IN_MONO)
                                .setEncoding(AudioFormat.ENCODING_PCM_16BIT).build())
                        .setBufferSizeInBytes(Math.max(minBytes,hz/5)).build();
                if (mic.getState()==AudioRecord.STATE_INITIALIZED) {
                    rate = hz;
                    return mic;
                }
                mic.release();
            } catch (IllegalArgumentException | UnsupportedOperationException ignored) {
                // Try a sample rate supported by this device.
            }
        }
        throw new IOException("麦克风不可用，请检查设备或上传 WAV");
    }

    private void capture(Context context,Consumer<IOException> ready) {
        AudioRecord mic = null;
        NoiseSuppressor suppressor = null;
        boolean started = false;
        try {
            mic = open(context);
            pcm = new short[(int)((long)rate * maxMillis / 1000)];
            if (stopped) throw new IOException("已取消录音");
            try {
                if (NoiseSuppressor.isAvailable()) suppressor = NoiseSuppressor.create(mic.getAudioSessionId());
                if (suppressor!=null && suppressor.getEnabled()) suppressor.setEnabled(false);
            } catch (RuntimeException ignored) {
                // Some devices do not expose control of the capture effect.
            }
            mic.startRecording();
            if (mic.getRecordingState()!=AudioRecord.RECORDSTATE_RECORDING)
                throw new IOException("无法开始录音，请检查麦克风是否被占用");
            started = true;
            ready.accept(null);
            long last = SystemClock.elapsedRealtime();
            // The sample buffer sets the audio length. Allow for microphone startup latency.
            long deadline = last + maxMillis + 500;
            while (!stopped && count<pcm.length && SystemClock.elapsedRealtime()<deadline) {
                int n = mic.read(pcm,count,Math.min(rate/20,pcm.length-count),AudioRecord.READ_NON_BLOCKING);
                if (n<0) throw new IOException("麦克风连接已中断，请重新录音");
                if (n==0) {
                    if (SystemClock.elapsedRealtime()-last>2000) throw new IOException("未收到麦克风数据，请重新录音");
                    SystemClock.sleep(10);
                } else {
                    last = SystemClock.elapsedRealtime();
                    count += n;
                }
            }
        } catch (IOException e) {
            failure = e;
        } catch (RuntimeException e) {
            failure = new IOException("无法使用麦克风，请检查录音权限或重试",e);
        } finally {
            if (mic!=null) {
                try { if (started) mic.stop(); } catch (IllegalStateException ignored) {}
                try { if (suppressor!=null) suppressor.release(); }
                finally { mic.release(); }
            }
            if (!started) ready.accept(failure);
        }
    }

    // Called on the file executor. No recording is written to disk until confirmed.
    JSONObject finish(Context context,boolean cancel) throws Exception {
        worker.join(5000);
        if (worker.isAlive()) throw new IOException("麦克风未正常停止，请稍后重试");
        if (cancel) return new JSONObject().put("cancelled",true);
        if (failure!=null) throw failure;
        return save(context,pcm,count,rate);
    }

    static JSONObject save(Context context,short[] pcm,int count,int rate) throws Exception {
        if (count==0) throw new IOException("未录到音频，请重新录音");
        float[] mono = new float[count];
        boolean audible = false;
        for (int i=0; i<count; i++) {
            mono[i] = pcm[i]/32768f;
            audible |= pcm[i]!=0;
        }
        if (!audible) throw new IOException("录音为静音，请检查麦克风是否开启");
        File temp = File.createTempFile("recording",".wav",context.getCacheDir());
        try {
            Wave.write(temp,mono,rate);
            JSONObject meta = new JSONObject().put("name","麦克风录音").put("text","参考录音");
            Library.commit(context,temp,meta);
            return new JSONObject().put("id",meta.getString("id"));
        } finally { Files.deleteIfExists(temp.toPath()); }
    }
}
