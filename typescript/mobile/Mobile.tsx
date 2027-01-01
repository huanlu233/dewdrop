import { StorageGate } from "../shared/persistence/StorageGate";
import { Scroll, Text, View, reduceMotion, safeArea, signal, windowSize } from "nsh";
import { Button, Input, Sheet, createNavStack, NavStack, NavPage } from "nsh/base";
import { MobileNewChat } from "./MobileNewChat";
import { MobileRepository } from "./MobileRepository";
import { MobileSettings } from "./MobileSettings";
import { Icon, type IconName } from "../shared/Icon";
import { C, row, center, focus, body, mono } from "../shared/theme";
import { MobileConversation } from "./MobileConversation";
import type { StoredConversation } from "../shared/storage";
import { createChatUI } from "../shared/chat/chatUI";
import { createWelcome, Welcome } from "../shared/Welcome";

function Brand(p: { large?: boolean }) {
  return <View style={{ ...row, gap: 8 }}>
    <Icon name="drop" size={p.large ? 28 : 19} />
    <Text style={{ color: C.ink, fontWeight: 600, fontSize: p.large ? 28 : 15,
      lineHeight: p.large ? 35 : 22, letterSpacing: p.large ? -0.8 : -0.35 }}>Dewdrop</Text>
  </View>;
}

function Entry(p: { title: string; detail: string; icon: IconName; primary?: boolean; onPress?: () => void }) {
  return <Button accessibilityLabel={p.title} accessibilityHint={p.detail} onPress={p.onPress}
    style={{ ...row, padding: 16, borderRadius: 12, gap: 16, cursor: "pointer",
      borderWidth: p.primary ? 0 : 1, borderColor: C.line, backgroundColor: p.primary ? C.ink : C.paper }}
    hoverStyle={{ backgroundColor: p.primary ? "#262626" : C.subtle }}
    activeStyle={{ backgroundColor: p.primary ? "#383838" : C.hover }} focusVisibleStyle={focus}>
    <Icon name={p.icon} size={20} color={p.primary ? C.paper : C.ink} />
    <View style={{ gap: 4, flex: 1, minWidth: 0 }}>
      <Text style={{ color: p.primary ? C.paper : C.ink, fontSize: 15, fontWeight: 600,
        letterSpacing: -0.15, lineHeight: 22 }}>{p.title}</Text>
      <Text style={{ ...body, color: p.primary ? "#d4d4d4" : C.secondary }}>{p.detail}</Text>
    </View>
    <Icon name="arrow" size={18} color={p.primary ? C.paper : C.muted} />
  </Button>;
}

function Startup(p: { onCreate: () => void; onRepository: () => void; onSettings: () => void }) {
  return <Scroll style={{ flex: 1, marginTop: 64 }} contentStyle={{ flexGrow: 1, alignItems: "center",
    paddingHorizontal: 16, paddingVertical: 32 }}>
    <View style={{ width: "100%", maxWidth: 512, gap: 32 }}>
      <View style={{ gap: 16, alignItems: "center" }}>
        <Brand large />
        <View style={{ gap: 4, maxWidth: 300 }}>
          <Text role="header" style={{ fontSize: 18, fontWeight: 600, lineHeight: 26,
            letterSpacing: -0.36, color: C.ink, textAlign: "center" }}>开始使用</Text>
          <Text style={{ ...body, textAlign: "center" }}>
            {"从仓库选择卡片组合创建独立对话，\n或点左上角查看最近聊天。"}
          </Text>
        </View>
      </View>
      <View style={{ gap: 8 }}>
        <Entry icon="plus" title="新建对话" detail="从仓库自由组合角色卡、世界书与补充卡" primary onPress={p.onCreate} />
        <Entry icon="cards" title="仓库" detail="统一管理角色卡、世界书与补充卡资源" onPress={p.onRepository} />
        <Entry icon="tune" title="设置" detail="管理应用设置" onPress={p.onSettings} />
      </View>
    </View>
  </Scroll>;
}

