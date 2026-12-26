use crate::{Result, sql_error};
use nsh_sqlite::{Database, SqlStatement, SqlValue};
use serde::Deserialize;
use serde_json::{Value, json};

// Only named, parameterized operations cross the JS boundary. In particular callers
// cannot open arbitrary files, ATTACH another database, or hold a transaction open.
#[derive(Deserialize)]
pub(crate) struct Operation(String, Vec<Value>);

fn bind(value: &Value) -> Result<SqlValue> {
    match value {
        Value::Null => Ok(SqlValue::Null),
        Value::String(s) => Ok(s.as_str().into()),
        Value::Bool(b) => Ok((*b).into()),
        Value::Number(n) if n.is_i64() => Ok(n.as_i64().unwrap().into()),
        _ => Err("无效的数据库参数"),
    }
}

fn column(value: SqlValue) -> Result<Value> {
    Ok(match value {
        SqlValue::Null => Value::Null,
        SqlValue::Bool(v) => json!(v),
        SqlValue::Integer(v) => json!(v),
        SqlValue::Text(v) => Value::String(v),
        _ => return Err("数据库字段类型错误"),
    })
}

fn statement(Operation(name, args): &Operation) -> Result<SqlStatement> {
    let sql = match name.as_str() {
        "card" => {
            "INSERT INTO cards VALUES (?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET
            category=excluded.category,name=excluded.name,description=excluded.description,
            content=excluded.content,updatedAt=excluded.updatedAt"
        }
        "removeCard" => "DELETE FROM cards WHERE id=?",
        "chat" => "INSERT INTO conversations VALUES (?,?,?,?,?,?,?,?,?)",
        "snapshot" => "INSERT INTO conversation_snapshots VALUES (?,?,?,?,?,?,?,?)",
        "message" => "INSERT INTO messages VALUES (?,?,?,?,?,?)",
        "draft" => {
            "INSERT INTO drafts VALUES (?,?) ON CONFLICT(conversationId) DO UPDATE SET draft=excluded.draft"
        }
        "removeDraft" => "DELETE FROM drafts WHERE conversationId=?",
        "touch" => "UPDATE conversations SET updatedAt=? WHERE id=?",
        "title" => "UPDATE conversations SET title=?,titleMode=?,updatedAt=? WHERE id=?",
        "binding" => "UPDATE conversations SET modelProfileId=?,modelId=?,updatedAt=? WHERE id=?",
        "archive" => "UPDATE conversations SET archived=?1 WHERE id=?2 AND archived<>?1",
        "removeChat" => "DELETE FROM conversations WHERE id=?",
        "clearProviders" => "DELETE FROM providers",
        "provider" => "INSERT INTO providers VALUES (?,?,?,?,?,?,?,?,?)",
        "model" => "INSERT INTO models VALUES (?,?,?)",
        "credential" => "INSERT INTO credentials VALUES (?,?,?,?)",
        "preferences" => "INSERT OR REPLACE INTO preferences VALUES (1,?,?)",
        "setting" => "INSERT OR REPLACE INTO local_settings VALUES (?,?)",
        _ => return Err("未知数据库写操作"),
    };
    Ok(SqlStatement {
        sql: sql.into(),
        params: Some(args.iter().map(bind).collect::<Result<_>>()?),
    })
}

pub(crate) fn write(db: &mut Database, ops: &[Operation]) -> Result<Value> {
    let statements = ops.iter().map(statement).collect::<Result<Vec<_>>>()?;
    let results = db.batch(&statements).map_err(sql_error)?;
    Ok(json!(results.iter().map(|r| r.changes).collect::<Vec<_>>()))
}

fn query(db: &mut Database, Operation(name, args): &Operation) -> Result<Value> {
    let sql = match name.as_str() {
        "cards" => "SELECT * FROM cards ORDER BY rowid",
        "card" => "SELECT * FROM cards WHERE id=?",
        "chats" => "SELECT c.*,coalesce(d.draft,'') AS draft FROM conversations c LEFT JOIN drafts d
                    ON c.id=d.conversationId WHERE ?1 IS NULL OR c.id=?1 ORDER BY c.rowid",
        "snapshots" => "SELECT * FROM conversation_snapshots WHERE ?1 IS NULL OR conversationId=?1 ORDER BY conversationId,position",
        "messages" => "SELECT * FROM messages WHERE ?1 IS NULL OR conversationId=?1 ORDER BY conversationId,sequence",
        "providers" => "SELECT * FROM providers ORDER BY rowid",
        "models" => "SELECT * FROM models ORDER BY providerId,position",
        "credentials" => "SELECT * FROM credentials",
        "preferences" => "SELECT stream,autoTitle FROM preferences",
        "setting" => "SELECT value FROM local_settings WHERE name=?",
        "counts" => "SELECT (SELECT count(*) FROM cards) AS cards,(SELECT count(*) FROM conversations) AS conversations,
            (SELECT count(*) FROM messages) AS messages,(SELECT count(*) FROM conversation_snapshots) AS snapshots,
            (SELECT count(*) FROM drafts) AS drafts,(SELECT count(*) FROM providers) AS providers,
            (SELECT count(*) FROM models) AS models,(SELECT count(*) FROM credentials) AS credentials,
            (SELECT count(*) FROM preferences) AS preferences,(SELECT count(*) FROM local_settings) AS settings",
        _ => return Err("未知数据库读操作"),
    };
    let params = args.iter().map(bind).collect::<Result<Vec<_>>>()?;
    let rows = db.query(sql, &params).map_err(sql_error)?;
    let mut out = Vec::with_capacity(rows.len());
    for row in rows {
        let mut object = serde_json::Map::new();
        for (name, v) in row.into_columns() {
            object.insert(name, column(v)?);
        }
        out.push(Value::Object(object));
    }
    Ok(Value::Array(out))
}

pub(crate) fn read(db: &mut Database, ops: &[Operation]) -> Result<Value> {
    db.begin().map_err(sql_error)?;
    let result = ops
        .iter()
        .map(|op| query(db, op))
        .collect::<Result<Vec<_>>>()?;
    db.commit().map_err(sql_error)?;
    Ok(Value::Array(result))
}
