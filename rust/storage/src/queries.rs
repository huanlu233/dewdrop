use crate::{Result, sql_error};
use rusqlite::{
    Connection, params_from_iter,
    types::{Value as SqlValue, ValueRef},
};
use serde::Deserialize;
use serde_json::{Value, json};

// Only named, parameterized operations cross the JS boundary. In particular callers
// cannot open arbitrary files, ATTACH another database, or hold a transaction open.
#[derive(Deserialize)]
pub(crate) struct Operation(String, Vec<Value>);

fn bind(value: &Value) -> Result<SqlValue> {
    match value {
        Value::Null => Ok(SqlValue::Null),
        Value::String(s) => Ok(SqlValue::Text(s.clone())),
        Value::Bool(b) => Ok(SqlValue::Integer(i64::from(*b))),
        Value::Number(n) => n.as_i64().map(SqlValue::Integer).ok_or("无效的数据库整数"),
        _ => Err("无效的数据库参数"),
    }
}

fn params(args: &[Value]) -> Result<Vec<SqlValue>> {
    args.iter().map(bind).collect()
}

fn column(value: ValueRef<'_>) -> Result<Value> {
    Ok(match value {
        ValueRef::Null => Value::Null,
        ValueRef::Integer(v) => json!(v),
        ValueRef::Text(v) => Value::String(
            std::str::from_utf8(v)
                .map_err(|_| "无效的 UTF-8 数据")?
                .into(),
        ),
        _ => return Err("数据库字段类型错误"),
    })
}

fn statement(name: &str) -> Result<&'static str> {
    Ok(match name {
        "card" => {
            "INSERT INTO cards VALUES (?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET
            category=excluded.category,name=excluded.name,description=excluded.description,
            content=excluded.content,updatedAt=excluded.updatedAt"
        }
        "removeCard" => "DELETE FROM cards WHERE id=?",
        "chat" => "INSERT INTO conversations VALUES (?,?,?,?,?,?,?,?,?)",
        "snapshot" => "INSERT INTO conversation_snapshots VALUES (?,?,?,?,?,?,?,?,?)",
        "message" => "INSERT INTO messages VALUES (?,?,?,?,?,?)",
        "summary" => {
            "INSERT INTO conversation_summaries
             SELECT ?1,?2,?3,?4,?5,?6
             WHERE ?2=(SELECT coalesce(max(lastTurn),0)+1 FROM conversation_summaries WHERE conversationId=?1)
             AND EXISTS (SELECT 1 FROM messages a JOIN messages b ON a.conversationId=b.conversationId
                         WHERE a.conversationId=?1 AND a.id=?4 AND b.id=?5 AND a.sequence<b.sequence
                         AND a.role='user' AND b.role='assistant')"
        }
        "editSummary" => {
            "UPDATE conversation_summaries SET content=?1
             WHERE conversationId=?2 AND firstTurn=?3 AND lastTurn=?4
             AND firstMessageId=?5 AND lastMessageId=?6 AND content=?7"
        }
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
        "preferences" => "INSERT OR REPLACE INTO preferences VALUES (1,?,?,?,?,?,?)",
        "removeSetting" => "DELETE FROM local_settings WHERE name=?",
        "setting" => "INSERT OR REPLACE INTO local_settings VALUES (?,?)",
        _ => return Err("未知数据库写操作"),
    })
}

pub(crate) fn write(db: &mut Connection, ops: &[Operation]) -> Result<Value> {
    let tx = db.transaction().map_err(sql_error)?;
    let mut changes = Vec::with_capacity(ops.len());
    for Operation(name, args) in ops {
        let mut stmt = tx.prepare_cached(statement(name)?).map_err(sql_error)?;
        changes.push(
            stmt.execute(params_from_iter(params(args)?))
                .map_err(sql_error)?,
        );
    }
    tx.commit().map_err(sql_error)?;
    Ok(json!(changes))
}

fn query(db: &Connection, Operation(name, args): &Operation) -> Result<Value> {
    let sql = match name.as_str() {
        "cards" => "SELECT * FROM cards ORDER BY rowid",
        "card" => "SELECT * FROM cards WHERE id=?",
        "chats" => "SELECT c.*,coalesce(d.draft,'') AS draft FROM conversations c LEFT JOIN drafts d
                    ON c.id=d.conversationId WHERE ?1 IS NULL OR c.id=?1 ORDER BY c.rowid",
        "snapshots" => "SELECT * FROM conversation_snapshots WHERE ?1 IS NULL OR conversationId=?1 ORDER BY conversationId,position",
        "messages" => "SELECT * FROM messages WHERE ?1 IS NULL OR conversationId=?1 ORDER BY conversationId,sequence",
        "summaries" => "SELECT * FROM conversation_summaries WHERE ?1 IS NULL OR conversationId=?1 ORDER BY conversationId,firstTurn",
        "providers" => "SELECT * FROM providers ORDER BY rowid",
        "models" => "SELECT * FROM models ORDER BY providerId,position",
        "credentials" => "SELECT * FROM credentials",
        "preferences" => "SELECT * FROM preferences",
        "setting" => "SELECT value FROM local_settings WHERE name=?",
        "counts" => "SELECT (SELECT count(*) FROM cards) AS cards,(SELECT count(*) FROM conversations) AS conversations,
            (SELECT count(*) FROM messages) AS messages,(SELECT count(*) FROM conversation_snapshots) AS snapshots,
            (SELECT count(*) FROM conversation_summaries) AS summaries,
            (SELECT count(*) FROM drafts) AS drafts,(SELECT count(*) FROM providers) AS providers,
            (SELECT count(*) FROM models) AS models,(SELECT count(*) FROM credentials) AS credentials,
            (SELECT count(*) FROM preferences) AS preferences,(SELECT count(*) FROM local_settings) AS settings",
        _ => return Err("未知数据库读操作"),
    };
    let mut stmt = db.prepare(sql).map_err(sql_error)?;
    let mut rows = stmt
        .query(params_from_iter(params(args)?))
        .map_err(sql_error)?;
    let mut out = vec![];
    while let Some(row) = rows.next().map_err(sql_error)? {
        let mut object = serde_json::Map::new();
        for (i, name) in row.as_ref().column_names().enumerate() {
            object.insert(name.into(), column(row.get_ref(i).map_err(sql_error)?)?);
        }
        out.push(Value::Object(object));
    }
    Ok(Value::Array(out))
}

pub(crate) fn read(db: &mut Connection, ops: &[Operation]) -> Result<Value> {
    let tx = db.transaction().map_err(sql_error)?;
    let result = ops
        .iter()
        .map(|op| query(&tx, op))
        .collect::<Result<Vec<_>>>()?;
    tx.commit().map_err(sql_error)?;
    Ok(Value::Array(result))
}
