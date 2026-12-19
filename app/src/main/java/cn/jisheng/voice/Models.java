package cn.jisheng.voice;

import android.app.ActivityManager;
import android.content.Context;
import android.net.Uri;
import android.database.Cursor;
import android.provider.DocumentsContract;
import android.provider.DocumentsContract.Document;
import java.util.ArrayDeque;
import java.util.HashSet;
import android.os.Build;
import java.io.*;
import java.nio.file.*;
import java.security.MessageDigest;
import java.util.Locale;

final class Models {
    static final int FIRE = 2, BASE = 3, ASR = 4;
    static final String[] NAMES = {"DotTTS MeanFlow", "DotTTS Edit", "FireRedTTS3 Instruct", "FireRedTTS3 Base", "中文识别 · Zipformer"};
    static final String[] FILES = {"dots-tts-mf-q8_0.gguf", "dots-tts-edit-q8_0.gguf",
            "fireredtts3-instruct-q8_0.gguf", "fireredtts3-base-q8_0.gguf", "zipformer-zh-small-int8.onnx"};
    static final long[] SIZES = {2965377472L, 2962805408L, 4149194336L, 4180336192L, 26342340L};
    static final String[] SHA = {
        "abc4c27db2a6750119d70f5e66e9c268c80c47ff4659867bbba124717f05ae7a",
        "5f2df7c42849feaaa4b3f0808b72804132bee6e6314563125973b15fc1e3a122",
        "07874b41bd590772655733f90fad18f800f7dbe7a8aa6089b8a29d1dd0ab3d69",
        "936b7c8f717e734d2f4333060c3ff905c0eee03d83d80b0038548a461251aafa",
        "68c9c943840f7d9cf3e8a4970ba50f404feb5277f611fa82b7e72267786fa84a"
    };
    static final String ASR_ASSET = "asr/model.int8.onnx";
    static final long LIMIT = 8_000_000_000L;

    static int studioModel(String cloneModel) throws IOException {
        switch (cloneModel) {
            case "instruct": return FIRE;
            case "base": return BASE;
            default: throw new IOException("请选择可用的声音克隆模型");
        }
    }
    static File path(Context c, int i) { return new File(c.getFilesDir(), FILES[i]); }
    static boolean installed(Context c, int i) {
        if (i == ASR) {
            try (var asset = c.getAssets().openFd(ASR_ASSET)) {
                return asset.getLength() == SIZES[ASR];
            } catch (IOException e) {
                return false;
            }
        }
        return SIZES[i] <= LIMIT && path(c,i).length() == SIZES[i];
    }
    static boolean supportsDots() {
        return Build.SUPPORTED_ABIS.length > 0 && "arm64-v8a".equals(Build.SUPPORTED_ABIS[0]);
    }
    static ActivityManager.MemoryInfo memory(Context c) {
        ActivityManager.MemoryInfo m = new ActivityManager.MemoryInfo();
        c.getSystemService(ActivityManager.class).getMemoryInfo(m);
        return m;
    }
    static void check(Context c, boolean dots) throws IOException {
        check(c,dots ? 0 : -1);
    }
    static void check(Context c, int model) throws IOException {
        boolean dots = model >= 0;
        ActivityManager.MemoryInfo m = memory(c);
        if (dots && !supportsDots()) throw new IOException("此模型需要 64 位 ARM 手机");
        long need = (model==FIRE || model==BASE) ? 5_500_000_000L : dots ? 4_500_000_000L : 580_000_000L;
        if (m.lowMemory || m.availMem < need + m.threshold)
            throw new IOException("可用内存不足，请关闭其他应用后重试");
    }

