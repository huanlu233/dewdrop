import { Text, View } from "nsh";
import { Button, Input, Select } from "nsh/base";
import { Icon, type IconName } from "../Icon";
import { box, caption, label, title } from "../chat/ChatFields";
import { categories } from "../chat/newChat";
import { body, C, center, focus, mono, row } from "../theme";
import type { RepositoryCard, RepositoryUI } from "./repository";

type Props = { ui: RepositoryUI; mobile?: boolean };
const heading = { ...title, fontSize: 18, lineHeight: 26, letterSpacing: -0.36 };
const field = { ...body, color: C.ink, padding: 0, placeholderColor: C.muted };
const small = { ...caption, color: C.ink, fontWeight: 500 } as const;

function Action(p: { text: string; icon?: IconName; primary?: boolean; wide?: boolean; onPress: () => void }) {
  return <Button accessibilityLabel={p.text} onPress={p.onPress} hitSlop={3} focusVisibleStyle={focus}
    style={{ ...center, ...box, gap: 4, paddingHorizontal: 16, borderRadius: p.wide ? 12 : 8,
      height: p.wide ? 40 : 34, ...(p.wide ? { flex: 1 } : {}),
      backgroundColor: p.primary ? C.ink : C.paper, borderColor: p.primary ? C.ink : C.line }}
    hoverStyle={{ backgroundColor: p.primary ? "#262626" : C.hover }} activeStyle={{ opacity: 0.8 }}>
    {p.icon && <Icon name={p.icon} size={16} color={p.primary ? C.paper : C.secondary} />}
    <Text style={{ ...(p.wide ? label : small), color: p.primary ? C.paper : C.secondary }}>{p.text}</Text>
  </Button>;
}

export function RepositoryHeader(p: Props) {
  const text = p.mobile ? "导入" : "导入卡片";
  return <View style={{ ...row, alignItems: "flex-start", gap: 8 }}>
    <View style={{ flex: 1, gap: 4 }}>
      <Text role="header" style={heading}>仓库</Text>
      <Text style={body}>{p.mobile ? "按导入时间倒序排列，支持搜索与导出。" :
        "按导入时间倒序排列，管理角色卡、世界书与补充卡。"}</Text>
    </View>
    <Button accessibilityLabel={text} onPress={p.ui.showImport} hitSlop={p.mobile ? 8 : 3}
      style={{ ...center, gap: 4, paddingHorizontal: p.mobile ? 8 : 16, height: p.mobile ? 26 : 34,
        backgroundColor: C.ink, borderRadius: 8 }} hoverStyle={{ opacity: 0.9 }}
      activeStyle={{ opacity: 0.75 }} focusVisibleStyle={focus}>
      <Icon name="plus" size={p.mobile ? 15 : 16} color={C.paper} />
      <Text style={{ ...(p.mobile ? small : label), color: C.paper }}>{text}</Text>
    </Button>
  </View>;
}

export function RepositoryTabs(p: Props) {
  return <View style={{ ...row, ...box, backgroundColor: C.subtle, padding: 4, gap: 4 }}>
    {categories.map(group => <Button accessibilityLabel={group} selected={group === p.ui.category()}
      onPress={() => p.ui.category.set(group)} hitSlop={{ top: 5, bottom: 5 }}
      style={{ ...center, ...(p.mobile ? { flex: 1 } : { paddingHorizontal: 16 }),
        height: p.mobile ? 28 : 24, borderRadius: 8 }}
      hoverStyle={{ backgroundColor: C.hover }} selectedStyle={{ backgroundColor: C.ink }} focusVisibleStyle={focus}>
      <Text style={{ ...small, color: group === p.ui.category() ? C.paper : C.secondary }}>{group}</Text>
    </Button>)}
  </View>;
}

export function RepositorySearch(p: Props) {
  return <View style={{ ...row, ...box, paddingHorizontal: 16, gap: 8,
    ...(p.mobile ? {} : { flex: 1, maxWidth: 256, minWidth: 0 }) }} focusWithinStyle={{ borderColor: C.ink }}>
    <Icon name="search" size={16} color={C.muted} />
    <Input accessibilityLabel="搜索仓库卡片" placeholder="搜索卡片名称或简介..." value={p.ui.query()}
      onChange={e => p.ui.query.set(e.value)} style={{ ...field, flex: 1, height: 36, minWidth: 0 }} />
  </View>;
}

