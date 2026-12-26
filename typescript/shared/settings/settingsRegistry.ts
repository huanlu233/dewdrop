import { signal, type Component } from "nsh";
import type { IconName } from "../Icon";

export type SettingsPage = Component<{ mobile?: boolean }>;
export type SettingsPageModule = SettingsPage | { default: SettingsPage };
export type SettingsPageLoader = () => SettingsPageModule | Promise<SettingsPageModule>;

export type SettingsNodeDefinition = {
  id: string;
  title: string;
  icon?: IconName;
  description?: string;
  mobileDescription?: string;
  summary?: string | (() => Promise<string>);
  fullPage?: boolean;
  load?: SettingsPageLoader;
  children?: readonly SettingsNodeDefinition[];
};

export type SettingsMenuDefinition = SettingsNodeDefinition & { icon: IconName };

const menus = signal<readonly SettingsMenuDefinition[]>([]);
export const getSettingsMenus = menus;
const registrations = new Map<string, object>();

function findNode(items: readonly SettingsNodeDefinition[], id: string): SettingsNodeDefinition | undefined {
  for (const item of items) {
    if (item.id === id) return item;
    const nested = findNode(item.children ?? [], id);
    if (nested) return nested;
  }
}

function validateBranch(node: SettingsNodeDefinition, existing: readonly SettingsNodeDefinition[]) {
  const local = new Set<string>();
  const visit = (item: SettingsNodeDefinition) => {
    if (!item.id.trim() || !item.title.trim()) throw new Error("设置项需要非空 ID 和标题");
    if (local.has(item.id) || findNode(existing, item.id)) throw new Error("设置项 ID 已存在: " + item.id);
    local.add(item.id);
    item.children?.forEach(visit);
  };
  visit(node);
}

function appendUnder(items: readonly SettingsNodeDefinition[], parentId: string,
  child: SettingsNodeDefinition): readonly SettingsNodeDefinition[] {
  let changed = false;
  const result = items.map(item => {
    if (item.id === parentId) {
      changed = true;
      return { ...item, children: [...(item.children ?? []), child] };
    }
    if (!item.children?.length) return item;
    const children = appendUnder(item.children, parentId, child);
    if (children === item.children) return item;
    changed = true;
    return { ...item, children };
  });
  return changed ? result : items;
}

function removeNode(items: readonly SettingsNodeDefinition[], id: string): readonly SettingsNodeDefinition[] {
  const kept = items.filter(item => item.id !== id);
  if (kept.length !== items.length) return kept;
  let changed = false;
  const result = items.map(item => {
    if (!item.children?.length) return item;
    const children = removeNode(item.children, id);
    if (children === item.children) return item;
    changed = true;
    return { ...item, children };
  });
  return changed ? result : items;
}

function unregisterOnce(id: string, token: object) {
  let active = true;
  return () => {
    if (!active) return;
    active = false;
    if (registrations.get(id) !== token) return;
    registrations.delete(id);
    menus.set(removeNode(menus(), id) as readonly SettingsMenuDefinition[]);
  };
}

/** Register a top-level settings item, with optional nested pages. */
export function registerSettingsMenu(menu: SettingsMenuDefinition): () => void {
  validateBranch(menu, menus());
  menus.set([...menus(), menu]);
  const token = {};
  registrations.set(menu.id, token);
  return unregisterOnce(menu.id, token);
}

/** Register one child page under an existing settings item. */
export function registerSettingsPage(parentId: string, page: SettingsNodeDefinition): () => void {
  const current = menus();
  if (!findNode(current, parentId)) throw new Error("找不到设置项: " + parentId);
  validateBranch(page, current);
  menus.set(appendUnder(current, parentId, page) as readonly SettingsMenuDefinition[]);
  const token = {};
  registrations.set(page.id, token);
  return unregisterOnce(page.id, token);
}