    static Uri findInFolder(Context context, Uri tree, int index) throws IOException {
        String[] columns = {Document.COLUMN_DOCUMENT_ID, Document.COLUMN_DISPLAY_NAME,
                Document.COLUMN_MIME_TYPE, Document.COLUMN_SIZE};
        ArrayDeque<String> folders = new ArrayDeque<>();
        HashSet<String> visited = new HashSet<>();
        folders.add(DocumentsContract.getTreeDocumentId(tree));
        Uri match = null;
        boolean wrongSize = false;
        while (!folders.isEmpty()) {
            String parent = folders.removeFirst();
            if (!visited.add(parent)) continue;
            Uri children = DocumentsContract.buildChildDocumentsUriUsingTree(tree,parent);
            try (Cursor rows = context.getContentResolver().query(children,columns,null,null,null)) {
                if (rows == null || rows.getExtras().getBoolean(DocumentsContract.EXTRA_LOADING)) {
                    throw new IOException("文件夹暂时无法读取，请稍后重试");
                }
                while (rows.moveToNext()) {
                    String id = rows.getString(0);
                    if (Document.MIME_TYPE_DIR.equals(rows.getString(2))) {
                        folders.addLast(id);
                    } else if (FILES[index].equalsIgnoreCase(rows.getString(1))) {
                        if (!rows.isNull(3) && rows.getLong(3)>=0 && rows.getLong(3)!=SIZES[index]) {
                            wrongSize = true;
                            continue;
                        }
                        Uri candidate = DocumentsContract.buildDocumentUriUsingTree(tree,id);
                        if (match != null && !match.equals(candidate)) {
                            throw new IOException("发现多个同名模型，请选择更具体的子文件夹或直接选择模型文件");
                        }
                        match = candidate;
                    }
                }
            }
        }
        if (match == null) throw new IOException(wrongSize ? "找到了同名文件，但文件大小不符"
                : "所选文件夹及子文件夹中没有找到 " + FILES[index]);
        return match;
    }

    static void importModel(Context c, Uri uri, int i, java.util.function.IntConsumer progress) throws Exception {
        if (i == ASR) throw new IOException("中文识别模型已内置");
        File dest = path(c,i);
        if (!supportsDots() || SIZES[i] > LIMIT) throw new IOException("此设备不支持该模型");
        if (new android.os.StatFs(c.getFilesDir().getPath()).getAvailableBytes() < SIZES[i] + 300_000_000L)
            throw new IOException("手机存储空间不足，请为模型文件额外留出 300 MB");
        try (android.content.res.AssetFileDescriptor afd = c.getContentResolver().openAssetFileDescriptor(uri,"r")) {
            if (afd == null) throw new IOException("无法读取文件");
            if (afd.getLength() >= 0 && afd.getLength() != SIZES[i])
                throw new IOException("文件大小不符，请选 " + FILES[i]);
        }
        File part = new File(dest + ".part");
        MessageDigest digest = MessageDigest.getInstance("SHA-256");
        try {
            try (InputStream in = c.getContentResolver().openInputStream(uri);
                 FileOutputStream out = new FileOutputStream(part)) {
                if (in == null) throw new IOException("无法读取文件");
                byte[] buf = new byte[1024 * 512];
                long total = 0;
                int n, prev = -1;
                while ((n=in.read(buf)) != -1) {
                    total += n;
                    if (total > SIZES[i]) throw new IOException("模型超出限制");
                    digest.update(buf,0,n);
                    out.write(buf,0,n);
                    int percent = Math.min(99, (int)(100*total/SIZES[i]));
                    if (percent != prev) progress.accept(prev=percent);
                }
                out.getFD().sync();
            }
            StringBuilder hex = new StringBuilder();
            for (byte b : digest.digest()) hex.append(String.format(Locale.ROOT,"%02x",b & 255));
            if (part.length() != SIZES[i] || !SHA[i].equalsIgnoreCase(hex.toString()))
                throw new IOException("模型校验未通过，请使用完整的 " + FILES[i]);
            Files.move(part.toPath(),dest.toPath(),StandardCopyOption.ATOMIC_MOVE);
            progress.accept(100);
        } finally { part.delete(); }
    }
}
