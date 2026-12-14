package cn.jisheng.voice;

import android.app.Activity;
import android.content.*;
import android.database.Cursor;
import android.graphics.Insets;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.OpenableColumns;
import android.view.View;
import android.view.WindowInsets;
import android.webkit.*;
import android.window.OnBackInvokedDispatcher;
import org.json.*;
import java.io.*;
import java.nio.file.Files;
import java.util.*;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public final class MainActivity extends Activity {
    static final String ORIGIN = "https://appassets.androidplatform.net";
    static final String PAGE = ORIGIN + "/ui/index.html";
    static final String POLICY = "default-src 'none'; script-src 'self'; style-src 'self'; " +
            "font-src 'self'; media-src 'self'; img-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";
    private static final int PICK_FILE = 41;
    private static final long MAX_WAVE = 100_000_000L;
    private static final ExecutorService files = Executors.newSingleThreadExecutor();
    private static volatile boolean fileBusy;
    private WebView web;
    private WebMessagePort port;
    private SharedPreferences prefs;
    private int pickerId;
    private String pickerKind;
    private String exportId;
    private String job;

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        prefs = getSharedPreferences("studio", MODE_PRIVATE);
        job = prefs.getString("job", "");
        if (state != null) {
            pickerKind = state.getString("picker");
            exportId = state.getString("export");
        }
        web = new WebView(this);
        web.setBackgroundColor(0xff131920);
        getWindow().getDecorView().setSystemUiVisibility(0);
        if (Build.VERSION.SDK_INT >= 30) {
            getWindow().setDecorFitsSystemWindows(false);
            web.setOnApplyWindowInsetsListener((view, insets) -> {
                Insets safe = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout()
                        | WindowInsets.Type.ime());
                view.setPadding(safe.left, safe.top, safe.right, safe.bottom);
                return insets;
            });
        }
        setContentView(web);
        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setJavaScriptCanOpenWindowsAutomatically(false);
        settings.setSupportMultipleWindows(false);
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                return true;
            }
            @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                if (request.isForMainFrame() && !PAGE.equals(request.getUrl().toString())) return denied();
                return asset(request.getUrl(), request.getMethod(), request.getRequestHeaders().get("Range"));
            }
            @Override public void onPageFinished(WebView view, String url) {
                if (!PAGE.equals(url) || !PAGE.equals(view.getUrl())) return;
                if (port != null) port.close();
                WebMessagePort[] pair = view.createWebMessageChannel();
                port = pair[0];
                port.setWebMessageCallback(new WebMessagePort.WebMessageCallback() {
                    @Override public void onMessage(WebMessagePort port, WebMessage message) {
                        if (PAGE.equals(web.getUrl())) dispatch(message.getData());
                    }
                });
                view.postWebMessage(new WebMessage("jisheng-host", new WebMessagePort[]{pair[1]}), Uri.parse(ORIGIN));
            }
        });
        web.loadUrl(PAGE);
        if (Build.VERSION.SDK_INT >= 33) {
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(
                    OnBackInvokedDispatcher.PRIORITY_DEFAULT,this::back);
        }
    }

    WebResourceResponse asset(Uri uri, String method, String range) {
        if (!"GET".equals(method) || !"https".equals(uri.getScheme()) ||
                !"appassets.androidplatform.net".equals(uri.getEncodedAuthority())) return denied();
        String path = uri.getPath();
        if (path == null) return denied();
        try {
            switch(path) {
                case "/ui/index.html": return uiAsset("index.html","text/html");
                case "/ui/app.js": return uiAsset("app.js","application/javascript");
                case "/ui/phone-dialog.js": return uiAsset("phone-dialog.js","application/javascript");
                case "/ui/app.css": return uiAsset("app.css","text/css");
                case "/ui/phone-dialog.css": return uiAsset("phone-dialog.css","text/css");
                case "/ui/ui.ttf": return uiAsset("ui.ttf","font/ttf");
                default:
                    if (path.matches("/audio/[A-Za-z0-9_-]{1,100}\\.wav")) {
                        File sound = take(path.substring(7,path.length()-4));
                        return waveResponse(sound,range);
                    }
            }
        } catch(IOException | IllegalArgumentException ignored) {
            return denied();
        }
        return denied();
    }

    private WebResourceResponse uiAsset(String name, String mime) throws IOException {
        Map<String,String> headers = new HashMap<>();
        headers.put("Content-Security-Policy",POLICY);
        headers.put("X-Content-Type-Options","nosniff");
        return new WebResourceResponse(mime,"UTF-8",200,"OK",
                headers,getAssets().open("web/"+name));
    }

    private static WebResourceResponse denied() {
        return new WebResourceResponse("text/plain","UTF-8",404,"Not Found",
                Collections.emptyMap(), new ByteArrayInputStream(new byte[0]));
    }

    private static WebResourceResponse waveResponse(File sound, String range) throws IOException {
        long full = sound.length(), start = 0, end = full - 1;
        if (range != null) {
            if (!range.matches("bytes=(?:[0-9]{1,12}-[0-9]{0,12}|-[0-9]{1,12})")) return badRange(full);
            String[] limits = range.substring(6).split("-", -1);
            if (limits[0].isEmpty()) start = Math.max(0,full - Long.parseLong(limits[1]));
            else {
                start = Long.parseLong(limits[0]);
                if (!limits[1].isEmpty()) end = Math.min(end,Long.parseLong(limits[1]));
            }
            if (start > end) return badRange(full);
        }
        FileInputStream input = new FileInputStream(sound);
        try { input.getChannel().position(start); }
        catch(IOException e) { input.close(); throw e; }
        final long length = end - start + 1;
        InputStream limited = new FilterInputStream(input) {
            long remaining = length;
            @Override public int read() throws IOException {
                if (remaining == 0) return -1;
                int value = in.read();
                if (value >= 0) remaining--;
                return value;
            }
            @Override public int read(byte[] b, int off, int len) throws IOException {
                if (len == 0) return 0;
                if (remaining == 0) return -1;
                int count = in.read(b,off,(int)Math.min(len,remaining));
                if (count > 0) remaining -= count;
                return count;
            }
            @Override public long skip(long n) throws IOException {
                long count = in.skip(Math.min(n,remaining));
                remaining -= count;
                return count;
            }
            @Override public int available() throws IOException {
                return (int)Math.min(in.available(),remaining);
            }
        };
        Map<String,String> headers = new HashMap<>();
        headers.put("Content-Length",Long.toString(length));
        headers.put("Accept-Ranges","bytes");
        headers.put("Cache-Control","no-store");
        if (range != null) headers.put("Content-Range","bytes "+start+"-"+end+"/"+full);
        return new WebResourceResponse("audio/wav",null,range == null ? 200 : 206,
                range == null ? "OK" : "Partial Content",headers,limited);
    }

    private static WebResourceResponse badRange(long length) {
        return new WebResourceResponse("audio/wav",null,416,"Range Not Satisfiable",
                Collections.singletonMap("Content-Range","bytes */"+length),new ByteArrayInputStream(new byte[0]));
    }

    private File take(String id) throws IOException {
        if (!id.matches("[A-Za-z0-9_-]{1,100}")) throw new IOException("无效的作品编号");
        File wav = Library.file(this,id,".wav");
        if (!wav.isFile() || !Library.file(this,id,".json").isFile()) throw new IOException("作品不存在");
        return wav;
    }

    private void dispatch(String message) {
        if (message == null || message.length() > 20_000) return;
        int id = 0;
        try {
            JSONObject call = new JSONObject(message);
            id = call.getInt("id");
            JSONObject data = call.optJSONObject("payload");
            if (data == null) data = new JSONObject();
            String action = call.getString("action");
            switch(action) {
                case "start": reply(id,start(data),null); break;
                case "job": reply(id,jobStatus(data.getString("id")),null); break;
                case "cancel":
                    if (job.isEmpty() || !job.equals(data.getString("id"))) throw new IOException("任务已结束");
                    startService(new Intent(this,RenderService.class).setAction("cancel").putExtra("job",job));
                    reply(id,new JSONObject(),null);
                    break;
                case "pick": pick(id,data); break;
                case "copy":
                    getSystemService(ClipboardManager.class).setPrimaryClip(ClipData.newPlainText("台词",data.getString("text")));
                    reply(id,new JSONObject(),null);
                    break;
                default:
                    final int requestId = id;
                    final JSONObject payload = data;
                    final String activeJob = job;
                    if ("trim".equals(action) || "delete".equals(action) || "removeModel".equals(action)) {
                        ensureIdle();
                        runFile(id,()->diskAction(action,payload,activeJob));
                    } else {
                        files.execute(()->{
                            try { reply(requestId,diskAction(action,payload,activeJob),null); }
                            catch(Exception e) { reply(requestId,null,e); }
                        });
                    }
            }
        } catch(Exception e) { reply(id,null,e); }
    }

    private void reply(int id, JSONObject result, Exception error) {
        runOnUiThread(()->{
            if (port == null || isDestroyed() || id <= 0) return;
            try {
                JSONObject response = new JSONObject().put("id",id);
                if (error == null) response.put("result",result);
                else {
                    String detail = error.getMessage() == null ? "操作失败" : error.getMessage();
                    response.put("error",detail.substring(0,Math.min(240,detail.length())));
                    android.util.Log.w("Jisheng","界面操作失败",error);
                }
                port.postMessage(new WebMessage(response.toString()));
            } catch(JSONException | IllegalStateException e) {
                android.util.Log.w("Jisheng","无法返回界面状态",e);
            }
        });
    }

    private JSONObject diskAction(String action, JSONObject data, String activeJob) throws Exception {
        switch(action) {
            case "state":
                JSONArray modelList = new JSONArray();
                if (Models.supportsDots()) {
                    for (int i=0;i<Models.NAMES.length;i++)
                        modelList.put(new JSONObject().put("name",Models.NAMES[i]).put("installed",Models.installed(this,i)));
                }
                return new JSONObject().put("models",modelList).put("takes",new JSONArray(Library.takes(this)))
                        .put("speakers",new JSONArray(Arrays.asList(LiteEngine.VOICES)))
                        .put("voiceLibrary",Library.read(voiceFile()))
                        .put("draft",Library.read(draftFile())).put("job",activeJob).put("engine",true);
            case "voiceLibrary":
                Library.save(voiceFile(),validateVoices(data));
                return new JSONObject();
            case "draft":
                JSONObject normalized = normalize(data);
                for (String key : new String[]{"design","clone"}) {
                    JSONObject form=data.optJSONObject(key);
                    if (form!=null) normalized.put(key,studioSettings(key,form,false));
                }
                Library.save(draftFile(),normalized);
                return new JSONObject();
            case "analyze": return new JSONObject().put("text",Wave.analyze(take(data.getString("id"))));
            case "peaks":
                JSONArray peaks = new JSONArray();
                for(float peak:Wave.peaks(take(data.getString("id")),100)) peaks.put(peak);
                return new JSONObject().put("peaks",peaks);
            case "trim":
                File source = take(data.getString("id"));
                File clip = File.createTempFile("clip",".wav",getCacheDir());
                try {
                    Wave.trim(source,clip,data.getLong("start"),data.getLong("end"));
                    JSONObject meta = Library.read(Library.file(this,data.getString("id"),".json"));
                    Library.commit(this,clip,new JSONObject().put("name","裁剪片段").put("text","裁剪 · "+meta.optString("text")));
                    return new JSONObject();
                } finally { Files.deleteIfExists(clip.toPath()); }
            case "delete":
                String id = data.getString("id");
                Files.delete(take(id).toPath());
                Files.deleteIfExists(Library.file(this,id,".json").toPath());
                return new JSONObject();
            case "removeModel":
                int index = data.getInt("index");
                if(index < 0 || index >= Models.FILES.length) throw new IOException("无效模型");
                Files.delete(Models.path(this,index).toPath());
                return new JSONObject();
            default: throw new IOException("不支持此操作");
        }
    }

    private File draftFile() { return new File(getFilesDir(),"draft.json"); }
    private File voiceFile() { return new File(getFilesDir(),"voices.json"); }

    static JSONObject validateVoices(JSONObject data) throws Exception {
        JSONObject library = new JSONObject();
        for (String key : new String[]{"lite","dots"}) {
            JSONArray rows = data.getJSONArray(key);
            Set<Object> seen = new HashSet<>();
            JSONArray result = new JSONArray();
            for (int i=0; i<rows.length(); i++) {
                JSONObject row = rows.getJSONObject(i);
                JSONObject item = new JSONObject();
                Object id;
                if ("lite".equals(key)) {
                    id = bounded(row.getInt("id"),0,LiteEngine.VOICES.length-1);
                } else {
                    String ref = row.getString("id");
                    if (!ref.matches("[A-Za-z0-9_-]{1,100}")) throw new IOException("参考音频编号无效");
                    id = ref;
                    item.put("transcript",limit(row.optString("transcript"),260));
                }
                String name = limit(row.getString("name").trim(),20);
                if (!seen.add(id) || name.isEmpty()) throw new IOException("音色重复或名称为空");
                result.put(item.put("id",id).put("name",name).put("hidden",row.getBoolean("hidden")));
            }
            library.put(key,result);
        }
        return library;
    }
    private static JSONObject normalize(JSONObject data) throws Exception {
        return new JSONObject().put("text",limit(data.optString("text"),1500))
                .put("voice",bounded(data.optInt("voice",0),0,LiteEngine.VOICES.length-1))
                .put("speed",bounded(data.optInt("speed",100),80,130))
                .put("pause",bounded(data.optInt("pause",160),0,800))
                .put("preset",bounded(data.optInt("preset",0),-1,Script.PRESETS.length-1))
                .put("dots",data.optBoolean("dots"))
                .put("refId",limit(data.optString("refId"),100))
                .put("transcript",limit(data.optString("transcript"),260))
                .put("style",limit(data.optString("style"),80));
    }
    private static String limit(String value,int length) throws IOException {
        if(value.length()>length || value.indexOf('\0')>=0) throw new IOException("输入文字超过限制或含无效字符");
        return value;
    }
    static JSONObject studioSettings(String kind, JSONObject data, boolean render) throws Exception {
        boolean design="design".equals(kind);
        if (!design && !"clone".equals(kind)) throw new IOException("无效的声音任务");
        String text=limit(data.optString("text"),80);
        JSONObject meta=new JSONObject().put("kind",kind).put("text",text)
                .put("name",design?"音色设计":"声音克隆");
        if (render && !text.codePoints().anyMatch(Character::isLetterOrDigit))
            throw new IOException("请填写要朗读的台词");
        if (design) {
            String desc=limit(data.optString("description"),180);
            if (render && desc.trim().isEmpty()) throw new IOException("请填写音色描述");
            meta.put("description",desc);
        } else {
            String ref=limit(data.optString("refId"),100);
            String transcript=limit(data.optString("transcript"),260);
            if (render && (ref.isEmpty() || transcript.trim().isEmpty()))
                throw new IOException("请选择参考录音并填写原话");
            meta.put("refId",ref).put("transcript",transcript);
        }
        return meta;
    }
    private static int bounded(int value,int min,int max) throws IOException {
        if(value<min || value>max) throw new IOException("配音设置超出范围");
        return value;
    }

    private void ensureIdle() throws IOException {
        if (!job.isEmpty() || fileBusy || pickerKind != null) throw new IOException("请等当前任务完成");
    }

    private JSONObject start(JSONObject request) throws Exception {
        ensureIdle();
        String kind = request.getString("kind");
        JSONObject input = request.getJSONObject("data");
        JSONObject meta;
        if ("asr".equals(kind)) {
            String id = input.getString("id");
            take(id);
            Models.check(this,false);
            meta = new JSONObject().put("id",id);
        } else if ("design".equals(kind) || "clone".equals(kind)) {
            meta=studioSettings(kind,input,true);
            if (!Models.installed(this,Models.FIRE)) throw new IOException("请先导入 FireRedTTS3 Instruct");
            if ("clone".equals(kind)) {
                long duration=Wave.duration(take(meta.getString("refId")));
                if (duration<1000 || duration>12000) throw new IOException("请选择 1 至 12 秒的参考录音");
            }
            Models.check(this,Models.FIRE);
        } else if ("tts".equals(kind)) {
            meta = normalize(input);
            String script = meta.getString("text");
            if (script.trim().isEmpty() || !script.codePoints().anyMatch(Character::isLetterOrDigit))
                throw new IOException("请先输入台词");
            boolean dots = meta.getBoolean("dots");
            Models.check(this,dots);
            String refId = meta.getString("refId");
            boolean reference = dots && !refId.isEmpty();
            if (dots) {
                if (!Models.installed(this,0)) throw new IOException("请先导入 MeanFlow");
                if (!Models.installed(this,1) && (meta.getInt("speed")!=100 || !meta.getString("style").isEmpty()))
                    throw new IOException("请先导入 DotTTS Edit");
                if (reference) take(refId);
            }
            String name = limit(input.optString("voiceName").trim(),20);
            if (name.isEmpty()) name = dots ? (reference?"参考音色":"模型默认") : LiteEngine.VOICES[meta.getInt("voice")];
            meta.put("reference",reference).put("name",name);
        } else throw new IOException("无效任务");
        job = Library.newId();
        prefs.edit().putString("job",job).putLong("submitted",System.currentTimeMillis()).apply();
        try {
            startForegroundService(new Intent(this,RenderService.class).setAction(kind).putExtra("job",job)
                    .putExtra("meta",meta.toString()));
            return new JSONObject().put("id",job);
        } catch(Exception e) { clearJob(); throw e; }
    }

    private JSONObject jobStatus(String id) throws JSONException {
        JSONObject status = Library.read(Library.status(this));
        if (id.equals(status.optString("job"))) {
            if (!"busy".equals(status.optString("state"))) {
                if (id.equals(job)) clearJob();
                return status;
            }
            if (System.currentTimeMillis()-status.optLong("updated") <= 25000 && id.equals(job)) return status;
        } else if (id.equals(job) && System.currentTimeMillis()-prefs.getLong("submitted",0) <= 25000) {
            return new JSONObject().put("state","busy").put("info","正在准备本地引擎");
        }
        if (id.equals(job)) clearJob();
        return new JSONObject().put("state","error").put("info","任务已中断，请检查可用内存后重试");
    }

    private void clearJob() { job = ""; prefs.edit().remove("job").apply(); }

    private interface Operation { JSONObject run() throws Exception; }
    private void runFile(int id, Operation operation) {
        fileBusy = true;
        files.execute(()->{
            JSONObject result = null;
            Exception failure = null;
            try { result = operation.run(); }
            catch(Exception e) { failure = e; }
            fileBusy = false;
            reply(id,result,failure);
        });
    }

    private static int modelIndex(String kind) {
        switch(kind) {
            case "mf": return 0;
            case "edit": return 1;
            case "fire": return Models.FIRE;
            default: return -1;
        }
    }
    private void pick(int id, JSONObject data) throws Exception {
        ensureIdle();
        String kind = data.getString("kind");
        Intent picker;
        if ("export".equals(kind)) {
            exportId = data.getString("id");
            take(exportId);
            picker = new Intent(Intent.ACTION_CREATE_DOCUMENT).setType("audio/wav")
                    .putExtra(Intent.EXTRA_TITLE,"即声配音-"+exportId+".wav");
        } else if (modelIndex(kind)>=0) {
            if (!Models.supportsDots()) throw new IOException("此模型需要 64 位 ARM 手机");
            picker = new Intent(Intent.ACTION_OPEN_DOCUMENT).setType("*/*");
        } else if ("wav".equals(kind) || "ref".equals(kind)) {
            picker = new Intent(Intent.ACTION_OPEN_DOCUMENT).setType("audio/*");
        } else throw new IOException("无效文件操作");
        pickerId = id;
        pickerKind = kind;
        try { startActivityForResult(picker.addCategory(Intent.CATEGORY_OPENABLE),PICK_FILE); }
        catch(Exception e) { pickerKind = null; throw e; }
    }

    @Override protected void onActivityResult(int request,int result,Intent data) {
        super.onActivityResult(request,result,data);
        if (request != PICK_FILE || pickerKind == null) return;
        String kind = pickerKind;
        String exported = exportId;
        int id = pickerId;
        pickerKind = null;
        if (result != RESULT_OK || data == null || data.getData() == null) {
            try { reply(id,new JSONObject().put("cancelled",true),null); }
            catch(JSONException ignored) {}
            return;
        }
        Uri uri = data.getData();
        runFile(id,()->{
            if ("export".equals(kind)) {
                Library.copy(new FileInputStream(take(exported)),getContentResolver().openOutputStream(uri),Long.MAX_VALUE);
                return new JSONObject();
            }
            if (modelIndex(kind)>=0) {
                Models.importModel(this,uri,modelIndex(kind),progress->{});
                return new JSONObject();
            }
            return importWave(uri,"ref".equals(kind));
        });
    }

    private JSONObject importWave(Uri uri, boolean reference) throws Exception {
        File temp = File.createTempFile("import",".wav",getCacheDir());
        try {
            Library.copy(getContentResolver().openInputStream(uri),new FileOutputStream(temp),MAX_WAVE);
            long duration = Wave.duration(temp);
            if (reference && (duration < 1000 || duration > 12000))
                throw new IOException("参考音频请选 1 至 12 秒的 WAV");
            String name = "导入音频";
            try(Cursor cursor = getContentResolver().query(uri,new String[]{OpenableColumns.DISPLAY_NAME},null,null,null)) {
                if (cursor != null && cursor.moveToFirst() && cursor.getString(0) != null) name = cursor.getString(0);
            }
            JSONObject meta = new JSONObject().put("text",name.substring(0,Math.min(name.length(),150))).put("name","导入 WAV");
            Library.commit(this,temp,meta);
            return new JSONObject().put("id",meta.getString("id"));
        } finally { Files.deleteIfExists(temp.toPath()); }
    }

    @Override protected void onSaveInstanceState(Bundle out) {
        out.putString("picker",pickerKind);
        out.putString("export",exportId);
        super.onSaveInstanceState(out);
    }
    @Override protected void onPause() { web.onPause(); super.onPause(); }
    @Override protected void onResume() { super.onResume(); web.onResume(); }
    // The dispatcher above handles gestures on API 33 and later. Older devices use this callback.
    @android.annotation.SuppressLint("GestureBackNavigation")
    @Override public void onBackPressed() { back(); }
    private void back() {
        web.evaluateJavascript("window.jishengCloseDialog && window.jishengCloseDialog()",result->{
            if (!"true".equals(result)) finish();
        });
    }
    @Override protected void onDestroy() {
        if (port != null) { port.close(); port = null; }
        web.destroy();
        super.onDestroy();
    }
}
