//! NSH storage adapter. Keep the connection, transaction and its rollback on one worker.
mod cards;
#[cfg(target_os = "android")]
mod document;
mod queries;

use nsh_core::prelude::*;
use rusqlite::{Connection, ErrorCode, OpenFlags};
use serde::Deserialize;
use serde_json::{Value, json};
use std::{
    fs,
    io::Write,
    path::{Path, PathBuf},
    time::{SystemTime, UNIX_EPOCH},
};

type Result<T> = std::result::Result<T, &'static str>;
const IO_ERROR: &str = "无法读写本机数据，请检查磁盘空间和目录权限";
const INCOMPATIBLE: &str = "SQLite 数据库版本不兼容或迁移未完成";
const DB: &str = "dewdrop.sqlite3";
const STAGE: &str = "dewdrop.migrating";
const BACKUP: &str = "dewdrop.recovery.json";
const MARKER: &str = "dewdrop.active";
const LEGACY: &str = "dewdrop-data.json";

fn sql_error(error: rusqlite::Error) -> &'static str {
    // Only codes are safe to report. The SQLite message could contain input or a path.
    #[cfg(target_os = "android")]
    if let rusqlite::Error::SqliteFailure(info, _) = &error {
        eprintln!("Dewdrop SQLite error code {}", info.extended_code);
    }
    match error.sqlite_error_code() {
        Some(ErrorCode::DiskFull) => "磁盘空间不足，事务未提交",
        Some(ErrorCode::ConstraintViolation) => "记录重复或关联无效，事务未提交",
        Some(ErrorCode::DatabaseCorrupt | ErrorCode::NotADatabase) => {
            "SQLite 数据库损坏，已保留原文件"
        }
        Some(ErrorCode::DatabaseBusy | ErrorCode::DatabaseLocked) => "数据库正忙，请重试",
        Some(ErrorCode::CannotOpen) => "无法打开 SQLite 文件，请检查数据目录",
        Some(ErrorCode::ReadOnly) => "SQLite 文件只读",
        Some(ErrorCode::SystemIoFailure) => "SQLite 文件系统读写失败",
        Some(ErrorCode::PermissionDenied) => "SQLite 目录访问被拒绝",
        Some(ErrorCode::Unknown) => "SQLite 语句或表结构不兼容",
        _ => IO_ERROR,
    }
}

