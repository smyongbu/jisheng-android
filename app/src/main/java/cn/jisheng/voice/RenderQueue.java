package cn.jisheng.voice;

import android.content.Context;
import android.content.SharedPreferences;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.IOException;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Deque;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedList;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.StringJoiner;

// Only the application process owns the queue. The renderer receives one immutable
// request at a time and may be killed without losing the other requests.
final class RenderQueue {
    private static RenderQueue instance;
    static RenderQueue get(Context context) {
        SharedPreferences store = context.getApplicationContext().getSharedPreferences("render-queue", Context.MODE_PRIVATE);
        if (instance == null || instance.preferences != store) instance = new RenderQueue(store);
        return instance;
    }

    static final class Request {
        final String id, kind, meta, loadId, encoded, script, sourceJobId, audioId;
        final boolean autoLoad;
        final JSONObject summary;

        Request(JSONObject saved) throws JSONException {
            encoded = saved.toString();
            id = saved.getString("id");
            kind = saved.getString("kind");
            loadId = saved.optString("loadId");
            autoLoad = saved.optBoolean("autoLoad");
            JSONObject data = saved.getJSONObject("meta");
            meta = data.toString();
            script = data.optString("text");
            audioId = data.optString("asr".equals(kind) ? "id" : "edit".equals(kind) ? "sourceId" : "refId");
            sourceJobId = "edit".equals(kind) ? data.optString("sourceJobId") : "";
            int length = script.offsetByCodePoints(0, Math.min(60, script.codePointCount(0, script.length())));
            summary = new JSONObject().put("id", id).put("kind", kind)
                    .put("text", script.substring(0, length)).put("name", data.optString("name"));
            if ("edit".equals(kind)) {
                summary.put("speed", data.optInt("speed", 100)).put("style", data.optString("style"));
                if (!sourceJobId.isEmpty()) summary.put("sourceJobId", sourceJobId);
                else summary.put("sourceId", data.optString("sourceId"));
            }
        }

        Request bind(String takeId) {
            try {
                JSONObject saved = new JSONObject(encoded);
                saved.getJSONObject("meta").put("sourceId", takeId).remove("sourceJobId");
                return new Request(saved);
            } catch (JSONException e) { throw new IllegalStateException(e); }
        }

        boolean control() { return "load".equals(kind) || "asr".equals(kind); }
    }

    private final SharedPreferences preferences;
    private final LinkedList<Request> pending = new LinkedList<>();
    private final Deque<JSONObject> recent = new ArrayDeque<>();
    private final Map<String,JSONObject> controls = new HashMap<>();
    private String progress = "正在准备…";
    private String running = "";
    private String loaded = "";
    private long expires;

    RenderQueue(SharedPreferences preferences) {
        this.preferences = preferences;
        try {
            JSONArray saved = new JSONArray(preferences.getString("requests", "[]"));
            for (int i = 0; i < saved.length(); i++) pending.add(new Request(saved.getJSONObject(i)));
            JSONArray history = new JSONArray(preferences.getString("recent", "[]"));
            for (int i = 0; i < history.length(); i++) recent.add(history.getJSONObject(i));
            // A process restart must not generate the same take twice. Resume only
            // requests which had not reached the native engine.
            if (isHead(preferences.getString("running", ""))) {
                finish(head().id, "error", "上次处理已中断，请检查作品后重试", null, null);
            }
        } catch (JSONException e) {
            android.util.Log.e("Jisheng", "无法恢复任务队列", e);
        }
    }

    Request head() { return pending.peekFirst(); }
    boolean empty() { return pending.isEmpty(); }
    boolean usesAudio(String id) {
        for (Request item : pending) if (id.equals(item.audioId)) return true;
        return false;
    }
    boolean isHead(String id) { return !empty() && head().id.equals(id); }
    boolean running() { return !running.isEmpty(); }
    boolean warm() { return expires > System.currentTimeMillis(); }

    private String pendingScript(String sourceJobId) throws IOException {
        for (Request source : pending) {
            if (!source.id.equals(sourceJobId)) continue;
            if (source.control() || source.script.isEmpty()) break;
            return source.script;
        }
        throw new IOException("原任务不可用，请重新选择音频");
    }

    Request add(String kind, JSONObject meta, JSONObject input, JSONArray texts) throws IOException, JSONException {
        if (!empty() && ("load".equals(kind) || "asr".equals(kind) || "asr".equals(head().kind)))
            throw new IOException("asr".equals(head().kind) ? "正在转录原话" : "队列运行中，暂时无法单独加载模型或转录");
        if (texts != null && (!"tts".equals(kind) || texts.length() < 1 || texts.length() > 100))
            throw new IOException("每次批量配音可提交 1 至 100 条台词");
        if ("edit".equals(kind) && !meta.optString("sourceJobId").isEmpty()) {
            if (!meta.optString("sourceId").isEmpty()) throw new IOException("只能选择一个音频来源");
            meta.put("text", pendingScript(meta.getString("sourceJobId")));
        }
        // Validate the entire batch before publishing any request or starting the service.
        List<Request> batch = new ArrayList<>();
        int total = 0;
        for (int i = 0; i < (texts == null ? 1 : texts.length()); i++) {
            if ("tts".equals(kind)) {
                Object value = texts == null ? meta.opt("text") : texts.get(i);
                String text = value instanceof String ? (String)value : "";
                String prefix = texts == null ? "" : "第 " + (i+1) + " 条";
                if (text.length() > 1500 || text.indexOf('\0') >= 0 || !text.codePoints().anyMatch(Character::isLetterOrDigit))
                    throw new IOException(prefix + "台词需包含文字或数字，最多 1500 字");
                if (Script.split(text, 32).size() > 100) throw new IOException(prefix + "台词最多 100 段");
                total += text.length();
                if (total > 15000) throw new IOException("批量配音总长度不能超过 15000 字");
                meta.put("text", text);
            }
            batch.add(new Request(new JSONObject().put("id", Library.newId()).put("kind", kind)
                    .put("loadId", input.optString("loadId")).put("autoLoad", input.optBoolean("autoLoad"))
                    .put("meta", meta)));
        }
        pending.addAll(batch);
        save();
        return batch.get(0);
    }

