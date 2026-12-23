/** The app's menu. Copy, paste, undo and close are the system's own, so they work in every field. */
import type { IpcMainEvent, Menu, MenuItemConstructorOptions, WebContents } from "electron";
import type { MenuCommand } from "../../preload/bridge.ts";

export interface MenuActions {
  command(command: MenuCommand): void;
  /** A step in or out, or 0 for the actual size. */
  zoom(by: -1 | 0 | 1): void;
}

export function menuTemplate({ command, zoom }: MenuActions): MenuItemConstructorOptions[] {
  return [
    { role: "appMenu" },
    { label: "File", submenu: [{ role: "close" }] },
    { role: "editMenu" },
    {
      label: "View",
      submenu: [
        { label: "Actual Size", accelerator: "CommandOrControl+0", click: () => zoom(0) },
        { label: "Zoom In", accelerator: "CommandOrControl+Plus", click: () => zoom(1) },
        // The same key without Shift.
        {
          label: "Zoom In",
          accelerator: "CommandOrControl+=",
          visible: false,
          click: () => zoom(1),
        },
        { label: "Zoom Out", accelerator: "CommandOrControl+-", click: () => zoom(-1) },
        { type: "separator" },
        { role: "togglefullscreen" },
      ],
    },
    {
      label: "Go",
      submenu: [
        // Both are off until the page says they would do something.
        {
          id: "all-films",
          enabled: false,
          label: "All Films",
          accelerator: "CommandOrControl+Shift+H",
          click: () => command("all-films"),
        },
        {
          id: "next-waiting",
          enabled: false,
          label: "Next Waiting",
          accelerator: "CommandOrControl+Shift+N",
          click: () => command("next-waiting"),
        },
      ],
    },
    { role: "windowMenu" },
  ];
}

/** Turns the two choices on or off for the window's own main frame, and no other. */
export function menuStateHandler(
  contents: Pick<WebContents, "mainFrame">,
  menu: Pick<Menu, "getMenuItemById">,
): (event: Pick<IpcMainEvent, "senderFrame">, state: unknown) => void {
  return (event, state) => {
    if (event.senderFrame !== contents.mainFrame) return;
    const { allFilms, nextWaiting } = (state ?? {}) as Record<string, unknown>;
    const items = { "all-films": allFilms, "next-waiting": nextWaiting };
    for (const [id, enabled] of Object.entries(items)) {
      const item = menu.getMenuItemById(id);
      if (item) item.enabled = enabled === true;
    }
  };
}
