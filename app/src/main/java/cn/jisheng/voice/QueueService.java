package cn.jisheng.voice;

import android.app.*;
import android.content.*;
import android.content.pm.ServiceInfo;
import android.os.*;
import org.json.JSONObject;

// Owns the foreground lifetime of the whole queue. Native code runs in :render,
// so cancelling a stuck model cannot kill the dispatcher or the next request.
public final class QueueService extends Service {
    static final long IDLE_MS = 180_000;
    private static final String CHANNEL = "render";
    private static final int NOTIFICATION = 12;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final Messenger replies = new Messenger(new Handler(Looper.getMainLooper(), this::receive));
    private final Runnable expire = this::stopSelf;
    private final Runnable connectionTimeout = () -> disconnected("本地引擎启动超时");
    private RenderQueue queue;
    private Messenger renderer;
    private ServiceConnection connection;
    private PowerManager.WakeLock wake;
    private int startId;
    private boolean stopped;

    @Override public IBinder onBind(Intent intent) { return null; }

    @Override public void onCreate() {
        super.onCreate();
        queue = RenderQueue.get(this);
        getSystemService(NotificationManager.class).createNotificationChannel(
                new NotificationChannel(CHANNEL, "本地音频处理", NotificationManager.IMPORTANCE_LOW));
        wake = getSystemService(PowerManager.class).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "Jisheng:Render");
        wake.setReferenceCounted(false);
    }

    private Notification notice() {
        PendingIntent show = PendingIntent.getActivity(this, 0, new Intent(this, MainActivity.class),
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        return new Notification.Builder(this, CHANNEL).setSmallIcon(R.drawable.ic_progress)
                .setContentTitle(getString(R.string.app_name)).setContentText("正在处理音频队列").setContentIntent(show)
                .setOngoing(true).setOnlyAlertOnce(true).build();
    }

    @Override public int onStartCommand(Intent intent, int flags, int id) {
        startId = id;
        if (stopped) { stopSelf(id); return START_NOT_STICKY; }
        String cancel = intent == null ? null : intent.getStringExtra("cancel");
        if (cancel != null) {
            if (renderer != null && queue.running() && queue.isHead(cancel)) {
                Message message = Message.obtain(null, RenderService.CANCEL);
                message.getData().putString("id", cancel);
                try { renderer.send(message); }
                catch (RemoteException e) { disconnected("任务已中断"); }
            } else if (queue.empty() && connection == null) stopSelf(id);
            return START_NOT_STICKY;
        }
        main.removeCallbacks(expire);
        Notification notification = notice();
        if (Build.VERSION.SDK_INT >= 29) startForeground(NOTIFICATION, notification,
                Build.VERSION.SDK_INT >= 35 ? ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROCESSING :
                        ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC);
        else startForeground(NOTIFICATION, notification);
        dispatch();
        return START_NOT_STICKY;
    }

    private void dispatch() {
        if (stopped || queue.running()) return;
        if (queue.empty()) {
            if (wake.isHeld()) wake.release();
            stopForeground(STOP_FOREGROUND_REMOVE);
            if (renderer != null && queue.warm()) main.postDelayed(expire, IDLE_MS);
            else stopSelf(startId);
            return;
        }
        wake.acquire(3_600_000L);
        if (renderer == null) {
            if (connection == null) connect();
            return;
        }
        RenderQueue.Request item = queue.head();
        Message message = Message.obtain(null, RenderService.RUN);
        message.replyTo = replies;
        Bundle payload = message.getData();
        payload.putString("id", item.id);
        payload.putString("kind", item.kind);
        payload.putString("meta", item.meta);
        payload.putString("loadId", item.loadId);
        payload.putBoolean("autoLoad", item.autoLoad);
        queue.claim();
        try { renderer.send(message); }
        catch (RemoteException e) { disconnected("无法启动本地引擎"); }
    }

    private void connect() {
        connection = new ServiceConnection() {
            @Override public void onServiceConnected(ComponentName name, IBinder binder) {
                if (connection != this) return;
                main.removeCallbacks(connectionTimeout);
                renderer = new Messenger(binder);
                dispatch();
            }
            @Override public void onServiceDisconnected(ComponentName name) {
                if (connection == this) disconnected("音频处理已中断，请检查可用内存");
            }
            @Override public void onBindingDied(ComponentName name) { onServiceDisconnected(name); }
            @Override public void onNullBinding(ComponentName name) { onServiceDisconnected(name); }
        };
        main.postDelayed(connectionTimeout, 25_000);
        if (!bindService(new Intent(this, RenderService.class), connection, BIND_AUTO_CREATE))
            disconnected("无法连接本地引擎");
    }

    private void unbind() {
        main.removeCallbacks(connectionTimeout);
        if (connection != null) unbindService(connection);
        connection = null;
        renderer = null;
        queue.clearModel();
    }

    private void disconnected(String reason) {
        boolean inFlight = queue.running() || renderer == null;
        unbind();
        if (inFlight && !queue.empty()) {
            String id = queue.head().id;
            JSONObject failure = Library.read(Library.status(this));
            if (id.equals(failure.optString("id"))) {
                queue.finish(id, failure.optString("state", "error"), failure.optString("info", reason), null, null);
            } else queue.finish(id, "error", reason, null, null);
        }
        main.post(this::dispatch);
    }

    private boolean receive(Message message) {
        Bundle status = message.getData();
        String id = status.getString("id");
        if (stopped || !queue.running() || !queue.isHead(id)) return true;
        String info = status.getString("info", "");
        String state = status.getString("state");
        if ("busy".equals(state)) {
            queue.progress(info);
        } else {
            queue.finish(id, state, info, status.getString("takeId"), status.getString("loadId"));
            dispatch();
        }
        return true;
    }

    @Override public void onTimeout(int id, int type) {
        shutdown("系统已停止超时的任务");
        stopSelf();
    }

    private void shutdown(String reason) {
        if (stopped) return;
        stopped = true;
        main.removeCallbacksAndMessages(null);
        if (queue.running()) queue.finish(queue.head().id, "error", reason, null, null);
        unbind();
        if (wake.isHeld()) wake.release();
        stopForeground(STOP_FOREGROUND_REMOVE);
    }

    @Override public void onDestroy() {
        shutdown("任务已中断，请检查可用内存");
        super.onDestroy();
    }
}
