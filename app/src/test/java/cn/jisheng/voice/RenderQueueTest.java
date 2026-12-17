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
