#include <jni.h>
#include "audiocpp.h"
#include <unistd.h>
#include <sys/resource.h>
#include <algorithm>
#include <cstdint>
#include <cstdlib>
#include <memory>
#include <stdexcept>
#include <string>
#include <vector>

namespace {
void check(audiocpp_status value) {
    if (value != AUDIOCPP_OK) throw std::runtime_error(audiocpp_last_error());
}
void fail(JNIEnv *env, const std::exception &e) {
    if (!env->ExceptionCheck())
        env->ThrowNew(env->FindClass("java/io/IOException"), e.what());
}
std::string stringOf(JNIEnv *env, jbyteArray bytes) {
    if (!bytes) return {};
    std::string out(env->GetArrayLength(bytes), '\0');
    if (!out.empty()) env->GetByteArrayRegion(bytes, 0, out.size(), reinterpret_cast<jbyte *>(out.data()));
    return out;
}
struct Context {
    bool fire = false;
    bool design = false;
    bool base_clone = false;
    audiocpp_registry *registry = nullptr;
    audiocpp_model *model = nullptr;
    audiocpp_session *session = nullptr;
    ~Context() {
        if (session) audiocpp_session_free(session);
        if (model) audiocpp_model_free(model);
        if (registry) audiocpp_registry_free(registry);
    }
};
}

extern "C" JNIEXPORT jlong JNICALL
Java_cn_jisheng_voice_DotEngine_open(JNIEnv *env, jclass, jbyteArray filename, jint threads, jint mode) {
    try {
        auto ptr = std::make_unique<Context>();
        auto path = stringOf(env, filename);
        // GGUF may carry tokenizer files. Android does not give apps a writable /tmp.
        if (setenv("TMPDIR", path.substr(0, path.rfind('/')).c_str(), 1) != 0)
            throw std::runtime_error("Cannot set private model cache");
        check(audiocpp_registry_create(nullptr, &ptr->registry));
        ptr->fire = mode != 0;
        ptr->design = mode == 1;
        ptr->base_clone = mode == 3;
        audiocpp_model_config cfg{ptr->fire ? "fireredtts3" : "dots_tts",nullptr,nullptr,nullptr};
        check(audiocpp_model_load(ptr->registry, path.c_str(), &cfg, nullptr, &ptr->model));
        audiocpp_backend_config backend{"cpu",0,threads};
        std::unique_ptr<audiocpp_options, decltype(&audiocpp_options_free)> options(
            audiocpp_options_create(), audiocpp_options_free);
        if (!options) throw std::bad_alloc();
        check(audiocpp_options_set(options.get(), ptr->fire ? "fireredtts3.mem_saver" : "dots_tts.mem_saver", "true"));
        if (!ptr->fire) check(audiocpp_options_set(options.get(), "dots_tts.reference_cache_slots", "1"));
        const char *task = ptr->design ? "vdes" : ptr->base_clone ? "clon" : "tts";
        check(audiocpp_session_create(ptr->model, task, "offline", &backend, options.get(), &ptr->session));
        return reinterpret_cast<jlong>(ptr.release());
    } catch (const std::exception &e) { fail(env,e); return 0; }
}

extern "C" JNIEXPORT jfloatArray JNICALL
Java_cn_jisheng_voice_DotEngine_run(JNIEnv *env, jclass, jlong handle, jbyteArray words,
        jfloatArray audio, jbyteArray transcript, jbyteArray instruction, jbyteArray language, jintArray rate, jint parameter) {
    try {
        auto *ctx = reinterpret_cast<Context *>(handle);
        if (!ctx) throw std::runtime_error("DotTTS session closed");
        auto text = stringOf(env,words);
        auto refText = stringOf(env,transcript);
        auto edit = stringOf(env,instruction);
        auto languageTag = stringOf(env,language);
        std::unique_ptr<audiocpp_request, decltype(&audiocpp_request_free)> req(
            audiocpp_request_create(), audiocpp_request_free);
        if (!req) throw std::bad_alloc();
        check(audiocpp_request_set_text(req.get(), text.c_str(), ctx->fire ? languageTag.c_str() : nullptr));
        auto option = [&](const char *key, const char *value) {
            check(audiocpp_request_set_option(req.get(), key, value));
        };
        if (ctx->fire) {
            option("num_inference_steps", std::to_string(parameter).c_str());
            if (!ctx->base_clone) option("template_name", ctx->design ? "voice_design" : "instruct_tts");
            if (ctx->design) {
                if (audio || edit.empty()) throw std::runtime_error("Missing voice description");
                option("instruct", edit.c_str());
            } else if (!audio || refText.empty() || !edit.empty()) {
                throw std::runtime_error("Missing reference audio or transcript");
            }
        } else {
            option("seed", std::to_string(parameter).c_str());
            // Each Edit patch represents 160 ms at 48 kHz. Source and output
            // consume the same budget, including when slowing down the speech.
            const int patches = audio && !edit.empty() ? (env->GetArrayLength(audio)+7679)/7680 : 0;
            option("max_tokens", std::to_string(std::max(384, patches*5/2+48)).c_str());
        }
        if (audio) {
            std::vector<float> pcm(env->GetArrayLength(audio));
            env->GetFloatArrayRegion(audio, 0, pcm.size(), pcm.data());
            if (edit.empty()) {
                check(audiocpp_request_set_voice_audio(req.get(),pcm.data(),pcm.size(),ctx->fire ? 24000 : 48000,1));
                if (!refText.empty()) option("reference_text",refText.c_str());
            } else {
                check(audiocpp_request_set_audio(req.get(),pcm.data(),pcm.size(),48000,1));
                option("template_name", "edit");
                option("instruct", edit.c_str());
                option("source_text", text.c_str());
                option("target_text", text.c_str());
                option("use_xvector", "auto");
            }
        }
        audiocpp_result *raw = nullptr;
        auto status = audiocpp_session_run(ctx->session, req.get(), &raw);
        std::unique_ptr<audiocpp_result, decltype(&audiocpp_result_free)> result(raw, audiocpp_result_free);
        check(status);
        const float *data = nullptr;
        size_t frames = 0;
        int sr = 0, channels = 0;
        check(audiocpp_result_audio(raw,&data,&frames,&sr,&channels));
        const unsigned maxSeconds = !ctx->fire && !edit.empty() ? 90u : 60u;
        if (!data || channels != 1 || sr <= 0 || sr > 96000 || !frames || frames > sr * maxSeconds)
            throw std::runtime_error("Invalid synthesis output");
        env->SetIntArrayRegion(rate,0,1,&sr);
        auto copy = env->NewFloatArray(frames);
        if (copy) env->SetFloatArrayRegion(copy,0,frames,data);
        return copy;
    } catch (const std::exception &e) { fail(env,e); return nullptr; }
}

extern "C" JNIEXPORT void JNICALL
Java_cn_jisheng_voice_DotEngine_free(JNIEnv*, jclass, jlong handle) {
    delete reinterpret_cast<Context *>(handle);
}
