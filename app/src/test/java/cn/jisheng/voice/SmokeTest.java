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
    @Test public void denoiseKeepsFullMinuteAndOriginalFile() throws Exception {
        File source = File.createTempFile("minute-input",".wav");
        File copy = File.createTempFile("minute-filtered",".wav");
        try {
            float[] samples = new float[16000*60];
            for (int i=samples.length-16000; i<samples.length; i++)
                samples[i] = (float)(.2*Math.sin(2*Math.PI*440*i/16000));
            Wave.write(source,samples,16000);
            byte[] original = Files.readAllBytes(source.toPath());
            assertEquals(60000,VoiceDenoise.process(source,copy));
            assertArrayEquals(original,Files.readAllBytes(source.toPath()));
            float[] filtered = Wave.readMono(copy,24000,60);
            assertTrue(Math.abs(filtered[filtered.length-10])>.05);
        } finally {
            Files.deleteIfExists(source.toPath());
            Files.deleteIfExists(copy.toPath());
        }
    }
    @Test public void denoiseAttenuatesQuietNoiseAndPreservesSpeechLevel() {
        float[] source = new float[72000];
        java.util.Random noise = new java.util.Random(23);
        for (int i=0; i<source.length; i++) {
            double tone = i>=24000 && i<48000 ? .2*Math.sin(2*Math.PI*440*i/24000) : 0;
            source[i]=(float)(tone + .007*noise.nextGaussian());
        }
        float[] reduced = VoiceDenoise.denoise(source);
        assertEquals(source.length,reduced.length);
        double oldNoise=0,newNoise=0,oldVoice=0,newVoice=0;
        for (int i=2000; i<22000; i++) {
            oldNoise+=source[i]*source[i]; newNoise+=reduced[i]*reduced[i];
            oldVoice+=source[i+24000]*source[i+24000]; newVoice+=reduced[i+24000]*reduced[i+24000];
        }
        assertTrue(newNoise < oldNoise*.6);
        assertEquals(1,newVoice/oldVoice,.08);
    }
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

    @Test public void scriptTxtAcceptsLongerTextThanReferenceTranscript() throws Exception {
        String text = "甲".repeat(1500);
        assertEquals(text, MainActivity.readTextFile(new ByteArrayInputStream(text.getBytes(StandardCharsets.UTF_8)),true));
        byte[] tooLong = (text+"乙").getBytes(StandardCharsets.UTF_8);
        assertThrows(java.io.IOException.class,()->MainActivity.readTextFile(new ByteArrayInputStream(tooLong),true));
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
            JSONArray clips = Library.read(Library.file(activity,id,".json")).getJSONArray("clips");
            assertEquals(b,clips.getString(0));
            assertEquals(a,clips.getString(1));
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

    @Test public void rhythmSettingsKeepStableIdsAndValidateCustomValues() throws Exception {
        JSONObject builtin = new JSONObject().put("id",3).put("hidden",true).put("name","改名");
        JSONObject custom = new JSONObject().put("id",Integer.MAX_VALUE).put("hidden",false)
                .put("name","开场白").put("speed",107).put("style","轻快有力");
        JSONArray rows = new JSONArray().put(custom).put(builtin);
        JSONObject library = new JSONObject().put("rows",rows);
        JSONArray saved = MainActivity.validateRhythms(library).getJSONArray("rows");
        assertEquals(Integer.MAX_VALUE,saved.getJSONObject(0).getInt("id"));
        assertEquals("轻快有力",saved.getJSONObject(0).getString("style"));
        assertEquals(107,saved.getJSONObject(0).getInt("speed"));
        assertTrue(saved.getJSONObject(1).getBoolean("hidden"));
        assertFalse(saved.getJSONObject(1).has("name"));
        for (int key : new int[]{-1,0,5,Integer.MAX_VALUE})
            assertEquals(key,MainActivity.normalize(new JSONObject().put("preset",key)).getInt("preset"));
        assertThrows(java.io.IOException.class,()->MainActivity.normalize(new JSONObject().put("preset",2147483648L)));
        rows.put(builtin);
        assertThrows(java.io.IOException.class,()->MainActivity.validateRhythms(library));
        rows.remove(2);
        for (Object[] invalid : new Object[][]{{"id",2147483648L},{"id",-1},{"hidden","true"},{"name","　"},
                {"name","🎤".repeat(11)},{"style","字".repeat(81)},{"speed",146},{"speed",80.5}}) {
            rows.put(0,new JSONObject(custom.toString()).put((String)invalid[0],invalid[1]));
            assertThrows(java.io.IOException.class,()->MainActivity.validateRhythms(library));
        }
        JSONArray many = new JSONArray();
        library.put("rows",many);
        assertEquals(0,MainActivity.validateRhythms(library).getJSONArray("rows").length());
        for (int i=0;i<64;i++) many.put(new JSONObject(custom.toString()).put("id",6+i).put("name","节奏"+i));
        assertEquals(64,MainActivity.validateRhythms(library).getJSONArray("rows").length());
        many.put(builtin);
        assertThrows(java.io.IOException.class,()->MainActivity.validateRhythms(library));
    }

    @Test public void composeAlwaysUsesDotsAndHasReferencesForAllSpeakers() throws Exception {
        for (String ref : new String[]{"","sample-1"}) {
            JSONObject old = new JSONObject().put("text","字".repeat(1500)).put("refId",ref)
                    .put("dots",false).put("fireVoice",!ref.isEmpty()).put("speed",115).put("style","轻快自然");
            JSONObject draft = MainActivity.normalize(old);
            assertTrue(draft.getBoolean("dots"));
            assertFalse(draft.getBoolean("fireVoice"));
            assertEquals(ref,draft.getString("refId"));
            assertEquals(1500,draft.getString("text").length());
            assertEquals(115,draft.getInt("speed"));
            assertEquals("轻快自然",draft.getString("style"));
        }
        var assets = org.robolectric.RuntimeEnvironment.getApplication().getAssets();
        try (var words = assets.open("speakers/transcript.txt")) {
            assertFalse(new String(words.readAllBytes(),StandardCharsets.UTF_8).trim().isEmpty());
        }
        for (int i=0;i<Script.VOICES.length;i++) {
            File wav=File.createTempFile("speaker",".wav");
            try (var sample=assets.open("speakers/"+i+".wav")) {
                Files.copy(sample,wav.toPath(),java.nio.file.StandardCopyOption.REPLACE_EXISTING);
                assertTrue(Wave.duration(wav)>=1000 && Wave.duration(wav)<=12000);
                assertTrue(Wave.readMono(wav,48000,12).length>=48000);
            } finally { Files.deleteIfExists(wav.toPath()); }
        }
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
        assertEquals("instruct",clone.getString("cloneModel"));
        input.put("cloneModel","base").put("language","ZH_Sichuan");
        clone=MainActivity.studioSettings("clone",input,true);
        assertEquals(Models.BASE, Models.studioModel(clone.getString("cloneModel")));
        assertEquals("ZH_Sichuan", clone.getString("language"));
        assertEquals(4180336192L, Models.SIZES[Models.BASE]);
        assertFalse(MainActivity.studioSettings("design",input,true).has("cloneModel"));
        input.put("cloneModel","unknown");
        assertThrows(java.io.IOException.class,()->MainActivity.studioSettings("clone",input,true));
        input.remove("cloneModel");
        input.remove("refId");
        assertThrows(java.io.IOException.class,()->MainActivity.studioSettings("clone",input,true));
        MainActivity.studioSettings("clone",input,false);
        input.put("text","字".repeat(81));
        assertThrows(java.io.IOException.class,()->MainActivity.studioSettings("design",input,true));
        assertEquals(4_149_194_336L,Models.SIZES[Models.FIRE]);
        for (long size : Models.SIZES) assertTrue(size<=Models.LIMIT);
    }
    @Test public void editUsesIndependentSourceAndRequiresAChange() throws Exception {
        JSONObject data=new JSONObject().put("sourceId","wave-1").put("text","原话").put("style","轻柔").put("speed",93);
        JSONObject edit=MainActivity.editSettings(data,true);
        assertEquals("edit",edit.getString("kind"));
        assertEquals("wave-1",edit.getString("sourceId"));
        assertEquals(93,edit.getInt("speed"));
        assertFalse(edit.has("refId"));
        data.put("speed",100).put("style","");
        assertThrows(java.io.IOException.class,()->MainActivity.editSettings(data,true));
        assertEquals(100,MainActivity.editSettings(data,false).getInt("speed"));
        data.put("speed",146);
        assertThrows(java.io.IOException.class,()->MainActivity.editSettings(data,true));
        data.put("speed",110).put("text","");
        assertThrows(java.io.IOException.class,()->MainActivity.editSettings(data,true));
        data.put("text","原话").put("sourceId","");
        assertThrows(java.io.IOException.class,()->MainActivity.editSettings(data,true));
    }
    @Test public void editSplitsExactFramesWithoutChangingSource() throws Exception {
        File dir=Files.createTempDirectory("edit-frames").toFile();
        File original=new File(dir,"source.wav"), rejoined=new File(dir,"output.wav");
        var parts=java.util.List.of(new File(dir,"1.wav"),new File(dir,"2.wav"));
        try {
            Wave.write(original,new float[]{.7f,.1f,-.2f,.3f,-.4f},24000);
            byte[] before=Files.readAllBytes(original.toPath());
            assertFalse(Wave.splitForEdit(original,parts,new long[]{1,3}));
            assertTrue(Wave.splitForEdit(original,parts,new long[]{2,3}));
            assertEquals(java.util.List.of(2L,3L),Wave.join(parts,rejoined,0));
            assertArrayEquals(before,Files.readAllBytes(rejoined.toPath()));
            assertArrayEquals(before,Files.readAllBytes(original.toPath()));
        } finally {
            for (File part:parts) part.delete();
            original.delete();rejoined.delete();dir.delete();
        }
    }
    @Test public void opensPackagedFrontendAndRestrictsResources() throws Exception {
        try (var controller = Robolectric.buildActivity(MainActivity.class).setup()) {
            MainActivity activity = controller.get();
            android.view.ViewGroup content = activity.findViewById(android.R.id.content);
            android.view.ViewGroup viewport = (android.view.ViewGroup) content.getChildAt(0);
            WebView web = (WebView) viewport.getChildAt(0);
            WebResourceResponse page = activity.asset(Uri.parse(MainActivity.PAGE),"GET",null);
            assertEquals(200,page.getStatusCode());
            assertTrue(page.getResponseHeaders().get("Content-Security-Policy").contains("style-src 'self';"));
            assertFalse(page.getResponseHeaders().get("Content-Security-Policy").contains("unsafe-inline"));
            try (var stream = page.getData()) {
                String source = new String(stream.readAllBytes(),StandardCharsets.UTF_8);
                assertTrue(source.contains("id=\"phoneApp\""));
                assertTrue(source.contains("id=\"design-page\""));
                assertTrue(source.contains("id=\"clone-page\""));
                assertTrue(source.contains("id=\"edit-page\""));
                assertTrue(source.contains("/ui/app.js"));
                assertFalse(source.contains("id=\"phoneFrame\""));
            }
            assertEquals(200,activity.asset(Uri.parse(MainActivity.ORIGIN+"/ui/production.js"),"GET",null).getStatusCode());
            Uri sample = Uri.parse(MainActivity.ORIGIN+"/speakers/11.wav");
            WebResourceResponse firstBytes = activity.asset(sample,"GET","bytes=0-3");
            assertEquals(206,firstBytes.getStatusCode());
            try (var data = firstBytes.getData()) {
                assertEquals("RIFF",new String(data.readAllBytes(),StandardCharsets.US_ASCII));
            }
            assertEquals(404,activity.asset(Uri.parse(MainActivity.ORIGIN+"/speakers/12.wav"),"GET",null).getStatusCode());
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
