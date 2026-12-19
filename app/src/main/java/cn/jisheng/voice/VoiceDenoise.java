package cn.jisheng.voice;

import java.io.File;
import java.io.IOException;
import java.util.Arrays;

/** Light spectral denoising for selected voice clips. */
final class VoiceDenoise {
    private static final int RATE = 24000;
    private static final int SIZE = 1024;
    private static final int HOP = SIZE / 4;
    private static final double MIN_GAIN = Math.pow(10, -9.0 / 20);

    private VoiceDenoise() {}

    static long process(File source, File output) throws IOException {
        long duration = Wave.duration(source);
        if (duration < 100 || duration > 60000) throw new IOException("请选择 0.1 至 60 秒的音频");
        float[] samples = Wave.readMono(source,RATE,60);
        Wave.write(output,denoise(samples),RATE);
        return Wave.duration(output);
    }

    static float[] denoise(float[] input) {
        double[] signal = new double[input.length];
        double rc = 1 / (2 * Math.PI * 65);
        double alpha = rc / (rc + 1.0 / RATE);
        for (int i = 1; i < input.length; i++)
            signal[i] = alpha * (signal[i-1] + input[i] - input[i-1]);

        double[] window = new double[SIZE];
        for (int i=0; i<SIZE; i++) window[i] = .5 - .5 * Math.cos(2 * Math.PI * i / SIZE);
        int frames = (input.length + HOP - 1) / HOP;
        double[] energy = new double[frames];
        Integer[] quiet = new Integer[frames];
        for (int i=0; i<frames; i++) {
            quiet[i] = i;
            int first = i * HOP, end = Math.min(first+SIZE, input.length);
            for (int j=first; j<end; j++) energy[i] += signal[j] * signal[j];
            energy[i] /= end-first;
        }
        Arrays.sort(quiet, (a,b) -> Double.compare(energy[a],energy[b]));
        int count = Math.max(1,frames/6);
        boolean hasQuiet = energy[quiet[count-1]] < .12 * energy[quiet[frames*3/4]];
        double[] profile = new double[SIZE/2+1], re = new double[SIZE], im = new double[SIZE];
        if (hasQuiet) for (int i=0; i<count; i++) {
            spectrum(signal,quiet[i]*HOP,window,re,im);
            for (int bin=0; bin<profile.length; bin++)
                profile[bin] += (re[bin]*re[bin]+im[bin]*im[bin])/count;
        }

        double[] sum = new double[input.length], weights = new double[input.length];
        for (int start=-SIZE+HOP; start<input.length; start+=HOP) {
            spectrum(signal,start,window,re,im);
            for (int bin=0; bin<SIZE; bin++) {
                double power = re[bin]*re[bin]+im[bin]*im[bin];
                double noise = profile[Math.min(bin,SIZE-bin)];
                double gain = Math.sqrt(Math.max(MIN_GAIN*MIN_GAIN,1-1.8*noise/(power+1e-18)));
                re[bin] *= gain;
                im[bin] *= gain;
            }
            fft(re,im,true);
            for (int i=Math.max(0,-start); i<SIZE && start+i<input.length; i++) {
                sum[start+i] += re[i]*window[i];
                weights[start+i] += window[i]*window[i];
            }
        }
        float[] output = new float[input.length];
        for (int i=0; i<output.length; i++) output[i] = (float)(sum[i]/weights[i]);
        return output;
    }

    private static void spectrum(double[] signal,int start,double[] window,double[] re,double[] im) {
        Arrays.fill(im,0);
        for (int i=0; i<SIZE; i++) {
            int at = start+i;
            re[i] = at>=0 && at<signal.length ? signal[at]*window[i] : 0;
        }
        fft(re,im,false);
    }

    private static void fft(double[] re,double[] im,boolean inverse) {
        for (int i=1,j=0; i<SIZE; i++) {
            int bit = SIZE/2;
            while ((j&bit)!=0) { j ^= bit; bit >>= 1; }
            j ^= bit;
            if (i<j) {
                double x=re[i]; re[i]=re[j]; re[j]=x;
                x=im[i]; im[i]=im[j]; im[j]=x;
            }
        }
        for (int width=2; width<=SIZE; width*=2) {
            double theta = (inverse ? 2 : -2) * Math.PI / width;
            double stepRe = Math.cos(theta), stepIm = Math.sin(theta);
            for (int base=0; base<SIZE; base+=width) {
                double rotRe=1, rotIm=0;
                for (int j=base; j<base+width/2; j++) {
                    int k=j+width/2;
                    double x=re[k]*rotRe-im[k]*rotIm, y=re[k]*rotIm+im[k]*rotRe;
                    re[k]=re[j]-x; im[k]=im[j]-y;
                    re[j]+=x; im[j]+=y;
                    double next=rotRe*stepRe-rotIm*stepIm;
                    rotIm=rotRe*stepIm+rotIm*stepRe;
                    rotRe=next;
                }
            }
        }
        if (inverse) for (int i=0; i<SIZE; i++) re[i] /= SIZE;
    }
}
