import { mount } from "nsh";
import { AppWindow } from "./desktop/AppWindow";
import { Mobile } from "./mobile/Mobile";
import "./shared/settings/settingsModules";

function PhonePreview() {
  return <AppWindow title="Dewdrop · 手机预览" barHeight={48} leftInset={66}
    defaultSize={{ width: 390, height: 884 }} minSize={{ width: 375, height: 600 }}>
    <Mobile />
  </AppWindow>;
}

mount(PhonePreview);
