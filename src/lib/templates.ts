import { tr } from "./i18n";
import type { BoardNode, BoardDoc, CardColor } from "../types";
import { createBoardNode, uid } from "./model";

/** Every new board starts as a clean, empty canvas. No template gallery, no preset clutter. */
export function buildBlankBoard(title = tr("Untitled board", "未命名画板")): { title: string; color: CardColor; root: BoardNode } {
  const root = createBoardNode(title, "sky");
  return { title, color: "sky", root };
}

/** Kept for tests / future import tooling. */
export function buildDocSnapshot(): Pick<BoardDoc, "title" | "color" | "root"> {
  const built = buildBlankBoard();
  built.root.id = uid("root");
  return built;
}
