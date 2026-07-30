// Windows release 构建隐藏控制台窗口，勿删
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

// 桌面壳骨架：前端当前经 storage 抽象走 IndexedDB，Rust 侧命令
// （fs / ai_proxy / export / vault，见技术方案 §2）落地时在此注册。
fn main() {
    tauri::Builder::default()
        .run(tauri::generate_context!())
        .expect("error while running avn-studio");
}
