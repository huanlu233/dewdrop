use nsh_core::prelude::*;
use roxmltree::{Document, Error, ParsingOptions};

#[derive(JsObject)]
pub struct CardField {
    pub key: String,
    pub text: String,
    pub line: u32,
    pub start: u32,
}

#[derive(JsObject)]
pub struct XmlCard {
    pub root: String,
    pub line: u32,
    pub name: String,
    pub fields: Vec<CardField>,
}

fn syntax_error(source: &str, error: Error) -> String {
    let pos = error.pos();
    let mut line = pos.row;
    let detail = match error {
        Error::UnexpectedCloseTag(expected, actual, _) => {
            format!("<{expected}> 应以 </{expected}> 结束，实际为 </{actual}>")
        }
        Error::DuplicatedAttribute(key, _) => format!("属性 {key} 重复"),
        Error::UnknownEntityReference(key, _) => format!("未知实体 &{key};"),
        Error::DtdDetected => {
            line = 1 + source
                .split("<!DOCTYPE")
                .next()
                .unwrap_or_default()
                .matches('\n')
                .count() as u32;
            "不允许 DOCTYPE 声明".into()
        }
        Error::NoRootNode => "缺少根标签 character、worldbook 或 supplement".into(),
        _ => {
            // roxmltree has no position for EOF errors. Point at the last opening tag.
            let eof = matches!(
                error,
                Error::UnclosedRootNode | Error::UnexpectedEndOfStream
            );
            let before = if eof {
                source
            } else {
                let row = source
                    .split_inclusive('\n')
                    .take(line as usize - 1)
                    .map(str::len)
                    .sum::<usize>();
                let col = source[row..]
                    .chars()
                    .take(pos.col as usize)
                    .map(char::len_utf8)
                    .sum::<usize>();
                &source[..row + col]
            };
            let tag = before
                .rmatch_indices('<')
                .find(|(i, _)| !source[*i..].starts_with("</"));
            if let Some((index, _)) = tag {
                let key = source[index + 1..]
                    .split([' ', '\t', '\n', '/', '>'])
                    .next()
                    .unwrap_or_default();
                if eof {
                    line = 1 + source[..index].matches('\n').count() as u32;
                }
                format!(
                    "<{}> 标签或属性格式错误，请检查引号和闭合标签",
                    key.chars().take(48).collect::<String>()
                )
            } else {
                "请检查根标签和标签外的文字".into()
            }
        }
    };
    format!("卡片 XML 无效，第 {line} 行，{detail}")
}

/// Read flat XML cards without exposing author, version or entry attributes.
#[module]
pub struct DewdropCards;

#[module]
impl DewdropCards {
    /// The JS engine does not always include a source position in JSON.parse errors.
    pub fn json_error_line(source: String) -> u32 {
        serde_json::from_str::<serde_json::Value>(&source)
            .err()
            .map_or(1, |error| error.line().max(1) as u32)
    }

    /// Decode a single XML card, preserving field order and source lines.
    pub fn parse_xml(source: String) -> Result<XmlCard, String> {
        let source = source.trim_start_matches('\u{feff}');
        let options = ParsingOptions {
            allow_dtd: false,
            nodes_limit: 250_000,
            ..Default::default()
        };
        let doc =
            Document::parse_with_options(source, options).map_err(|e| syntax_error(source, e))?;
        let at = |offset| doc.text_pos_at(offset).row;
        if let Some((node, pi)) = doc
            .descendants()
            .find_map(|node| node.pi().map(|pi| (node, pi)))
        {
            return Err(format!(
                "第 {} 行，不支持处理指令 {}",
                at(node.range().start),
                pi.target
            ));
        }
        let root = doc.root_element();
        let tag = root.tag_name().name();
        let line = at(root.range().start);
        if !matches!(tag, "character" | "worldbook" | "supplement") {
            return Err(format!(
                "第 {line} 行，不支持根标签 <{tag}>，仅允许 character、worldbook 或 supplement"
            ));
        }
        let mut fields = Vec::new();
        // Advance once through the document even for worldbooks with many entries.
        let mut offset = 0;
        let mut row = 1;
        let mut advance = |next: usize| {
            row += source[offset..next].matches('\n').count() as u32;
            offset = next;
            row
        };
        for node in std::iter::once(root).chain(root.children()) {
            if node.is_text() && !node.text().unwrap_or_default().trim().is_empty() {
                let text = node.text().unwrap_or_default();
                let row = at(node.range().start)
                    + text[..text.len() - text.trim_start().len()]
                        .matches('\n')
                        .count() as u32;
                return Err(format!("第 {row} 行，<{tag}> 的正文必须写在字段内"));
            }
            if !node.is_element() {
                continue;
            }
            let key = node.tag_name().name();
            let field_line = advance(node.range().start);
            if node.tag_name().namespace().is_some() || node.namespaces().next().is_some() {
                return Err(format!("第 {field_line} 行，<{key}> 不支持命名空间 xmlns"));
            }
            for attr in node.attributes() {
                let allowed = if node == root {
                    matches!(attr.name(), "name" | "author" | "version")
                } else {
                    tag == "worldbook" && key == "entry" && attr.name() == "title"
                };
                if !allowed || attr.namespace().is_some() {
                    return Err(format!(
                        "第 {} 行，<{key}> 不支持属性 {}",
                        at(attr.range().start),
                        attr.name()
                    ));
                }
                if attr.value().split('<').skip(1).any(|s| {
                    s.starts_with(|c: char| c.is_alphabetic() || "/_!?".contains(c))
                        && s.contains('>')
                }) {
                    return Err(format!(
                        "第 {} 行，<{key}> 的 {} 属性不能包含标签",
                        at(attr.range().start),
                        attr.name()
                    ));
                }
            }
            if node == root {
                if root.attribute("name").unwrap_or_default().trim().is_empty() {
                    let row = root
                        .attribute_node("name")
                        .map_or(line, |a| at(a.range().start));
                    return Err(format!("第 {row} 行，<{tag}> 的 name 属性不能为空"));
                }
                continue;
            }
            if let Some(child) = node.children().find(|n| n.is_element()) {
                return Err(format!(
                    "第 {} 行，<{key}> 中不允许嵌套 <{}>，请只填写纯文字",
                    at(child.range().start),
                    child.tag_name().name()
                ));
            }
            let mut text = String::new();
            let mut start = field_line;
            for part in node.children().filter(|n| n.is_text()) {
                if text.is_empty() {
                    start = advance(part.range().start);
                }
                text.push_str(part.text().unwrap_or_default());
            }
            fields.push(CardField {
                key: key.into(),
                text,
                line: field_line,
                start,
            });
        }
        Ok(XmlCard {
            root: tag.into(),
            line,
            name: root.attribute("name").unwrap_or_default().trim().to_owned(),
            fields,
        })
    }
}
