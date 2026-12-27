import { PhonePreview } from "../desktop/PhonePreview";
import "../shared/settings/settingsModules";
import { mountTest } from "./TestDatabase";

mountTest(PhonePreview, true);
