import { Picker, platform } from "nsh";
import { FileDialog } from "nsh/desktop";
import { readFile, writeFile } from "fs/promises";
import { DewdropDatabase } from "dewdrop-storage";

// The platform grants access to the chosen document only. No path is accepted from the app.
export async function saveDocument(contents: string) {
  if (platform.os === "android") return DewdropDatabase.saveDocument(contents);
  const path = await FileDialog.saveFile({ fileName: "Dewdrop.dewdrop", title: "另存为 Dewdrop 文档" });
  if (!path) return false;
  await writeFile(path, contents);
  if (await readFile(path, "utf8") !== contents) throw new Error("写入文档后回读不一致");
  return true;
}

export async function readDocument() {
  const [picked] = await Picker.pickFiles({ maxSize: 16 * 1024 * 1024 });
  if (!picked) return null;
  if (!picked.file) throw new Error("文档过大");
  return picked.file.text();
}