function RecentChats(p: { ui: ReturnType<typeof createChatUI>; onClose: () => void }) {
  const { query, multi, selected, visible, toggleMode, toggle, act, actions } = p.ui;
  return <View style={{ flex: 1, gap: 24, padding: 16, backgroundColor: C.subtle,
    borderRightWidth: 1, borderRightColor: C.line,
    paddingTop: 16 + safeArea().top,
    paddingBottom: 16 + safeArea().bottom }}>
    <View style={{ ...row, justifyContent: "space-between", paddingHorizontal: 8, paddingTop: 4 }}>
      <Brand />
      <Button accessibilityLabel="关闭最近聊天" onPress={p.onClose}
        style={{ ...center, width: 32, height: 32, borderRadius: 8 }} hitSlop={6}
        focusVisibleStyle={focus} activeStyle={{ backgroundColor: C.line }} hoverStyle={{ backgroundColor: C.hover }}>
        <Icon name="close" size={18} color={C.secondary} />
      </Button>
    </View>
    <View style={{ flex: 1, minHeight: 0, gap: 8, borderTopWidth: 1,
      borderTopColor: C.line, paddingTop: 16 }}>
      <View style={{ ...row, gap: 8, paddingHorizontal: 8, minHeight: 28 }}>
        <Text style={{ color: C.muted, fontSize: 12,
          fontWeight: 500 }}>{p.ui.archived() ? "已归档" : "最近聊天"}</Text>
        <Text style={{ ...mono, flex: 1 }}>{visible().length}</Text>
        <Button accessibilityLabel={p.ui.archived() ? "返回最近聊天" : "查看归档"} onPress={p.ui.switchList}
          hitSlop={6} style={{ ...center, width: 30, height: 30, borderRadius: 6 }} focusVisibleStyle={focus}
          hoverStyle={{ backgroundColor: C.hover }}>
          <Icon name={p.ui.archived() ? "back" : "archive"} size={16} color={C.secondary} />
        </Button>
        <Button accessibilityLabel={multi() ? "退出多选" : "多选"} selected={multi()} onPress={toggleMode}
          style={{ ...center, width: 28, height: 28, borderRadius: 6 }} hitSlop={8}
          focusVisibleStyle={focus} hoverStyle={{ backgroundColor: C.hover }}
          selectedStyle={{ backgroundColor: C.ink }}>
          <Icon name="select" size={16} color={multi() ? C.paper : C.secondary} />
        </Button>
      </View>
      <View focusWithinStyle={{ borderColor: C.ink }} style={{ ...row, gap: 8, paddingHorizontal: 8,
        borderWidth: 1, borderColor: C.line, borderRadius: 8, backgroundColor: C.paper }}>
        <Icon name="search" size={16} color={C.muted} />
        <Input accessibilityLabel="搜索最近聊天" placeholder="搜索聊天..." value={query()}
          onChange={e => { p.ui.reset(); query.set(e.value); }} style={{ ...body, flex: 1, padding: 0,
            height: 38, color: C.ink, placeholderColor: C.muted }} />
      </View>
      <Scroll style={{ flex: 1 }} contentStyle={{ gap: 4 }}>
        {visible().map(({id, title, time}) => <Button accessibilityLabel={multi() ? "选择 " + title : title}
          selected={selected().includes(id)} onPress={() => toggle(id)}
          style={{ ...row, minHeight: 44, paddingHorizontal: 8, borderRadius: 8, gap: 8 }}
          hoverStyle={{ backgroundColor: C.hover }} focusVisibleStyle={{ ...focus, outlineOffset: -2 }}>
          {multi() && <View style={{ ...center, width: 16, height: 16, borderRadius: 4, borderWidth: 1,
            borderColor: selected().includes(id) ? C.ink : C.muted,
            backgroundColor: selected().includes(id) ? C.ink : C.paper }}>
            {selected().includes(id) && <Icon name="check" size={14} color={C.paper} />}
          </View>}
          <Text style={{ flex: 1, color: C.ink, numberOfLines: 1, textOverflow: "ellipsis",
            fontSize: 13, lineHeight: 18 }}>{title}</Text>
          <Text style={mono}>{time}</Text>
        </Button>)}
        {visible().length === 0 && <Text style={{ ...body, color: C.muted, padding: 8 }}>
          {query().trim() ? "未找到匹配的聊天" : "暂无最近聊天"}
        </Text>}
      </Scroll>
      {!!p.ui.error() && <Text style={body}>{p.ui.error()}</Text>}
      {p.ui.editing() && <Input accessibilityLabel="修改标题" value={p.ui.title()} onChange={e => p.ui.title.set(e.value)}
        style={{ ...body, padding: 8, color: C.ink, borderWidth: 1, borderColor: C.line, borderRadius: 8 }} />}
      {multi() && <View style={{ ...row, gap: 8, paddingTop: 16, borderTopWidth: 1, borderTopColor: C.line }}>
        {actions().map((action, i) => <Button disabled={!selected().length || p.ui.busy()} onPress={() => act(action)}
          accessibilityLabel={action} style={{ ...center, flex: 1, minHeight: 44,
            borderRadius: 8, borderWidth: 1, borderColor: i === actions().length - 1 ? C.ink : C.line, backgroundColor: i === actions().length - 1 ? C.ink : C.paper }}
          disabledStyle={{ opacity: 0.4 }} activeStyle={{ opacity: 0.7 }} focusVisibleStyle={focus}>
          <Text style={{ fontSize: 13, color: i === actions().length - 1 ? C.paper : C.ink }}>{action}</Text>
        </Button>)}
      </View>}
    </View>
  </View>;
}

