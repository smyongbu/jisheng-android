package cn.jisheng.voice;

import android.app.*;
import android.content.Intent;
import android.os.*;
import org.json.JSONArray;
import org.json.JSONObject;
import java.io.*;
import java.util.*;
import java.util.concurrent.atomic.AtomicBoolean;

// The UI and model runtimes never share a process. A stuck native call can be
// cancelled without losing the edit buffer, completed WAVs, or the current activity.
public final class RenderService extends Service {
    static final int RUN = 1;
    static final int CANCEL = 2;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final Messenger endpoint = new Messenger(new Handler(Looper.getMainLooper(), this::accept));
    private Messenger replies;
    private final AtomicBoolean done = new AtomicBoolean(true);
    private volatile long lastStep;
    private String job, jobKind;
    private DotEngine meanFlow;
    private String loadId;
    private int loadedThreads, loadedSeed;

    private void releaseMeanFlow() {
        if (meanFlow != null) meanFlow.close();
        meanFlow = null;
        loadId = null;
    }

    @Override public IBinder onBind(Intent intent) { return endpoint.getBinder(); }

    private boolean accept(Message message) {
        Bundle request = message.getData();
        if (message.what == CANCEL) {
            if (Objects.equals(job, request.getString("id"))) {
                boolean generation = !"load".equals(jobKind) && !"asr".equals(jobKind);
                abort(generation ? "cancelled" : "error", "load".equals(jobKind) ? "已取消加载" : "已取消任务");
            }
            return true;
        }
        if (message.what != RUN || !done.compareAndSet(true, false)) return false;
        replies = message.replyTo;
        job = request.getString("id");
        jobKind = request.getString("kind");
        step("load".equals(jobKind) ? "正在加载 DotTTS MeanFlow…" : "正在本机处理音频");
        main.postDelayed(guard, 2000);
        new Thread(() -> run(request), "OfflineVoice").start();
        return true;
    }

    private void report(String state, String info, String takeId) {
        Message result = Message.obtain();
        Bundle status = result.getData();
        status.putString("id", job);
        status.putString("state", state);
        status.putString("info", info);
        status.putString("takeId", takeId);
        if ("ok".equals(state) || "loaded".equals(state)) status.putString("loadId", loadId);
        try { replies.send(result); }
        catch (RemoteException e) { android.util.Log.w("Jisheng", "队列服务已断开", e); }
    }

    private void step(String text) {
        lastStep = SystemClock.elapsedRealtime();
        report("busy", text, null);
    }

    private void finish(String state, String msg, String takeId) {
        if (!done.compareAndSet(false, true)) return;
        main.removeCallbacks(guard);
        report(state, msg, takeId);
    }

    // Publishing a WAV and acknowledging it are one operation with respect to cancel.
    private synchronized void publish(File wav, JSONObject meta, String info) throws Exception {
        if (done.get()) return;
        Library.commit(this, wav, meta);
        clean(wav.getParentFile());
        finish("ok", info, meta.getString("id"));
    }

    private synchronized void abort(String state, String msg) {
        if (!done.compareAndSet(false, true)) return;
        // The dispatcher waits for binder death before starting a replacement.
        try {
            Library.save(Library.status(this), new JSONObject().put("id", job).put("state", state).put("info", msg));
        } catch (Exception e) { android.util.Log.e("Jisheng", "状态保存失败", e); }
        android.os.Process.killProcess(android.os.Process.myPid());
    }

    private final Runnable guard = new Runnable() {
        @Override public void run() {
            if (done.get()) return;
            long rss = Debug.getNativeHeapAllocatedSize();
            try (BufferedReader r = new BufferedReader(new FileReader("/proc/self/statm"))) {
                rss = Long.parseLong(r.readLine().split(" ")[1]) * android.system.Os.sysconf(android.system.OsConstants._SC_PAGESIZE);
            } catch (Exception ignored) {}
            if (rss >= 7_400_000_000L || Models.memory(RenderService.this).lowMemory) {
                abort("error", "可用内存不足，已停止任务。请关闭其他应用后重试。");
                return;
            }
            if (SystemClock.elapsedRealtime() - lastStep > 600_000) {
                abort("error", "处理超时，已释放模型。请缩短台词重试。");
                return;
            }
            main.postDelayed(this, 2000);
        }
    };

