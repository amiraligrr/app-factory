use serde::Serialize;
use std::fs;
use std::process::Command;

#[derive(Serialize)]
struct RuntimeConfig {
    port: u16,
    host: String,
    token: String,
}

#[tauri::command]
fn get_runtime_config() -> Result<RuntimeConfig, String> {
    let home = std::env::var("HOME").map_err(|_| "HOME is not set".to_string())?;
    let path = format!("{home}/.config/appfactory/runtime.json");
    let raw = fs::read_to_string(&path)
        .map_err(|e| format!("Cannot read {path}: {e}. Start the AppFactory core with start.sh."))?;
    let parsed: serde_json::Value = serde_json::from_str(&raw).map_err(|e| format!("Invalid runtime.json: {e}"))?;
    let port = parsed.get("port").and_then(|v| v.as_u64()).unwrap_or(4781) as u16;
    let host = parsed.get("host").and_then(|v| v.as_str()).unwrap_or("127.0.0.1").to_string();
    let token = parsed
        .get("token")
        .and_then(|v| v.as_str())
        .filter(|v| v.len() >= 20)
        .ok_or_else(|| "runtime.json has no valid local API token".to_string())?
        .to_string();
    Ok(RuntimeConfig { port, host, token })
}

#[tauri::command]
fn open_url(url: String) -> Result<(), String> {
    if !(url.starts_with("https://") || url.starts_with("http://")) {
        return Err("Only http(s) URLs can be opened".into());
    }
    Command::new("xdg-open")
        .arg(&url)
        .spawn()
        .map(|_| ())
        .map_err(|e| format!("Could not open browser: {e}"))
}

pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![get_runtime_config, open_url])
        .run(tauri::generate_context!())
        .expect("error while running AppFactory");
}
