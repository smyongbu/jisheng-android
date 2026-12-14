package cn.jisheng.voice;

import android.media.AudioFormat;
import android.media.MediaCodec;
import android.media.MediaExtractor;
import android.media.MediaFormat;
import android.os.SystemClock;
import java.io.File;
import java.io.IOException;
import java.io.RandomAccessFile;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.file.Files;
import java.nio.file.StandardCopyOption;

/** Runs only on the file executor, using a private copy of the selected document. */
final class VoiceImport {
    private static final int SECONDS = 120;
    private static final String TOO_LONG = "请先将音频裁至 2 分钟内";
    private static final String UNSUPPORTED = "手机无法解码这段音频，请改用 16 位 PCM WAV";

    private VoiceImport() {}

    static long prepare(File input) throws IOException {
        try {
            return Wave.duration(input); // Leave valid PCM WAVs unchanged, including stereo.
        } catch (IOException notPcm) {
            File temp = File.createTempFile("decode",".wav",input.getParentFile());
            try {
                try (RandomAccessFile out = new RandomAccessFile(temp,"rw")) {
                    decode(input,out);
                }
                long duration = Wave.duration(temp);
                Files.move(temp.toPath(),input.toPath(),StandardCopyOption.REPLACE_EXISTING);
                return duration;
            } finally { Files.deleteIfExists(temp.toPath()); }
        }
    }

    private static void decode(File input,RandomAccessFile out) throws IOException {
        MediaExtractor extractor = new MediaExtractor();
        try {
            extractor.setDataSource(input.getAbsolutePath());
            for (int i=0; i<extractor.getTrackCount(); i++) {
                MediaFormat format = extractor.getTrackFormat(i);
                String mime = format.getString(MediaFormat.KEY_MIME);
                if (mime==null || !mime.startsWith("audio/")) continue;
                if (format.containsKey(MediaFormat.KEY_DURATION)
                        && format.getLong(MediaFormat.KEY_DURATION)>SECONDS*1_000_000L)
                    throw new IOException(TOO_LONG);
                if (format.containsKey(MediaFormat.KEY_MAX_INPUT_SIZE)
                        && format.getInteger(MediaFormat.KEY_MAX_INPUT_SIZE)>1_048_576)
                    throw new IOException(UNSUPPORTED);
                extractor.selectTrack(i);
                MediaCodec codec = MediaCodec.createDecoderByType(mime);
                try {
                    codec.configure(format,null,null,0);
                    codec.start();
                    drain(extractor,codec,out);
                } finally { codec.release(); }
                return;
            }
            throw new IOException(UNSUPPORTED);
        } catch (IOException | RuntimeException e) {
            if (TOO_LONG.equals(e.getMessage())) throw new IOException(TOO_LONG,e);
            throw new IOException(UNSUPPORTED,e);
        } finally { extractor.release(); }
    }

    private static void drain(MediaExtractor extractor,MediaCodec codec,RandomAccessFile out) throws IOException {
        out.seek(44);
        MediaCodec.BufferInfo info = new MediaCodec.BufferInfo();
        ByteBuffer block = ByteBuffer.allocate(16384).order(ByteOrder.LITTLE_ENDIAN);
        boolean inputEnded = false;
        int rate = 0;
        long last = SystemClock.elapsedRealtime(), deadline = last+60_000;
        while (true) {
            long now = SystemClock.elapsedRealtime();
            if (now>deadline || now-last>8000 || Thread.currentThread().isInterrupted())
                throw new IOException(UNSUPPORTED);
            int in = inputEnded ? -1 : codec.dequeueInputBuffer(0);
            if (in>=0) {
                ByteBuffer buffer = codec.getInputBuffer(in);
                if (buffer==null || extractor.getSampleSize()>buffer.capacity()) throw new IOException(UNSUPPORTED);
                int n = extractor.readSampleData(buffer,0);
                if (n<0) {
                    codec.queueInputBuffer(in,0,0,0,MediaCodec.BUFFER_FLAG_END_OF_STREAM);
                    inputEnded=true;
                } else {
                    codec.queueInputBuffer(in,0,n,extractor.getSampleTime(),0);
                    extractor.advance();
                }
            }
            int index = codec.dequeueOutputBuffer(info,in>=0 ? 0 : 5000);
            if (index<0) continue;
            try {
                if (info.size>0 && (info.flags & MediaCodec.BUFFER_FLAG_CODEC_CONFIG)==0) {
                    MediaFormat format = codec.getOutputFormat(index);
                    int hz = format.getInteger(MediaFormat.KEY_SAMPLE_RATE);
                    if (hz<1000 || hz>192000 || (rate!=0 && hz!=rate)) throw new IOException(UNSUPPORTED);
                    if (format.containsKey(MediaFormat.KEY_PCM_ENCODING) &&
                            format.getInteger(MediaFormat.KEY_PCM_ENCODING)!=AudioFormat.ENCODING_PCM_16BIT)
                        throw new IOException(UNSUPPORTED);
                    rate = hz;
                    ByteBuffer pcm = codec.getOutputBuffer(index);
                    if (pcm==null) throw new IOException(UNSUPPORTED);
                    pcm.limit(info.offset+info.size).position(info.offset);
                    writeMono(out,pcm,block,format.getInteger(MediaFormat.KEY_CHANNEL_COUNT),rate);
                    last = SystemClock.elapsedRealtime();
                }
            } finally { codec.releaseOutputBuffer(index,false); }
            if ((info.flags & MediaCodec.BUFFER_FLAG_END_OF_STREAM)!=0) break;
        }
        if (rate==0) throw new IOException(UNSUPPORTED);
        Wave.writeHeader(out,1,rate);
    }

    static void writeMono(RandomAccessFile out,ByteBuffer pcm,ByteBuffer block,int channels,int rate)
            throws IOException {
        if (channels<1 || channels>8 || pcm.remaining()%(2*channels)!=0) throw new IOException(UNSUPPORTED);
        if (out.getFilePointer()-44 + pcm.remaining()/channels > SECONDS * rate * 2L)
            throw new IOException(TOO_LONG);
        pcm.order(ByteOrder.nativeOrder());
        while (pcm.hasRemaining()) {
            block.clear();
            while (pcm.hasRemaining() && block.hasRemaining()) {
                int sum = 0;
                for (int c=0; c<channels; c++) sum += pcm.getShort();
                block.putShort((short)(sum/channels));
            }
            out.write(block.array(),0,block.position());
        }
    }
}