    void rollbackStart() {
        // Called synchronously only when a previously empty queue failed to start.
        pending.clear();
        save();
    }

    void claim() {
        if (empty() || running()) throw new IllegalStateException("没有待启动的任务");
        running = head().id;
        clearModel();
        preferences.edit().putString("running", running).apply();
    }

    void clearModel() { loaded = ""; expires = 0; }
    void progress(String info) { progress = info; }

    private void save() {
        StringJoiner requests = new StringJoiner(",", "[", "]");
        for (Request item : pending) requests.add(item.encoded);
        preferences.edit().putString("requests", requests.toString()).putString("running", running)
                .putString("recent", new JSONArray(recent).toString()).apply();
    }

    private void remember(Request item, String state, String info, String takeId) {
        JSONObject result = item.summary;
        try {
            result.put("state", state).put("info", info).put("takeId", takeId);
            if (!loaded.isEmpty()) result.put("loadId", loaded).put("expires", expires);
        } catch (JSONException e) { throw new IllegalStateException(e); }
        if (item.control()) controls.put(item.kind, result);
        else {
            recent.addFirst(result);
            if (recent.size() > 20) recent.removeLast();
        }
    }

    private void complete(Request item, String state, String info, String takeId) {
        remember(item, state, info, takeId);
        if (item.control() || pending.isEmpty()) return;
        if ("ok".equals(state) && takeId != null && !takeId.isEmpty()) {
            // Persist the real WAV id before dispatching again. No dependency on the
            // 20-entry recent history remains, even for edits far back in the queue.
            pending.replaceAll(next -> item.id.equals(next.sourceJobId) ? next.bind(takeId) : next);
            return;
        }
        // A source must precede its edits, so one forward pass handles any depth.
        Set<String> unavailable = new HashSet<>();
        unavailable.add(item.id);
        String reason = "cancelled".equals(state) ? "来源任务已取消，已跳过编辑" : "来源任务失败，已跳过编辑";
        pending.removeIf(next -> {
            if (!unavailable.contains(next.sourceJobId)) return false;
            unavailable.add(next.id);
            remember(next, "skipped", reason, null);
            return true;
        });
    }

    void finish(String id, String state, String info, String takeId, String loadId) {
        if (!isHead(id)) return;
        Request done = pending.removeFirst();
        running = "";
        progress = "正在准备…";
        clearModel();
        if (loadId != null && !loadId.isEmpty()) {
            loaded = loadId;
            expires = System.currentTimeMillis() + QueueService.IDLE_MS;
        }
        complete(done, state, info, takeId);
        save();
    }

    // Returns true if the service must interrupt an in-flight native call.
    boolean cancel(String id, boolean waiting) throws IOException {
        for (Request item : pending) {
            if (!item.id.equals(id)) continue;
            if (isHead(id)) {
                if (waiting) throw new IOException("任务已开始，请在运行中取消");
                if (running()) return true;
            }
            pending.remove(item);
            complete(item, item.control() ? "error" : "cancelled",
                    "load".equals(item.kind) ? "已取消加载" : "已取消任务", null);
            save();
            return false;
        }
        throw new IOException("任务已结束");
    }

    void reorder(String id, String neighborId, int step) throws IOException {
        if (step == 0) throw new IOException("无效的移动方向");
        int index = 0;
        for (Request item : pending) {
            if (item.id.equals(id)) break;
            index++;
        }
        int next = index + step;
        if (index < 1 || index >= pending.size() || next < 1 || next >= pending.size()
                || !pending.get(next).id.equals(neighborId))
            throw new IOException("任务顺序已变化，请重新选择");
        Request moving = pending.get(index);
        for (Request crossed : pending.subList(Math.min(index,next),Math.max(index,next)+1)) {
            if (step < 0 ? crossed.id.equals(moving.sourceJobId) : moving.id.equals(crossed.sourceJobId))
                throw new IOException("声音编辑必须排在它的原音频任务之后");
        }
        pending.remove(index);
        pending.add(next,moving);
        save();
    }

    private JSONObject busy(Request item) throws JSONException {
        return new JSONObject(item.summary.toString()).put("state", "busy")
                .put("info", item == head() ? progress : "等待中");
    }

    JSONObject status(String id) throws JSONException {
        for (Request item : pending) if (item.id.equals(id)) return busy(item).put("script", item.script);
        for (JSONObject result : controls.values()) if (id.equals(result.optString("id"))) return result;
        for (JSONObject result : recent) if (id.equals(result.optString("id"))) return result;
        return new JSONObject().put("state", "error").put("info", "任务已结束");
    }

    JSONObject snapshot() throws JSONException {
        JSONArray rows = new JSONArray();
        for (Request item : pending) rows.put(busy(item));
        JSONObject state = new JSONObject().put("queue", rows).put("recent", new JSONArray(recent))
                .put("supportsQueuedEdit", true)
                .put("job", empty() ? "" : head().id).put("jobKind", empty() ? "" : head().kind);
        if (empty() && warm())
            state.put("loadId", loaded).put("expires", expires);
        return state;
    }
}
