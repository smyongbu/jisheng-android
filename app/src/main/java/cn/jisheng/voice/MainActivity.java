package cn.jisheng.voice;

import android.Manifest;
import android.app.Activity;
import android.content.*;
import android.content.pm.PackageManager;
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
import android.widget.FrameLayout;
import org.json.*;
import java.io.*;
import java.nio.ByteBuffer;
import java.nio.charset.*;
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
    private static final int RECORD_PERMISSION = 42;
    private static final long MAX_WAVE = 100_000_000L;
    private static final ExecutorService files = Executors.newSingleThreadExecutor();
    private static final ExecutorService recognition = Executors.newSingleThreadExecutor();
    private static volatile String recognitionSource;
    private static volatile boolean fileBusy;
    private WebView web;
    private WebMessagePort port;
    private RenderQueue queue;
    private int pickerId;
    private String pickerKind;
    private boolean pickerFolder;
    private boolean scanOnly;
    private volatile Uri scannedFile;
    private volatile int scannedIndex = -1;
    private String exportId;
    private int permissionRequest;
    private int recordingLimitMillis;
    private boolean resumed;
    private boolean keyboardVisible;
    private VoiceRecorder recorder;
    private record DenoisePreview(String id, File file, String text) {}
    private volatile DenoisePreview denoisePreview;

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        queue = RenderQueue.get(this);
        if (state != null) {
            pickerKind = state.getString("picker");
            pickerFolder = state.getBoolean("pickerFolder");
            scanOnly = state.getBoolean("scanOnly");
            exportId = state.getString("export");
        }
        web = new WebView(this);
        web.setBackgroundColor(0xff131920);
        getWindow().getDecorView().setSystemUiVisibility(0);
        FrameLayout content = new FrameLayout(this);
        content.setBackgroundColor(0xff101218);
        content.addView(web, new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));
        if (Build.VERSION.SDK_INT >= 30) {
            getWindow().setDecorFitsSystemWindows(false);
            content.setOnApplyWindowInsetsListener((view, insets) -> {
                keyboardVisible = insets.isVisible(WindowInsets.Type.ime());
                Insets safe = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout()
                        | WindowInsets.Type.ime());
                view.setPadding(safe.left, safe.top, safe.right, safe.bottom);
                return WindowInsets.CONSUMED;
            });
        }
        setContentView(content);
        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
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
                case "/ui/production.js": return uiAsset("production.js","application/javascript");
                case "/ui/reference.js": return uiAsset("reference.js","application/javascript");
                case "/ui/voice-input.js": return uiAsset("voice-input.js","application/javascript");
                case "/ui/phone-dialog.js": return uiAsset("phone-dialog.js","application/javascript");
                case "/ui/app.css": return uiAsset("app.css","text/css");
                case "/ui/phone-dialog.css": return uiAsset("phone-dialog.css","text/css");
                case "/ui/ui.ttf": return uiAsset("ui.ttf","font/ttf");
                default:
                    if (path.matches("/speakers/([0-9]|1[01])\\.wav")) {
                        String name = path.substring(1);
                        try (android.content.res.AssetFileDescriptor fd = getAssets().openFd(name)) {
                            return waveResponse(fd.getLength(),range,()->getAssets().open(name));
                        }
                    }
                    if (path.matches("/audio/[A-Za-z0-9_-]{1,100}\\.wav")) {
                        String id = path.substring(7,path.length()-4);
                        DenoisePreview sample = denoisePreview;
                        File sound = sample!=null && sample.id().equals(id) ? sample.file() : take(id);
                        return waveResponse(sound.length(), range, ()->new FileInputStream(sound));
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

    private interface WaveSource { InputStream open() throws IOException; }

    private static WebResourceResponse waveResponse(long full, String range, WaveSource source) throws IOException {
        long start = 0, end = full - 1;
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
        InputStream input = source.open();
        try {
            long offset = 0;
            while (offset < start) {
                long skipped = input.skip(start - offset);
                if (skipped <= 0) throw new EOFException();
                offset += skipped;
            }
        }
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
        if (message == null || message.length() > 60_000) return;
        int id = 0;
        try {
            JSONObject call = new JSONObject(message);
            id = call.getInt("id");
            JSONObject data = call.optJSONObject("payload");
            if (data == null) data = new JSONObject();
            String action = call.getString("action");
            boolean batch = "start".equals(action) && data.has("texts");
            if (!batch && message.length()>20_000 && !"rhythmLibrary".equals(action))
                throw new IOException("请求大小超出限制");
            switch(action) {
                case "start": reply(id,start(data),null); break;
                case "transcribe": transcribe(id,data.getString("id")); break;
                case "job": reply(id,queue.status(data.getString("id")),null); break;
                case "queue": reply(id,queue.snapshot(),null); break;
                case "reorderQueue":
                    queue.reorder(data.getString("id"),data.getString("neighborId"),data.getInt("step"));
                    reply(id,new JSONObject(),null);
                    break;
                case "cancel":
                    String target = data.getString("id");
                    if (queue.cancel(target, data.optBoolean("waiting")))
                        startService(new Intent(this, QueueService.class).putExtra("cancel", target));
                    reply(id,new JSONObject(),null);
                    break;
                case "importScanned":
                    importScanned(id,data);
                    break;
                case "pick": pick(id,data); break;
                case "recordStart":
                    startRecording(id,data.optInt("maxMillis",60_000));
                    break;
                case "recordStop": stopRecording(id,data.optBoolean("cancel"),data.optBoolean("atLimit")); break;
                case "copy":
                    getSystemService(ClipboardManager.class).setPrimaryClip(ClipData.newPlainText("台词",data.getString("text")));
                    reply(id,new JSONObject(),null);
                    break;
                default:
                    final int requestId = id;
                    final JSONObject payload = data;
                    final JSONObject queueState = "state".equals(action) ? queue.snapshot() : null;
                    if ("trim".equals(action) || "joinReference".equals(action) ||
                            "denoisePreview".equals(action) || "denoiseSave".equals(action) ||
                            "delete".equals(action) || "removeModel".equals(action)) {
                        if ("removeModel".equals(action)) ensureIdle();
                        else ensureInputAvailable();
                        if ("delete".equals(action) && (queue.usesAudio(payload.getString("id")) ||
                                payload.getString("id").equals(recognitionSource)))
                            throw new IOException("当前任务或排队任务正在使用这段音频，不能删除");
                        if ("removeModel".equals(action) && payload.getInt("index")==0) {
                            queue.clearModel();
                            stopService(new Intent(this, QueueService.class));
                        }
                        runFile(id,()->diskAction(action,payload,queueState));
                    } else {
                        files.execute(()->{
                            try { reply(requestId,diskAction(action,payload,queueState),null); }
                            catch(Exception e) { reply(requestId,null,e); }
                        });
                    }
            }
        } catch(Exception e) { reply(id,null,e); }
    }

    private void reply(int id, JSONObject result, Exception error) {
        postResponse(id,result,error,null);
    }

    private void postResponse(int id, JSONObject result, Exception error, Integer progress) {
        runOnUiThread(()->{
            if (port == null || isDestroyed() || id <= 0) return;
            try {
                JSONObject response = new JSONObject().put("id",id);
                if (progress != null) response.put("progress",progress);
                else if (error == null) response.put("result",result);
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

    private JSONObject diskAction(String action, JSONObject data, JSONObject queueState) throws Exception {
        switch(action) {
            case "state":
                JSONArray modelList = new JSONArray();
                if (Models.supportsDots()) {
                    for (int i=0;i<Models.NAMES.length;i++)
                        modelList.put(new JSONObject().put("name",Models.NAMES[i]).put("installed",Models.installed(this,i)));
                }
                return queueState.put("models",modelList).put("takes",new JSONArray(Library.takes(this)))
                        .put("speakers",new JSONArray(Arrays.asList(Script.VOICES)))
                        .put("voiceLibrary",Library.read(voiceFile()))
                        .put("rhythmLibrary",Library.read(rhythmFile()))
                        .put("draft",Library.read(draftFile())).put("engine",Models.installed(this,Models.ASR))
                        .put("parallelTranscription",true);
            case "voiceLibrary":
                Library.save(voiceFile(),validateVoices(data));
                return new JSONObject();
            case "rhythmLibrary":
                Library.save(rhythmFile(),validateRhythms(data));
                return new JSONObject();
            case "draft":
                JSONObject normalized = normalize(data);
                if (data.has("edit")) normalized.put("edit",editSettings(data.getJSONObject("edit"),false));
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
                    JSONObject trimmed = new JSONObject().put("name","裁剪片段").put("text","裁剪 · "+meta.optString("text"));
                    Library.commit(this,clip,trimmed);
                    return new JSONObject().put("id",trimmed.getString("id"));
                } finally { Files.deleteIfExists(clip.toPath()); }
            case "joinReference": return joinReference(data.getJSONArray("ids"));
            case "denoisePreview": {
                String sourceId = data.getString("id");
                File original = take(sourceId);
                File sample = File.createTempFile("denoise-",".wav",getCacheDir());
                try {
                    long duration = VoiceDenoise.process(original,sample);
                    String text = Library.read(Library.file(this,sourceId,".json")).optString("text");
                    DenoisePreview previous = denoisePreview;
                    String token = "denoise-" + UUID.randomUUID();
                    denoisePreview = new DenoisePreview(token,sample,text);
                    if (previous!=null) previous.file().delete();
                    return new JSONObject().put("id",token).put("duration",duration);
                } finally {
                    if (denoisePreview==null || !sample.equals(denoisePreview.file())) Files.deleteIfExists(sample.toPath());
                }
            }
            case "denoiseSave":
            case "denoiseDiscard": {
                DenoisePreview sample = denoisePreview;
                if (sample==null || !sample.id().equals(data.getString("id"))) {
                    if ("denoiseDiscard".equals(action)) return new JSONObject();
                    throw new IOException("降噪试听已失效，请重新处理");
                }
                JSONObject result = new JSONObject();
                if ("denoiseSave".equals(action)) {
                    JSONObject meta = new JSONObject().put("name","降噪录音").put("text",sample.text());
                    File copy = File.createTempFile("denoise-save-",".wav",getCacheDir());
                    try {
                        Files.copy(sample.file().toPath(),copy.toPath(),java.nio.file.StandardCopyOption.REPLACE_EXISTING);
                        Library.commit(this,copy,meta);
                    } finally { Files.deleteIfExists(copy.toPath()); }
                    result.put("id",meta.getString("id"));
                }
                denoisePreview = null;
                Files.deleteIfExists(sample.file().toPath());
                return result;
            }
            case "delete":
                String id = data.getString("id");
                JSONArray saved = Library.read(voiceFile()).optJSONArray("dots");
                if (saved!=null) for (int i=0; i<saved.length(); i++)
                    if (id.equals(saved.getJSONObject(i).getString("id")))
                        throw new IOException("这段录音正在用作音色，请先在整段音色设置中删除该音色");
                Files.delete(take(id).toPath());
                Files.deleteIfExists(Library.file(this,id,".json").toPath());
                return new JSONObject();
            case "removeModel":
                int index = data.getInt("index");
                if(index < 0 || index >= Models.FILES.length) throw new IOException("无效模型");
                if (index == Models.ASR) throw new IOException("中文识别模型已内置");
                Files.delete(Models.path(this,index).toPath());
                return new JSONObject();
            default: throw new IOException("不支持此操作");
        }
    }

    private File draftFile() { return new File(getFilesDir(),"draft.json"); }
    private File voiceFile() { return new File(getFilesDir(),"voices.json"); }
    private File rhythmFile() { return new File(getFilesDir(),"rhythms.json"); }

    JSONObject joinReference(JSONArray ids) throws Exception {
        if (ids.length()<2 || ids.length()>6) throw new IOException("请按顺序选择 2 至 6 段录音");
        File[] clips = new File[ids.length()];
        long duration = 0;
        for (int i=0; i<clips.length; i++) {
            clips[i] = take(ids.getString(i));
            duration += Wave.duration(clips[i]);
        }
        if (duration<1000 || duration>12000) throw new IOException("参考录音总时长需为 1 至 12 秒");
        final int rate = 24000;
        float[] combined = new float[rate * 12];
        int position = 0;
        for (File clip : clips) {
            float[] samples = Wave.readMono(clip,rate,12);
            if (position + samples.length > combined.length) throw new IOException("参考录音总时长超过 12 秒");
            System.arraycopy(samples,0,combined,position,samples.length);
            position += samples.length;
        }
        if (position < rate) throw new IOException("参考录音总时长不足 1 秒");
        File temp = File.createTempFile("joined",".wav",getCacheDir());
        try {
            Wave.write(temp,Arrays.copyOf(combined,position),rate);
            JSONObject meta = new JSONObject().put("name","合并录音").put("clips",ids)
                    .put("text","参考录音 · "+clips.length+" 段");
            Library.commit(this,temp,meta);
            return new JSONObject().put("id",meta.getString("id"));
        } finally { Files.deleteIfExists(temp.toPath()); }
    }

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
                    id = bounded(row.getInt("id"),0,Script.VOICES.length-1);
                } else {
                    String ref = row.getString("id");
                    if (!ref.matches("[A-Za-z0-9_-]{1,100}")) throw new IOException("参考音频编号无效");
                    id = ref;
                    item.put("transcript",limit(row.optString("transcript"),260));
                    if (row.has("clips")) {
                        JSONArray clips = row.getJSONArray("clips");
                        if (clips.length()<1 || clips.length()>6) throw new IOException("音色需要 1 至 6 段录音");
                        for (int j=0; j<clips.length(); j++) {
                            if (!(clips.get(j) instanceof String) || !clips.getString(j).matches("[A-Za-z0-9_-]{1,100}"))
                                throw new IOException("录音片段编号无效");
                        }
                        item.put("clips",clips);
                    }
                }
                String name = limit(row.getString("name").trim(),20);
                if (!seen.add(id) || name.isEmpty()) throw new IOException("音色重复或名称为空");
                result.put(item.put("id",id).put("name",name).put("hidden",row.getBoolean("hidden")));
            }
            library.put(key,result);
        }
        return library;
    }
    // JSONObject.getInt silently truncates decimals and wraps long values.
    private static int rhythmNumber(Object value,int min,int max) throws IOException {
        if (!(value instanceof Integer || value instanceof Long))
            throw new IOException("节奏设置需要整数");
        long number = ((Number)value).longValue();
        if (number<min || number>max) throw new IOException("节奏设置超出范围");
        return (int)number;
    }
    static JSONObject validateRhythms(JSONObject data) throws Exception {
        JSONArray rows = data.optJSONArray("rows");
        if (rows==null || rows.length()>64) throw new IOException("节奏列表无效，最多 64 项");
        Set<Integer> seen = new HashSet<>();
        JSONArray result = new JSONArray();
        for (int i=0; i<rows.length(); i++) {
            JSONObject row = rows.optJSONObject(i);
            if (row==null || !(row.opt("hidden") instanceof Boolean))
                throw new IOException("节奏显示设置无效");
            int id = rhythmNumber(row.opt("id"),0,Integer.MAX_VALUE);
            if (!seen.add(id)) throw new IOException("节奏编号重复");
            JSONObject item = new JSONObject().put("id",id).put("hidden",row.getBoolean("hidden"));
            if (id>=Script.PRESETS.length) {
                if (!(row.opt("name") instanceof String) || (row.has("style") && !(row.opt("style") instanceof String)))
                    throw new IOException("节奏名称或提示词无效");
                String name = limit(row.getString("name"),20).trim();
                if (name.codePoints().allMatch(c->Character.isWhitespace(c) || Character.isSpaceChar(c)))
                    throw new IOException("节奏名称不能为空");
                item.put("name",name).put("speed",rhythmNumber(row.opt("speed"),80,145))
                        .put("style",limit(row.optString("style"),80));
            }
            result.put(item);
        }
        JSONObject library = new JSONObject().put("rows",result);
        if (data.has("defaultsVersion"))
            library.put("defaultsVersion",rhythmNumber(data.opt("defaultsVersion"),0,Integer.MAX_VALUE));
        return library;
    }
    static JSONObject normalize(JSONObject data) throws Exception {
        return new JSONObject().put("text",limit(data.optString("text"),1500))
                .put("voice",bounded(data.optInt("voice",0),0,Script.VOICES.length-1))
                .put("speed",bounded(data.optInt("speed",100),80,145))
                .put("pause",0)
                .put("useStyle",data.optBoolean("useStyle",true))
                .put("preset",data.has("preset") ? rhythmNumber(data.opt("preset"),-1,Integer.MAX_VALUE) : 0)
                .put("dots",true)
                .put("fireVoice",false)
                .put("refId",limit(data.optString("refId"),100))
                .put("transcript",limit(data.optString("transcript"),260))
                .put("style",limit(data.optString("style"),80));
    }
    private static String limit(String value,int length) throws IOException {
        if(value.length()>length || value.indexOf('\0')>=0) throw new IOException("输入文字超过限制或含无效字符");
        return value;
    }
    static JSONObject editSettings(JSONObject data,boolean render) throws Exception {
        String source=limit(data.optString("sourceId"),100);
        String job=limit(data.optString("sourceJobId"),100);
        if (!job.isEmpty() && !source.isEmpty()) throw new IOException("只能选择一个音频来源");
        if (!job.isEmpty() && !job.matches("[A-Za-z0-9_-]+")) throw new IOException("原任务编号无效");
        String text=render && !job.isEmpty() ? "" : limit(data.optString("text"),1500);
        String style=limit(data.optString("style"),80);
        int speed=data.has("speed") ? rhythmNumber(data.opt("speed"),80,145) : 100;
        int preset=data.has("preset") ? rhythmNumber(data.opt("preset"),-1,Integer.MAX_VALUE) : -1;
        if (render) {
            if (source.isEmpty() && job.isEmpty()) throw new IOException("请选择要编辑的音频");
            if (job.isEmpty() && !text.codePoints().anyMatch(Character::isLetterOrDigit))
                throw new IOException("请填写音频原话");
            if (style.trim().isEmpty() && speed==100) throw new IOException("请调整语气或语速");
        }
        JSONObject settings=new JSONObject().put("kind","edit").put("name","声音编辑")
                .put("text",text).put("style",style).put("speed",speed).put("preset",preset);
        return job.isEmpty() ? settings.put("sourceId",source) : settings.put("sourceJobId",job);
    }

    JSONObject editRequest(JSONObject input) throws Exception {
        JSONObject meta=editSettings(input,true);
        if (!meta.has("sourceJobId")) {
            take(meta.getString("sourceId"));
            return meta;
        }
        // A task selected in the WebView may already have finished before submission.
        // Pending tasks are checked and snapshotted by RenderQueue.add on this same thread.
        JSONObject source=queue.status(meta.getString("sourceJobId"));
        if ("busy".equals(source.optString("state"))) return meta;
        if (!"ok".equals(source.optString("state")) || source.optString("takeId").isEmpty())
            throw new IOException("原任务不可用，请重新选择音频");
        String id=source.getString("takeId");
        take(id);
        JSONObject original=Library.read(Library.file(this,id,".json"));
        String text=limit(original.optString("text"),1500);
        if (!id.equals(original.optString("id")) || !text.codePoints().anyMatch(Character::isLetterOrDigit))
            throw new IOException("原作品信息不完整，请重新选择音频");
        meta.remove("sourceJobId");
        return meta.put("sourceId",id).put("text",text);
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
            String language=limit(data.optString("language","Chinese"),24);
            if (!language.matches("[A-Za-z]+(?:_[A-Za-z]+)?"))
                throw new IOException("无效的台词语言或方言");
            if (render && (ref.isEmpty() || transcript.trim().isEmpty()))
                throw new IOException("请选择参考录音并填写原话");
            String model = data.optString("cloneModel","instruct");
            Models.studioModel(model);
            meta.put("refId",ref).put("transcript",transcript).put("language",language).put("cloneModel",model);
        }
        return meta;
    }
    private static int bounded(int value,int min,int max) throws IOException {
        if(value<min || value>max) throw new IOException("配音设置超出范围");
        return value;
    }

    private void ensureIdle() throws IOException {
        ensureInputAvailable();
        if (!queue.empty()) throw new IOException("队列运行中，暂时无法更换或移除模型");
    }

    private void ensureInputAvailable() throws IOException {
        if (recorder!=null || permissionRequest!=0) throw new IOException("请先结束录音");
        if (fileBusy || pickerKind != null) throw new IOException("正在处理文件，请稍后再试");
    }

    private void transcribe(int request, String sourceId) throws Exception {
        ensureInputAvailable();
        if (recognitionSource != null || "asr".equals(queue.snapshot().optString("jobKind")))
            throw new IOException("正在转录原话");
        File source = take(sourceId);
        recognitionSource = sourceId;
        var context = getApplicationContext();
        recognition.execute(() -> {
            JSONObject result = null;
            Exception failure = null;
            try {
                Models.check(context, -1);
                result = new JSONObject().put("text", Transcriber.transcribe(context, source));
            } catch (Exception e) {
                failure = e;
            } finally {
                recognitionSource = null;
            }
            reply(request, result, failure);
        });
    }

    private JSONObject start(JSONObject request) throws Exception {
        ensureInputAvailable();
        String kind = request.getString("kind");
        JSONObject input = request.getJSONObject("data");
        JSONObject meta;
        if ("load".equals(kind)) {
            if (!Models.installed(this,0)) throw new IOException("请先导入 DotTTS MeanFlow");
            meta = new JSONObject();
        } else if ("asr".equals(kind)) {
            if (recognitionSource != null) throw new IOException("正在转录原话");
            String id = input.getString("id");
            take(id);
            if (!Models.installed(this,Models.ASR)) throw new IOException("内置中文识别模型不可用");
            meta = new JSONObject().put("id",id);
        } else if ("edit".equals(kind)) {
            meta=editRequest(input);
            if (!Models.installed(this,1)) throw new IOException("请先导入 DotTTS Edit");
        } else if ("design".equals(kind) || "clone".equals(kind)) {
            meta=studioSettings(kind,input,true);
            int index = Models.studioModel(meta.optString("cloneModel","instruct"));
            if (!Models.installed(this,index)) throw new IOException("请先导入 " + Models.NAMES[index]);
            if ("clone".equals(kind)) {
                if (!input.optString("voiceName").isEmpty())
                    throw new IOException("配音已统一使用 DotTTS，请重新打开配音页");
                long duration=Wave.duration(take(meta.getString("refId")));
                if (duration<1000 || duration>12000) throw new IOException("请选择 1 至 12 秒的参考录音");
            }
        } else if ("tts".equals(kind)) {
            meta = normalize(input).put("speed",100).put("style","").put("preset",0).put("useStyle",false);
            if (!Models.installed(this,0)) throw new IOException("请先导入 DotTTS MeanFlow");
            if (!input.optBoolean("autoLoad") && input.optString("loadId").isEmpty())
                throw new IOException("请先加载模型");
            String refId = meta.getString("refId");
            boolean reference = !refId.isEmpty();
            if (reference) {
                long duration=Wave.duration(take(refId));
                if (duration<1000 || duration>12000) throw new IOException("请选择 1 至 12 秒的参考录音");
            }
            String name = limit(input.optString("voiceName").trim(),20);
            if (name.isEmpty()) name = reference ? "参考音色" : Script.VOICES[meta.getInt("voice")];
            meta.put("reference",reference).put("name",name);
        } else throw new IOException("无效任务");
        if ("tts".equals(kind)) meta.put("kind","tts");
        if (!kind.equals("asr")) meta.put("tuning",input.optJSONObject("tuning"));
        JSONArray texts = request.has("texts") ? request.getJSONArray("texts") : null;
        RenderQueue.Request submitted = queue.add(kind, meta, input, texts);
        if (queue.isHead(submitted.id)) {
            try { startForegroundService(new Intent(this, QueueService.class)); }
            catch (RuntimeException e) {
                queue.rollbackStart();
                throw e;
            }
        }
        return queue.snapshot().put("id", submitted.id);
    }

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
            case "base": return Models.BASE;
            case "asr": return Models.ASR;
            default: return -1;
        }
    }

    private void startRecording(int id,int maxMillis) throws IOException {
        ensureInputAvailable();
        if (!resumed) throw new IOException("请在应用前台开始录音");
        recordingLimitMillis=bounded(maxMillis,1,60_000);
        if (checkSelfPermission(Manifest.permission.RECORD_AUDIO)==PackageManager.PERMISSION_GRANTED) {
            openMicrophone(id);
            return;
        }
        permissionRequest = id;
        try { requestPermissions(new String[]{Manifest.permission.RECORD_AUDIO},RECORD_PERMISSION); }
        catch (RuntimeException e) { permissionRequest=0; throw e; }
    }

    @Override public void onRequestPermissionsResult(int request,String[] permissions,int[] results) {
        super.onRequestPermissionsResult(request,permissions,results);
        if (request!=RECORD_PERMISSION || permissionRequest==0) return;
        if (results.length==0 || results[0]!=PackageManager.PERMISSION_GRANTED) {
            reply(permissionRequest,null,new IOException("未获麦克风权限，可在系统设置中允许录音，或上传 WAV"));
            permissionRequest = 0;
        } else if (resumed) openMicrophone(permissionRequest);
    }

    private void openMicrophone(int id) {
        permissionRequest = 0;
        VoiceRecorder session = new VoiceRecorder(recordingLimitMillis);
        recorder = session;
        session.start(getApplicationContext(),error->runOnUiThread(()->{
            if (error!=null && recorder==session) recorder = null;
            reply(id,new JSONObject(),error);
        }));
    }

    private void stopRecording(int id,boolean cancel,boolean atLimit) throws Exception {
        if (recorder==null) {
            if (permissionRequest!=0) {
                reply(permissionRequest,null,new IOException("已取消录音"));
                permissionRequest = 0;
            }
            if (!cancel) throw new IOException("没有正在进行的录音");
            reply(id,new JSONObject().put("cancelled",true),null);
            return;
        }
        VoiceRecorder session = recorder;
        recorder = null;
        if (cancel || !atLimit) session.stop();
        runFile(id,()->session.finish(this,cancel));
    }

    private void importScanned(int id, JSONObject data) throws Exception {
        ensureIdle();
        int index = modelIndex(data.getString("kind"));
        Uri file = scannedFile;
        if (file == null || index < 0 || index != scannedIndex) throw new IOException("请重新扫描模型文件");
        runFile(id,()->{
            Models.importModel(this,file,index,progress->postResponse(id,null,null,progress));
            scannedFile = null;
            return new JSONObject();
        });
    }

    private void pick(int id, JSONObject data) throws Exception {
        String kind = data.getString("kind");
        if ("asr".equals(kind)) throw new IOException("中文识别模型已内置");
        if (modelIndex(kind) >= 0) ensureIdle();
        else ensureInputAvailable();
        boolean folder = modelIndex(kind)>=0 && data.optBoolean("folder");
        Intent picker;
        if ("export".equals(kind)) {
            exportId = data.getString("id");
            take(exportId);
            picker = new Intent(Intent.ACTION_CREATE_DOCUMENT).setType("audio/wav")
                    .putExtra(Intent.EXTRA_TITLE,getString(R.string.app_name)+"-"+exportId+".wav");
        } else if (modelIndex(kind)>=0) {
            if (!Models.supportsDots()) throw new IOException("此模型需要 64 位 ARM 手机");
            picker = folder ? new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                    : new Intent(Intent.ACTION_OPEN_DOCUMENT).setType("*/*");
        } else if ("wav".equals(kind) || "ref".equals(kind) || "voice".equals(kind)) {
            picker = new Intent(Intent.ACTION_OPEN_DOCUMENT).setType("audio/*");
        } else if ("txt".equals(kind) || "script".equals(kind)) {
            picker = new Intent(Intent.ACTION_OPEN_DOCUMENT).setType("text/plain");
        } else throw new IOException("无效文件操作");
        if (!folder) picker.addCategory(Intent.CATEGORY_OPENABLE);
        scanOnly = folder && data.optBoolean("scanOnly");
        scannedFile = null;
        pickerFolder = folder;
        pickerId = id;
        pickerKind = kind;
        try { startActivityForResult(picker,PICK_FILE); }
        catch(Exception e) { pickerKind = null; throw e; }
    }

    @Override protected void onActivityResult(int request,int result,Intent data) {
        super.onActivityResult(request,result,data);
        if (request != PICK_FILE || pickerKind == null) return;
        String kind = pickerKind;
        boolean folder = pickerFolder;
        boolean scanning = scanOnly;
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
                int index = modelIndex(kind);
                Uri file = uri;
                if (folder) {
                    postResponse(id,null,null,-1);
                    file = Models.findInFolder(this,uri,index);
                    if (scanning) {
                        scannedIndex = index;
                        scannedFile = file;
                        return new JSONObject().put("found",true);
                    }
                }
                Models.importModel(this,file,index,progress->postResponse(id,null,null,progress));
                return new JSONObject();
            }
            if ("txt".equals(kind) || "script".equals(kind)) {
                String text = readTextFile(getContentResolver().openInputStream(uri), "script".equals(kind));
                return new JSONObject().put("text",text);
            }
            return importWave(uri,kind);
        });
    }

    static String readTranscript(InputStream source) throws IOException {
        return readTextFile(source,false);
    }

    static String readTextFile(InputStream source, boolean script) throws IOException {
        ByteArrayOutputStream buf = new ByteArrayOutputStream();
        try (InputStream in = source) {
            if (in==null) throw new IOException("无法打开 TXT 文件");
            byte[] block = new byte[4096];
            int n;
            while ((n=in.read(block))!=-1) {
                if (buf.size()+n>65536) throw new IOException("请选择 64 KB 以内的 TXT 文件");
                buf.write(block,0,n);
            }
        }
        ByteBuffer bytes = ByteBuffer.wrap(buf.toByteArray());
        String text;
        try {
            if (bytes.remaining()>=2 && (bytes.getShort(0)==(short)0xfeff || bytes.getShort(0)==(short)0xfffe))
                text = StandardCharsets.UTF_16.newDecoder().decode(bytes).toString();
            else {
                try { text = StandardCharsets.UTF_8.newDecoder().decode(bytes).toString(); }
                catch (CharacterCodingException nonUtf8) {
                    bytes.rewind();
                    text = Charset.forName("GB18030").newDecoder().decode(bytes).toString();
                }
            }
        } catch (CharacterCodingException | UnsupportedCharsetException e) {
            throw new IOException("无法识别 TXT 编码，请另存为 UTF-8 后重试");
        }
        if (text.indexOf('\0')>=0) throw new IOException("请导入纯文本 TXT 文件");
        if (text.startsWith("\uFEFF")) text = text.substring(1);
        text = text.replace("\r\n","\n").replace('\r','\n').trim();
        if (text.isEmpty()) throw new IOException("TXT 文件没有文字");
        if (text.length() > (script ? 1500 : 260))
            throw new IOException(script ? "台词最多 1500 字，请精简后导入" : "参考文本最多 260 字，请精简后导入");
        return text;
    }

    private JSONObject importWave(Uri uri,String kind) throws Exception {
        File temp = File.createTempFile("import",".wav",getCacheDir());
        try {
            Library.copy(getContentResolver().openInputStream(uri),new FileOutputStream(temp),MAX_WAVE);
            boolean referenceWav = "ref".equals(kind);
            long duration = referenceWav ? Wave.duration(temp) : VoiceImport.prepare(temp);
            if (referenceWav && (duration < 1000 || duration > 12000))
                throw new IOException("参考音频请选 1 至 12 秒的 WAV");
            String name = "导入音频";
            try(Cursor cursor = getContentResolver().query(uri,new String[]{OpenableColumns.DISPLAY_NAME},null,null,null)) {
                if (cursor != null && cursor.moveToFirst() && cursor.getString(0) != null) name = cursor.getString(0);
            }
            JSONObject meta = new JSONObject().put("text",name.substring(0,Math.min(name.length(),150)))
                    .put("name",referenceWav?"导入 WAV":"导入音频");
            Library.commit(this,temp,meta);
            return new JSONObject().put("id",meta.getString("id"));
        } finally { Files.deleteIfExists(temp.toPath()); }
    }

    @Override protected void onSaveInstanceState(Bundle out) {
        out.putString("picker",pickerKind);
        out.putBoolean("pickerFolder",pickerFolder);
        out.putBoolean("scanOnly",scanOnly);
        out.putString("export",exportId);
        super.onSaveInstanceState(out);
    }
    @Override protected void onPause() {
        resumed = false;
        if (recorder!=null) recorder.stop();
        web.onPause();
        super.onPause();
    }
    @Override protected void onResume() {
        super.onResume();
        web.onResume();
        resumed = true;
        if (!queue.empty() && !queue.running()) {
            try { startForegroundService(new Intent(this, QueueService.class)); }
            catch (RuntimeException e) { android.util.Log.w("Jisheng", "暂时无法恢复音频队列", e); }
        }
        // The permission callback can arrive before onResume.
        if (permissionRequest!=0 && checkSelfPermission(Manifest.permission.RECORD_AUDIO)==PackageManager.PERMISSION_GRANTED)
            openMicrophone(permissionRequest);
    }
    // The dispatcher above handles gestures on API 33 and later. Older devices use this callback.
    @android.annotation.SuppressLint("GestureBackNavigation")
    @Override public void onBackPressed() { back(); }
    private void back() {
        if (Build.VERSION.SDK_INT >= 30 && keyboardVisible) {
            getWindow().getInsetsController().hide(WindowInsets.Type.ime());
            return;
        }
        web.evaluateJavascript("window.jishengCloseDialog && window.jishengCloseDialog()",result->{
            if (!"true".equals(result)) finish();
        });
    }
    @Override protected void onDestroy() {
        if (recorder!=null) { recorder.stop(); recorder=null; }
        if (port != null) { port.close(); port = null; }
        web.destroy();
        files.execute(()->{
            DenoisePreview sample = denoisePreview;
            denoisePreview = null;
            if (sample!=null) sample.file().delete();
        });
        super.onDestroy();
    }
}
