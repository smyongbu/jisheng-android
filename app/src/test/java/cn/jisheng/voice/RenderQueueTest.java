package cn.jisheng.voice;

import android.app.Application;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.*;
import org.json.JSONObject;
import org.json.JSONArray;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.Robolectric;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.RuntimeEnvironment;
import org.robolectric.annotation.Config;
import java.io.File;
import java.io.IOException;
import java.util.ArrayList;
import java.util.List;
import static org.junit.Assert.*;
import static org.robolectric.Shadows.shadowOf;

@RunWith(RobolectricTestRunner.class)
@Config(sdk=34)
public class RenderQueueTest {
    private final Application app = RuntimeEnvironment.getApplication();
    private final SharedPreferences saved = app.getSharedPreferences("test-queue", Context.MODE_PRIVATE);
    private final List<Message> commands = new ArrayList<>();

    private void bindRenderer() {
        Messenger engine = new Messenger(new Handler(Looper.getMainLooper(), message -> {
            commands.add(Message.obtain(message));
            return true;
        }));
        shadowOf(app).setComponentNameAndServiceForBindService(
                new ComponentName(app, RenderService.class), engine.getBinder());
    }

    private void respond(int index, String state, String info) throws Exception {
        Message request = commands.get(index);
        Message response = Message.obtain();
        Bundle data = response.getData();
        String id = request.getData().getString("id");
        data.putString("id", id);
        data.putString("state", state);
        data.putString("info", info);
        if ("ok".equals(state)) data.putString("takeId", "audio-" + id);
        if ("loaded".equals(state)) data.putString("loadId", id);
        request.replyTo.send(response);
        shadowOf(Looper.getMainLooper()).idle();
    }

    private static String edit(RenderQueue queue, String job, int speed) throws Exception {
        JSONObject input = new JSONObject().put("sourceJobId", job).put("text", "不能用客户端传入的台词")
                .put("style", "活泼").put("speed", speed).put("preset", 1);
        JSONObject tuning = new JSONObject().put("seed", 42);
        JSONObject settings = MainActivity.editSettings(input, true).put("tuning", tuning);
        String id = queue.add("edit", settings, input, null).id;
        tuning.put("seed", 88);
        return id;
    }

    @Test public void reorderingKeepsActiveHeadAndOriginalBeforeEditing() throws Exception {
        RenderQueue queue = new RenderQueue(saved);
        JSONObject empty = new JSONObject();
        String running = queue.add("tts",new JSONObject().put("text","正在生成"),empty,null).id;
        queue.claim();
        String original = queue.add("tts",new JSONObject().put("text","等候原声"),empty,null).id;
        String next = queue.add("tts",new JSONObject().put("text","优先生成"),empty,null).id;
        String dependent = edit(queue,original,105);
        assertThrows(IOException.class,()->queue.reorder(original,running,-1));
        assertThrows(IOException.class,()->queue.reorder(next,original,1));
        assertThrows(IOException.class,()->queue.reorder(original,dependent,2));
        assertThrows(IOException.class,()->queue.reorder(dependent,original,-2));
        String extra = queue.add("tts",new JSONObject().put("text","插入队首"),empty,null).id;
        queue.reorder(extra,original,-3);
        assertEquals(extra,queue.snapshot().getJSONArray("queue").getJSONObject(1).getString("id"));
        queue.reorder(extra,dependent,3);
        queue.reorder(next,original,-1);
        assertThrows(IOException.class,()->queue.reorder(dependent,original,-1));
        assertTrue(queue.isHead(running));
        queue.finish(running,"ok","完成","wav-running",null);
        RenderQueue restored = new RenderQueue(saved);
        JSONArray pending = restored.snapshot().getJSONArray("queue");
        for (int i=0; i<4; i++) assertEquals(List.of(next,original,dependent,extra).get(i),pending.getJSONObject(i).getString("id"));
    }

