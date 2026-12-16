package cn.jisheng.voice;

import java.util.ArrayList;
import java.util.List;

final class Script {
    static final String[] VOICES = {
        "女声 1", "女声 2", "男声 1", "男声 2",
        "女声 3", "女声 4", "男声 3", "男声 4",
        "女声 5", "女声 6", "男声 5", "男声 6"
    };
    static final String[] PRESETS = {"自然连贯", "轻快口播", "开箱体验", "科技新品", "好物分享", "沉稳讲解"};
    static final int[] SPEED = {100, 115, 112, 120, 108, 92};
    static final int[] PAUSE = {160, 85, 130, 90, 145, 240};
    static final String[] TONE = {"", "轻快自然", "略带惊喜", "自信、清晰", "亲切、真诚", "沉稳从容"};

    // Split by sentence first, then prefer clauses. Never cut a supplementary character in two.
    static List<String> split(String text, int limit) {
        if (limit < 2) throw new IllegalArgumentException();
        ArrayList<String> out = new ArrayList<>();
        for (String line : text.split("[\\r\\n]+")) {
            String s = line.trim();
            for (int i = 0; i < s.length();) {
                int max = Math.min(s.length(), i + limit), end = max, soft = -1;
                if (Character.isHighSurrogate(s.charAt(max - 1)) && max < s.length()) end = --max;
                for (int j = i; j < max; j++) {
                    char c = s.charAt(j);
                    if ("。！？!?；;".indexOf(c) >= 0) {
                        end = j + 1;
                        while (end < max && "。！？!?；;’”」》）".indexOf(s.charAt(end)) >= 0) end++;
                        break;
                    }
                    if ("，、,：: ".indexOf(c) >= 0 && j >= i + limit / 2) soft = j + 1;
                    if (j == max - 1 && max < s.length() && soft > 0) end = soft;
                }
                String t = s.substring(i, end).trim();
                if (!t.isEmpty()) out.add(t);
                i = end;
            }
        }
        return out;
    }

    static String escape(String s) {
        return s.replace("&","&amp;").replace("<","&lt;").replace(">","&gt;").replace("\"","&quot;");
    }
    static String tone(String text, String style) {
        return "<emo desc=\"" + escape(style) + "\">" + escape(text) + "</emo>";
    }
    static String rate(String text, int speed) {
        return "<rate, factor=" + java.math.BigDecimal.valueOf(speed, 2).stripTrailingZeros().toPlainString()
                + ">" + escape(text) + "</rate>";
    }
}
