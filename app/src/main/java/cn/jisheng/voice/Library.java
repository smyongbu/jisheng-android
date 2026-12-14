package cn.jisheng.voice;

import android.content.Context;
import org.json.JSONObject;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.util.*;

final class Library {
    static File dir(Context c) {
        File folder = new File(c.getFilesDir(), "takes");
        folder.mkdirs();
        return folder;
    }
    static File status(Context c) { return new File(c.getFilesDir(),"job.json"); }
    static File file(Context c,String id,String ext) {
        if (!id.matches("[a-zA-Z0-9_-]+")) throw new IllegalArgumentException("文件名无效");
        return new File(dir(c), id + ext);
    }
    static String newId() {
        return System.currentTimeMillis() + "-" + UUID.randomUUID().toString().substring(0,8);
    }
    static JSONObject read(File f) {
        try {
            if (f.length()>128*1024 || !f.isFile()) return new JSONObject();
            return new JSONObject(new String(Files.readAllBytes(f.toPath()), StandardCharsets.UTF_8));
        } catch (Exception ignored) { return new JSONObject(); }
    }
    static void save(File dest,JSONObject meta) throws IOException {
        File tmp=File.createTempFile("draft", ".tmp",dest.getParentFile());
        try {
            Files.write(tmp.toPath(),meta.toString().getBytes(StandardCharsets.UTF_8));
            Files.move(tmp.toPath(),dest.toPath(), StandardCopyOption.ATOMIC_MOVE);
        } finally { tmp.delete(); }
    }
    static void commit(Context c, File wav,JSONObject meta) throws Exception {
        String id = newId();
        long length = Wave.duration(wav);
        if (length <= 0) throw new IOException("未生成有效音频");
        meta.put("id",id).put("time",System.currentTimeMillis()).put("duration",length);
        File target=file(c,id,".wav");
        Files.move(wav.toPath(),target.toPath(),StandardCopyOption.ATOMIC_MOVE);
        try { save(file(c,id,".json"),meta); }
        catch(Exception e) { target.delete(); throw e; }
    }
    static List<JSONObject> takes(Context c) {
        List<JSONObject> out = new ArrayList<>();
        File[] files=dir(c).listFiles((d,name)->name.endsWith(".json"));
        if(files!=null) {
            Arrays.sort(files,Collections.reverseOrder());
            for(File f:files) {
                JSONObject meta=read(f);
                String id=meta.optString("id");
                if (!id.isEmpty() && f.getName().equals(id+".json") && file(c,id,".wav").isFile()) out.add(meta);
            }
        }
        return out;
    }
    static void copy(InputStream input,OutputStream output,long max) throws IOException {
        try (InputStream in=input; OutputStream out=output) {
            if (in==null || out==null) throw new IOException("无法打开文件");
            byte[] b=new byte[65536]; long size=0; int n;
            while((n=in.read(b))!=-1) {
                size+=n;
                if(size>max) throw new IOException("音频过大，请选择较短的 WAV");
                out.write(b,0,n);
            }
        }
    }
}