    @Test public void multipleEditsBindBeforeHistoryRollsOverAndSurviveRestart() throws Exception {
        RenderQueue queue = new RenderQueue(saved);
        String script = "原始台词，一定保留完整内容。\n".repeat(10);
        String source = queue.add("tts", new JSONObject().put("text", script), new JSONObject(), null).id;
        queue.claim();
        JSONArray batch = new JSONArray();
        for (int i=0; i<22; i++) batch.put("独立任务"+i);
        queue.add("tts", new JSONObject(), new JSONObject(), batch);
        String first = edit(queue, source, 91);
        String second = edit(queue, source, 112);
        String chained = edit(queue, first, 108);
        JSONObject snapshot = queue.snapshot();
        assertTrue(snapshot.getBoolean("supportsQueuedEdit"));
        JSONObject preview = snapshot.getJSONArray("queue").getJSONObject(23);
        assertEquals(source, preview.getString("sourceJobId"));
        assertFalse(preview.has("sourceId"));
        assertEquals(91, preview.getInt("speed"));
        assertEquals("活泼", preview.getString("style"));
        assertEquals(script.substring(0,60), preview.getString("text"));
        assertFalse(preview.has("script"));
        assertEquals(script, queue.status(chained).getString("script"));
        queue.finish(source, "ok", "完成", "wav-source", null);
        for (int i=0; i<22; i++) {
            assertEquals("独立任务"+i, queue.head().script);
            queue.finish(queue.head().id, "ok", "完成", "other-"+i, null);
        }
        RenderQueue restored = new RenderQueue(saved);
        assertFalse(restored.status(source).has("takeId"));
        for (String id : List.of(first, second, chained)) {
            assertTrue(restored.isHead(id));
            JSONObject meta = new JSONObject(restored.head().meta);
            String expected = id.equals(chained) ? "wav-"+first : "wav-source";
            assertEquals(expected, restored.status(id).getString("sourceId"));
            assertFalse(restored.status(id).has("sourceJobId"));
            assertFalse(meta.has("sourceJobId"));
            assertEquals(expected, meta.getString("sourceId"));
            assertEquals(script, meta.getString("text"));
            assertEquals(42, meta.getJSONObject("tuning").getInt("seed"));
            assertEquals(1, meta.getInt("preset"));
            restored.finish(id, "ok", "完成", "wav-"+id, null);
        }
        assertEquals(112, restored.status(second).getInt("speed"));
        assertTrue(restored.empty());
    }

    @Test public void failureRemovalAndInterruptionSkipOnlyDependentEdits() throws Exception {
        for (String outcome : List.of("error", "cancelled", "removed", "restart")) {
            saved.edit().clear().commit();
            RenderQueue queue = new RenderQueue(saved);
            JSONObject text = new JSONObject().put("text", "原话");
            String leading = "removed".equals(outcome) ?
                    queue.add("tts", text, new JSONObject(), null).id : null;
            String source = queue.add("design", text, new JSONObject(), null).id;
            String child = edit(queue, source, 120);
            String other = queue.add("clone", text, new JSONObject(), null).id;
            String otherChild = edit(queue, other, 105);
            String grandchild = edit(queue, child, 110);
            String sibling = edit(queue, source, 103);
            queue.claim();
            if (leading != null) {
                assertFalse(queue.cancel(source, true));
                assertTrue(queue.isHead(leading));
                queue.finish(leading, "ok", "完成", "unrelated", null);
            } else if (!"restart".equals(outcome)) {
                queue.finish(source, outcome, "未完成", null, null);
            }
            RenderQueue restored = new RenderQueue(saved);
            for (String id : List.of(child, grandchild, sibling)) {
                assertEquals("skipped", restored.status(id).getString("state"));
                assertFalse(restored.status(id).getString("info").isEmpty());
            }
            assertTrue(restored.isHead(other));
            restored.finish(other, "ok", "生成音频", "wav-other", null);
            assertTrue(restored.isHead(otherChild));
            assertEquals("wav-other", restored.status(otherChild).getString("sourceId"));
        }
    }

