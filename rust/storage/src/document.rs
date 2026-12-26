//! Only the URI returned by the system CREATE_DOCUMENT dialog receives bytes.
use crate::Result;
use nsh::{activity, jni::objects::JValue};

type PickerResult = std::result::Result<activity::ActivityResult, activity::ActivityError>;
type Picker = std::pin::Pin<Box<dyn Future<Output = PickerResult> + Send + 'static>>;

const ERROR: &str = "无法保存所选文档";

pub async fn save(contents: String) -> Result<bool> {
    let resolver = nsh_core::element::run_on_main_thread(|| {
        nsh::with_env(|env| {
            let Some(activity) = nsh::presenting_activity(env)? else {
                return Ok(None);
            };
            let resolver = env
                .call_method(
                    activity.as_obj(),
                    "getContentResolver",
                    "()Landroid/content/ContentResolver;",
                    &[],
                )?
                .l()?;
            env.new_global_ref(resolver).map(Some)
        })
    })
    .await
    .map_err(|_| ERROR)?
    .map_err(|_| ERROR)?
    .ok_or(ERROR)?;

    let dialog = nsh::with_env(|env| {
        let action = env.new_string("android.intent.action.CREATE_DOCUMENT")?;
        let intent = env.new_object(
            "android/content/Intent",
            "(Ljava/lang/String;)V",
            &[JValue::Object(&action)],
        )?;
        let category = env.new_string("android.intent.category.OPENABLE")?;
        let mime = env.new_string("application/octet-stream")?;
        let title = env.new_string("android.intent.extra.TITLE")?;
        let name = env.new_string("Dewdrop.dewdrop")?;
        env.call_method(
            &intent,
            "addCategory",
            "(Ljava/lang/String;)Landroid/content/Intent;",
            &[JValue::Object(&category)],
        )?;
        env.call_method(
            &intent,
            "setType",
            "(Ljava/lang/String;)Landroid/content/Intent;",
            &[JValue::Object(&mime)],
        )?;
        env.call_method(
            &intent,
            "putExtra",
            "(Ljava/lang/String;Ljava/lang/String;)Landroid/content/Intent;",
            &[JValue::Object(&title), JValue::Object(&name)],
        )?;
        // Erase the opaque future's captured JNI lifetimes before leaving the local frame.
        let picker: Picker = Box::pin(activity::start_for_result(env, &intent));
        Ok(picker)
    })
    .map_err(|_| ERROR)?;
    let result = dialog.await.map_err(|_| ERROR)?;
    if result.code == activity::RESULT_CANCELED {
        return Ok(false);
    }
    if result.code != activity::RESULT_OK {
        return Err(ERROR);
    }
    let data = result.data.ok_or(ERROR)?;
    nsh_core::element::blocking(move || {
        nsh::with_env(|env| {
            let uri = env
                .call_method(data.as_obj(), "getData", "()Landroid/net/Uri;", &[])?
                .l()?;
            let bytes = env.byte_array_from_slice(contents.as_bytes())?;
            let stream = env
                .call_method(
                    resolver.as_obj(),
                    "openOutputStream",
                    "(Landroid/net/Uri;)Ljava/io/OutputStream;",
                    &[JValue::Object(&uri)],
                )?
                .l()?;
            let written = env.call_method(&stream, "write", "([B)V", &[JValue::Object(&bytes)]);
            if written.is_err() {
                env.exception_clear()?;
            }
            env.call_method(&stream, "close", "()V", &[])?;
            written.map(|_| true)
        })
        .map_err(|_| ERROR)
    })
    .await
    .map_err(|_| ERROR)?
}
