package cn.jisheng.voice;

import android.net.Uri;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import org.json.JSONObject;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.Robolectric;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.annotation.Config;
import java.io.File;
import java.nio.charset.StandardCharsets;
import static org.junit.Assert.*;

@RunWith(RobolectricTestRunner.class)
@Config(sdk=34)
public class SmokeTest {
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