    @Test public void directEditsAndRecentResultsAreValidatedAgainstLocalFiles() throws Exception {
        try (var controller = Robolectric.buildActivity(MainActivity.class).setup()) {
            MainActivity activity = controller.get();
            RenderQueue queue = RenderQueue.get(activity);
            String script = "这条台词超过摘要，仍然精确保留。".repeat(4);
            String source = queue.add("clone", new JSONObject().put("text", script), new JSONObject(), null).id;
            JSONObject input = new JSONObject().put("sourceJobId", source).put("speed", 97);
            assertEquals(source, MainActivity.editSettings(input,false).getString("sourceJobId"));
            assertEquals(source, activity.editRequest(input).getString("sourceJobId"));
            File wav = File.createTempFile("take", ".wav", activity.getCacheDir());
            Wave.write(wav, new float[24000], 24000);
            JSONObject take = new JSONObject().put("kind","clone").put("text",script);
            Library.commit(activity, wav, take);
            String audio = take.getString("id");
            queue.finish(source, "ok", "完成", audio, null);
            input.put("text","伪造台词");
            JSONObject resolved = activity.editRequest(input);
            assertEquals(audio, resolved.getString("sourceId"));
            assertEquals(script, resolved.getString("text"));
            assertFalse(resolved.has("sourceJobId"));
            input.put("sourceId", audio);
            assertThrows(IOException.class, () -> activity.editRequest(input));
            input.remove("sourceJobId");
            assertEquals("伪造台词", activity.editRequest(input).getString("text"));
            input.remove("sourceId");
            input.put("sourceJobId", source);
            assertTrue(Library.file(activity,audio,".wav").delete());
            assertThrows(IOException.class, () -> activity.editRequest(input));
            input.put("sourceJobId", "unknown");
            assertThrows(IOException.class, () -> activity.editRequest(input));
        }
    }

    @Test public void unknownAndControlSourcesAreRejectedWithoutMutatingQueue() throws Exception {
        RenderQueue queue = new RenderQueue(saved);
        String load = queue.add("load", new JSONObject(), new JSONObject(), null).id;
        assertThrows(IOException.class, () -> edit(queue, load, 120));
        assertThrows(IOException.class, () -> edit(queue, "unknown", 120));
        assertEquals(1, queue.snapshot().getJSONArray("queue").length());
    }

    @Test public void rendererOnlyReceivesEditsWhoseSourcesWerePublished() throws Exception {
        bindRenderer();
        RenderQueue queue = RenderQueue.get(app);
        JSONObject text = new JSONObject().put("text", "要处理的声音");
        String source = queue.add("design", text, new JSONObject(), null).id;
        var controller = Robolectric.buildService(QueueService.class).create();
        try {
            controller.get().onStartCommand(new Intent(), 0, 1);
            shadowOf(Looper.getMainLooper()).idle();
            String first = edit(queue, source, 120);
            String child = edit(queue, first, 98);
            String second = edit(queue, source, 105);
            assertEquals(1, commands.size());
            respond(0, "ok", "完成");
            assertEquals(first, commands.get(1).getData().getString("id"));
            JSONObject meta = new JSONObject(commands.get(1).getData().getString("meta"));
            assertEquals("audio-"+source, meta.getString("sourceId"));
            assertFalse(meta.has("sourceJobId"));
            assertEquals("要处理的声音", meta.getString("text"));
            respond(1, "error", "编辑失败");
            assertEquals("skipped", queue.status(child).getString("state"));
            assertEquals(second, commands.get(2).getData().getString("id"));
            respond(2, "ok", "完成");
            assertTrue(queue.empty());
            assertEquals(3, commands.size());
        } finally { controller.destroy(); }
    }

