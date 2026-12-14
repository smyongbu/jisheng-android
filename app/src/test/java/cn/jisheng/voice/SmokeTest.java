package cn.jisheng.voice;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.*;
import org.robolectric.annotation.*;
import org.robolectric.shadows.ShadowActivityManager;
import android.app.ActivityManager;
import android.graphics.*;
import android.os.*;
import android.view.*;
import android.widget.*;
import java.io.*;
import java.time.Duration;
import org.json.JSONObject;
import static org.junit.Assert.*;
import org.robolectric.shadows.ShadowBuild;
import org.robolectric.shadows.ShadowAlertDialog;
import android.app.AlertDialog;
import android.content.Intent;
import android.content.DialogInterface;
import static org.robolectric.Shadows.shadowOf;
@RunWith(RobolectricTestRunner.class)
@Config(sdk=34, qualifiers="w390dp-h844dp-xhdpi")
@GraphicsMode(GraphicsMode.Mode.NATIVE)
public class SmokeTest {
 int w,h;
 void snap(MainActivity a, String name) throws Exception {
    shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(32));
    View v = a.getWindow().getDecorView();
    v.measure(View.MeasureSpec.makeMeasureSpec(w, View.MeasureSpec.EXACTLY),View.MeasureSpec.makeMeasureSpec(h, View.MeasureSpec.EXACTLY));
    v.layout(0,0,w,h);
    var bm=Bitmap.createBitmap(w,h,Bitmap.Config.ARGB_8888);
    v.draw(new Canvas(bm));
    File folder=new File("build/screens");folder.mkdirs();
    try(var os = new FileOutputStream(new File(folder,name+"-"+w+".png"))){
        assertTrue(bm.compress(Bitmap.CompressFormat.PNG,100,os));
    }
    System.out.println("captured "+name+" "+w+"x"+h+" body="+a.body.getHeight()+" scroll="+a.scroll.getHeight());
 }
 TextView find(View v,String text){
    if(v instanceof TextView && ((TextView)v).getText().toString().equals(text))return (TextView)v;
    if(v instanceof ViewGroup){
        var g=(ViewGroup)v; for(int i=0;i<g.getChildCount();i++){
            var child=find(g.getChildAt(i),text);
            if(child!=null)return child;
        }
    }
    return null;
 }
 void idle(){shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(60));}
 void option(MainActivity a,String label){
    assertTrue(find(a.body,"更多").performClick());idle();
    var dlg=ShadowAlertDialog.getLatestAlertDialog(); assertNotNull(dlg);
    int which=java.util.Arrays.asList(shadowOf(dlg).getItems()).indexOf(label);
    assertTrue("Missing "+label,which>=0);
    shadowOf(dlg).clickOnItem(which);idle();
 }
 SeekBar seek(View v,String label) {
     if(v instanceof SeekBar && label.equals(v.getContentDescription())) return (SeekBar)v;
     if(v instanceof ViewGroup){var g=(ViewGroup)v;for(int i=0;i<g.getChildCount();i++){var child=seek(g.getChildAt(i),label);if(child!=null)return child;}}
     return null;
 }
 @Test @Config(qualifiers="w320dp-h640dp-xhdpi") public void narrow() throws Exception { open(); }
 @Test public void open() throws Exception {
    ShadowBuild.setSupportedAbis(new String[]{"arm64-v8a"});
    try (var controller = Robolectric.buildActivity(MainActivity.class).setup()) {
        MainActivity a = controller.get();
        ActivityManager.MemoryInfo mem = new ActivityManager.MemoryInfo();
        mem.totalMem=8_000_000_000L;
        mem.availMem=3_500_000_000L;
        mem.threshold=200_000_000L;
        shadowOf(a.getSystemService(ActivityManager.class)).setMemoryInfo(mem);
        w=a.getResources().getDisplayMetrics().widthPixels;
        h=a.getResources().getDisplayMetrics().heightPixels;
        snap(a,"first");
        assertEquals(3,a.nav.getChildCount());
        assertNotNull(find(a.root,"生成整段配音"));
        EditText text=(EditText)find(a.body,"");
        text.setText("现在我是在用手机来控制我的家里电脑。\n而且，无费用，永久使用。");
        assertTrue(find(a.body,"女声 2").performClick());
        assertTrue(find(a.body,"科技新品").performClick());
        assertTrue(find(a.body,"女声 2").isSelected());
        assertTrue(find(a.body,"科技新品").isSelected());
        assertNotNull(find(a.body,"120%"));
        snap(a,"compose");
        a.nav.getChildAt(1).performClick();
        snap(a,"empty");
        assertNotNull(find(a.body,"我的作品"));
        a.nav.getChildAt(2).performClick();
        snap(a,"models");
        assertNotNull(find(a.body,"本地模型"));
        assertNotNull(find(a.body,"DotTTS MeanFlow"));
        assertNotNull(find(a.body,"DotTTS Edit"));
        assertNotNull(find(a.body,"从手机导入"));
        assertTrue(find(a.body,"从手机导入").performClick());
        assertEquals(Intent.ACTION_OPEN_DOCUMENT,shadowOf(a).getNextStartedActivity().getAction());
        Models.check(a,false);
        assertThrows(IOException.class,()->Models.check(a,true));
        System.out.println("ARM64 import entries, file picker, low-memory guard passed");
        a.nav.getChildAt(0).performClick();
        assertTrue(find(a.body,"女声 2").isSelected());
        assertTrue(find(a.body,"科技新品").isSelected());
        assertNotNull(find(a.body,text.getText().toString()));
        File wav=new File(a.getCacheDir(),"test.wav");
        Wave.write(wav,new float[16000*5],16000);
        Library.commit(a,wav,new JSONObject().put("text","测试历史台词").put("name","男声 2").put("speed",115).put("voice",3).put("preset",1).put("pause",85));
        a.nav.getChildAt(1).performClick();
        snap(a,"history");
        assertNotNull(find(a.body,"转录"));
        assertNotNull(find(a.body,"导出"));
        assertNotNull(find(a.body,"裁剪"));
        option(a,"加载配音设置");
        assertTrue(find(a.body,"男声 2").isSelected());
        assertTrue(find(a.body,"轻快口播").isSelected());
        assertNotNull(find(a.body,"测试历史台词"));
        assertNotNull(find(a.body,"115%"));
        assertNotNull(find(a.body,"85 ms"));
        System.out.println("History restoring text, voice, speed and pause passed");
        a.nav.getChildAt(1).performClick();idle();
        assertTrue(find(a.body,"裁剪").performClick());idle();
        var trim=ShadowAlertDialog.getLatestAlertDialog();
        var layout=trim.getWindow().getDecorView();
        seek(layout,"起点").setProgress(1000);
        seek(layout,"终点").setProgress(3500);
        trim.getButton(DialogInterface.BUTTON_POSITIVE).performClick();
        for(int i=0;i<100 && Library.takes(a).size()<2;i++){Thread.sleep(25);idle();}
        idle();
        assertEquals(2,Library.takes(a).size());
        assertEquals(2500,Library.takes(a).get(0).getLong("duration"));
        option(a,"删除作品");
        ShadowAlertDialog.getLatestAlertDialog().getButton(DialogInterface.BUTTON_POSITIVE).performClick();idle();
        assertEquals(1,Library.takes(a).size());
        assertEquals(5000,Library.takes(a).get(0).getLong("duration"));
        System.out.println("Trim 5s WAV to 2.5s, save and delete copy passed");
        a.nav.getChildAt(0).performClick();idle();
        shadowOf(a).clearStartedServices();
        assertTrue(find(a.root,"生成整段配音").performClick());
        Intent submitted=shadowOf(a).getNextStartedService();
        assertEquals(RenderService.class.getName(),submitted.getComponent().getClassName());
        assertEquals("tts",submitted.getAction());
        JSONObject payload=new JSONObject(submitted.getStringExtra("meta"));
        assertEquals("测试历史台词",payload.getString("text"));
        assertEquals(3,payload.getInt("voice"));
        assertEquals(115,payload.getInt("speed"));
        assertEquals(85,payload.getInt("pause"));
        assertEquals("",payload.getString("style"));
        assertNotNull(find(a.root,"取消处理"));
        assertTrue(find(a.root,"取消处理").performClick());
        Intent cancel=shadowOf(a).getNextStartedService();
        assertEquals("cancel",cancel.getAction());
        assertEquals(submitted.getStringExtra("job"),cancel.getStringExtra("job"));
        System.out.println("RenderService dispatch and cancellation Intent passed");
        assertFalse(a.isFinishing());
    }
 }
}