    private void prepareMeanFlow(JSONObject meta, Bundle request) throws Exception {
        JSONObject tuning = meta.optJSONObject("tuning");
        int threads = tuning == null ? 4 : tuning.optInt("mfThreads", 4);
        int seed = tuning == null ? 1234 : tuning.optInt("seed", 1234);
        if ("tts".equals(jobKind)) {
            if (!request.getBoolean("autoLoad")) {
                if (meanFlow == null || !loadId.equals(request.getString("loadId")))
                    throw new IOException("模型已释放，请重新加载");
                return;
            }
            if (meanFlow != null && threads == loadedThreads && seed == loadedSeed) return;
        }
        releaseMeanFlow();
        step("正在加载 DotTTS MeanFlow…");
        Models.check(this, 0);
        meanFlow = new DotEngine(Models.path(this, 0), DotEngine.DOTS, meta, "mf");
        loadedThreads = threads;
        loadedSeed = seed;
        loadId = job;
    }

    private void run(Bundle request) {
        File temp = new File(getFilesDir(), "work");
        try {
            temp.mkdirs();
            clean(temp);
            JSONObject meta = new JSONObject(request.getString("meta"));
            if ("tts".equals(jobKind) || "load".equals(jobKind)) prepareMeanFlow(meta, request);
            else releaseMeanFlow();
            switch (jobKind) {
                case "load":
                    finish("loaded", "模型已加载", null);
                    break;
                case "asr":
                    step("正在转录中文语音");
                    Models.check(this, false);
                    String text = Transcriber.transcribe(this, Library.file(this, meta.getString("id"), ".wav"));
                    if (text.trim().isEmpty()) throw new IOException("未识别到语音");
                    finish("transcribed", text, null);
                    break;
                case "design":
                case "clone":
                    studio(meta, temp);
                    break;
                case "edit": edit(meta, temp); break;
                case "tts": render(meta, temp); break;
                default: throw new IOException("无效任务");
            }
        } catch (Throwable e) {
            android.util.Log.e("Jisheng", "处理失败", e);
            clean(temp);
            releaseMeanFlow();
            String msg = e.getMessage();
            if (e instanceof OutOfMemoryError) msg = "内存不足，请关闭其他应用后重试";
            if (msg == null) msg = e.getClass().getSimpleName();
            finish("error", msg.substring(0, Math.min(220, msg.length())), null);
        }
    }

