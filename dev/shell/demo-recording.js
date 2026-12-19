// Simulated microphone and local WAV processing for the desktop preview.
window.JishengDemoRecording = (() => {
  "use strict";
  const rate = 24000, size = 512, hop = 128;
  const text = "大家好，欢迎收听今天的节目，我们一起看看这款手机。";
  let sample;

  async function decode(url) {
    const response = await fetch(url);
    if (!response.ok) throw new Error("无法读取音频");
    return new OfflineAudioContext(1,1,rate).decodeAudioData(await response.arrayBuffer());
  }

  async function fixture() {
    const source = await decode("/speakers/0.wav");
    const result = new Float32Array(source.length+rate*2);
    const offset = Math.round(rate*.85);
    let seed = 326182, hiss = 0;
    for (let i=0; i<result.length; i++) {
      seed = (Math.imul(seed,1664525)+1013904223)>>>0;
      const random = seed / 4294967296 * 2 - 1;
      hiss = .7*hiss + .3*random;
      result[i] = .015*Math.sin(2*Math.PI*60*i/rate) + .045*hiss + .01*random;
    }
    const signal=source.getChannelData(0);
    for (let i=0; i<signal.length; i++) result[i+offset] += signal[i]*.8;
    return result;
  }

  function samples() {
    sample ??= fixture().catch(error=>{sample=null;throw error;});
    return sample;
  }

  async function durationMs() {
    return Math.round((await samples()).length * 1000 / rate);
  }

  async function recording(maxMillis=Infinity) {
    const audio=await samples();
    const limit=Math.floor(maxMillis*rate/1000);
    return wav("模拟麦克风录音.wav",audio.subarray(0,limit));
  }

  function fft(re,im,inverse=false) {
    for (let i=1,j=0; i<size; i++) {
      let bit=size>>1;
      while (j&bit) { j^=bit; bit>>=1; }
      j^=bit;
      if (i<j) {
        [re[i],re[j]]=[re[j],re[i]];
        [im[i],im[j]]=[im[j],im[i]];
      }
    }
    for (let width=2; width<=size; width*=2) {
      const angle=(inverse ? 2 : -2)*Math.PI/width, c=Math.cos(angle), s=Math.sin(angle);
      for (let start=0; start<size; start+=width) {
        let a=1,b=0;
        for (let i=start; i<start+width/2; i++) {
          const j=i+width/2, x=re[j]*a-im[j]*b, y=re[j]*b+im[j]*a;
          re[j]=re[i]-x; im[j]=im[i]-y;
          re[i]+=x; im[i]+=y;
          [a,b]=[a*c-b*s,b*c+a*s];
        }
      }
    }
    if (inverse) for (let i=0; i<size; i++) re[i]/=size;
  }

  function reduce(raw) {
    const input=new Float32Array(raw.length);
    const alpha=1/(1+2*Math.PI*65/rate);
    for (let i=1; i<raw.length; i++) input[i]=alpha*(input[i-1]+raw[i]-raw[i-1]);
    const window=Float64Array.from({length:size},(_,i)=>.5-.5*Math.cos(2*Math.PI*i/size));
    const re=new Float64Array(size), im=new Float64Array(size), profile=new Float64Array(size/2+1);
    function transform(start) {
      for (let i=0; i<size; i++) re[i]=(input[start+i] ?? 0)*window[i];
      im.fill(0);
      fft(re,im);
    }
    const frames=[];
    for (let start=0; start+size<=input.length; start+=hop) {
      let power=0;
      for (let i=start; i<start+size; i++) power+=input[i]*input[i];
      frames.push({start,power});
    }
    frames.sort((a,b)=>a.power-b.power);
    const count=Math.max(1,Math.floor(frames.length/6));
    if (frames[count-1].power<.12*frames[Math.floor(frames.length*.75)].power) {
      for (const {start} of frames.slice(0,count)) {
        transform(start);
        for (let i=0; i<profile.length; i++) profile[i]+=(re[i]**2+im[i]**2)/count;
      }
    }
    const output=new Float32Array(raw.length), weights=new Float32Array(raw.length);
    for (let start=hop-size; start<input.length; start+=hop) {
      transform(start);
      for (let i=0; i<size; i++) {
        const gain=Math.sqrt(Math.max(.126,1-1.8*profile[Math.min(i,size-i)]/(re[i]**2+im[i]**2+1e-18)));
        re[i]*=gain;
        im[i]*=gain;
      }
      fft(re,im,true);
      for (let i=Math.max(0,-start); i<size && start+i<input.length; i++) {
        output[start+i]+=re[i]*window[i];
        weights[start+i]+=window[i]**2;
      }
    }
    return output.map((value,i)=>value/weights[i]);
  }

  function wav(name,samples) {
    const buffer=new ArrayBuffer(44+samples.length*2);
    const view=new DataView(buffer);
    for (const [at,label] of [[0,"RIFF"],[8,"WAVEfmt "],[36,"data"]]) {
      [...label].forEach((c,i)=>view.setUint8(at+i,c.charCodeAt(0)));
    }
    for (const [at,value] of [[4,buffer.byteLength-8],[16,16],[24,rate],[28,rate*2],[40,samples.length*2]]) {
      view.setUint32(at,value,true);
    }
    for (const [at,value] of [[20,1],[22,1],[32,2],[34,16]]) view.setUint16(at,value,true);
    samples.forEach((value,i)=>view.setInt16(44+2*i,Math.round(Math.max(-1,Math.min(32767/32768,value))*32768),true));
    return new File([buffer],name,{type:"audio/wav"});
  }

  async function process(url) {
    const source=await decode(url);
    if (source.duration<.099 || source.duration>60.001) throw new Error("请选择 0.1 至 60 秒的音频");
    const original=source.getChannelData(0).slice();
    for (let channel=1; channel<source.numberOfChannels; channel++)
      source.getChannelData(channel).forEach((value,i)=>original[i]+=value);
    if (source.numberOfChannels>1) original.forEach((value,i)=>original[i]=value/source.numberOfChannels);
    return wav("降噪录音.wav",reduce(original));
  }

  return {text,recording,durationMs,process};
})();
