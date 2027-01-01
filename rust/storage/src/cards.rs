use nsh_core::prelude::*;
use roxmltree::{Document, ParsingOptions};

#[derive(JsObject)]
pub struct CardField {
    pub key: String,
    pub text: String,
}

#[derive(JsObject)]
pub struct XmlCard {
    pub root: String,
    pub name: String,
    pub fields: Vec<CardField>,
}

/// Read flat XML cards without exposing author, version or entry attributes.
#[module]
pub struct DewdropCards;

#[module]
impl DewdropCards {
    /// Decode a single XML card, preserving field order and text nodes.
    pub fn parse_xml(source: String) -> Result<XmlCard, String> {
        let source = source.trim_start_matches('\u{feff}').trim();
        let options = ParsingOptions {
            allow_dtd: false,
            nodes_limit: 250_000,
            ..Default::default()
        };
        let doc = Document::parse_with_options(source, options)
            .map_err(|e| format!("卡片 XML 无效，请检查第 {} 行", e.pos().row))?;
        let root = doc.root_element();
        let tag = root.tag_name();
        if tag.namespace().is_some()
            || !matches!(tag.name(), "character" | "worldbook" | "supplement")
        {
            return Err("XML 根元素应为 character、worldbook 或 supplement".into());
        }
        if root
            .attributes()
            .any(|a| a.namespace().is_some() || !matches!(a.name(), "name" | "author" | "version"))
        {
            return Err("卡片属性只支持 name、author 和 version".into());
        }
        let name = root.attribute("name").unwrap_or_default().trim();
        if name.is_empty() {
            return Err("请填写卡片的 name 属性".into());
        }
        let mut fields = Vec::new();
        for node in root.children() {
            if node.is_text() && !node.text().unwrap_or_default().trim().is_empty() {
                return Err("请将卡片正文写在字段内".into());
            }
            if !node.is_element() {
                continue;
            }
            let key = node.tag_name().name();
            let entry = tag.name() == "worldbook" && key == "entry";
            if node.tag_name().namespace().is_some()
                || node
                    .attributes()
                    .any(|a| !entry || a.namespace().is_some() || a.name() != "title")
                || node.children().any(|n| n.is_element())
            {
                return Err("卡片字段仅支持纯文字，只有世界书条目可附加 title".into());
            }
            let text: String = node
                .children()
                .filter(|n| n.is_text())
                .filter_map(|n| n.text())
                .collect();
            fields.push(CardField {
                key: key.into(),
                text: text.trim().to_owned(),
            });
        }
        Ok(XmlCard {
            root: tag.name().into(),
            name: name.into(),
            fields,
        })
    }
}