    @Override public void onDestroy() {
        main.removeCallbacks(guard);
        if (!done.get()) android.os.Process.killProcess(android.os.Process.myPid());
        else releaseMeanFlow();
        super.onDestroy();
    }
    private static void clean(File dir) {
        File[] files=dir.listFiles();
        if(files!=null) for(File f:files) f.delete();
    }
    private void studio(JSONObject m,File folder) throws Exception {
        boolean design="design".equals(m.getString("kind"));
        int index = Models.studioModel(m.optString("cloneModel","instruct"));
        int mode = design ? DotEngine.DESIGN : index == Models.BASE ? DotEngine.BASE_CLONE : DotEngine.CLONE;
        Models.check(this,index);
        if (!Models.installed(this,index)) throw new IOException("请先导入 " + Models.NAMES[index]);
        if (new StatFs(folder.getPath()).getAvailableBytes()<200_000_000L)
            throw new IOException("请预留 200 MB 存储空间");
        float[] reference=design ? null : Wave.readMono(Library.file(this,m.getString("refId"),".wav"),24000,12);
        step("正在载入 " + Models.NAMES[index]);
        File wav=new File(folder,"studio.wav");
        try (DotEngine engine=new DotEngine(Models.path(this,index),mode,m,"fire")) {
            step(design?"正在根据描述设计音色":"正在用参考音色朗读新台词");
            engine.render(m.getString("text").trim(),reference,m.optString("transcript").trim(),
                    m.optString("description").trim(),wav);
        }
        publish(wav, m, m.getString("name") + "已保存到作品");
    }
    private void render(JSONObject m,File folder) throws Exception {
        String text=m.getString("text").trim();
        List<String> lines=Script.split(text,32);
        if (lines.isEmpty() || lines.size()>100) throw new IOException("请填写台词，每次最多 100 段");
        if (new StatFs(folder.getPath()).getAvailableBytes()<200_000_000L) throw new IOException("请预留 200 MB 存储空间");
        List<File> parts=new ArrayList<>();
        for(int i=0;i<lines.size();i++) parts.add(new File(folder,"take-"+i+".wav"));
        if (!Models.installed(this,0)) throw new IOException("请先导入 DotTTS MeanFlow");
        synthesize(m,folder,lines,parts);
        saveParts(m,folder,parts);
    }
    private void saveParts(JSONObject m,File folder,List<File> parts) throws Exception {
        step("正在保存 WAV");
        File out=new File(folder,"mix.wav");
        m.put("segmentFrames",new JSONArray(Wave.join(parts,out,0)));
        publish(out, m, "edit".equals(jobKind) ? "声音编辑已保存到作品" : "配音已保存到作品");
    }
    private void synthesize(JSONObject m,File folder,List<String> lines,List<File> parts) throws Exception {
        File reference;
        String transcript;
        if (!m.getString("refId").isEmpty()) {
            reference=Library.file(this,m.getString("refId"),".wav");
            transcript=m.optString("transcript").trim();
        } else {
            reference=new File(folder,"speaker.wav");
            try (InputStream input=getAssets().open("speakers/"+m.getInt("voice")+".wav")) {
                java.nio.file.Files.copy(input,reference.toPath());
            }
            try (BufferedReader reader=new BufferedReader(new InputStreamReader(
                    getAssets().open("speakers/transcript.txt"),java.nio.charset.StandardCharsets.UTF_8))) {
                transcript=reader.readLine();
            }
        }
        float[] pcm=Wave.readMono(reference,48000,12);
        for(int i=0;i<lines.size();i++){
            step("生成原声  "+(i+1)+" / "+lines.size());
            meanFlow.render(lines.get(i),pcm,transcript,"",parts.get(i));
        }
    }
    private static float[] editInput(File wav) throws IOException {
        // A 60 s input can grow during the tone pass before the rate pass.
        if (Wave.duration(wav)>90_000) throw new IOException("编辑后的单段音频过长，请先裁剪原音频");
        return Wave.readMono(wav,48000,90);
    }
    private void edit(JSONObject m,File folder) throws Exception {
        String id=m.getString("sourceId"),text=m.getString("text"),style=m.getString("style").trim();
        int speed=m.getInt("speed");
        File source=Library.file(this,id,".wav");
        JSONObject original=Library.read(Library.file(this,id,".json"));
        if (new StatFs(folder.getPath()).getAvailableBytes()<200_000_000L)
            throw new IOException("请预留 200 MB 存储空间");
        List<String> lines=Script.split(text,32);
        List<File> parts=new ArrayList<>();
        JSONArray frames=original.optJSONArray("segmentFrames");
        boolean segmented=false;
        if (text.equals(original.optString("text")) && frames!=null && frames.length()>1
                && frames.length()<=100 && frames.length()==lines.size()) {
            long[] lengths=new long[frames.length()];
            for (int i=0;i<lengths.length;i++) {
                lengths[i]=frames.optLong(i,0);
                parts.add(new File(folder,"source-"+i+".wav"));
            }
            segmented=Wave.splitForEdit(source,parts,lengths);
        }
        // The editor writes into its input file. Only pass private working copies.
        if (!segmented) {
            long duration=Wave.duration(source);
            if (duration>60_000) throw new IOException("长音频需保留原分段台词，或先裁剪到 60 秒内");
            File copy=new File(folder,"source.wav");
            Wave.trim(source,copy,0,duration);
            parts.clear();
            parts.add(copy);
            lines=Collections.singletonList(text.trim());
        }
        step("正在载入 DotTTS Edit");
        Models.check(this,1);
        try(DotEngine editor=new DotEngine(Models.path(this,1),DotEngine.DOTS,m,"edit")) {
            for(int i=0;i<lines.size();i++){
                File wav=parts.get(i);
                String t=lines.get(i), order="  "+(i+1)+" / "+lines.size();
                if(!style.isEmpty()){
                    step("调整语气"+order);
                    editor.render(t,editInput(wav),"",Script.tone(t,style),wav);
                }
                if(speed!=100){
                    step("调整语速"+order);
                    editor.render(t,editInput(wav),"",Script.rate(t,speed),wav);
                }
            }
        }
        saveParts(m,folder,parts);
    }
}
