import { Mobile } from "../mobile/Mobile";
import "../shared/settings/settingsModules";
import { mountTest } from "./TestDatabase";

mountTest(Mobile, true);
