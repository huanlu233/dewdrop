import { cleanup, Text, View, type JSX, type Size } from "nsh";
import { Application, currentWindow, isAvailable, Window, windowState, type ResizeEdge, type WindowControl } from "nsh/desktop";
import { Button, TitleBar, Tooltip } from "nsh/base";
import { Icon } from "../shared/Icon";
import { C, focus, row } from "../shared/theme";

const maximized = () => windowState()?.mode === "maximized";

function CaptionButton(p: { control: WindowControl; label: string }) {
  const win = currentWindow();
  const activate = () => {
    switch (p.control) {
      case "minimize": return win.minimize();
      case "maximize": return win.setMode(win.state()?.mode === "maximized" ? "normal" : "maximized");
      case "close": return win.close();
    }
  };
  return <Button desktop={{ windowDrag: false }} onPress={activate}
    accessibilityLabel={p.label} focusVisibleStyle={focus}
    tooltip={<Tooltip style={{ backgroundColor: C.ink, borderRadius: 5, paddingHorizontal: 8, paddingVertical: 4 }}>
      <Text style={{ fontSize: 12, color: C.paper }}>{p.label}</Text>
    </Tooltip>}
    style={{ ...row, width: 40, height: 32, borderRadius: 7, justifyContent: "center" }}
    hoverStyle={{ backgroundColor: p.control === "close" ? "#fce4e6" : C.hover }}
    activeStyle={{ backgroundColor: p.control === "close" ? "#fccdd1" : C.line }}>
    <Icon name={p.control === "maximize" && maximized() ? "restore" : p.control}
      size={16} color={C.secondary} />
  </Button>;
}

const edges = {
  top: { top: 0, left: 8, right: 8, height: 4 },
  bottom: { bottom: 0, left: 8, right: 8, height: 4 },
  left: { left: 0, top: 8, bottom: 8, width: 4 },
  right: { right: 0, top: 8, bottom: 8, width: 4 },
  topLeft: { top: 0, left: 0, width: 8, height: 8 },
  topRight: { top: 0, right: 0, width: 8, height: 8 },
  bottomLeft: { bottom: 0, left: 0, width: 8, height: 8 },
  bottomRight: { bottom: 0, right: 0, width: 8, height: 8 },
};

type WindowProps = {
  title: string;
  defaultSize: Size;
  minSize: Size;
  barHeight: number;
  leftInset: number;
  children: JSX.Element;
};

export function AppWindow(p: WindowProps) {
  if (!isAvailable) return p.children;
  // A second launch is forwarded to this instance. Focus also restores a minimized window.
  cleanup(Application.on("reopen", () => Window.get("main")?.focus()));
  return <Window id="main" title={p.title} frame="none" resizable minimizable maximizable closable
    titleBar={{ style: "hidden", controls: "app", height: p.barHeight }}
    defaultSize={p.defaultSize} minSize={p.minSize} defaultPosition="center">
    <View style={{ flex: 1, backgroundColor: C.paper, overflow: "hidden" }}>
      {p.children}
      <TitleBar style={{ ...row, position: "absolute", top: 0, left: p.leftInset, right: 0,
        height: p.barHeight, paddingRight: 4, justifyContent: "flex-end" }}>
        <CaptionButton control="minimize" label="最小化" />
        <CaptionButton control="maximize" label={maximized() ? "还原" : "最大化"} />
        <CaptionButton control="close" label="关闭" />
      </TitleBar>
      {!maximized() && (Object.keys(edges) as ResizeEdge[]).map(edge =>
        <View desktop={{ windowResize: edge }} style={{ position: "absolute", ...edges[edge] }} />)}
    </View>
  </Window>;
}