fn open(path: &Path, create: bool) -> Result<Connection> {
    let mut flags = OpenFlags::SQLITE_OPEN_READ_WRITE;
    // Android maps the application sandbox through system-managed path aliases.
    // SQLite's Unix VFS independently opens the final component with O_NOFOLLOW.
    #[cfg(not(target_os = "android"))]
    {
        flags |= OpenFlags::SQLITE_OPEN_NOFOLLOW;
    }
    if create {
        flags |= OpenFlags::SQLITE_OPEN_CREATE;
    }
    let db = Connection::open_with_flags(path, flags).map_err(sql_error)?;
    db.execute_batch("PRAGMA temp_store=MEMORY; PRAGMA foreign_keys=ON; PRAGMA synchronous=FULL; PRAGMA secure_delete=ON; PRAGMA trusted_schema=OFF;").map_err(sql_error)?;
    if create {
        db.execute_batch(include_str!("schema.sql"))
            .map_err(sql_error)?;
    }
    let version = db
        .query_row("PRAGMA user_version", [], |r| r.get::<_, i32>(0))
        .map_err(sql_error)?;
    match version {
        1 | 2 => {
            if !create {
                validate(&db)?;
                if !db
                    .prepare("SELECT 1 FROM migration WHERE completed=1")
                    .map_err(sql_error)?
                    .exists([])
                    .map_err(sql_error)?
                {
                    return Err(INCOMPATIBLE);
                }
            }
            if version == 1 {
                db.execute_batch(include_str!("compression.sql"))
                    .map_err(sql_error)?;
            }
            // Leave previous rows unmarked so legacy XML/JSON can still be projected.
            db.execute_batch(
                "BEGIN IMMEDIATE;
                 ALTER TABLE conversation_snapshots ADD COLUMN contentFormat TEXT
                     CHECK(contentFormat = 'text');
                 PRAGMA user_version = 3;
                 COMMIT;",
            )
            .map_err(sql_error)?;
        }
        3 => {}
        4 => return Ok(db),
        _ => return Err(INCOMPATIBLE),
    }
    validate(&db)?;
    let tx = db.unchecked_transaction().map_err(sql_error)?;
    if !create
        && !tx
            .prepare("SELECT 1 FROM migration WHERE completed=1")
            .map_err(sql_error)?
            .exists([])
            .map_err(sql_error)?
    {
        return Err(INCOMPATIBLE);
    }
    tx.execute_batch(include_str!("branches.sql"))
        .map_err(sql_error)?;
    if tx.prepare("SELECT 1 FROM messages WHERE depth>0 AND parentId IS NULL
        UNION ALL SELECT 1 FROM summaries s JOIN messages u ON u.id=s.firstMessageId
        JOIN messages a ON a.id=s.lastMessageId
        WHERE u.role!='user' OR a.role!='assistant' OR u.turns+1!=s.firstTurn OR a.turns!=s.lastTurn
        OR NOT EXISTS(SELECT 1 FROM messages r WHERE r.parentId=u.id AND r.turns=s.firstTurn)
        OR NOT EXISTS(SELECT 1 FROM messages q WHERE q.id=a.parentId AND q.turns=s.lastTurn-1)
        OR (s.firstTurn>1 AND NOT EXISTS(SELECT 1 FROM summaries p WHERE p.conversationId=s.conversationId AND p.lastTurn=s.firstTurn-1))
        OR EXISTS(SELECT 1 FROM summaries p WHERE p.conversationId=s.conversationId AND p.firstTurn<s.firstTurn AND p.lastTurn>=s.firstTurn)")
        .map_err(sql_error)?.exists([]).map_err(sql_error)? {
        return Err(INCOMPATIBLE);
    }
    validate(&tx)?;
    tx.pragma_update(None, "user_version", 4)
        .map_err(sql_error)?;
    tx.commit().map_err(sql_error)?;
    Ok(db)
}

fn validate(db: &Connection) -> Result<()> {
    if db
        .query_row("PRAGMA integrity_check", [], |r| r.get::<_, String>(0))
        .map_err(sql_error)?
        != "ok"
        || db
            .prepare("PRAGMA foreign_key_check")
            .map_err(sql_error)?
            .exists([])
            .map_err(sql_error)?
    {
        return Err("SQLite 数据完整性或关联校验失败");
    }
    Ok(())
}

fn live(path: &Path) -> Result<Connection> {
    let db = open(path, false)?;
    if !db
        .prepare("SELECT 1 FROM migration WHERE completed=1")
        .map_err(sql_error)?
        .exists([])
        .map_err(sql_error)?
    {
        return Err(INCOMPATIBLE);
    }
    Ok(db)
}

fn durable(path: &Path, bytes: &[u8]) -> Result<()> {
    let tmp = path.with_added_extension("tmp");
    remove(&tmp)?;
    let mut f = fs::File::create_new(&tmp).map_err(|_| IO_ERROR)?;
    f.write_all(bytes)
        .and_then(|_| f.sync_all())
        .map_err(|_| IO_ERROR)?;
    drop(f);
    fs::rename(tmp, path).map_err(|_| IO_ERROR)
}

fn remove(path: &Path) -> Result<()> {
    match fs::remove_file(path) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(IO_ERROR),
        _ => Ok(()),
    }
}

fn exists(path: &Path) -> Result<bool> {
    path.try_exists().map_err(|_| IO_ERROR)
}

fn backup_time(path: &Path) -> Result<Value> {
    if !exists(path)? {
        return Ok(Value::Null);
    }
    let time = fs::metadata(path)
        .and_then(|m| m.modified())
        .map_err(|_| IO_ERROR)?;
    Ok(json!(
        time.duration_since(UNIX_EPOCH)
            .map_err(|_| IO_ERROR)?
            .as_millis()
    ))
}