export function CardTile(p: Props & { card: RepositoryCard }) {
  return <View>
    <Button accessibilityLabel={p.card.name} accessibilityHint={p.card.excerpt} onPress={() => p.ui.details(p.card)}
      style={{ ...box, padding: 16, gap: p.mobile ? 8 : 16, cursor: "pointer" }}
      hoverStyle={{ borderColor: C.ink }} activeStyle={{ backgroundColor: C.subtle }} focusVisibleStyle={focus}>
      <View style={{ gap: p.mobile ? 8 : 4 }}>
        <Text style={{ ...title, numberOfLines: 1, textOverflow: "ellipsis" }}>{p.card.name}</Text>
        <Text style={{ ...body, minHeight: 40, numberOfLines: 2, textOverflow: "ellipsis" }}>{p.card.excerpt}</Text>
      </View>
      <View style={{ justifyContent: "center", height: 33, paddingTop: 4, borderTopWidth: 1, borderTopColor: C.line }}>
        <Text style={mono}>{p.card.date}</Text>
      </View>
    </Button>
    <Button accessibilityLabel={"删除 " + p.card.name} onPress={() => p.ui.remove(p.card)}
      hitSlop={p.mobile ? 8 : 4} focusVisibleStyle={focus} hoverStyle={{ backgroundColor: C.hover }}
      activeStyle={{ backgroundColor: C.line }} style={{ ...center, position: "absolute",
        right: 17, bottom: 17, width: 28, height: 28, borderRadius: 6 }}>
      <Icon name="trash" size={16} color={C.secondary} />
    </Button>
  </View>;
}

export function EmptyRepository() {
  return <View style={{ ...box, paddingVertical: 32, alignItems: "center", gap: 8,
    borderStyle: "dashed", backgroundColor: C.subtle }}>
    <Icon name="archive" size={24} color={C.muted} />
    <Text style={body}>没有找到符合条件的卡片</Text>
  </View>;
}

export function RepositoryNotice(p: Props) {
  return <View style={{ position: "absolute", bottom: 24, left: 16, right: 16, alignItems: "center", pointerEvents: "none" }}>
    {!!p.ui.notice() && <View role="status" style={{ backgroundColor: C.ink, paddingHorizontal: 16,
      paddingVertical: 9, borderRadius: 8, maxWidth: "100%" }}>
      <Text style={{ ...caption, color: C.paper, numberOfLines: 1, textOverflow: "ellipsis" }}>{p.ui.notice()}</Text>
    </View>}
  </View>;
}

function ClosePanel(p: { label: string; onPress: () => void }) {
  return <Button accessibilityLabel={p.label} onPress={p.onPress} hitSlop={6} focusVisibleStyle={focus}
    style={{ ...center, width: 32, height: 32, borderRadius: 8 }} hoverStyle={{ backgroundColor: C.hover }}>
    <Icon name="close" size={18} color={C.secondary} />
  </Button>;
}

export function CardDetail(p: Props) {
  const ui = p.ui;
  return <View style={{ gap: 16 }}>
    <View style={{ ...row, gap: 8, alignItems: "flex-start" }}>
      <View style={{ gap: 4, flex: 1, minWidth: 0 }}>
        <View style={{ ...row, gap: 8 }}>
          <Text role="header" style={{ ...heading, flexShrink: 1, numberOfLines: 1, textOverflow: "ellipsis" }}>{ui.current()!.name}</Text>
          <View style={{ ...box, borderRadius: 6, paddingHorizontal: 8, paddingVertical: 4, backgroundColor: C.subtle }}>
            <Text style={{ ...caption, color: C.secondary }}>{ui.current()!.category}</Text>
          </View>
        </View>
        <Text style={mono}>{"导入于 " + ui.current()!.date}</Text>
      </View>
      <ClosePanel label="关闭详情" onPress={ui.close} />
    </View>
    {!!ui.current()!.description && ui.current()!.description !== ui.current()!.body && <View style={{ gap: 4 }}>
      <Text style={caption}>仓库简介</Text>
      <Text style={body}>{ui.current()!.description}</Text>
    </View>}
    {!!ui.current()!.error && <Text role="status" style={body}>{ui.current()!.error}</Text>}
    {!!ui.current()!.body && <View style={{ gap: 6 }}>
      <Text style={label}>卡片正文</Text>
      <Text style={{ ...body, fontSize: 14, lineHeight: 24 }}>{ui.current()!.body}</Text>
    </View>}
    {!!ui.current()!.greeting && <View style={{ gap: 6 }}>
      <Text style={label}>开场白</Text>
      <Text style={body}>{ui.current()!.greeting}</Text>
      <Text style={caption}>多选时，只使用第一张角色卡的开场白。</Text>
    </View>}
    <Text style={caption}>{ui.deleting() ? "删除后无法恢复，已有对话的快照不受影响。" : "导出会将完整 JSON 复制到剪贴板。"}</Text>
    {!!ui.error() && <Text style={body}>{ui.error()}</Text>}
    <View style={{ ...row, gap: 8, justifyContent: "space-between", paddingTop: p.mobile ? 0 : 4 }}>
      <Action text={ui.deleting() ? "确认删除" : p.mobile ? "删除" : "删除卡片"} icon="trash" wide={p.mobile} onPress={() => ui.remove(ui.current()!)} />
      <Action text={p.mobile ? "导出" : "导出卡片"} icon="download" wide={p.mobile} primary onPress={ui.copyExport} />
    </View>
  </View>;
}

