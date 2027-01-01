use super::*;
use tempfile::{TempDir, tempdir};

fn request(dir: &TempDir, request: Value) -> Result<Value> {
    run(dir.path(), serde_json::from_value(request).unwrap())
}

#[test]
fn only_matching_live_trials_share_the_first_apps_directory() {
    let first = tempdir().unwrap();
    let second = tempdir().unwrap();
    let root = |scope, dir: &TempDir| directory(scope, Some(dir.path().to_owned())).unwrap();
    let original = root("trial-restart", &first);
    assert_eq!(root("trial-restart", &second), original);
    assert_ne!(root("trial-independent", &second), original);
    assert_eq!(root("device", &second), second.path());
    drop(first);
    assert!(root("trial-restart", &second).starts_with(second.path()));
}

#[test]
fn portable_json_preserves_exact_text_and_survives_failed_replacement() {
    let dir = tempdir().unwrap();
    let read = || request(&dir, json!({"action":"readLegacy"}));
    let write = |raw: &str| request(&dir, json!({"action":"writeLegacy","raw":raw}));
    assert_eq!(read().unwrap(), Value::Null);
    write("{}").unwrap();
    let original = " { \"draft\": \"草稿\" }\n";
    write(original).unwrap();
    assert_eq!(read().unwrap(), original);
    fs::create_dir(dir.path().join("dewdrop-data.json.tmp")).unwrap();
    assert!(write("{}").is_err());
    assert_eq!(read().unwrap(), original);
    assert!(!dir.path().join(DB).exists());
    fs::write(dir.path().join(LEGACY), [0xff]).unwrap();
    assert!(read().is_err());
}

fn stage(dir: &TempDir) {
    request(
        dir,
        json!({"action":"stage","ops":[
            ["chat",["c","世界","automatic","t","t",null,null,"",false]],
            ["draft",["c","草稿 ' ?\n第二行"]],
            ["snapshot",["c",0,"s","角色卡","角色","独立正文","t",0,"text"]],
            ["preferences",[true,false,false,false,85,50]]
        ]}),
    )
    .unwrap();
}

fn live_db() -> TempDir {
    let dir = tempdir().unwrap();
    run(
        dir.path(),
        Request::Backup {
            raw: "原始数据".into(),
        },
    )
    .unwrap();
    stage(&dir);
    run(dir.path(), Request::Publish { restore: false }).unwrap();
    dir
}

fn chat(dir: &TempDir) -> Value {
    request(
        dir,
        json!({"action":"read","ops":[["chats",["c"]],["messages",["c"]]]}),
    )
    .unwrap()
}

#[test]
fn rollback_second_message_and_reopen() {
    let dir = live_db();
    let before = chat(&dir);
    assert_eq!(before[0][0]["draft"], "草稿 ' ?\n第二行");
    let mut turn = json!({"action":"write", "ops":[
        ["title",["新标题","automatic","now","c"]],
        ["removeDraft",["c"]],
        ["message",["c",0,"m1","user","你好","same"]],
        ["message",["c",1,"m1","assistant","回复","same"]]
    ]});
    assert!(request(&dir, turn.clone()).is_err());
    assert_eq!(before, chat(&dir));
    turn["ops"][3][1][2] = json!("m2");
    request(&dir, turn).unwrap();
    let after = chat(&dir);
    assert_eq!(after[0][0]["draft"], "");
    assert_eq!(after[0][0]["title"], "新标题");
    assert_eq!(after[0][0]["updatedAt"], "now");
    assert_eq!(after[1][0]["content"], "你好");
    assert_eq!(after[1][1]["content"], "回复");
}

