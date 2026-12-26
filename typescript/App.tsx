import { mount, platform } from "nsh";
import { Desktop } from "./desktop/Desktop";
import { Mobile } from "./mobile/Mobile";
import "./shared/settings/settingsModules";

// Choose once at startup so resizing never remounts the UI.
const mobile = platform.os === "android" || platform.os === "ios" || platform.idiom === "phone";
mount(mobile ? Mobile : Desktop);