function MobileHome(p: { ui: ReturnType<typeof createChatUI>; drawer: ReturnType<typeof signal<boolean>>; onCreate: () => void; onRepository: () => void; onSettings: () => void }) {
  const { drawer, ui } = p;
  return <View style={{ flex: 1, paddingTop: safeArea().top, paddingBottom: safeArea().bottom,
    paddingLeft: safeArea().left, paddingRight: safeArea().right, backgroundColor: C.paper }}>
    <Startup onCreate={p.onCreate} onRepository={p.onRepository} onSettings={p.onSettings} />
    <Button accessibilityLabel="打开最近聊天" expanded={drawer()} onPress={() => drawer.set(true)}
      hitSlop={4} focusVisibleStyle={focus} hoverStyle={{ backgroundColor: C.hover }}
      activeStyle={{ backgroundColor: C.line }} style={{ ...center, position: "absolute",
        left: safeArea().left + 16, top: safeArea().top + 16, width: 40, height: 40,
        borderRadius: 20, borderWidth: 1, borderColor: C.line, backgroundColor: C.paper }}>
      <Icon name="menu" size={20} />
    </Button>
    <Sheet side="left" accessibilityLabel="最近聊天抽屉" open={drawer()} onOpenChange={e => drawer.set(e.open)}
      popupStyle={{ width: Math.min(280, windowSize().width * 0.82), backgroundColor: C.subtle }}
      backdropStyle={{ backgroundColor: "#11111133" }}>
      <RecentChats ui={ui} onClose={() => drawer.set(false)} />
    </Sheet>
  </View>;
}

export function Mobile() {
  return <StorageGate home={MobileApp} />;
}

function MobileApp() {
  const pages = createNavStack<"home" | "new" | "repository" | "settings" | "settings-models" | StoredConversation>(["home"]);
  const start = (chat: StoredConversation) => pages.setRoutes(["home", chat]);
  const drawer = signal(false);
  const welcome = createWelcome(() => pages.setRoutes(["home", "settings-models"]));
  const ui = createChatUI(chat => { drawer.set(false); start(chat); });
  return <View style={{ flex: 1, backgroundColor: C.paper }}>
    {welcome.status() === "loading" ? null : welcome.status() === "welcome" ?
      <Welcome state={welcome} /> : <NavStack state={pages} onChange={e => { if (e.routes.at(-1) === "home") void ui.refresh(); }} style={{ flex: 1 }}>
    {route => <NavPage headerVisible={false} animation={reduceMotion() ? "none" : "slide"}>
      {typeof route === "object" ? <MobileConversation chat={route} onBack={() => pages.pop()} /> :
          route === "home" ? <MobileHome ui={ui} drawer={drawer} onCreate={() => pages.push("new")} onRepository={() => pages.push("repository")}
        onSettings={() => pages.push("settings")} /> :
        route === "repository" ? <MobileRepository onBack={() => pages.pop()} /> :
        route === "settings-models" ? <MobileSettings models onBack={() => pages.pop()} /> :
        route === "settings" ? <MobileSettings onBack={() => pages.pop()} /> :
        <MobileNewChat onStart={start} onBack={() => pages.pop()} />}
    </NavPage>}
  </NavStack>}
  </View>;
}
