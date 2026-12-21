//! 任务用量与成本：只读汇总各 profile state.db 的 sessions 表。
//! 口径与全局一致：只读打开（SQLITE_OPEN_READ_ONLY），打不开/表缺失一律返回默认值，绝不 panic。
use crate::model::NodeUsage;
use rusqlite::{Connection, OpenFlags};

/// 对单个 state.db，按 session id 列表汇总 token 用量与费用。
///
/// 费用优先取 actual_cost_usd，缺失时退回 estimated_cost_usd，两者都没有记 0。
/// 任何失败（文件不存在、只读打开失败、sessions 表不存在、SQL 出错）都返回默认值。
pub fn sum_sessions(db_path: &str, ids: &[String]) -> NodeUsage {
    if ids.is_empty() {
        return NodeUsage::default();
    }
    let path = std::path::Path::new(db_path);
    if !path.exists() {
        return NodeUsage::default();
    }
    let Ok(conn) = Connection::open_with_flags(
        path,
        OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX,
    ) else {
        return NodeUsage::default();
    };
    // 只读护栏 + 忙等（state.db 可能被 profile 进程占用）
    let _ = conn.execute_batch("PRAGMA query_only=ON; PRAGMA busy_timeout=3000;");

    let q = vec!["?"; ids.len()].join(",");
    let sql = format!(
        "SELECT coalesce(sum(input_tokens),0), coalesce(sum(output_tokens),0), \
         coalesce(sum(cache_read_tokens),0), coalesce(sum(cache_write_tokens),0), \
         coalesce(sum(reasoning_tokens),0), \
         coalesce(sum(coalesce(actual_cost_usd, estimated_cost_usd, 0.0)),0.0), \
         coalesce(max(model),'') \
         FROM sessions WHERE id IN ({q})"
    );
    let mut stmt = match conn.prepare(&sql) {
        Ok(s) => s,
        Err(_) => return NodeUsage::default(),
    };
    stmt.query_row(rusqlite::params_from_iter(ids.iter()), |r| {
        Ok(NodeUsage {
            input_tokens: r.get(0)?,
            output_tokens: r.get(1)?,
            cache_read_tokens: r.get(2)?,
            cache_write_tokens: r.get(3)?,
            reasoning_tokens: r.get(4)?,
            cost_usd: r.get(5)?,
            model: r.get(6)?,
        })
    })
    .unwrap_or_default()
}

