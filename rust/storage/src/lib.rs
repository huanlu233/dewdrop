//! NSH 0.11 adapter. Keep the connection, transaction and its rollback on one worker.
mod queries;

use nsh_core::prelude::*;
use nsh_sqlite::{Database, OpenOptions, SqliteError};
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

fn sql_error(error: SqliteError) -> &'static str {
    // Never pass engine strings (which may contain data) into logs or the UI.
    match error {
        SqliteError::Engine {
            code: Some(code), ..
        } => match code.as_str() {
            "DiskFull" => "磁盘空间不足，事务未提交",
            "ConstraintViolation" => "记录重复或关联无效，事务未提交",
            "DatabaseCorrupt" | "NotADatabase" => "SQLite 数据库损坏，已保留原文件",
            "DatabaseBusy" | "DatabaseLocked" => "数据库正忙，请重试",
            _ => IO_ERROR,
        },
        _ => IO_ERROR,
    }
}

fn open(path: &Path, create: bool) -> Result<Database> {
    let mut db = Database::open(
        path.to_str().ok_or(IO_ERROR)?,
        OpenOptions {
            create: Some(create),
            wal: Some(false),
            ..OpenOptions::default()
        },
    )
    .map_err(sql_error)?;
    db.exec("PRAGMA foreign_keys=ON; PRAGMA synchronous=FULL; PRAGMA secure_delete=ON; PRAGMA trusted_schema=OFF;").map_err(sql_error)?;
    if create {
        db.exec(include_str!("schema.sql")).map_err(sql_error)?;
    } else {
        let version = db
            .query_one("PRAGMA user_version", &[])
            .map_err(sql_error)?;
        if version
            .as_ref()
            .and_then(|r| r.get("user_version"))
            .and_then(|v| v.as_i64())
            != Some(1)
        {
            return Err(INCOMPATIBLE);
        }
    }
    Ok(db)
}

fn validate(db: &mut Database) -> Result<()> {
    let result = db
        .query_one("PRAGMA integrity_check", &[])
        .map_err(sql_error)?;
    if result
        .as_ref()
        .and_then(|r| r.get("integrity_check"))
        .and_then(|v| v.as_str())
        != Some("ok")
        || db
            .query_one("PRAGMA foreign_key_check", &[])
            .map_err(sql_error)?
            .is_some()
    {
        return Err("SQLite 数据完整性或关联校验失败");
    }
    Ok(())
}

fn live(path: &Path) -> Result<Database> {
    let mut db = open(path, false)?;
    if db
        .query_one("SELECT 1 FROM migration WHERE completed=1", &[])
        .map_err(sql_error)?
        .is_none()
    {
        return Err(INCOMPATIBLE);
    }
    Ok(db)
}

fn durable(path: &Path, bytes: &[u8]) -> Result<()> {
    let tmp = path.with_added_extension("tmp");
    let mut f = fs::File::create(&tmp).map_err(|_| IO_ERROR)?;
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
        Request::Status => Ok(json!({"active":switched,"backupTime":backup_time(&backup)?})),
        Request::Check => {
            let mut db = live(&path)?;
            validate(&mut db)?;
            if db
                .query_one("SELECT 1 FROM migration WHERE cleared=1", &[])
                .map_err(sql_error)?
                .is_some()
            {
                discard_backup(root)?;
            }
            // A crash after the atomic rename but before the external marker is recoverable.
            if !exists(&marker)? {
                durable(&marker, b"sqlite-v1")?;
            }
            Ok(Value::Null)
        }
        Request::Backup { raw } => {
            if switched {
                return Err("已切换到 SQLite，不能再次导入旧来源");
            }
            fs::create_dir_all(root).map_err(|_| IO_ERROR)?;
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
            remove(&stage)?;
            remove(&root.join("dewdrop.migrating-journal"))?;
            let mut db = open(&stage, true)?;
            queries::write(&mut db, &ops)?;
            validate(&mut db)?;
            db.close().map_err(sql_error)?;
            Ok(Value::Null)
        }
        Request::Publish { restore } => {
            if switched != restore {
                return Err("迁移状态已改变，请重新启动");
            }
            let mut db = open(&stage, false)?;
            validate(&mut db)?;
            db.exec("UPDATE migration SET completed=1")
                .map_err(sql_error)?;
            db.close().map_err(sql_error)?;
            if restore && exists(&path)? {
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
            durable(&marker, b"sqlite-v1")?;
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
            db.begin().map_err(sql_error)?;
            let changed = db
                .execute("DELETE FROM conversations", &[])
                .map_err(sql_error)?
                .changes;
            db.exec("UPDATE migration SET cleared=1")
                .map_err(sql_error)?;
            discard_backup(root)?;
            db.commit().map_err(sql_error)?;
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
            Ok(data
                .unwrap_or_else(std::env::temp_dir)
                .join("dewdrop-tests")
                .join(name))
        }
        _ => Err("无效的本机存储位置"),
    }
}

#[native_module("dewdrop-storage")]
fn native(registry: &mut Registry) {
    registry.module::<DewdropDatabase>();
}

/// App-scoped SQLite operations, backed by nsh-sqlite.
#[module]
pub struct DewdropDatabase;

#[module]
impl DewdropDatabase {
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