    @Test public void foregroundServiceAdvancesWithoutWebViewOrPolling() throws Exception {
        bindRenderer();
        RenderQueue queue = RenderQueue.get(app);
        JSONObject data = new JSONObject().put("text", "第一句").put("tuning", new JSONObject().put("seed", 44));
        String load = queue.add("load", new JSONObject(), new JSONObject(), null).id;
        var controller = Robolectric.buildService(QueueService.class).create();
        try {
            QueueService service = controller.get();
            service.onStartCommand(new Intent(), 0, 1);
            shadowOf(Looper.getMainLooper()).idle();
            assertEquals(1, commands.size());
            assertEquals(load, commands.get(0).getData().getString("id"));
            String one = queue.add("tts", data, new JSONObject().put("autoLoad", true), null).id;
            data.getJSONObject("tuning").put("seed", 31);
            data.put("text", "新台词");
            String two = queue.add("clone", data, new JSONObject(), null).id;
            String three = queue.add("edit", data, new JSONObject(), null).id;
            assertEquals(1, commands.size());
            respond(0, "loaded", "已加载");
            assertEquals(2, commands.size());
            Bundle snapshot = commands.get(1).getData();
            assertEquals(one, snapshot.getString("id"));
            assertTrue(snapshot.getBoolean("autoLoad"));
            JSONObject meta = new JSONObject(snapshot.getString("meta"));
            assertEquals("第一句", meta.getString("text"));
            assertEquals(44, meta.getJSONObject("tuning").getInt("seed"));
            respond(1, "busy", "第 1 段");
            assertEquals("第 1 段", queue.status(one).getString("info"));
            assertEquals(2, commands.size());
            respond(1, "ok", "完成");
            assertEquals(two, commands.get(2).getData().getString("id"));
            respond(1, "error", "过期消息");
            assertTrue(queue.isHead(two));
            assertEquals(3, commands.size());
            respond(2, "error", "生成失败");
            assertEquals(three, commands.get(3).getData().getString("id"));
            respond(3, "ok", "完成");
            assertTrue(queue.empty());
            assertEquals("audio-"+one, queue.status(one).getString("takeId"));
            assertEquals("error", queue.status(two).getString("state"));
            assertEquals(3, queue.snapshot().getJSONArray("recent").length());
            assertTrue(shadowOf(service).isForegroundStopped());
        } finally { controller.destroy(); }
    }

    @Test public void cancellationWaitsForWorkerExitAndPreservesOtherJobs() throws Exception {
        bindRenderer();
        RenderQueue queue = RenderQueue.get(app);
        String first = queue.add("design", new JSONObject(), new JSONObject(), null).id;
        String second = queue.add("tts", new JSONObject().put("text", "台词"), new JSONObject(), null).id;
        String third = queue.add("edit", new JSONObject(), new JSONObject(), null).id;
        var controller = Robolectric.buildService(QueueService.class).create();
        try {
            QueueService service = controller.get();
            service.onStartCommand(new Intent(), 0, 1);
            shadowOf(Looper.getMainLooper()).idle();
            assertFalse(queue.cancel(second, true));
            assertTrue(queue.cancel(first, false));
            service.onStartCommand(new Intent().putExtra("cancel", first), 0, 2);
            shadowOf(Looper.getMainLooper()).idle();
            assertEquals(2, commands.size());
            assertEquals(RenderService.CANCEL, commands.get(1).what);
            assertTrue(queue.isHead(first));
            Library.save(Library.status(app), new JSONObject().put("id", first)
                    .put("state", "cancelled").put("info", "已取消任务"));
            shadowOf(app).getBoundServiceConnections().get(0)
                    .onServiceDisconnected(new ComponentName(app, RenderService.class));
            shadowOf(Looper.getMainLooper()).idle();
            assertEquals(3, commands.size());
            assertEquals(third, commands.get(2).getData().getString("id"));
            assertThrows(IOException.class, () -> queue.cancel(third, true));
            assertEquals("cancelled", queue.status(first).getString("state"));
            assertEquals("cancelled", queue.status(second).getString("state"));
            respond(2, "ok", "完成");
            assertTrue(queue.empty());
        } finally { controller.destroy(); }
    }

