package cn.jisheng.voice;

import android.net.Uri;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import org.json.JSONObject;
import org.json.JSONArray;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.Robolectric;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.annotation.Config;
import java.io.File;
import java.io.ByteArrayInputStream;
import java.io.RandomAccessFile;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.file.Files;
import java.nio.charset.StandardCharsets;
import static org.junit.Assert.*;

@RunWith(RobolectricTestRunner.class)
@Config(sdk=34)
public class SmokeTest {
    @Test public void voiceImportStreamsMonoAndPreservesPcmWav() throws Exception {
        File audio = File.createTempFile("voice-import",".wav");
        try {
            ByteBuffer pcm = ByteBuffer.allocate(8).order(ByteOrder.nativeOrder());
            pcm.putShort((short)32767).putShort((short)1).putShort((short)-32768).putShort((short)0);
            ByteBuffer block = ByteBuffer.allocate(2).order(ByteOrder.LITTLE_ENDIAN);
            try (RandomAccessFile out = new RandomAccessFile(audio,"rw")) {
                out.seek(44);
                pcm.flip();
                VoiceImport.writeMono(out,pcm,block,2,24000);
                Wave.writeHeader(out,1,24000);
                out.seek(44 + 24000*120*2);
                pcm.rewind();
                assertThrows(java.io.IOException.class,()->VoiceImport.writeMono(out,pcm,block,2,24000));
            }
            byte[] original = Files.readAllBytes(audio.toPath());
            assertEquals(1,VoiceImport.prepare(audio));
            assertArrayEquals(original,Files.readAllBytes(audio.toPath()));
            assertArrayEquals(new float[]{.5f,-.5f},Wave.readMono(audio,24000,1),.0001f);
        } finally { Files.deleteIfExists(audio.toPath()); }
    }

    @Test public void textImportChecksEncodingAndLength() throws Exception {
        for (String encoding : new String[]{"UTF-8","UTF-16","GB18030"}) {
            byte[] file = "你好。\r\n第二段。".getBytes(encoding);
            assertEquals("你好。\n第二段。",MainActivity.readTranscript(new ByteArrayInputStream(file)));
        }
        assertEquals("原话",MainActivity.readTranscript(new ByteArrayInputStream(
                "\uFEFF原话".getBytes(StandardCharsets.UTF_8))));
        for (byte[] invalid : new byte[][]{new byte[65537],new byte[0],{0,1},"x".repeat(261).getBytes(StandardCharsets.UTF_8)}) {
            assertThrows(java.io.IOException.class,()->MainActivity.readTranscript(new ByteArrayInputStream(invalid)));
        }
    }

    @Test public void microphonePcmAndJoinedClipsKeepOrder() throws Exception {
        try (var controller = Robolectric.buildActivity(MainActivity.class).setup()) {
            MainActivity activity = controller.get();
            short[] pcm = new short[16000];
            assertThrows(java.io.IOException.class,()->VoiceRecorder.save(activity,pcm,pcm.length,16000));
            java.util.Arrays.fill(pcm,(short)8192);
            String a = VoiceRecorder.save(activity,pcm,8000,16000).getString("id");
            java.util.Arrays.fill(pcm,(short)-16384);
            String b = VoiceRecorder.save(activity,pcm,12000,24000).getString("id");
            String id = activity.joinReference(new JSONArray().put(b).put(a)).getString("id");
            File output = Library.file(activity,id,".wav");
            assertEquals(1000,Wave.duration(output));
            float[] samples = Wave.readMono(output,24000,12);
            assertEquals(24000,samples.length);
            assertEquals(-.5f,samples[11999],.0001f);
            assertEquals(.25f,samples[12000],.0001f);
            assertThrows(java.io.IOException.class,()->activity.joinReference(new JSONArray().put(a)));
            assertThrows(java.io.IOException.class,()->activity.joinReference(new JSONArray().put(a).put("../bad")));
        }
    }

    @Test public void voiceSettingsPreserveOrderAndSource() throws Exception {
        JSONArray lite = new JSONArray()
                .put(new JSONObject().put("id",11).put("name","讲解").put("hidden",false))
                .put(new JSONObject().put("id",0).put("name","轻柔").put("hidden",true));
        JSONArray dots = new JSONArray().put(new JSONObject().put("id","sample-1").put("name","原声")
                .put("transcript","今天好。").put("hidden",false));
        JSONObject data = new JSONObject().put("lite",lite).put("dots",dots);
        JSONObject saved = MainActivity.validateVoices(data);
        dots.getJSONObject(0).put("clips",new JSONArray().put("first").put("second"));
        JSONObject edited = MainActivity.validateVoices(data);
        assertEquals("second",edited.getJSONArray("dots").getJSONObject(0).getJSONArray("clips").getString(1));
        dots.getJSONObject(0).getJSONArray("clips").put("bad/path");
        assertThrows(java.io.IOException.class,()->MainActivity.validateVoices(data));
        dots.getJSONObject(0).remove("clips");
        assertEquals(11,saved.getJSONArray("lite").getJSONObject(0).getInt("id"));
        assertTrue(saved.getJSONArray("lite").getJSONObject(1).getBoolean("hidden"));
        assertEquals("今天好。",saved.getJSONArray("dots").getJSONObject(0).getString("transcript"));
        lite.put(lite.getJSONObject(0));
        assertThrows(java.io.IOException.class,()->MainActivity.validateVoices(data));
    }

