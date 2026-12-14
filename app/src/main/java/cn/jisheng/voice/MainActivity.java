package cn.jisheng.voice;

import android.app.*;
import android.content.*;
import android.graphics.*;
import android.media.MediaPlayer;
import android.net.Uri;
import android.os.*;
import android.text.TextUtils;
import android.view.*;
import android.widget.*;
import org.json.JSONObject;
import java.io.*;
import java.text.SimpleDateFormat;
import java.util.*;
import java.util.concurrent.*;

public final class MainActivity extends Studio {
    private static final int OPEN=20, REF=21, EXPORT=22, MF=23, EDIT=24;
    private static final ExecutorService disk=Executors.newSingleThreadExecutor();
    private final Handler ui=new Handler(Looper.getMainLooper());
    private SharedPreferences prefs;
    private int page, preset, speed, pause, voice, shown=15;
    private boolean dots;
    private String script, style, ref, transcript, job="", message="", exportId="";
    private TextView status, action;
    private MediaPlayer player;
    private TextView playing;
    private Runnable ticker;
    private SeekBar position;
    private int startMs, endMs;
    private static volatile String fileTask="";
    private boolean paused;
    private boolean busy(){return !job.isEmpty()||!fileTask.isEmpty();}
    private boolean edit(){return dots&&Models.installed(this,1);}
    private File audio(String id){return Library.file(this,id,".wav");}
    private JSONObject meta(String id){return Library.read(Library.file(this,id,".json"));}
    private static String shortTitle(String s){
        s=s.replaceAll("\\s+"," ").trim();
        return s.length()>34?s.substring(0,s.offsetByCodePoints(0,Math.min(32,s.codePointCount(0,s.length()))))+"…":s;
    }
    private String stamp(long ms){return String.format(Locale.ROOT,"%d:%02d.%d",ms/60000,ms/1000%60,ms/100%10);}
    private void toast(String s){Toast.makeText(this,s,Toast.LENGTH_SHORT).show();}
    private void error(Throwable e){message=e.getMessage()==null?"操作未完成":e.getMessage();paintStatus();}
    @Override public void onCreate(Bundle saved) {
        super.onCreate(saved);
        prefs=getSharedPreferences("studio",MODE_PRIVATE);
        JSONObject data=Library.read(new File(getFilesDir(),"draft.json"));
        load(data);
        page=saved!=null?saved.getInt("tab",0):0;
        exportId=prefs.getString("export","");
        job=prefs.getString("job","");
        show(page);
    }
    private void load(JSONObject m){
        script=m.optString("text","");
        dots=m.optBoolean("dots")&&Models.supportsDots()&&Models.installed(this,0);
        ref=m.optString("refId","");
        if(!ref.isEmpty()&&!audio(ref).isFile()) {ref="";message="原参考音频已删除，请重新选择";}
        transcript=ref.isEmpty()?"":m.optString("transcript","");
        voice=Math.max(0,Math.min(3,m.optInt("voice",0)));
        preset=m.optInt("preset",0);
        speed=m.optInt("speed",100);
        pause=m.optInt("pause",160);
        style=m.optString("style","");
        if(dots&&!edit()) {speed=100;style="";preset=0;}
    }
    private JSONObject draft(){
        try {
            return new JSONObject().put("text",script).put("dots",dots).put("voice",voice)
                    .put("reference",dots&&!ref.isEmpty()).put("refId",ref).put("transcript",transcript)
                    .put("style",style).put("speed",speed).put("pause",pause).put("preset",preset);
        } catch(Exception e) {throw new IllegalStateException(e);}
    }
    private void save(){
        try {Library.save(new File(getFilesDir(),"draft.json"),draft());}catch(IOException e){error(e);}
    }
    @Override protected void onSaveInstanceState(Bundle b){save();b.putInt("tab",page);super.onSaveInstanceState(b);}
    @Override protected void onPause(){paused=true;save();stopPlay();ui.removeCallbacks(poll);super.onPause();}
    @Override protected void onResume(){super.onResume();paused=false;ui.removeCallbacks(poll);poll.run();}
    @Override protected void onDestroy(){ui.removeCallbacksAndMessages(null);stopPlay();super.onDestroy();}
    private void show(int next){
        keyboardOff(); stopPlay();
        page=next; body.removeAllViews(); dock.removeAllViews();
        tabs(page,i->{if(i!=page){show(i);}else scroll.smoothScrollTo(0,0);});
        LinearLayout header=row();
        header.addView(new Symbol(this,3,BLUE),lp(30,30));
        TextView heading=text(new String[]{"即声配音","我的作品","本地模型"}[page],23,INK,true);
        flex(header,heading,9,-2);
        if(page==1) header.addView(link("导入 WAV",()->pick(OPEN)));
        else{
            TextView offline=text("●  本机离线",12,GREEN,true);
            offline.setBackground(box(MINT,0,14));offline.setPadding(dp(10),dp(5),dp(10),dp(5));header.addView(offline);
        }
        add(body,header,12);
        if(page==0) compose();
        else if(page==1) history();
        else models();
        dock.setPadding(dp(16),0,dp(16),dp(8));
        status=small("");status.setMaxLines(4);status.setPadding(0,dp(6),0,dp(7));
        add(dock,status,0);
        action=button("",BG,this::primary);
        action.setTextSize(16);action.setMinHeight(dp(49));add(dock,action,0);
        paintStatus();
        body.requestFocus();scroll.scrollTo(0,0);
    }
    private void paintStatus(){
        if(status==null)return;
        String info=fileTask.isEmpty()?message:fileTask;
        status.setText(info);status.setVisibility(info.isEmpty()?View.GONE:View.VISIBLE);
        status.setTextColor(busy()?BLUE:MUTED);
        action.setVisibility(page==0||!job.isEmpty()?View.VISIBLE:View.GONE);
        action.setText(!job.isEmpty()?"取消处理":"生成整段配音");
        action.setBackground(box(!job.isEmpty()?0xff51332f:CORAL,0,13));
        action.setTextColor(!job.isEmpty()?DANGER:0xff28160e);
        action.setEnabled(fileTask.isEmpty());
        action.setAlpha(action.isEnabled()?1f:0.5f);
        dock.setVisibility(status.getVisibility()==View.GONE&&action.getVisibility()==View.GONE?View.GONE:View.VISIBLE);
    }
    private void compose(){
        LinearLayout p=panel();
        TextView count=small(script.length()+" / 1500");
        title(p,"整段台词",count);
        EditText words=input(script,"在这里输入或粘贴台词，换行分段",4,1500);
        add(p,words,11);
        watch(words,v->{script=v;count.setText(String.format(Locale.ROOT,"%d / 1500",v.length()));});
        p=panel();
        title(p,"整段音色",link((dots?"DotTTS":"轻量中文")+"  ›",()->show(2)));
        if(!dots){
            choices(p,LiteEngine.VOICES,4,voice,i->voice=i);
        }else{
            if(ref.isEmpty()) add(p,small("使用模型默认音色，也可以选一段自己的参考音频。"),6);
            else {
                add(p,text(shortTitle(meta(ref).optString("text")),14,GREEN,true),6);
                playerRow(p,audio(ref));
                EditText t=input(transcript,"参考音频原话（可选）",2,260);
                watch(t,v->transcript=v);add(p,t,9);
            }
            LinearLayout tools=row();add(p,tools,10);
            flex(tools,button("导入参考",BLUE,()->pick(REF)),0,-2);
            flex(tools,button("从作品选",INK,()->show(1)),7,-2);
            if(!ref.isEmpty()) flex(tools,button("恢复默认",INK,()->{ref="";transcript="";show(0);}),7,-2);
        }
        p=panel();
        title(p,edit()?"整体风格":"朗读节奏",null);
        if(!dots||edit()){
            final SeekBar[] bars=new SeekBar[2];
            final EditText[] cue=new EditText[1];
            final TextView[][] buttons=new TextView[1][];
            buttons[0]=choices(p,Script.PRESETS,3,preset,i->{
                speed=Script.SPEED[i];pause=Script.PAUSE[i];
                bars[0].setProgress(speed-80);bars[1].setProgress(pause/5);
                if(cue[0]!=null){style=Script.TONE[i];cue[0].setText(style);}
                preset=i;mark(buttons[0],i);
            });
            if(edit()){
                cue[0]=input(style,"语气描述，例如轻快、亲切",1,80);
                watch(cue[0],v->{style=v;preset=-1;mark(buttons[0],-1);});
                add(p,cue[0],10);
            }
            bars[0]=slider(p,"语速","%",speed,80,130,1,n->{speed=n;preset=-1;mark(buttons[0],-1);});
            bars[1]=slider(p,"句间"," ms",pause,0,800,5,n->{pause=n;preset=-1;mark(buttons[0],-1);});
            add(p,small(edit()?"语气与语速由 DotTTS Edit 分步生成。":"预设调整语速和句间停顿，播放时保持原速。"),3);
        }else{
            slider(p,"句间"," ms",pause,0,800,5,n->pause=n);
            add(p,small("导入 DotTTS Edit 后可调整语气和语速。"),4);
        }
    }
    private void primary(){
        if(!job.isEmpty()){
            try {startService(new Intent(this,RenderService.class).setAction("cancel").putExtra("job",job));}
            catch(Exception e){error(e);}
            return;
        }
        if(script.trim().isEmpty()||!script.matches("(?s).*[\\p{L}\\p{N}].*")){toast("请先输入要读的台词");return;}
        try{
            JSONObject m=draft();
            if(!dots)m.remove("transcript");
            if(!dots)m.remove("refId");
            if(!edit())m.put("style","");
            m.put("name",dots?(ref.isEmpty()?"模型默认":"参考音色"):LiteEngine.VOICES[voice]);
            submit("tts",m);
        }catch(Exception e){error(e);}
    }
    private void submit(String type,JSONObject data){
        if(busy()){toast("请等待当前任务完成");return;}
        keyboardOff();stopPlay();save();
        try {
            job=Library.newId();
            prefs.edit().putString("job",job).putLong("submitted",System.currentTimeMillis()).apply();
            startForegroundService(new Intent(this,RenderService.class).setAction(type)
                    .putExtra("job",job).putExtra("meta",data.toString()));
            message="正在准备…";paintStatus();ui.removeCallbacks(poll);ui.postDelayed(poll,500);
        } catch(Exception e){forgetJob();error(e);}
    }
    private void forgetJob(){job="";prefs.edit().remove("job").apply();}
    private final Runnable poll=new Runnable() {
        public void run(){
            if(isDestroyed()||paused)return;
            if(!job.isEmpty()){
                JSONObject event=Library.read(Library.status(MainActivity.this));
                boolean current=job.equals(event.optString("job"));
                long last=current?event.optLong("updated"):prefs.getLong("submitted",0);
                String state=current?event.optString("state"):"busy";
                if(current)message=event.optString("info");
                if("busy".equals(state)&&System.currentTimeMillis()-last>25000){
                    state="error";message="任务已中断，请检查可用内存后重试";
                }
                if(!"busy".equals(state)){
                    forgetJob();
                    if("ok".equals(state)) {shown=15;show(1);}
                    else if("transcribed".equals(state)) {
                        String recognized=message;message="";transcriptDialog(recognized);
                    }
                }
            }
            paintStatus();
            if(busy())ui.postDelayed(this,850);
        }
    };
    private void transcriptDialog(String result){
        EditText output=input(result,"转录文本",5,4000);
        new AlertDialog.Builder(this).setTitle("中文转录").setView(output)
                .setNegativeButton("关闭",null).setNeutralButton("复制",(d,w)->copy(output.getText().toString()))
                .setPositiveButton("用作台词",(d,w)->{
                    if(output.length()>1500){toast("超过 1500 字，请分段复制");return;}
                    script=output.getText().toString();show(0);
                }).show();
    }
    private void copy(String v){getSystemService(ClipboardManager.class).setPrimaryClip(ClipData.newPlainText("台词",v));toast("已复制");}
    private void history(){
        List<JSONObject> items=Library.takes(this);
        if(items.isEmpty()){
            LinearLayout p=panel();title(p,"还没有作品",null);
            add(p,small("生成的配音会保存在这里。也可以导入 WAV，裁剪或转成中文台词。"),10);
            add(p,button("开始配音",BLUE,()->show(0)),15);return;
        }
        add(body,small(items.size()+" 段音频  ·  仅保存在这台手机上"),9);
        SimpleDateFormat fmt=new SimpleDateFormat("MM/dd  HH:mm",Locale.CHINA);
        for(int i=0;i<Math.min(shown,items.size());i++){
            JSONObject m=items.get(i);String id=m.optString("id");
            LinearLayout p=panel();
            TextView name=text(shortTitle(m.optString("text")),16,INK,true);
            name.setMaxLines(2);name.setEllipsize(TextUtils.TruncateAt.END);add(p,name,0);
            add(p,small(fmt.format(new Date(m.optLong("time")))+"    "+m.optString("name")+
                    (m.has("speed")?"  ·  "+m.optInt("speed")+"%":"")),5);
            playerRow(p,audio(id));
            LinearLayout bar=row();
            flex(bar,button("导出",BLUE,()->export(id)),0,-2);
            flex(bar,button("裁剪",INK,()->trim(m)),6,-2);
            flex(bar,button("转录",INK,()->submit("asr",m)),6,-2);
            flex(bar,button("更多",INK,()->more(m)),6,-2);
            add(p,bar,10);
        }
        if(items.size()>shown)add(body,button("加载更多",BLUE,()->{int y=scroll.getScrollY();shown+=15;show(1);scroll.post(()->scroll.scrollTo(0,y));}),12);
    }
    private void more(JSONObject m){
        String id=m.optString("id");List<String> options=new ArrayList<>();
        if(m.has("speed")) {options.add("加载配音设置");options.add("复制台词");}
        if(Models.supportsDots())options.add("设为参考音色");
        options.add("音频分析");
        options.add("删除作品");
        new AlertDialog.Builder(this).setTitle("作品操作").setItems(options.toArray(new String[0]),(d,n)->{
            switch(options.get(n)){
                case "复制台词": copy(m.optString("text"));break;
                case "加载配音设置":
                    if(m.optBoolean("dots")&&(!Models.installed(this,0)||
                            ((m.optInt("speed")!=100||!m.optString("style").isEmpty())&&!Models.installed(this,1)))){
                        toast("请先导入作品所用的 DotTTS 模型");show(2);return;
                    }
                    message="已加载配音设置";load(m);show(0);break;
                case "设为参考音色": useReference(id);break;
                case "音频分析":
                    String[] metrics=new String[1];
                    files("正在分析音频",()->metrics[0]=Wave.analyze(audio(id)),
                            ()->new AlertDialog.Builder(this).setTitle("音频分析").setMessage(metrics[0])
                                    .setPositiveButton("关闭",null).show());
                    break;
                case "删除作品":
                    if(busy()){toast("请先等任务完成");return;}
                    confirm("删除这段音频和设置？",()->{
                        stopPlay();
                        if(!audio(id).delete()){toast("删除失败");return;}
                        Library.file(this,id,".json").delete();
                        if(id.equals(ref)){ref="";transcript="";}
                        message="";show(1);
                    });break;
            }
        }).show();
    }
    private void useReference(String id){
        if(!Models.installed(this,0)){toast("请先导入 MeanFlow 模型");show(2);return;}
        JSONObject m=meta(id);long len=m.optLong("duration");
        if(len<1000||len>12000){toast("请选择或裁剪为 1 至 12 秒的参考音频");return;}
        ref=id;transcript=m.has("speed")?m.optString("text"):"";
        if(!dots) switchModel(true);else show(0);
    }
    private void confirm(String s,Runnable yes){
        new AlertDialog.Builder(this).setMessage(s).setNegativeButton("取消",null)
                .setPositiveButton("删除",(d,w)->yes.run()).show();
    }
    private void switchModel(boolean useDots){
        dots=useDots;style="";speed=100;pause=160;preset=0;
        message="";show(0);
    }
    private void models(){
        android.app.ActivityManager.MemoryInfo mem=Models.memory(this);
        if(mem.totalMem>0)add(body,small(String.format(Locale.CHINA,"当前可用内存 %.1f GB  /  总内存 %.1f GB",mem.availMem/1e9,mem.totalMem/1e9)),10);
        LinearLayout p=panel();
        title(p,"轻量中文",text("内置",13,GREEN,true));
        add(p,small("Kokoro  ·  约 125 MB\n两种女声、两种男声，支持语速和句间停顿。"),7);
        add(p,button(dots?"使用轻量配音":"当前使用中",dots?BLUE:GREEN,()->switchModel(false)),12);
        p=panel();title(p,"中文转录",text("内置",13,GREEN,true));
        add(p,small("Zipformer  ·  约 26 MB\n在作品页转录最长 2 分钟的中文 WAV。"),7);
        if(Models.supportsDots()){
            for(int k=0;k<2;k++){
                int i=k;boolean present=Models.installed(this,i);
                p=panel();
                title(p,Models.NAMES[i],text(present?"已导入":"可选",13,present?GREEN:MUTED,true));
                add(p,small(i==0?"约 2.97 GB  ·  原声生成与参考音色克隆":"约 2.96 GB  ·  语气与语速编辑，需搭配 MeanFlow"),7);
                add(p,small(Models.FILES[i]),5);
                LinearLayout bar=row();add(p,bar,10);
                if(!present)flex(bar,button("从手机导入",BLUE,()->pick(i==0?MF:EDIT)),0,-2);
                else {
                    if(i==0) flex(bar,button(dots?"当前使用中":"使用 DotTTS",dots?GREEN:BLUE,()->switchModel(true)),0,-2);
                    flex(bar,button("移除模型",DANGER,()->{
                        if(busy()){toast("请等待当前任务完成");return;}
                        confirm("移除应用里的 "+Models.NAMES[i]+" 文件？手机里的源文件和作品会保留。",()->{
                            if(!Models.path(this,i).delete()){toast("无法移除");return;}
                            if(dots){if(i==0)dots=false;speed=100;style="";preset=0;} show(2);
                        });
                    }),i==0?6:0,-2);
                }
            }
            add(body,small("DotTTS 为实验功能。两份模型分步加载，运行前检查可用内存。内存紧张时请使用轻量中文。"),12);
        }
        add(body,small("即声配音  0.1.0   ·   本地离线版"),18);
    }