    @Test public void batchIsAtomicAndSnapshotsEveryLine() throws Exception {
        RenderQueue queue = new RenderQueue(saved);
        JSONObject meta = new JSONObject().put("voice", 2);
        JSONObject settings = new JSONObject().put("autoLoad", true);
        JSONArray texts = new JSONArray().put("第一条").put("……").put("第三条");
        IOException error = assertThrows(IOException.class, () -> queue.add("tts", meta, settings, texts));
        assertTrue(error.getMessage().contains("第 2 条"));
        assertTrue(queue.empty());
        texts.put(1, "第二条");
        queue.add("tts", meta, settings, texts);
        RenderQueue restored = new RenderQueue(saved);
        assertEquals(3, restored.snapshot().getJSONArray("queue").length());
        for (int i=0; i<texts.length(); i++) {
            RenderQueue.Request request = restored.head();
            assertTrue(request.autoLoad);
            assertEquals(texts.get(i), new JSONObject(request.meta).getString("text"));
            assertEquals(2, new JSONObject(request.meta).getInt("voice"));
            restored.finish(request.id, "ok", "已完成", "take-" + i, null);
        }
    }

    @Test public void onlyQueuedInputsStayProtectedUntilTheirLastUse() throws Exception {
        RenderQueue queue = new RenderQueue(saved);
        String first = queue.add("tts", new JSONObject().put("text", "台词").put("refId", "ref"), new JSONObject(), null).id;
        String clone = queue.add("clone", new JSONObject().put("refId", "ref"), new JSONObject(), null).id;
        String edit = queue.add("edit", new JSONObject().put("sourceJobId", first), new JSONObject(), null).id;
        assertTrue(queue.usesAudio("ref"));
        assertFalse(queue.usesAudio("other"));
        queue.finish(first, "ok", "完成", "output", null);
        assertTrue(queue.usesAudio("ref"));
        assertTrue(queue.usesAudio("output"));
        queue.cancel(edit, true);
        assertFalse(queue.usesAudio("output"));
        queue.finish(clone, "ok", "完成", "other", null);
        assertFalse(queue.usesAudio("ref"));
    }

    @Test public void restartSkipsInterruptedHeadAndKeepsWaitingSnapshots() throws Exception {
        RenderQueue queue = new RenderQueue(saved);
        String active = queue.add("tts", new JSONObject().put("text", "台词"), new JSONObject(), null).id;
        queue.claim();
        assertThrows(IOException.class, () -> queue.add("asr", new JSONObject(), new JSONObject(), null));
        String longText = "测试一段长台词".repeat(200);
        for (int index=0; index<34; index++) {
            queue.add("tts", new JSONObject().put("text", longText).put("voice", index), new JSONObject(), null);
        }
        RenderQueue restored = new RenderQueue(saved);
        assertEquals("error", restored.status(active).getString("state"));
        assertEquals(34, restored.snapshot().getJSONArray("queue").length());
        for (int index=0; index<34; index++) {
            JSONObject meta = new JSONObject(restored.head().meta);
            assertEquals(longText, meta.getString("text"));
            assertEquals(index, meta.getInt("voice"));
            restored.claim();
            restored.finish(restored.head().id, "ok", "完成", "take"+index, "warm");
        }
        assertTrue(restored.warm());
        assertEquals(20, restored.snapshot().getJSONArray("recent").length());
        RenderQueue reopened = new RenderQueue(saved);
        assertTrue(reopened.empty());
        assertFalse(reopened.warm());
        reopened.add("asr", new JSONObject(), new JSONObject(), null);
        assertThrows(IOException.class, () -> reopened.add("clone", new JSONObject(), new JSONObject(), null));
    }
}