    @Test public void designAndCloneKeepInputsSeparate() throws Exception {
        JSONObject input=new JSONObject().put("text","新的台词").put("description","清亮女声")
                .put("refId","test-1").put("transcript","录音原话");
        JSONObject design=MainActivity.studioSettings("design",input,true);
        assertEquals("新的台词",design.getString("text"));
        assertEquals("清亮女声",design.getString("description"));
        assertFalse(design.has("refId") || design.has("transcript"));
        JSONObject clone=MainActivity.studioSettings("clone",input,true);
        assertEquals("录音原话",clone.getString("transcript"));
        assertEquals("test-1",clone.getString("refId"));
        assertFalse(clone.has("description"));
        input.remove("refId");
        assertThrows(java.io.IOException.class,()->MainActivity.studioSettings("clone",input,true));
        MainActivity.studioSettings("clone",input,false);
        input.put("text","字".repeat(81));
        assertThrows(java.io.IOException.class,()->MainActivity.studioSettings("design",input,true));
        assertEquals(4_149_194_336L,Models.SIZES[Models.FIRE]);
        for (long size : Models.SIZES) assertTrue(size<=Models.LIMIT);
    }
    @Test public void opensPackagedFrontendAndRestrictsResources() throws Exception {
        try (var controller = Robolectric.buildActivity(MainActivity.class).setup()) {
            MainActivity activity = controller.get();
            android.view.ViewGroup content = activity.findViewById(android.R.id.content);
            WebView web = (WebView) content.getChildAt(0);
            WebResourceResponse page = activity.asset(Uri.parse(MainActivity.PAGE),"GET",null);
            assertEquals(200,page.getStatusCode());
            assertTrue(page.getResponseHeaders().get("Content-Security-Policy").contains("style-src 'self';"));
            assertFalse(page.getResponseHeaders().get("Content-Security-Policy").contains("unsafe-inline"));
            try (var stream = page.getData()) {
                String source = new String(stream.readAllBytes(),StandardCharsets.UTF_8);
                assertTrue(source.contains("id=\"phoneApp\""));
                assertTrue(source.contains("id=\"design-page\""));
                assertTrue(source.contains("id=\"clone-page\""));
                assertTrue(source.contains("/ui/app.js"));
                assertFalse(source.contains("id=\"phoneFrame\""));
            }
            assertFalse(web.getSettings().getAllowFileAccess());
            assertFalse(web.getSettings().getAllowContentAccess());
            assertEquals(404,activity.asset(Uri.parse("https://example.org/ui/app.js"),"GET",null).getStatusCode());
            assertEquals(404,activity.asset(Uri.parse(MainActivity.ORIGIN+"/ui/../model.int8.onnx"),"GET",null).getStatusCode());
            assertEquals(404,activity.asset(Uri.parse(MainActivity.ORIGIN+"/ui/app.js"),"POST",null).getStatusCode());
        }
    }

    @Test public void servesOnlySavedAudioWithByteRanges() throws Exception {
        try (var controller = Robolectric.buildActivity(MainActivity.class).setup()) {
            MainActivity activity = controller.get();
            File sample = File.createTempFile("sample",".wav",activity.getCacheDir());
            Wave.write(sample,new float[24000],24000);
            JSONObject take = new JSONObject().put("text","检查已有作品");
            Library.commit(activity,sample,take);
            Uri sound = Uri.parse(MainActivity.ORIGIN+"/audio/"+take.getString("id")+".wav");
            WebResourceResponse range = activity.asset(sound,"GET","bytes=0-43");
            assertEquals(206,range.getStatusCode());
            assertEquals("bytes 0-43/48044",range.getResponseHeaders().get("Content-Range"));
            try (var stream = range.getData()) {
                byte[] header = stream.readAllBytes();
                assertEquals(44,header.length);
                assertEquals("RIFF",new String(header,0,4,StandardCharsets.US_ASCII));
            }
            assertEquals(416,activity.asset(sound,"GET","bytes=999999-").getStatusCode());
            assertEquals(404,activity.asset(Uri.parse(MainActivity.ORIGIN+"/audio/absent.wav"),"GET",null).getStatusCode());
        }
    }
}
