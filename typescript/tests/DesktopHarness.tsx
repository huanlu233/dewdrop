import { Desktop } from "../desktop/Desktop";
import "../shared/settings/settingsModules";
import { mountTest } from "./TestDatabase";

mountTest(Desktop, true);