#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "camelCase")]
enum Request {
    ReadLegacy,
    WriteLegacy {
        raw: String,
    },
    Status,
    Check,
    Backup {
        raw: String,
    },
    Recovery,
    Stage {
        ops: Vec<queries::Operation>,
    },
    Read {
        ops: Vec<queries::Operation>,
        #[serde(default)]
        staged: bool,
    },
    Publish {
        restore: bool,
    },
    Write {
        ops: Vec<queries::Operation>,
    },
    Clear,
}

fn discard_stage(root: &Path) -> Result<()> {
    for suffix in ["", "-journal", "-wal", "-shm"] {
        remove(&root.join(format!("{STAGE}{suffix}")))?;
    }
    Ok(())
}

fn discard_backup(root: &Path) -> Result<()> {
    remove(&root.join(BACKUP))?;
    remove(&root.join(BACKUP).with_added_extension("tmp"))
}

fn run(root: &Path, request: Request) -> Result<Value> {
    let path = root.join(DB);
    let stage = root.join(STAGE);
    let marker = root.join(MARKER);
    let backup = root.join(BACKUP);
    let switched = exists(&path)? || exists(&marker)?;
    match request {
        // The official NSH runner resolves JS paths inside nsh/. Keep the portable
        // file beside the executable, using the same fixed root as SQLite.
        Request::ReadLegacy => match fs::read_to_string(root.join(LEGACY)) {
            Ok(raw) => Ok(Value::String(raw)),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(Value::Null),
            Err(_) => Err(IO_ERROR),
        },
        Request::WriteLegacy { raw } => {
            durable(&root.join(LEGACY), raw.as_bytes())?;
            Ok(Value::Null)
        }
        Request::Status => Ok(json!({"active":switched,"backupTime":backup_time(&backup)?})),
        Request::Check => {
            let db = live(&path)?;
            validate(&db)?;
            if db
                .query_row("SELECT cleared FROM migration", [], |r| r.get::<_, bool>(0))
                .map_err(sql_error)?
            {
                discard_backup(root)?;
            }
            // A crash after the atomic rename but before the external marker is recoverable.
            if !exists(&marker)? {
                durable(&marker, b"sqlite-v4")?;
            }
            Ok(Value::Null)
        }
        Request::Backup { raw } => {
            if switched {
                return Err("已切换到 SQLite，不能再次导入旧来源");
            }
            fs::create_dir_all(root).map_err(|_| IO_ERROR)?;
            if raw == "{}" {
                discard_backup(root)?;
                return Ok(Value::String(raw));
            }
            durable(&backup, raw.as_bytes())?;
            Ok(Value::String(
                fs::read_to_string(backup).map_err(|_| IO_ERROR)?,
            ))
        }
        Request::Recovery => {
            if !switched {
                return Err("没有可恢复的新库");
            }
            Ok(Value::String(
                fs::read_to_string(backup).map_err(|_| IO_ERROR)?,
            ))
        }
        Request::Stage { ops } => {
            fs::create_dir_all(root).map_err(|_| IO_ERROR)?;
            // An unpublished stage never contains live writes. Discard interrupted imports.
            discard_stage(root)?;
            let mut db = open(&stage, true)?;
            queries::write(&mut db, &ops)?;
            validate(&db)?;
            db.close().map_err(|(_, e)| sql_error(e))?;
            Ok(Value::Null)
        }
        Request::Publish { restore } => {
            if switched != restore {
                return Err("迁移状态已改变，请重新启动");
            }
            let db = open(&stage, false)?;
            validate(&db)?;
            if db
                .execute("UPDATE migration SET completed=1 WHERE completed=0", [])
                .map_err(sql_error)?
                != 1
            {
                return Err(INCOMPATIBLE);
            }
            db.close().map_err(|(_, e)| sql_error(e))?;
            if restore {
                // Preserve the failed database and any unfinished journal before replacement.
                let time = SystemTime::now()
                    .duration_since(UNIX_EPOCH)
                    .map_err(|_| IO_ERROR)?
                    .as_nanos();
                let archive = root.join(format!("dewdrop.recovery-{time}"));
                fs::create_dir(&archive).map_err(|_| IO_ERROR)?;
                for name in [
                    DB,
                    "dewdrop.sqlite3-journal",
                    "dewdrop.sqlite3-wal",
                    "dewdrop.sqlite3-shm",
                ] {
                    let file = root.join(name);
                    if exists(&file)? {
                        let saved = archive.join(name);
                        fs::copy(&file, &saved)
                            .and_then(|_| fs::File::options().write(true).open(saved)?.sync_all())
                            .map_err(|_| IO_ERROR)?;
                    }
                }
                for name in [
                    "dewdrop.sqlite3-journal",
                    "dewdrop.sqlite3-wal",
                    "dewdrop.sqlite3-shm",
                ] {
                    remove(&root.join(name))?;
                }
            }
            fs::rename(&stage, &path).map_err(|_| IO_ERROR)?;
            durable(&marker, b"sqlite-v4")?;
            Ok(Value::Null)
        }
        Request::Read { ops, staged } => {
            let mut db = if staged {
                open(&stage, false)?
            } else {
                live(&path)?
            };
            queries::read(&mut db, &ops)
        }
        Request::Write { ops } => queries::write(&mut live(&path)?, &ops),
        Request::Clear => {
            let mut db = live(&path)?;
            let tx = db.transaction().map_err(sql_error)?;
            let changed = tx
                .execute("DELETE FROM conversations", [])
                .map_err(sql_error)?;
            tx.execute("UPDATE migration SET cleared=1", [])
                .map_err(sql_error)?;
            discard_stage(root)?;
            discard_backup(root)?;
            tx.commit().map_err(sql_error)?;
            Ok(json!(changed))
        }
    }
}

