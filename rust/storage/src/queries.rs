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

// Filter the seed before recursing: opening one chat must not traverse every
// other active transcript. A parent must be exactly one level closer to root.
macro_rules! path_sql {
    ($sql:literal) => {
        concat!(
            "WITH RECURSIVE current_path(conversationId,branchId,id,depth) AS (
                SELECT b.conversationId,b.branchId,b.tail,m.depth FROM branches b JOIN messages m
                ON m.id=b.tail AND m.conversationId=b.conversationId WHERE b.active=1 AND (?1 IS NULL OR b.conversationId=?1)
                UNION ALL
                SELECT p.conversationId,p.branchId,a.id,a.depth FROM current_path p JOIN messages m ON m.id=p.id
                JOIN messages a ON a.id=m.parentId AND a.conversationId=p.conversationId
                WHERE p.depth>0 AND a.depth=p.depth-1) ",
            $sql
        )
    };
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
        "message" | "node" => "INSERT INTO messages
            SELECT ?1,coalesce((SELECT max(sequence)+1 FROM messages WHERE conversationId=?1),0),
              ?3,?4,?5,?6,b.tail,coalesce(m.depth,-1)+1,coalesce(m.turns,0)+
              CASE WHEN ?4='assistant' AND m.role='user'
                AND trim(m.content,char(9,10,11,12,13,32,160,5760,8192,8193,8194,8195,8196,8197,8198,8199,8200,8201,8202,8232,8233,8239,8287,12288,65279))!=''
                AND trim(?5,char(9,10,11,12,13,32,160,5760,8192,8193,8194,8195,8196,8197,8198,8199,8200,8201,8202,8232,8233,8239,8287,12288,65279))!='' THEN 1 ELSE 0 END,?7
            FROM branches b LEFT JOIN messages m ON m.id=b.tail WHERE b.conversationId=?1 AND b.active=1
            AND coalesce(m.depth,-1)+1=?2",
        "guard" => "UPDATE branches SET used=used WHERE conversationId=?1 AND active=1 AND branchId=?2
            AND revision=?3 AND tail IS ?4 AND EXISTS(SELECT 1 FROM conversations WHERE id=?1
            AND modelProfileId IS ?5 AND modelId IS ?6)",
        "fork" => path_sql!("INSERT INTO branches(conversationId,branchId,origin,forkTurn,tail,active,createdAt,used)
            SELECT ?1,?2,p.branchId,?3,m.parentId,0,?5,0 FROM current_path p JOIN messages m ON m.id=p.id
            WHERE p.conversationId=?1 AND p.id=?4 AND m.turns+(m.role='user')=?3"),
        "inheritEdits" => path_sql!("INSERT INTO edits SELECT e.conversationId,?2,e.messageId,e.content,e.editedAt
            FROM edits e JOIN current_path p ON p.id=e.messageId AND p.branchId=e.branchId
            WHERE e.conversationId=?1 AND p.depth<(SELECT depth FROM messages WHERE id=?3)"),
        "inheritSummaries" => "INSERT INTO summaries SELECT s.conversationId,?2,s.firstTurn,s.lastTurn,
            s.firstMessageId,s.lastMessageId,s.content FROM summaries s JOIN branches b USING(conversationId,branchId)
            WHERE s.conversationId=?1 AND b.active=1 AND s.lastTurn<?3",
        "deactivate" => "UPDATE branches SET active=0 WHERE conversationId=? AND branchId=? AND active=1",
        "activate" => "UPDATE branches SET active=1,used=(SELECT max(used)+1 FROM branches WHERE conversationId=?1)
            WHERE conversationId=?1 AND branchId=?2 AND active=0",
        "editMessage" => path_sql!("INSERT OR REPLACE INTO edits SELECT conversationId,branchId,id,?3,?4
            FROM current_path WHERE conversationId=?1 AND id=?2 AND length(trim(?3))>0"),
        "revise" => "UPDATE branches SET revision=revision+1 WHERE conversationId=?1 AND active=1",
        "backupSummaries" => "INSERT INTO summary_history SELECT s.conversationId,s.branchId,firstTurn,lastTurn,content,?3
            FROM summaries s JOIN branches b USING(conversationId,branchId) WHERE s.conversationId=?1 AND active=1 AND lastTurn>=?2",
        "invalidate" => "DELETE FROM summaries WHERE conversationId=?1 AND lastTurn>=?2 AND branchId=
            (SELECT branchId FROM branches WHERE conversationId=?1 AND active=1)",
        "summary" => {
            path_sql!("INSERT INTO summaries SELECT ?1,b.branchId,?2,?3,?4,?5,?6 FROM branches b
             WHERE b.conversationId=?1 AND b.active=1 AND ?2=(SELECT coalesce(max(lastTurn),0)+1 FROM summaries
              WHERE conversationId=?1 AND branchId=b.branchId)
             AND EXISTS(SELECT 1 FROM current_path p JOIN messages r ON r.id=p.id
              WHERE p.conversationId=?1 AND r.parentId=?4 AND r.role='assistant' AND r.turns=?2
              AND r.turns>(SELECT turns FROM messages WHERE id=?4))
             AND EXISTS(SELECT 1 FROM current_path p JOIN messages a ON a.id=p.id JOIN messages u ON u.id=a.parentId
              WHERE p.conversationId=?1 AND a.id=?5 AND a.turns=?3 AND u.turns=?3-1)")
        }
        "editSummary" => {
            "UPDATE summaries SET content=?1
             WHERE conversationId=?2 AND firstTurn=?3 AND lastTurn=?4
             AND branchId=(SELECT branchId FROM branches WHERE conversationId=?2 AND active=1)
             AND firstMessageId=?5 AND lastMessageId=?6 AND content=?7"
        }
        "draft" => "UPDATE branches SET draft=?2 WHERE conversationId=?1 AND active=1",
        "branchDraft" => "UPDATE branches SET draft=?2 WHERE conversationId=?1 AND branchId=?3",
        "removeDraft" => "UPDATE branches SET draft='' WHERE conversationId=? AND active=1",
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
        let mut values = params(args)?;
        if name == "message" {
            values.push(SqlValue::Text("send".into()));
        }
        let count = stmt.execute(params_from_iter(values)).map_err(sql_error)?;
        if count != 1
            && matches!(
                name.as_str(),
                "guard"
                    | "fork"
                    | "deactivate"
                    | "activate"
                    | "message"
                    | "node"
                    | "revise"
                    | "editMessage"
                    | "draft"
                    | "branchDraft"
                    | "removeDraft"
                    | "touch"
                    | "binding"
                    | "title"
            )
        {
            return Err("对话或分支已变更，事务未提交");
        }
        changes.push(count);
    }
    tx.commit().map_err(sql_error)?;
    Ok(json!(changes))
}

fn query(db: &Connection, Operation(name, args): &Operation) -> Result<Value> {
    let sql = match name.as_str() {
        "cards" => "SELECT * FROM cards ORDER BY rowid",
        "card" => "SELECT * FROM cards WHERE id=?",
        "chats" => "SELECT c.*,b.draft,b.branchId,b.revision FROM conversations c JOIN branches b
                    ON c.id=b.conversationId AND b.active=1 WHERE ?1 IS NULL OR c.id=?1 ORDER BY c.rowid",
        "snapshots" => "SELECT * FROM conversation_snapshots WHERE ?1 IS NULL OR conversationId=?1 ORDER BY conversationId,position",
        "messages" => path_sql!("SELECT m.conversationId,m.id,m.role,m.createdAt,p.depth AS sequence,coalesce(e.content,m.content) AS content,
            (SELECT count(*) FROM messages v WHERE v.conversationId=m.conversationId AND v.parentId IS m.parentId AND v.role=m.role) AS versions,
            (SELECT count(*) FROM messages v WHERE v.conversationId=m.conversationId AND v.parentId IS m.parentId AND v.role=m.role AND v.sequence<=m.sequence) AS version
            FROM current_path p JOIN messages m ON m.id=p.id LEFT JOIN edits e ON e.messageId=m.id
              AND e.conversationId=p.conversationId AND e.branchId=p.branchId
            ORDER BY p.conversationId,p.depth"),
        "summaries" => "SELECT s.conversationId,firstTurn,lastTurn,firstMessageId,lastMessageId,content FROM summaries s
            JOIN branches b USING(conversationId,branchId) WHERE b.active=1 AND (?1 IS NULL OR s.conversationId=?1) ORDER BY s.conversationId,firstTurn",
        "history" => "SELECT firstTurn,lastTurn,content,savedAt FROM summary_history WHERE conversationId=?1 AND branchId=?2 ORDER BY rowid DESC",
        "branches" => "SELECT b.branchId,b.forkTurn,coalesce(m.turns,0) AS turns,substr(coalesce(e.content,m.content,''),1,160) AS preview
            FROM branches b LEFT JOIN messages m ON m.id=b.tail LEFT JOIN edits e ON e.conversationId=b.conversationId
            AND e.branchId=b.branchId AND e.messageId=b.tail WHERE b.conversationId=?1 ORDER BY b.active DESC,b.used DESC",
        "versions" => "WITH RECURSIVE options(id,root) AS (
            SELECT v.id,v.id FROM messages m JOIN messages v ON v.conversationId=m.conversationId AND v.parentId IS m.parentId
            AND v.role=m.role WHERE m.conversationId=?1 AND m.id=?2
            UNION SELECT m.id,o.root FROM options o JOIN messages m ON m.parentId=o.id WHERE m.conversationId=?1),
            latest AS (SELECT o.root,b.branchId,b.tail,row_number() OVER(PARTITION BY o.root ORDER BY b.active DESC,b.used DESC) AS rank
            FROM options o JOIN branches b ON b.tail=o.id WHERE b.conversationId=?1)
            SELECT l.branchId,m.id,m.source,m.createdAt,m.turns+(m.role='user') AS forkTurn,t.turns,
            substr(coalesce(e.content,m.content),1,160) AS preview FROM latest l JOIN messages m ON m.id=l.root JOIN messages t ON t.id=l.tail
            LEFT JOIN edits e ON e.conversationId=?1 AND e.branchId=l.branchId AND e.messageId=l.root WHERE l.rank=1 ORDER BY m.sequence",
        "providers" => "SELECT * FROM providers ORDER BY rowid",
        "models" => "SELECT * FROM models ORDER BY providerId,position",
        "credentials" => "SELECT * FROM credentials",
        "preferences" => "SELECT * FROM preferences",
        "setting" => "SELECT value FROM local_settings WHERE name=?",
        "counts" => "SELECT (SELECT count(*) FROM cards) AS cards,(SELECT count(*) FROM conversations) AS conversations,
            (SELECT count(*) FROM messages) AS messages,(SELECT count(*) FROM conversation_snapshots) AS snapshots,
            (SELECT count(*) FROM summaries) AS summaries,(SELECT count(*) FROM branches) AS branches,
            (SELECT count(*) FROM edits) AS edits,(SELECT count(*) FROM summary_history) AS history,
            (SELECT count(*) FROM branches WHERE draft!='') AS drafts,(SELECT count(*) FROM providers) AS providers,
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