/// 合并多份用量（同一任务可能跨多个 state.db）：数值相加；
/// model 取非空值里字典序最大者（与 SQL 的 `max(model)` 口径一致，
/// 也保证跨库合并结果不依赖 HashMap 遍历顺序）。
pub fn add_usage(a: &NodeUsage, b: &NodeUsage) -> NodeUsage {
    NodeUsage {
        input_tokens: a.input_tokens + b.input_tokens,
        output_tokens: a.output_tokens + b.output_tokens,
        cache_read_tokens: a.cache_read_tokens + b.cache_read_tokens,
        cache_write_tokens: a.cache_write_tokens + b.cache_write_tokens,
        reasoning_tokens: a.reasoning_tokens + b.reasoning_tokens,
        cost_usd: a.cost_usd + b.cost_usd,
        model: [a.model.as_str(), b.model.as_str()]
            .into_iter()
            .filter(|m| !m.is_empty())
            .max()
            .unwrap_or("")
            .to_string(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 建一个带最小 sessions 表的临时库，返回文件路径。
    fn make_temp_db(name: &str) -> String {
        let path = std::env::temp_dir().join(format!("flowlens-usage-test-{name}.sqlite"));
        let _ = std::fs::remove_file(&path);
        let conn = Connection::open(&path).expect("建临时库失败");
        conn.execute_batch(
            "CREATE TABLE sessions (
                id TEXT PRIMARY KEY,
                model TEXT,
                input_tokens INTEGER,
                output_tokens INTEGER,
                cache_read_tokens INTEGER,
                cache_write_tokens INTEGER,
                reasoning_tokens INTEGER,
                estimated_cost_usd REAL,
                actual_cost_usd REAL
            );",
        )
        .expect("建表失败");
        path.to_string_lossy().to_string()
    }

    fn ids(v: &[&str]) -> Vec<String> {
        v.iter().map(|s| s.to_string()).collect()
    }

    #[test]
    fn sum_two_rows_and_cost_fallback() {
        let db = make_temp_db("sum");
        {
            let conn = Connection::open(&db).unwrap();
            // 第一行：actual 有值，取 actual
            conn.execute(
                "INSERT INTO sessions (id, model, input_tokens, output_tokens, cache_read_tokens, \
                 cache_write_tokens, reasoning_tokens, estimated_cost_usd, actual_cost_usd) \
                 VALUES ('s1','m-a',100,20,5,3,1,0.50,0.40)",
                [],
            )
            .unwrap();
            // 第二行：actual 为 NULL，退回 estimated
            conn.execute(
                "INSERT INTO sessions (id, model, input_tokens, output_tokens, cache_read_tokens, \
                 cache_write_tokens, reasoning_tokens, estimated_cost_usd, actual_cost_usd) \
                 VALUES ('s2','m-b',7,8,NULL,NULL,NULL,0.25,NULL)",
                [],
            )
            .unwrap();
        }
        let u = sum_sessions(&db, &ids(&["s1", "s2"]));
        assert_eq!(u.input_tokens, 107);
        assert_eq!(u.output_tokens, 28);
        assert_eq!(u.cache_read_tokens, 5);
        assert_eq!(u.cache_write_tokens, 3);
        assert_eq!(u.reasoning_tokens, 1);
        assert!((u.cost_usd - 0.65).abs() < 1e-9, "cost={}", u.cost_usd);
        assert!(!u.model.is_empty());
        let _ = std::fs::remove_file(&db);
    }

    #[test]
    fn unknown_ids_and_empty_ids_give_default() {
        let db = make_temp_db("unknown");
        {
            let conn = Connection::open(&db).unwrap();
            conn.execute(
                "INSERT INTO sessions (id, model, input_tokens, output_tokens) \
                 VALUES ('s1','m-a',10,20)",
                [],
            )
            .unwrap();
        }
        let u = sum_sessions(&db, &ids(&["nope-1", "nope-2"]));
        assert_eq!(u, NodeUsage::default());
        let u2 = sum_sessions(&db, &[]);
        assert_eq!(u2, NodeUsage::default());
        let _ = std::fs::remove_file(&db);
    }

    #[test]
    fn bad_path_and_missing_table_give_default() {
        // 坏路径
        let u = sum_sessions("/nonexistent/dir/state.db", &ids(&["s1"]));
        assert_eq!(u, NodeUsage::default());
        // 库存在但没有 sessions 表
        let path = std::env::temp_dir().join("flowlens-usage-test-notable.sqlite");
        let _ = std::fs::remove_file(&path);
        Connection::open(&path)
            .unwrap()
            .execute_batch("CREATE TABLE t(x);")
            .unwrap();
        let u2 = sum_sessions(&path.to_string_lossy(), &ids(&["s1"]));
        assert_eq!(u2, NodeUsage::default());
        let _ = std::fs::remove_file(&path);
    }

    #[test]
    fn add_usage_merges_fields() {
        let a = NodeUsage {
            input_tokens: 1,
            output_tokens: 2,
            cache_read_tokens: 3,
            cache_write_tokens: 4,
            reasoning_tokens: 5,
            cost_usd: 0.1,
            model: "m-a".into(),
        };
        let b = NodeUsage {
            input_tokens: 10,
            output_tokens: 20,
            cache_read_tokens: 30,
            cache_write_tokens: 40,
            reasoning_tokens: 50,
            cost_usd: 0.2,
            model: String::new(),
        };
        let m = add_usage(&a, &b);
        assert_eq!(m.input_tokens, 11);
        assert!((m.cost_usd - 0.3).abs() < 1e-9, "cost={}", m.cost_usd);
        assert_eq!(m.model, "m-a"); // b.model 为空 → 保留 a
    }

    #[test]
    fn add_usage_model_is_order_independent() {
        // 跨库合并时 model 的取值不能依赖 HashMap 遍历顺序
        let a = NodeUsage {
            input_tokens: 1,
            model: "deepseek-flash".into(),
            ..Default::default()
        };
        let b = NodeUsage {
            input_tokens: 2,
            model: "claude-sonnet".into(),
            ..Default::default()
        };
        let ab = add_usage(&a, &b);
        let ba = add_usage(&b, &a);
        assert_eq!(ab.model, "deepseek-flash"); // 字典序最大者
        assert_eq!(ab.model, ba.model);
        assert_eq!(ab.input_tokens, ba.input_tokens);
    }
}
