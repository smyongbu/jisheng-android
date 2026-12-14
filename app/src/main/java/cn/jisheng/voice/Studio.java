package cn.jisheng.voice;

import android.app.Activity;
import android.content.Context;
import android.content.res.ColorStateList;
import android.graphics.*;
import android.graphics.drawable.GradientDrawable;
import android.os.Bundle;
import android.text.*;
import android.util.TypedValue;
import android.view.*;
import android.view.inputmethod.InputMethodManager;
import android.widget.*;
import java.util.function.IntConsumer;

abstract class Studio extends Activity {
    static final int BG=0xff131920, PANEL=0xff1e2833, INK=0xffeff4fc, MUTED=0xffa2b2c5,
            BORDER=0xff354352, FIELD=0xff172029, BLUE=0xff96b9ff, GREEN=0xff97e1c0,
            MINT=0xff213f38, CORAL=0xfffa845d, DANGER=0xffffaa97;
    Typeface regular, bold;
    LinearLayout root, body, nav, dock;
    ScrollView scroll;
    int dp(int n) { return Math.round(n*getResources().getDisplayMetrics().density); }

    @Override protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        regular=Typeface.createFromAsset(getAssets(),"ui.ttf");
        bold=Typeface.create(regular,Typeface.BOLD);
        if(android.os.Build.VERSION.SDK_INT>=30) getWindow().setDecorFitsSystemWindows(false);
        else getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                |View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN|View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION);
        FrameLayout outer=new FrameLayout(this);
        outer.setBackgroundColor(BG);
        root=column();
        int width=getResources().getDisplayMetrics().widthPixels;
        outer.addView(root,new FrameLayout.LayoutParams(Math.min(width,dp(640)),-1,Gravity.CENTER_HORIZONTAL));
        outer.setOnApplyWindowInsetsListener((v,ins)->{
            if(android.os.Build.VERSION.SDK_INT>=30) {
                Insets a=ins.getInsets(WindowInsets.Type.systemBars()|WindowInsets.Type.displayCutout()|WindowInsets.Type.ime());
                v.setPadding(a.left,a.top,a.right,a.bottom);
            } else v.setPadding(ins.getSystemWindowInsetLeft(),ins.getSystemWindowInsetTop(),
                                ins.getSystemWindowInsetRight(),ins.getSystemWindowInsetBottom());
            return ins;
        });
        setContentView(outer);
        scroll=new ScrollView(this);
        scroll.setVerticalScrollBarEnabled(false);
        scroll.setClipToPadding(false);
        body=column();
        body.setPadding(dp(16),dp(4),dp(16),dp(20));
        body.setFocusableInTouchMode(true);
        scroll.addView(body,new ScrollView.LayoutParams(-1,-2));
        root.addView(scroll,new LinearLayout.LayoutParams(-1,0,1));
        dock=column();
        root.addView(dock,lp(-1,-2));
        nav=row();
        nav.setBackgroundColor(0xff18202a);
        nav.setPadding(dp(8),dp(5),dp(8),dp(4));
        root.addView(nav,lp(-1,-2));
    }
    void keyboardOff(){
        getSystemService(InputMethodManager.class).hideSoftInputFromWindow(body.getWindowToken(),0);
        body.requestFocus();
    }
    LinearLayout column() {
        LinearLayout v=new LinearLayout(this);
        v.setOrientation(LinearLayout.VERTICAL);
        return v;
    }
    LinearLayout row(){
        LinearLayout v=new LinearLayout(this);
        v.setGravity(Gravity.CENTER_VERTICAL);
        return v;
    }
    LinearLayout.LayoutParams lp(int w,int h){
        return new LinearLayout.LayoutParams(w<0?w:dp(w),h<0?h:dp(h));
    }
    void add(LinearLayout layout,View view,int top){
        LinearLayout.LayoutParams p=lp(-1,-2);
        p.topMargin=dp(top); layout.addView(view,p);
    }
    void flex(LinearLayout layout,View v,int gap,int height){
        LinearLayout.LayoutParams p=lp(0,height);
        p.weight=1; p.leftMargin=dp(gap);
        layout.addView(v,p);
    }
    GradientDrawable box(int color,int stroke,int rad){
        GradientDrawable d=new GradientDrawable();
        d.setColor(color); d.setCornerRadius(dp(rad));
        if(stroke!=0) d.setStroke(Math.max(1,dp(1)),stroke);
        return d;
    }
    TextView text(String s,int size,int color,boolean heavy){
        TextView t=new TextView(this);
        t.setText(s); t.setTextColor(color); t.setTextSize(size);
        t.setTypeface(heavy?bold:regular); t.setIncludeFontPadding(false);
        t.setLineSpacing(dp(3),1);
        return t;
    }
    TextView small(String s){ return text(s,13,MUTED,false); }
    void click(View view, Runnable r) {
        view.setOnClickListener(v->r.run());
        view.setFocusable(true);
        TypedValue a=new TypedValue();
        getTheme().resolveAttribute(android.R.attr.selectableItemBackground,a,true);
        view.setForeground(getDrawable(a.resourceId));
    }
    TextView button(String label,int color,Runnable action){
        TextView v=text(label,14,color,true);
        v.setPadding(dp(10),dp(8),dp(10),dp(8));
        v.setGravity(Gravity.CENTER); v.setMinHeight(dp(42));
        v.setBackground(box(FIELD,BORDER,10));
        v.setMaxLines(2); v.setEllipsize(TextUtils.TruncateAt.END);
        click(v,action);
        v.setAccessibilityDelegate(new View.AccessibilityDelegate(){
            @Override public void onInitializeAccessibilityNodeInfo(View host, android.view.accessibility.AccessibilityNodeInfo info){
                super.onInitializeAccessibilityNodeInfo(host,info);
                info.setClassName(Button.class.getName());
            }
        });
        return v;
    }
    TextView link(String label,Runnable action){
        TextView t=button(label,BLUE,action);
        t.setBackground(null); t.setMinHeight(dp(38));
        t.setPadding(dp(6),dp(6),dp(4),dp(6)); return t;
    }
    EditText input(String content,String hint,int lines,int max){
        EditText edit=new EditText(this){
            @Override public boolean dispatchTouchEvent(MotionEvent event){
                if(canScrollVertically(1)||canScrollVertically(-1)) {
                    int action=event.getActionMasked();
                    getParent().requestDisallowInterceptTouchEvent(action!=MotionEvent.ACTION_UP&&action!=MotionEvent.ACTION_CANCEL);
                }
                return super.dispatchTouchEvent(event);
            }
        };
        edit.setBackground(box(FIELD,BORDER,10));
        edit.setTextSize(lines>2?16:14); edit.setTypeface(regular);
        edit.setTextColor(INK); edit.setHintTextColor(0xff90a1b6);
        edit.setPadding(dp(12),dp(11),dp(12),dp(11));
        edit.setGravity(Gravity.TOP|Gravity.START);
        edit.setInputType(InputType.TYPE_CLASS_TEXT|InputType.TYPE_TEXT_FLAG_MULTI_LINE);
        edit.setFilters(new InputFilter[]{new InputFilter.LengthFilter(max)});
        edit.setMinLines(lines); edit.setMaxLines(Math.max(lines,7));
        edit.setHint(hint); edit.setText(content); edit.setLineSpacing(dp(3),1);
        edit.setContentDescription(hint);
        return edit;
    }
    void watch(EditText e,java.util.function.Consumer<String> change){
        e.addTextChangedListener(new TextWatcher(){
            public void beforeTextChanged(CharSequence s,int start,int count,int after){}
            public void onTextChanged(CharSequence s,int start,int before,int count){}
            public void afterTextChanged(Editable content){ change.accept(content.toString()); }
        });
    }
    LinearLayout panel(){
        LinearLayout v=column();
        v.setPadding(dp(14),dp(14),dp(14),dp(14));
        v.setBackground(box(PANEL,BORDER,15));
        add(body,v,12);
        return v;
    }
    LinearLayout title(LinearLayout parent,String label,View extra){
        LinearLayout bar=row();
        flex(bar,text(label,16,INK,true),0,-2);
        if(extra!=null) bar.addView(extra);
        add(parent,bar,0);
        return bar;
    }
    void rule(LinearLayout p){
        View line=new View(this);
        line.setBackgroundColor(BORDER);
        LinearLayout.LayoutParams param=lp(-1,1); param.topMargin=dp(14);param.bottomMargin=dp(14);
        p.addView(line,param);
    }
    TextView[] choices(LinearLayout p,String[] labels,int cols,int selected,IntConsumer choose){
        TextView[] buttons=new TextView[labels.length];
        LinearLayout bar=null;
        for(int i=0;i<buttons.length;i++){
            int index=i;
            if(i%cols==0) {bar=row();add(p,bar,i==0?10:7);}
            TextView t=buttons[i]=button(labels[i],INK,()->{
                mark(buttons,index);
                choose.accept(index);
            });
            t.setPadding(dp(3),dp(7),dp(3),dp(7));
            t.setMinHeight(dp(40));t.setTextSize(14);
            flex(bar,t,i%cols==0?0:7,-2);
        }
        mark(buttons,selected);
        return buttons;
    }
    void mark(TextView[] items,int selected){
        for(int i=0;i<items.length;i++){
            boolean on=i==selected;
            items[i].setSelected(on); items[i].setTextColor(on?GREEN:INK);
            items[i].setBackground(box(on?MINT:FIELD,on?0xff548973:BORDER,10));
        }
    }
    SeekBar slider(LinearLayout p,String title,String unit,int value,int min,int max,int step,IntConsumer change){
        LinearLayout line=row();
        line.addView(text(title,14,MUTED,false),lp(44,-2));
        TextView display=text(value+unit,14,BLUE,true);
        display.setGravity(Gravity.END);
        SeekBar bar=new SeekBar(this);
        bar.setContentDescription(title);bar.setMax((max-min)/step);
        bar.setProgress((value-min)/step);
        bar.setThumbTintList(ColorStateList.valueOf(BLUE));
        bar.setProgressTintList(ColorStateList.valueOf(BLUE));
        bar.setOnSeekBarChangeListener(new SeekBar.OnSeekBarChangeListener(){
            public void onProgressChanged(SeekBar v,int n,boolean user){
                display.setText(String.format(java.util.Locale.ROOT,"%d%s",min+n*step,unit));
                if(user) change.accept(min+n*step);
            }
            public void onStartTrackingTouch(SeekBar s){}
            public void onStopTrackingTouch(SeekBar s){}
        });
        flex(line,bar,0,40);line.addView(display,lp(62,-2));
        add(p,line,2);
        return bar;
    }
    void tabs(int page,IntConsumer select) {
        nav.removeAllViews();
        String[] titles={"配音","作品","模型"};
        for(int i=0;i<titles.length;i++){
            int idx=i; int color=i==page?BLUE:MUTED;
            LinearLayout item=column();item.setGravity(Gravity.CENTER);
            if(i==page) item.setBackground(box(0xff24334a,0,14));
            item.addView(new Symbol(this,i,color),lp(23,23));
            TextView caption=text(titles[i],12,color,i==page);
            caption.setGravity(Gravity.CENTER);
            item.addView(caption);
            item.setContentDescription(titles[i]);item.setSelected(page==i);
            click(item,()->select.accept(idx));flex(nav,item,i==0?0:6,53);
        }
    }
    static class Symbol extends View {
        final int which;
        final Path path=new Path();
        private static final int[] BARS={1,3,6,10,6,3,1};
        final Paint p=new Paint(Paint.ANTI_ALIAS_FLAG);
        public Symbol(Context c){ this(c,3,BLUE); }
        Symbol(Context c,int which,int color){
            super(c);this.which=which;p.setColor(color);p.setStrokeWidth(1.8f);
            p.setStyle(Paint.Style.STROKE);p.setStrokeCap(Paint.Cap.ROUND);p.setStrokeJoin(Paint.Join.ROUND);
            path.moveTo(12,2);path.lineTo(22,7);path.lineTo(12,12);path.lineTo(2,7);path.close();
        }
        @Override protected void onDraw(Canvas c){
            c.scale(getWidth()/24f,getHeight()/24f);
            if(which==0){
                c.drawRoundRect(8,2,16,15,4,4,p);c.drawArc(4,3,20,19,0,180,false,p);
                c.drawLine(12,19,12,22,p);c.drawLine(9,22,15,22,p);
            }else if(which==1){
                c.drawRoundRect(3,7,21,21,3,3,p);c.drawLine(6,3,18,3,p);
                c.drawLine(8,13,8,15,p);c.drawLine(12,11,12,17,p);c.drawLine(16,13,16,15,p);
            }else if(which==2){
                c.drawPath(path,p);
                for(int y=12;y<=17;y+=5){c.drawLine(2,y,12,y+5,p);c.drawLine(12,y+5,22,y,p);}
            }else{
                for(int i=0;i<BARS.length;i++) c.drawLine(2+3.3f*i,12-BARS[i],2+3.3f*i,12+BARS[i],p);
            }
        }
    }
}