    private void stopPlay(){
        if(ticker!=null)ui.removeCallbacks(ticker);
        if(player!=null){player.release();player=null;}
        if(playing!=null){playing.setText("播放");playing=null;}
        if(position!=null){position.setProgress(0);position=null;}
    }
    private void playerRow(LinearLayout p,File file){
        playerRow(p,file,null,null);
    }
    private void playerRow(LinearLayout p,File file,SeekBar from,SeekBar to){
        LinearLayout line=row();
        TextView play=button("播放",GREEN,()->{});
        SeekBar seek=new SeekBar(this);seek.setContentDescription("播放进度");
        TextView duration=small("–");
        try{int n=(int)Wave.duration(file);duration.setText(stamp(n));seek.setMax(n);}catch(IOException ignored){}
        line.addView(play,lp(58,42));flex(line,seek,3,40);line.addView(duration);
        add(p,line,12);
        seek.setOnSeekBarChangeListener(new SeekBar.OnSeekBarChangeListener(){
            public void onProgressChanged(SeekBar s,int n,boolean user){
                if(user&&playing==play&&player!=null)player.seekTo(Math.max(startMs,Math.min(endMs,n)));
            }
            public void onStartTrackingTouch(SeekBar b){}
            public void onStopTrackingTouch(SeekBar b){}
        });
        click(play,()->{
            if(playing==play){stopPlay();return;}
            int requested=seek.getProgress();
            stopPlay();
            try{
                player=new MediaPlayer();
                playing=play;position=seek;
                player.setDataSource(file.getAbsolutePath());
                player.setOnErrorListener((m,a,b)->{stopPlay();toast("无法播放这段音频");return true;});
                player.setOnCompletionListener(m->{if(player==m)stopPlay();});
                player.prepare();
                startMs=from==null?requested:from.getProgress();
                endMs=to==null?player.getDuration():to.getProgress();
                if(startMs>=endMs){stopPlay();return;}
                player.seekTo(startMs,MediaPlayer.SEEK_CLOSEST);
                player.start();play.setText("停止");
                ticker=new Runnable(){
                    public void run(){
                        if(player==null||playing!=play)return;
                        int at=player.getCurrentPosition();seek.setProgress(at);
                        if(at>=endMs){stopPlay();return;}
                        ui.postDelayed(this,80);
                    }
                };ui.post(ticker);
            }catch(Exception e){stopPlay();toast("无法播放，请检查文件格式");}
        });
    }
    private void trim(JSONObject m){
        stopPlay();
        File source=audio(m.optString("id"));
        int duration=(int)m.optLong("duration");
        if(duration<200){toast("音频过短");return;}
        LinearLayout panel=column();panel.setPadding(dp(20),dp(12),dp(20),dp(4));
        SeekBar a=new SeekBar(this),b=new SeekBar(this);
        a.setMax(duration);b.setMax(duration);b.setProgress(duration);
        a.setContentDescription("起点");b.setContentDescription("终点");
        final float[][] peaks={null};
        View chart=new View(this){
            final Paint pen=new Paint(Paint.ANTI_ALIAS_FLAG);
            protected void onDraw(Canvas c){
                if(peaks[0]==null)return;
                float mid=getHeight()/2f;
                float step=getWidth()/(float)peaks[0].length;
                pen.setStrokeWidth(step*.66f);
                for(int i=0;i<peaks[0].length;i++){
                    float x=(i+.5f)*step,y=Math.max(dp(1),mid*peaks[0][i]);
                    float at=duration*(x/getWidth());
                    pen.setColor(at<a.getProgress()||at>b.getProgress()?BORDER:GREEN);
                    c.drawLine(x,mid-y,x,mid+y,pen);
                }
            }
        };
        panel.addView(chart,lp(-1,76));
        disk.execute(()->{
            try{float[] data=Wave.peaks(source,100);ui.post(()->{peaks[0]=data;chart.invalidate();});}
            catch(Exception ignored){}
        });
        TextView range=small("起点  0:00.0     终点  "+stamp(duration));
        add(panel,range,8); panel.addView(a,lp(-1,42));panel.addView(b,lp(-1,42));
        SeekBar.OnSeekBarChangeListener move=new SeekBar.OnSeekBarChangeListener(){
            public void onProgressChanged(SeekBar s,int v,boolean user){
                if(!user)return;stopPlay();
                if(s==a&&v>b.getProgress()-100)a.setProgress(b.getProgress()-100);
                if(s==b&&v<a.getProgress()+100)b.setProgress(a.getProgress()+100);
                range.setText(String.format(Locale.ROOT,"起点  %s     终点  %s",stamp(a.getProgress()),stamp(b.getProgress())));
                chart.invalidate();
            }
            public void onStartTrackingTouch(SeekBar s){}
            public void onStopTrackingTouch(SeekBar s){}
        };a.setOnSeekBarChangeListener(move);b.setOnSeekBarChangeListener(move);
        playerRow(panel,source,a,b);
        AlertDialog dialog=new AlertDialog.Builder(this).setTitle("裁剪音频").setView(panel).setNegativeButton("取消",null)
                .setPositiveButton("另存为作品",(d,w)->{
                    int start=a.getProgress(),end=b.getProgress();
                    files("正在裁剪",()->{
                        File out=File.createTempFile("clip",".wav",getCacheDir());
                        try{
                            Wave.trim(source,out,start,end);
                            Library.commit(this,out,new JSONObject().put("text","裁剪 · "+shortTitle(m.optString("text"))).put("name","裁剪片段"));
                        }finally{out.delete();}
                    },()->show(1));
                }).create();
        dialog.setOnDismissListener(d->stopPlay());dialog.show();
    }
    private void pick(int type){
        if(busy()){toast("请等待当前任务完成");return;}
        Intent i=new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                .setType(type>=MF?"*/*":"audio/*");
        try{startActivityForResult(i,type);}catch(Exception e){error(e);}
    }
    private void export(String id){
        if(busy()){toast("请等待当前任务完成");return;}
        exportId=id;prefs.edit().putString("export",id).apply();
        Intent i=new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                .setType("audio/wav").putExtra(Intent.EXTRA_TITLE,"即声配音-"+id+".wav");
        try{startActivityForResult(i,EXPORT);}catch(Exception e){error(e);}
    }
    private interface FileJob { void run() throws Exception; }
    private void files(String label,FileJob run,Runnable finish){
        if(busy()){toast("请等待当前任务完成");return;}
        fileTask=label;paintStatus();ui.removeCallbacks(poll);ui.postDelayed(poll,400);
        disk.execute(()->{
            try{
                run.run();
                ui.post(()->{fileTask="";if(!isDestroyed()){message="";finish.run();paintStatus();}});
            }catch(Exception e){ui.post(()->{fileTask="";if(!isDestroyed())error(e);});}
        });
    }
    @Override protected void onActivityResult(int request,int result,Intent data){
        super.onActivityResult(request,result,data);
        if(result!=RESULT_OK||data==null||data.getData()==null)return;
        Uri uri=data.getData();
        if(request==EXPORT){
            File wav=audio(exportId);
            files("正在导出",()->Library.copy(new FileInputStream(wav),getContentResolver().openOutputStream(uri),Long.MAX_VALUE),
                    ()->toast("已导出 WAV")); return;
        }
        if(request==MF||request==EDIT){
            int index=request-MF;
            files("正在导入模型",()->Models.importModel(this,uri,index,n->fileTask="正在校验 "+Models.NAMES[index]+"   "+n+"%"),
                    ()->{toast("模型导入完成");show(2);}); return;
        }
        if(request!=OPEN&&request!=REF)return;
        JSONObject imported=new JSONObject();
        files("正在导入音频",()->{
            File out=File.createTempFile("import",".wav",getCacheDir());
            try {
                Library.copy(getContentResolver().openInputStream(uri),new FileOutputStream(out),100_000_000);
                long duration=Wave.duration(out);
                if(request==REF&&(duration<1000||duration>12000))throw new IOException("参考音频请选 1 至 12 秒的 WAV，也可以在作品页先裁剪");
                String name="导入音频";
                try(android.database.Cursor cur=getContentResolver().query(uri,new String[]{android.provider.OpenableColumns.DISPLAY_NAME},null,null,null)){
                    if(cur!=null&&cur.moveToFirst()&&cur.getString(0)!=null)name=cur.getString(0);
                }
                Library.commit(this,out,imported.put("text",shortTitle(name)).put("name","导入 WAV"));
            }finally{out.delete();}
        },()->{if(request==REF)useReference(imported.optString("id"));else show(1);});
    }
}
