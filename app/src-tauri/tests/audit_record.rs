//! 操作审计写盘集成测试（FlowLens-50）——集成测试里 lib 按非 test 配置编译，
//! 所以 `audit::record` 真会落盘；用 `FLOWLENS_AUDIT_FILE` 指到临时目录，不碰真实审计文件。

use flowlens_lib::audit;

#[test]
fn record_writes_jsonl_and_list_reads_newest_first() {
    let dir = std::env::temp_dir().join(format!("fl-audit-it-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    let file = dir.join("nested").join("audit.jsonl");
    std::env::set_var("FLOWLENS_AUDIT_FILE", &file);

    audit::record("create_task", "dev", true, "修按钮\n第二行");
    std::thread::sleep(std::time::Duration::from_millis(3));
    audit::record("task_action:block", "dev/t_1", false, &"x".repeat(300));

    let raw = std::fs::read_to_string(&file).expect("audit.jsonl 应已创建（含上级目录）");
    assert_eq!(raw.lines().count(), 2);

    let l = audit::list(200);
    assert_eq!(l.len(), 2);
    assert_eq!(l[0].act, "task_action:block");
    assert!(!l[0].ok);
    assert_eq!(l[0].note.chars().count(), audit::FIELD_MAX + 1);
    assert!(l[0].ts > 1_600_000_000_000);
    assert!(l[1].ts <= l[0].ts);
    assert_eq!(l[1].note, "修按钮 第二行");

    // 超过 200 条只留最近的
    for i in 0..205 {
        audit::record("create_task", "dev", true, &format!("批量 {i}"));
    }
    let l2 = audit::list(200);
    assert_eq!(l2.len(), audit::MAX_ENTRIES);
    assert_eq!(l2[0].note, "批量 204");
    assert_eq!(raw.lines().count(), 2, "旧文件读取时不受后续 append 影响");

    audit::clear().unwrap();
    assert!(audit::list(10).is_empty());

    let _ = std::fs::remove_dir_all(&dir);
}
