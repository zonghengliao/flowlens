pub mod activity;
pub mod hermes;
pub mod model;
pub mod text;

use model::{BoardInfo, Flow, ProjectInfo};

#[tauri::command]
fn list_boards() -> Result<Vec<BoardInfo>, String> {
    hermes::list_boards()
}

#[tauri::command]
fn list_projects(board: String) -> Result<Vec<ProjectInfo>, String> {
    hermes::list_projects(&board)
}

#[tauri::command]
fn get_flow(board: String, project: String) -> Result<Flow, String> {
    hermes::get_flow(&board, &project)
}

#[tauri::command]
fn flow_rev(board: String, project: String) -> Result<String, String> {
    hermes::flow_rev(&board, &project)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![list_boards, list_projects, get_flow, flow_rev])
        .run(tauri::generate_context!())
        .expect("error while running Hermes Flow");
}