#[test]
fn upgrade_preserves_v1_history_and_keeps_summaries_separate() {
    let dir = tempdir().unwrap();
    let db = Connection::open(dir.path().join(DB)).unwrap();
    db.execute_batch(include_str!("schema.sql")).unwrap();
    db.execute_batch(
        "UPDATE migration SET completed=1;
         INSERT INTO preferences VALUES(1,0,1);
         INSERT INTO conversations VALUES('c','世界','manual','t','t',NULL,NULL,'',0);
         INSERT INTO messages VALUES('c',0,'u','user','问','t'),('c',1,'a','assistant','答','t');
         INSERT INTO drafts VALUES('c','草稿');",
    )
    .unwrap();
    drop(db);
    run(dir.path(), Request::Check).unwrap();
    let prefs = request(&dir, json!({"action":"read","ops":[["preferences",[]]]})).unwrap();
    assert_eq!(
        prefs[0][0],
        json!({"id":1,"stream":0,"autoTitle":1,"autoCompress":0,"smartCompress":0,
            "compressionThreshold":85,"compressionTurns":50})
    );
    let before = chat(&dir);
    assert_eq!(before[0][0]["draft"], "草稿");
    assert_eq!(before[1][1]["content"], "答");
    let save = json!({"action":"write","ops":[["summary",["c",1,1,"u","a","摘要"]]]});
    let summaries =
        || request(&dir, json!({"action":"read","ops":[["summaries",[null]]]})).unwrap();
    let mut failed = save.clone();
    failed["ops"][0][1][5] = json!(" ");
    assert!(request(&dir, failed).is_err());
    assert_eq!(summaries(), json!([[]]));
    assert_eq!(request(&dir, save.clone()).unwrap(), json!([1]));
    assert_eq!(request(&dir, save).unwrap(), json!([0]));
    assert_eq!(summaries()[0][0]["content"], "摘要");
    let edit = json!({"action":"write","ops":[["editSummary",["修正","c",1,1,"u","a","摘要"]]]});
    let mut wrong = edit.clone();
    wrong["ops"][0][1][4] = json!("other");
    assert_eq!(request(&dir, wrong).unwrap(), json!([0]));
    assert_eq!(request(&dir, edit.clone()).unwrap(), json!([1]));
    assert_eq!(request(&dir, edit).unwrap(), json!([0]));
    assert_eq!(summaries()[0][0]["content"], "修正");
    assert_eq!(chat(&dir), before);
    request(&dir, json!({"action":"write","ops":[["removeChat",["c"]]]})).unwrap();
    assert_eq!(summaries(), json!([[]]));
}

#[test]
fn upgrade_v2_distinguishes_raw_and_rendered_snapshots_after_reopen() {
    let dir = tempdir().unwrap();
    let db = Connection::open(dir.path().join(DB)).unwrap();
    db.execute_batch(include_str!("schema.sql")).unwrap();
    db.execute_batch(include_str!("compression.sql")).unwrap();
    db.execute_batch(
        "UPDATE migration SET completed=1;
         INSERT INTO conversations VALUES('c','世界','manual','t','t',NULL,NULL,'',0);
         INSERT INTO conversation_snapshots VALUES('c',0,'old','世界书','港口','原文','t',0);",
    )
    .unwrap();
    drop(db);
    run(dir.path(), Request::Check).unwrap();
    let body = r#"{"content":"潮退","time":"夜晚"}"#;
    request(
        &dir,
        json!({"action":"write","ops":[
            ["snapshot",["c",1,"new","世界书","港口",body,"t",1,"text"]]
        ]}),
    )
    .unwrap();
    let rows = request(&dir, json!({"action":"read","ops":[["snapshots",["c"]]]})).unwrap();
    assert_eq!(rows[0][0]["content"], "原文");
    assert_eq!(rows[0][0]["contentFormat"], Value::Null);
    assert_eq!(rows[0][1]["content"], body);
    assert_eq!(rows[0][1]["contentFormat"], "text");
}

#[test]
fn disk_full_rolls_back_and_retry_succeeds() {
    let dir = live_db();
    let mut db = live(&dir.path().join(DB)).unwrap();
    let pages = db
        .query_row("PRAGMA page_count", [], |row| row.get::<_, i64>(0))
        .unwrap();
    db.pragma_update(None, "max_page_count", pages).unwrap();
    let ops: Vec<queries::Operation> = serde_json::from_value(json!([
        ["touch", ["changed", "c"]],
        ["draft", ["c", "x".repeat(512 * 1024)]]
    ]))
    .unwrap();
    assert_eq!(
        queries::write(&mut db, &ops).unwrap_err(),
        "磁盘空间不足，事务未提交"
    );
    drop(db);
    assert_eq!(chat(&dir)[0][0]["updatedAt"], "t");
    let mut reopened = live(&dir.path().join(DB)).unwrap();
    queries::write(&mut reopened, &ops).unwrap();
    assert_eq!(chat(&dir)[0][0]["updatedAt"], "changed");
}

