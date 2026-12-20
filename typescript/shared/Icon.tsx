import { Image } from "nsh";
import drop from "../assets/icons/drop.svg";
import search from "../assets/icons/search.svg";
import select from "../assets/icons/select.svg";
import check from "../assets/icons/check.svg";
import plus from "../assets/icons/plus.svg";
import arrow from "../assets/icons/arrow.svg";
import back from "../assets/icons/back.svg";
import upload from "../assets/icons/upload.svg";
import trash from "../assets/icons/trash.svg";
import download from "../assets/icons/download.svg";
import archive from "../assets/icons/archive.svg";
import chevron from "../assets/icons/chevron.svg";
import person from "../assets/icons/person.svg";
import world from "../assets/icons/world.svg";
import lock from "../assets/icons/lock.svg";
import cards from "../assets/icons/cards.svg";
import tune from "../assets/icons/tune.svg";
import menu from "../assets/icons/menu.svg";
import minimize from "../assets/icons/minimize.svg";
import maximize from "../assets/icons/maximize.svg";
import restore from "../assets/icons/restore.svg";
import close from "../assets/icons/close.svg";
import panelOpen from "../assets/icons/panel-open.svg";
import panelClosed from "../assets/icons/panel-closed.svg";

import forum from "../assets/icons/forum.svg";
import storage from "../assets/icons/storage.svg";
import info from "../assets/icons/info.svg";
import right from "../assets/icons/right.svg";
import edit from "../assets/icons/edit.svg";
import eye from "../assets/icons/eye.svg";
import eyeOff from "../assets/icons/eyeOff.svg";
import sync from "../assets/icons/sync.svg";
import send from "../assets/icons/send.svg";
import stop from "../assets/icons/stop.svg";
import copy from "../assets/icons/copy.svg";

const icons = { forum, storage, info, right, edit, eye, eyeOff, sync, send, stop, drop, search, select, check, plus, arrow, back, upload, person, world, lock,
  trash, download, archive, chevron,
  cards, copy, tune, menu, minimize, maximize, restore, close, panelOpen, panelClosed };
export type IconName = keyof typeof icons;

export function Icon(p: { name: IconName; size: number; color?: string }) {
  return <Image src={icons[p.name]} accessible={false}
    style={{ width: p.size, height: p.size, flexShrink: 0, pointerEvents: "none",
      objectFit: "contain", tintColor: p.color ?? "#111111" }} />;
}
