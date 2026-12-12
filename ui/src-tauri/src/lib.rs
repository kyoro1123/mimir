/// Put Mica behind the window. Only Windows 11 has it: elsewhere this returns
/// false and the page keeps its solid background.
#[tauri::command]
fn mica(window: tauri::WebviewWindow) -> bool {
    #[cfg(target_os = "windows")]
    return window_vibrancy::apply_mica(&window, Some(true)).is_ok();
    #[cfg(not(target_os = "windows"))]
    return false;
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![mica])
        .run(tauri::generate_context!())
        .expect("error while running Mimir");
}