fn directory(scope: &str, data: Option<PathBuf>) -> Result<PathBuf> {
    match scope {
        "device" => data.ok_or("无法定位应用私有目录"),
        #[cfg(windows)]
        "portable" => std::env::current_exe()
            .map_err(|_| IO_ERROR)?
            .parent()
            .map(Path::to_owned)
            .ok_or(IO_ERROR),
        name if name.starts_with("trial-")
            && name.len() <= 64
            && name.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-') =>
        {
            // NSH 0.12 gives each headless open a fresh data directory. A restart
            // passes the same trial ID while the first app still owns its files.
            use std::{collections::BTreeMap, sync::Mutex};
            static TRIAL_ROOTS: Mutex<BTreeMap<String, PathBuf>> = Mutex::new(BTreeMap::new());
            let mut roots = TRIAL_ROOTS.lock().map_err(|_| IO_ERROR)?;
            let base = data.unwrap_or_else(std::env::temp_dir);
            if roots.get(name) != Some(&base) {
                roots.retain(|_, dir| dir.is_dir());
            }
            let owner = roots.entry(name.to_owned()).or_insert(base);
            Ok(owner.join("dewdrop-tests").join(name))
        }
        _ => Err("无效的本机存储位置"),
    }
}

#[native_module("dewdrop-storage")]
fn native(registry: &mut Registry) {
    registry.module::<cards::DewdropCards>();
    registry.module::<DewdropDatabase>();
}

/// App-scoped SQLite operations, backed by rusqlite.
#[module]
pub struct DewdropDatabase;

#[module]
impl DewdropDatabase {
    /// Save a UTF-8 document through Android's system picker. False means cancelled.
    pub async fn save_document(contents: String) -> std::result::Result<bool, String> {
        #[cfg(target_os = "android")]
        {
            document::save(contents).await.map_err(String::from)
        }
        #[cfg(not(target_os = "android"))]
        {
            let _ = contents;
            Err("此平台请使用系统另存为对话框".into())
        }
    }

    /// Executes one named read, atomic batch, or migration step on a blocking worker.
    pub async fn run(scope: String, request: String) -> std::result::Result<String, String> {
        let root = directory(&scope, nsh_core::data_dir()).map_err(String::from)?;
        nsh_core::element::blocking(move || {
            let command =
                serde_json::from_str(&request).map_err(|_| "无效的数据库请求".to_owned())?;
            run(&root, command)
                .map(|v| v.to_string())
                .map_err(String::from)
        })
        .await
        .map_err(|_| "无法执行数据库任务".to_owned())?
    }
}

#[cfg(test)]
mod tests;
