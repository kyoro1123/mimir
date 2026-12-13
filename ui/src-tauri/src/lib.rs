use std::path::PathBuf;
use tauri::Manager;

/// Where Mimir keeps its library and per-game caches: `data/` beside the exe
/// when it exists (the portable build ships one), else %LOCALAPPDATA%/Mimir.
/// Thumbnails there are served to the page by the asset protocol.
#[tauri::command]
fn data_dir(app: tauri::AppHandle) -> Result<PathBuf, String> {
    let portable = std::env::current_exe().map_err(|e| e.to_string())?.with_file_name("data");
    let dir = if portable.is_dir() {
        portable
    } else {
        app.path().local_data_dir().map_err(|e| e.to_string())?.join("Mimir")
    };
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    app.asset_protocol_scope().allow_directory(&dir, true).map_err(|e| e.to_string())?;
    Ok(dir)
}

/// Start a game's launcher from its own folder.
#[tauri::command]
fn launch(exe: PathBuf) -> Result<(), String> {
    let dir = exe.parent().ok_or("no folder")?;
    std::process::Command::new(&exe).current_dir(dir).spawn().map_err(|e| e.to_string())?;
    Ok(())
}

/// Put Mica behind the window. Only Windows 11 has it: elsewhere this returns
/// false and the page keeps its solid background.
#[tauri::command]
fn mica(window: tauri::WebviewWindow) -> bool {
    #[cfg(target_os = "windows")]
    return window_vibrancy::apply_mica(&window, Some(true)).is_ok();
    #[cfg(not(target_os = "windows"))]
    return false;
}

/// Windows 11 ships WebView2; a Windows 10 machine may not have it, and then
/// there is no page to explain anything: say so natively and offer the download.
#[cfg(target_os = "windows")]
fn webview_missing() -> bool {
    if tauri::webview_version().is_ok() {
        return false;
    }
    let yes = rfd::MessageDialog::new()
        .set_title("Mimir")
        .set_description("Mimir needs the Microsoft Edge WebView2 Runtime.\nOpen the download page?")
        .set_buttons(rfd::MessageButtons::YesNo)
        .show();
    if yes == rfd::MessageDialogResult::Yes {
        let _ = std::process::Command::new("explorer")
            .arg("https://developer.microsoft.com/microsoft-edge/webview2/")
            .spawn();
    }
    true
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    #[cfg(target_os = "windows")]
    if webview_missing() {
        return;
    }
    tauri::Builder::default()
        .plugin(tauri_plugin_http::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .invoke_handler(tauri::generate_handler![data_dir, launch, mica])
        .run(tauri::generate_context!())
        .expect("error while running Mimir");
}
