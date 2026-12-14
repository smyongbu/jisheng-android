package cn.jisheng.voice;

import android.app.*;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.*;
import org.json.JSONObject;
import java.io.*;
import java.util.*;
import java.util.concurrent.atomic.AtomicBoolean;

// The UI and model runtimes never share a process. A stuck native call can be
// cancelled without losing the edit buffer, completed WAVs, or the current activity.
public final class RenderService extends Service {
    private static final String CHANNEL="render";
    private static final int NOTIFICATION=12;
    private final AtomicBoolean done = new AtomicBoolean();
    private final Handler main = new Handler(Looper.getMainLooper());
    private volatile long lastStep;
    private volatile String label="准备中";
    private String job;
    private Thread worker;
    private PowerManager.WakeLock wake;

    @Override public IBinder onBind(Intent i) { return null; }
    @Override public void onCreate() {
        super.onCreate();
        getSystemService(NotificationManager.class).createNotificationChannel(
                new NotificationChannel(CHANNEL,"本地音频处理",NotificationManager.IMPORTANCE_LOW));
    }
    private Notification notice() {
        PendingIntent show=PendingIntent.getActivity(this,0,new Intent(this,MainActivity.class),
                PendingIntent.FLAG_UPDATE_CURRENT|PendingIntent.FLAG_IMMUTABLE);
        return new Notification.Builder(this,CHANNEL).setSmallIcon(R.drawable.ic_progress)
                .setContentTitle("即声配音").setContentText(label).setContentIntent(show)
                .setOngoing(true).setOnlyAlertOnce(true).build();
    }
    private synchronized void report(String state,String info) {
        try {
            if(done.get() && state.equals("busy")) return;
            JSONObject status=new JSONObject().put("job",job).put("state",state).put("info",info)
                    .put("updated",System.currentTimeMillis());
            Library.save(Library.status(this),status);
        } catch(Exception e) { android.util.Log.e("Jisheng","状态保存失败",e); }
    }
    private void step(String text) {
        label=text;
        lastStep=SystemClock.elapsedRealtime();
        report("busy",text);
    }
    private void finish(String state,String msg) {
        if(!done.compareAndSet(false,true)) return;
        report(state,msg);
        main.post(()->{
            main.removeCallbacks(guard);
            if(wake != null && wake.isHeld()) wake.release();
            stopForeground(STOP_FOREGROUND_REMOVE);
            stopSelf();
        });
    }
    private void abort(String msg) {
        if (done.get()) return;
        finish("error",msg);
        android.os.Process.killProcess(android.os.Process.myPid());
    }
    private final Runnable guard=new Runnable(){
        @Override public void run(){
            if(done.get()) return;
            long rss = Debug.getNativeHeapAllocatedSize();
            try (BufferedReader r=new BufferedReader(new FileReader("/proc/self/statm"))) {
                rss=Long.parseLong(r.readLine().split(" ")[1])*android.system.Os.sysconf(android.system.OsConstants._SC_PAGESIZE);
            } catch(Exception ignored){}
            if(rss>=7_400_000_000L || Models.memory(RenderService.this).lowMemory) {
                abort("可用内存不足，已停止任务。请尝试轻量配音。"); return;
            }
            if(SystemClock.elapsedRealtime()-lastStep>600_000) { abort("处理超时，已释放模型。请缩短台词重试。"); return; }
            report("busy",label);
            main.postDelayed(this,2000);
        }
    };
    @Override public int onStartCommand(Intent intent,int flags,int id) {
        if(intent==null) {stopSelf(); return START_NOT_STICKY;}
        if("cancel".equals(intent.getAction())) {
            if(worker!=null && Objects.equals(job,intent.getStringExtra("job"))) abort("已取消任务");
            if(worker==null) stopSelf();
            return START_NOT_STICKY;
        }
        if(worker!=null) return START_NOT_STICKY;
        job=intent.getStringExtra("job");
        label="正在本机处理音频";
        if(Build.VERSION.SDK_INT>=29) startForeground(NOTIFICATION,notice(),
                Build.VERSION.SDK_INT>=35 ? ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROCESSING : ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC);
        else startForeground(NOTIFICATION,notice());
        wake=getSystemService(PowerManager.class).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK,"Jisheng:Render");
        wake.acquire(3600000L);
        step("准备本地引擎");
        main.postDelayed(guard,2000);
        worker=new Thread(()->{
            try {
                File temp=new File(getFilesDir(),"work");
                temp.mkdirs();
                clean(temp);
                JSONObject meta=new JSONObject(intent.getStringExtra("meta"));
                if ("asr".equals(intent.getAction())) {
                    step("正在转录中文语音");
                    Models.check(this,false);
                    String text=Transcriber.transcribe(this,Library.file(this,meta.getString("id"),".wav"));
                    if(text.trim().isEmpty()) throw new IOException("未识别到语音");
                    finish("transcribed",text);
                } else if ("design".equals(intent.getAction()) || "clone".equals(intent.getAction())) {
                    studio(meta,temp);
                    finish("ok",meta.getString("name")+"已保存到作品");
                } else {
                    render(meta,temp);
                    clean(temp);
                    finish("ok","配音已保存到作品");
                }
            } catch(Throwable e) {
                android.util.Log.e("Jisheng","处理失败",e);
                String msg=e.getMessage();
                if(e instanceof OutOfMemoryError) msg="内存不足，请使用轻量模型";
                if(msg==null) msg=e.getClass().getSimpleName();
                finish("error",msg.substring(0,Math.min(220,msg.length())));
            }
        },"OfflineVoice");
        worker.start();
        return START_NOT_STICKY;
    }
    @Override public void onDestroy() {
        main.removeCallbacks(guard);
        if(wake!=null && wake.isHeld()) wake.release();
        super.onDestroy();
        android.os.Process.killProcess(android.os.Process.myPid());
    }
    @Override public void onTimeout(int startId,int type) { abort("系统已停止超时的任务"); }
    private static void clean(File dir) {
        File[] files=dir.listFiles();
        if(files!=null) for(File f:files) f.delete();
    }
    private void studio(JSONObject m,File folder) throws Exception {
        boolean design="design".equals(m.getString("kind"));
        Models.check(this,Models.FIRE);
        if (!Models.installed(this,Models.FIRE)) throw new IOException("请先导入 FireRedTTS3 Instruct");
        if (new StatFs(folder.getPath()).getAvailableBytes()<200_000_000L)
            throw new IOException("请预留 200 MB 存储空间");
        float[] reference=design ? null : Wave.readMono(Library.file(this,m.getString("refId"),".wav"),24000,12);
        step("正在载入 FireRedTTS3 Instruct");
        File wav=new File(folder,"studio.wav");
        try (DotEngine engine=new DotEngine(Models.path(this,Models.FIRE),design?DotEngine.DESIGN:DotEngine.CLONE)) {
            step(design?"正在根据描述设计音色":"正在用参考音色朗读新台词");
            engine.render(m.getString("text").trim(),reference,m.optString("transcript").trim(),
                    m.optString("description").trim(),wav);
        }
        Library.commit(this,wav,m);
    }
    private void render(JSONObject m,File folder) throws Exception {
        boolean dots=m.getBoolean("dots");
        String style=m.optString("style").trim(), text=m.getString("text").trim();
        int speed=m.getInt("speed"), pause=m.getInt("pause");
        List<String> lines=Script.split(text,dots?32:42);
        if (lines.isEmpty() || lines.size()>100) throw new IOException("请填写台词，每次最多 100 段");
        if (speed<80||speed>130||pause<0||pause>800) throw new IOException("请检查语速和停顿");
        if (new StatFs(folder.getPath()).getAvailableBytes()<200_000_000L) throw new IOException("请预留 200 MB 存储空间");
        List<File> parts=new ArrayList<>();
        for(int i=0;i<lines.size();i++) parts.add(new File(folder,"take-"+i+".wav"));
        Models.check(this,dots);
        if(!dots) {
            step("正在载入轻量中文模型");
            try(LiteEngine lite=new LiteEngine(this,m.getInt("voice"))) {
                for(int i=0;i<lines.size();i++) {
                    step("正在配音  "+(i+1)+" / "+lines.size());
                    lite.generate(lines.get(i),speed/100f,parts.get(i));
                }
            }
        } else {
            boolean edit=!style.isEmpty()||speed!=100;
            if (!Models.installed(this,0) || (edit&&!Models.installed(this,1)))
                throw new IOException("请在模型页导入所需的 DotTTS 模型");
            boolean ref=m.optBoolean("reference");
            float[] pcm=ref?Wave.readMono(Library.file(this,m.getString("refId"),".wav"),48000,12):null;
            step("正在载入 MeanFlow");
            try(DotEngine base=new DotEngine(Models.path(this,0))){
                for(int i=0;i<lines.size();i++){
                    step("生成原声  "+(i+1)+" / "+lines.size());
                    base.render(lines.get(i),pcm,ref?m.optString("transcript"):"","",parts.get(i));
                }
            }
            if(edit) {
                step("正在载入 DotTTS Edit");
                Models.check(this,true);
                try(DotEngine editor=new DotEngine(Models.path(this,1))) {
                    for(int i=0;i<lines.size();i++){
                        File wav=parts.get(i);
                        String t=lines.get(i), order="  "+(i+1)+" / "+lines.size();
                        if(!style.isEmpty()){
                            step("调整语气"+order);
                            editor.render(t,Wave.readMono(wav,48000,60),"",Script.tone(t,style),wav);
                        }
                        if(speed!=100){
                            step("调整语速"+order);
                            editor.render(t,Wave.readMono(wav,48000,60),"",Script.rate(t,speed),wav);
                        }
                    }
                }
            }
        }
        step("正在保存 WAV");
        File out=new File(folder,"mix.wav");
        Wave.join(parts,out,pause);
        Library.commit(this,out,m);
    }
}