#[test]
fn interrupted_migration_does_not_publish_partial_records() {
    let dir = tempdir().unwrap();
    stage(&dir);
    let root = dir.path();
    assert_eq!(run(root, Request::Status).unwrap()["active"], false);
    assert!(run(root, Request::Check).is_err());
    stage(&dir);
    run(root, Request::Publish { restore: false }).unwrap();
    fs::remove_file(root.join(MARKER)).unwrap();
    run(root, Request::Check).unwrap();
    assert!(root.join(MARKER).is_file());
    assert_eq!(chat(&dir)[0].as_array().unwrap().len(), 1);
    assert!(run(root, Request::Publish { restore: false }).is_err());
    fs::remove_file(root.join(DB)).unwrap();
    assert_eq!(run(root, Request::Status).unwrap()["active"], true);
    assert!(run(root, Request::Check).is_err());
    assert!(!root.join(DB).exists());
    assert!(
        run(
            root,
            Request::Backup {
                raw: "旧来源".into()
            }
        )
        .is_err()
    );
}

#[test]
fn damaged_live_database_is_preserved_during_explicit_restore() {
    let dir = live_db();
    let root = dir.path();
    fs::write(root.join(DB), b"damaged").unwrap();
    assert!(run(root, Request::Check).is_err());
    assert_eq!(run(root, Request::Recovery).unwrap(), "原始数据");
    stage(&dir);
    assert!(run(root, Request::Publish { restore: false }).is_err());
    run(root, Request::Publish { restore: true }).unwrap();
    run(root, Request::Check).unwrap();
    assert!(
        fs::read_dir(root)
            .unwrap()
            .flatten()
            .any(|f| fs::read(f.path().join(DB)).is_ok_and(|bytes| bytes == b"damaged"))
    );
}

#[test]
fn invalid_foreign_keys_versions_and_unnamed_operations_fail_closed() {
    let dir = live_db();
    let root = dir.path();
    for op in [
        json!(["message", ["missing", 0, "m", "user", "body", "t"]]),
        json!([
            "provider",
            ["p", "name", "url", "missing", 0, null, null, null, null]
        ]),
        json!(["DELETE FROM conversations", []]),
    ] {
        assert!(request(&dir, json!({"action":"write","ops":[op]})).is_err());
    }
    let db = live(&root.join(DB)).unwrap();
    db.pragma_update(None, "user_version", 4).unwrap();
    assert_eq!(run(root, Request::Check).unwrap_err(), INCOMPATIBLE);
    assert!(directory("trial-../data", None).is_err());
    assert!(directory("device", None).is_err());
}

#[test]
fn drafts_touch_no_history_and_clear_removes_all_chat_copies() {
    let dir = live_db();
    let db = live(&dir.path().join(DB)).unwrap();
    db.execute_batch(
        "CREATE TRIGGER keep_snapshot BEFORE DELETE ON conversation_snapshots
        BEGIN SELECT RAISE(ABORT,'snapshot changed'); END;
        CREATE TRIGGER keep_chat BEFORE UPDATE OF title,archived,modelId ON conversations
        BEGIN SELECT RAISE(ABORT,'unexpected metadata'); END;",
    )
    .unwrap();
    request(
        &dir,
        json!({"action":"write","ops":[["draft",["c","新草稿"]],["touch",["now","c"]]]}),
    )
    .unwrap();
    assert_eq!(chat(&dir)[0][0]["draft"], "新草稿");
    assert!(run(dir.path(), Request::Clear).is_err());
    assert!(dir.path().join(BACKUP).exists());
    db.execute_batch("DROP TRIGGER keep_snapshot").unwrap();
    assert_eq!(run(dir.path(), Request::Clear).unwrap(), 1);
    assert!(!dir.path().join(BACKUP).exists());
    let result = request(&dir, json!({"action":"read","ops":[["counts",[]]]})).unwrap();
    for table in ["conversations", "drafts", "snapshots", "messages"] {
        assert_eq!(result[0][0][table], 0);
    }
    assert_eq!(result[0][0]["preferences"], 1);
}