export function ImportForm(p: Props) {
  const ui = p.ui;
  return <View style={{ gap: 16 }}>
    <View style={{ ...row, justifyContent: "space-between" }}>
      <Text role="header" style={title}>导入卡片</Text>
      <ClosePanel label="关闭导入" onPress={ui.close} />
    </View>
    <View style={{ gap: 4 }}>
      <Button accessibilityLabel="选择本地卡片文件" onPress={ui.pick} focusVisibleStyle={focus}
        style={{ ...box, ...row, gap: p.mobile ? 8 : 16, padding: 16, backgroundColor: C.subtle,
          cursor: "pointer", borderStyle: "dashed" }} hoverStyle={{ borderColor: C.ink }}>
        <Icon name="upload" size={20} color={C.secondary} />
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={{ ...label, numberOfLines: 1, textOverflow: "ellipsis-middle" }}>{ui.file() || "选择本地卡片文件"}</Text>
          <Text style={caption}>XML / JSON / 角色卡 PNG / Markdown / TXT</Text>
        </View>
      </Button>
      {!!ui.error() && <Text role="status" style={{ ...body, color: "#a33126" }}>{ui.error()}</Text>}
    </View>
    <View style={{ gap: 4 }}>
      <Text style={small}>卡片分类</Text>
      {ui.xml() ? <Text style={body}>{ui.group() + " · 由 XML 自动识别"}</Text> :
      <Select accessibilityLabel="卡片分类" value={ui.group()} items={categories.map(value => ({ value, title: value }))}
        onChange={e => ui.group.set(categories.find(c => c === e.value) ?? ui.group())}
        trigger={<View style={{ ...row, ...box, height: 38, paddingHorizontal: 16, cursor: "pointer" }}>
          <Text style={{ ...body, flex: 1, color: C.ink }}>{ui.group()}</Text>
          <Icon name="chevron" size={16} color={C.secondary} />
        </View>} popupStyle={{ ...box, padding: 4 }} itemClass="hover:bg-zinc-100 focus:bg-zinc-100 selected:font-semibold"
        itemStyle={{ ...field, paddingVertical: 8, paddingHorizontal: 12, borderRadius: 8 }} />}
    </View>
    <View style={{ gap: 4 }}>
      <Text style={small}>{ui.xml() ? "仓库显示名称" : "卡片名称"}</Text>
      <View style={{ ...box, paddingHorizontal: 16 }} focusWithinStyle={{ borderColor: C.ink }}>
        <Input accessibilityLabel="卡片名称" placeholder="例如：钟楼守夜人" value={ui.name()}
          onChange={e => ui.name.set(e.value)} style={{ ...field, height: 36 }} />
      </View>
    </View>
    <View style={{ gap: 4 }}>
      <Text style={small}>简介说明</Text>
      <View style={{ ...box, paddingHorizontal: 16, paddingVertical: 8 }} focusWithinStyle={{ borderColor: C.ink }}>
        <Input accessibilityLabel="简介说明" placeholder="未选择文件时，此处作为卡片正文" multiline
          value={ui.description()} onChange={e => ui.description.set(e.value)} style={{ ...field, height: 40 }} />
      </View>
    </View>
    <Text style={caption}>{ui.xml() ? "只发送卡片正文和角色名。作者、版本、简介和条目标题留在本机。"
      : "XML 仅支持 character、worldbook 和 supplement 格式，正文内不能嵌套标签。"}</Text>
    <View style={{ ...row, gap: 8, justifyContent: "flex-end", paddingTop: p.mobile ? 0 : 4 }}>
      {!p.mobile && <Action text="取消" onPress={ui.close} />}
      <Action text={ui.busy() ? "处理中…" : "确认导入"} wide={p.mobile} primary onPress={ui.submit} />
    </View>
  </View>;
}
